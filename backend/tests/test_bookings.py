import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import mysql.connector
import pytest

from backend.app import app


@pytest.fixture
def demo_client(monkeypatch):
    monkeypatch.setitem(app.config, "TUMBLE_BOOKING_DEMO", True)
    return app.test_client()


def test_demo_requires_opt_in_and_loopback(demo_client, monkeypatch):
    remote = demo_client.post(
        "/api/bookings",
        headers={"X-Tenant-ID": "2", "X-Forwarded-For": "127.0.0.1"},
        environ_overrides={"REMOTE_ADDR": "192.0.2.10"},
    )
    assert remote.status_code == 404

    monkeypatch.setitem(app.config, "TUMBLE_BOOKING_DEMO", False)
    assert demo_client.post("/api/bookings", headers={"X-Tenant-ID": "2"}).status_code == 404


@pytest.mark.parametrize(("tenant_id", "status"), [(None, 401), ("-1", 400), ("2147483648", 400)])
def test_demo_identity_validation(demo_client, tenant_id, status):
    headers = {} if tenant_id is None else {"X-Tenant-ID": tenant_id}
    assert demo_client.post("/api/bookings", headers=headers).status_code == status


def test_booking_cors_preflight(demo_client):
    origin = "http://localhost:5173"
    response = demo_client.options(
        "/api/bookings",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Content-Type, X-Tenant-ID",
        },
    )
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == origin
    assert "X-Tenant-ID" in response.headers["Access-Control-Allow-Headers"]


@pytest.mark.parametrize(
    "body",
    [
        [],
        {"machine_id": True, "start_at": "2030-01-01T12:00:00Z"},
        {"machine_id": 1, "start_at": "2030-01-01T12:00:00"},
        {"machine_id": 1, "start_at": "2030-01-01T12:00:00+03:60"},
        {"machine_id": 1, "start_at": "2030-02-30T12:00:00Z"},
    ],
)
def test_invalid_booking_input(demo_client, body):
    response = demo_client.post("/api/bookings", json=body, headers={"X-Tenant-ID": "2"})
    assert response.status_code == 400
    assert "error" in response.json


@pytest.fixture(scope="module")
def test_database():
    # An opt-in MySQL server for integration tests. Create our own schema on it.
    port = os.environ.get("TUMBLE_TEST_MYSQL_PORT")
    if not port:
        pytest.skip("Set TUMBLE_TEST_MYSQL_PORT for disposable MySQL integration tests")
    settings = {
        "host": "127.0.0.1",
        "port": int(port),
        "user": "root",
        "password": os.environ["TUMBLE_TEST_MYSQL_PASSWORD"],
        "connection_timeout": 5,
        "autocommit": True,
    }
    database = "tumble_booking_test_" + uuid4().hex
    schema_path = Path(__file__).resolve().parents[2] / "db" / "schema.sql"
    schema_and_seed = schema_path.read_text(encoding="utf-8").split("USE tumble;", 1)[1]
    schema, seed_marker, _ = schema_and_seed.partition("\n-- Sample data")
    assert seed_marker, "Could not separate the table definitions from the demo data"

    fixture_data = """
    INSERT INTO building (building_id, name, address) VALUES
      (1, 'Booking Test Building', '100 Test Street'),
      (2, 'Other Test Building', '200 Test Street');
    INSERT INTO tenant (tenant_id, building_id, name, email, password_hash, booking_capacity) VALUES
      (2, 1, 'Test Resident', 'resident@booking.test', 'unused', 2),
      (3, 1, 'Other Test Resident', 'other@booking.test', 'unused', 3);
    INSERT INTO machine (machine_id, building_id, type, cost, duration_min, status) VALUES
      (1, 1, 'washer', 2.50, 35, 'available'),
      (2, 1, 'washer', 2.50, 35, 'available'),
      (3, 1, 'dryer', 2.00, 45, 'available'),
      (4, 1, 'dryer', 2.00, 45, 'out_of_order'),
      (5, 2, 'washer', 3.00, 30, 'available');
    """

    with mysql.connector.connect(**settings) as admin, admin.cursor() as cursor:
        cursor.execute(f"CREATE DATABASE `{database}`")
        try:
            with mysql.connector.connect(**settings, database=database) as connection, connection.cursor() as setup:
                setup.execute(schema + fixture_data)
                while setup.nextset():
                    pass
            yield settings, database
        finally:
            cursor.execute(f"DROP DATABASE `{database}`")


@pytest.fixture
def database(demo_client, monkeypatch, test_database):
    settings, database_name = test_database
    monkeypatch.setenv("MYSQL_HOST", settings["host"])
    monkeypatch.setenv("MYSQL_PORT", str(settings["port"]))
    monkeypatch.setenv("MYSQL_USER", settings["user"])
    monkeypatch.setenv("MYSQL_PASSWORD", settings["password"])
    monkeypatch.setenv("MYSQL_DATABASE", database_name)

    with mysql.connector.connect(**settings, database=database_name) as connection:
        with connection.cursor(dictionary=True) as cursor:
            try:
                yield cursor
            finally:
                cursor.execute("DELETE FROM booking")


@pytest.fixture
def future_start():
    return datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=2)


def reserve(client, tenant_id, machine_id, start_at):
    return client.post(
        "/api/bookings",
        headers={"X-Tenant-ID": str(tenant_id)},
        json={"machine_id": machine_id, "start_at": start_at.isoformat(timespec="milliseconds")},
    )


def cancel(client, tenant_id, booking_id):
    return client.post(f"/api/bookings/{booking_id}/cancel", headers={"X-Tenant-ID": str(tenant_id)})


def test_reservation_creates_pending_payment_and_uses_machine_duration(demo_client, database, future_start):
    local_start = future_start.astimezone(timezone(timedelta(hours=-5)))
    result = reserve(demo_client, 2, 1, local_start)
    assert result.status_code == 201
    booking = result.json
    assert booking["start_at"] == future_start.isoformat().replace("+00:00", "Z")
    expected_end = future_start + timedelta(minutes=35)
    assert booking["end_at"] == expected_end.isoformat().replace("+00:00", "Z")
    assert booking["status"] == "booked"
    assert booking["amount"] == "2.50"

    database.execute("SELECT * FROM payment WHERE booking_id = %s", (booking["booking_id"],))
    payment = database.fetchone()
    assert payment["payment_id"] == booking["payment_id"]
    assert payment["payment_status"] == "pending"
    assert payment["paid_at"] is None
    assert payment["dev_revenue"] == 0


def test_overlap_back_to_back_and_capacity(demo_client, database, future_start):
    assert reserve(demo_client, 2, 1, future_start).status_code == 201
    overlap = reserve(demo_client, 3, 1, future_start + timedelta(minutes=34))
    assert overlap.status_code == 409
    assert "already booked" in overlap.json["error"]
    assert reserve(demo_client, 3, 1, future_start + timedelta(minutes=35)).status_code == 201
    assert reserve(demo_client, 2, 2, future_start).status_code == 201
    capacity = reserve(demo_client, 2, 3, future_start)
    assert capacity.status_code == 409
    assert "capacity" in capacity.json["error"]


def test_rejects_invalid_reservations(demo_client, database, future_start):
    past = future_start - timedelta(days=4)
    assert reserve(demo_client, 2, 1, past).status_code == 400
    assert reserve(demo_client, 2, 5, future_start).status_code == 403
    assert reserve(demo_client, 2, 99, future_start).status_code == 404
    assert reserve(demo_client, 99, 1, future_start).status_code == 404
    assert reserve(demo_client, 2, 4, future_start).status_code == 409


def test_cancel_releases_slot_and_capacity(demo_client, database, future_start):
    booking_id = reserve(demo_client, 2, 1, future_start).json["booking_id"]
    assert reserve(demo_client, 2, 2, future_start).status_code == 201
    assert cancel(demo_client, 3, booking_id).status_code == 404

    result = cancel(demo_client, 2, booking_id)
    assert result.status_code == 200
    assert result.json["status"] == "cancelled"
    assert cancel(demo_client, 2, booking_id).json == result.json
    database.execute("SELECT payment_status FROM payment WHERE booking_id = %s", (booking_id,))
    assert database.fetchone()["payment_status"] == "pending"
    assert reserve(demo_client, 3, 1, future_start).status_code == 201
    assert reserve(demo_client, 2, 3, future_start).status_code == 201


def test_cannot_cancel_paid_or_started_bookings(demo_client, database, future_start):
    paid = reserve(demo_client, 2, 1, future_start).json["booking_id"]
    started = reserve(demo_client, 2, 2, future_start).json["booking_id"]
    database.execute("UPDATE payment SET payment_status = 'paid' WHERE booking_id = %s", (paid,))
    database.execute("UPDATE booking SET start_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE booking_id = %s", (started,))

    assert cancel(demo_client, 2, paid).status_code == 409
    assert cancel(demo_client, 2, started).status_code == 409
    assert reserve(demo_client, 2, 3, future_start).status_code == 409

    database.execute("UPDATE booking SET end_at = UTC_TIMESTAMP() WHERE booking_id = %s", (started,))
    assert reserve(demo_client, 2, 3, future_start).status_code == 201


@pytest.mark.parametrize(
    ("requests", "conflict", "before"),
    [([(2, 1), (3, 1)], "already booked", 0), ([(2, 1), (2, 2)], "capacity", 1)],
)
def test_concurrent_reservations(demo_client, database, future_start, requests, conflict, before):
    if before:
        assert reserve(demo_client, 2, 3, future_start).status_code == 201
    ready = Barrier(2, timeout=5)

    def make_request(tenant_and_machine):
        tenant_id, machine_id = tenant_and_machine
        with app.test_client() as client:
            ready.wait()
            return reserve(client, tenant_id, machine_id, future_start)

    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(make_request, requests))
    assert sorted(result.status_code for result in results) == [201, 409]
    assert conflict in next(result.json["error"] for result in results if result.status_code == 409)
    database.execute("SELECT COUNT(*) AS total FROM booking INNER JOIN payment USING (booking_id)")
    assert database.fetchone()["total"] == before + 1


def test_payment_failure_rolls_back_booking(demo_client, database, future_start):
    database.execute(
        """
        CREATE TRIGGER reject_test_payment BEFORE INSERT ON payment FOR EACH ROW
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Test payment failure'
        """
    )
    try:
        result = reserve(demo_client, 2, 1, future_start)
        assert result.status_code == 500
        assert result.json == {"error": "Booking database operation failed"}
        database.execute("SELECT COUNT(*) AS total FROM booking")
        assert database.fetchone()["total"] == 0
    finally:
        database.execute("DROP TRIGGER reject_test_payment")
    assert reserve(demo_client, 2, 1, future_start).status_code == 201
