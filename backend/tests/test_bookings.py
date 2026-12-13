import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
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

    -- Open around the clock so tests can book at any time of day. Hours tests set their own.
    ALTER TABLE machine ALTER open_hour SET DEFAULT 0, ALTER close_hour SET DEFAULT 24;
    UPDATE machine SET open_hour = 0, close_hour = 24;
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
def database(monkeypatch, test_database):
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


def signed_in_client(role="tenant", account_id=2):
    client = app.test_client()
    with client.session_transaction() as auth_session:
        auth_session["user"] = {"role": role, "id": account_id}
    return client


def checkout_body(start_at, machine_id=1, dryer_id=None, total="2.50"):
    return {
        "checkout_id": str(uuid4()),
        "machine_id": machine_id,
        "dryer_id": dryer_id,
        "start_at": start_at.isoformat(),
        "expected_total": total,
    }


def utc_stamp(value):
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def assert_booking_and_payment_counts(database, expected):
    database.execute("SELECT COUNT(*) AS total FROM booking")
    assert database.fetchone()["total"] == expected
    database.execute("SELECT COUNT(*) AS total FROM payment")
    assert database.fetchone()["total"] == expected


def test_checkout_requires_resident_session_even_when_demo_header_is_enabled(demo_client, future_start):
    body = checkout_body(future_start)
    unauthenticated = demo_client.post("/api/checkout", json=body, headers={"X-Tenant-ID": "2"})
    assert unauthenticated.status_code == 401
    assert "error" in unauthenticated.json

    manager = signed_in_client(role="manager", account_id=1).post("/api/checkout", json=body)
    assert manager.status_code == 403
    assert "error" in manager.json


def test_checkout_rejects_a_cleared_session(future_start):
    client = signed_in_client()
    assert client.post("/api/auth/logout").status_code == 200

    result = client.post("/api/checkout", json=checkout_body(future_start))
    assert result.status_code == 401
    assert "error" in result.json


@pytest.mark.parametrize(("role", "account_id"), [("tenant", 1), ("manager", 2)])
def test_checkout_rejects_a_changed_account(database, future_start, role, account_id):
    response = signed_in_client(role, account_id).post(
        "/api/checkout", json=checkout_body(future_start), headers={"X-Checkout-Resident-ID": "2"},
    )
    assert response.status_code == 409
    assert response.json["code"] == "checkout_account_changed"
    assert_booking_and_payment_counts(database, 0)


@pytest.mark.parametrize(
    "changes",
    [
        {"checkout_id": "not-a-uuid"},
        {"machine_id": True},
        {"dryer_id": "3"},
        {"expected_total": 2.50},
        {"expected_total": "-2.50"},
        {"start_at": "2030-01-01T12:00:00"},
    ],
)
def test_checkout_rejects_invalid_payload(future_start, changes):
    body = {**checkout_body(future_start), **changes}
    result = signed_in_client().post("/api/checkout", json=body)
    assert result.status_code == 400
    assert "error" in result.json


@pytest.mark.parametrize(("dryer_id", "total"), [(None, "2.50"), (3, "4.50")])
def test_checkout_pays_for_machine_and_optional_dryer(database, future_start, dryer_id, total, monkeypatch):
    monkeypatch.setitem(app.config, "TUMBLE_BOOKING_DEMO", False)
    start_with_offset = future_start.astimezone(timezone(timedelta(hours=-5)))
    body = checkout_body(start_with_offset, dryer_id=dryer_id, total=total)
    result = signed_in_client().post("/api/checkout", json=body)
    assert result.status_code == 201
    receipt = result.json
    assert receipt["checkout_id"] == body["checkout_id"]
    assert receipt["total"] == total

    washer_end = future_start + timedelta(minutes=35)
    slots = [(1, "washer", future_start, washer_end, "2.50")]
    if dryer_id is not None:
        slots.append((3, "dryer", washer_end, washer_end + timedelta(minutes=45), "2.00"))

    assert len(receipt["bookings"]) == len(slots)
    for booking, (machine_id, kind, start, end, amount) in zip(receipt["bookings"], slots):
        assert booking["machine_id"] == machine_id
        assert booking["machine_type"] == kind
        assert booking["start_at"] == utc_stamp(start)
        assert booking["end_at"] == utc_stamp(end)
        assert booking["amount"] == amount
        assert booking["payment_status"] == "paid"

        database.execute(
            """
            SELECT tenant_id, machine_id, checkout_id, start_at, end_at,
                   status, payment_id, amount, dev_revenue, payment_status, paid_at
            FROM booking JOIN payment USING (booking_id)
            WHERE booking_id = %s
            """,
            (booking["booking_id"],),
        )
        stored = database.fetchone()
        assert stored["tenant_id"] == 2
        assert stored["machine_id"] == machine_id
        assert stored["checkout_id"] == body["checkout_id"]
        assert stored["start_at"] == start.replace(tzinfo=None)
        assert stored["end_at"] == end.replace(tzinfo=None)
        assert stored["status"] == "booked"
        assert stored["payment_id"] == booking["payment_id"]
        assert format(stored["amount"], ".2f") == amount
        # Tumble's 20% commission is recorded with the payment.
        assert format(stored["dev_revenue"], ".2f") == format(Decimal(amount) * Decimal("0.20"), ".2f")
        assert stored["payment_status"] == "paid"
        assert stored["paid_at"] is not None

    assert_booking_and_payment_counts(database, len(slots))


def test_checkout_rejects_changed_price_before_reserving(database, future_start):
    result = signed_in_client().post(
        "/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.00"),
    )
    assert result.status_code == 409
    assert result.json["code"] == "price_changed"
    assert_booking_and_payment_counts(database, 0)


@pytest.mark.parametrize(
    ("machine_id", "total", "status"),
    [(5, "3.00", 403), (4, "2.00", 409)],
)
def test_checkout_rejects_other_building_and_out_of_order_machines(
    database, future_start, machine_id, total, status,
):
    result = signed_in_client().post(
        "/api/checkout", json=checkout_body(future_start, machine_id=machine_id, total=total),
    )
    assert result.status_code == status
    assert_booking_and_payment_counts(database, 0)


def test_checkout_rejects_past_start(database, future_start):
    result = signed_in_client().post("/api/checkout", json=checkout_body(future_start - timedelta(days=4)))
    assert result.status_code == 400
    assert_booking_and_payment_counts(database, 0)


def test_checkout_counts_both_machines_toward_capacity(database, future_start):
    client = signed_in_client()
    existing = checkout_body(future_start + timedelta(hours=2), machine_id=2)
    assert client.post("/api/checkout", json=existing).status_code == 201

    result = client.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert result.status_code == 409
    assert "capacity" in result.json["error"].lower()
    assert_booking_and_payment_counts(database, 1)


def test_checkout_dryer_conflict_leaves_washer_slot_free(database, future_start):
    dryer_start = future_start + timedelta(minutes=35)
    other = checkout_body(dryer_start, machine_id=3, total="2.00")
    assert signed_in_client(account_id=3).post("/api/checkout", json=other).status_code == 201

    client = signed_in_client()
    result = client.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert result.status_code == 409
    assert_booking_and_payment_counts(database, 1)
    assert client.post("/api/checkout", json=checkout_body(future_start)).status_code == 201


def test_checkout_rolls_back_both_machines_when_second_payment_fails(database, future_start):
    database.execute(
        """
        CREATE TRIGGER reject_test_dryer_payment BEFORE INSERT ON payment FOR EACH ROW
        SET NEW.amount = CASE WHEN NEW.amount = 2.00 THEN -1.00 ELSE NEW.amount END
        """
    )
    client = signed_in_client()
    body = checkout_body(future_start, dryer_id=3, total="4.50")
    try:
        failed = client.post("/api/checkout", json=body)
        assert failed.status_code == 500
        assert "error" in failed.json
        assert_booking_and_payment_counts(database, 0)
    finally:
        database.execute("DROP TRIGGER reject_test_dryer_payment")

    assert client.post("/api/checkout", json=body).status_code == 201
    assert_booking_and_payment_counts(database, 2)


def test_checkout_replays_same_receipt_and_rejects_changed_request(database, future_start):
    client = signed_in_client()
    body = checkout_body(future_start, dryer_id=3, total="4.50")
    headers = {"X-Checkout-Resident-ID": "2"}
    first = client.post("/api/checkout", json=body, headers=headers)
    assert first.status_code == 201

    equivalent_start = future_start.astimezone(timezone(timedelta(hours=-5))).isoformat()
    retry = client.post("/api/checkout", json={**body, "start_at": equivalent_start}, headers=headers)
    assert retry.status_code == 200
    assert retry.json == first.json

    changed = client.post("/api/checkout", json={**body, "machine_id": 2})
    assert changed.status_code == 409
    assert "error" in changed.json
    assert_booking_and_payment_counts(database, 2)


@pytest.mark.parametrize("duplicate", [True, False], ids=["same-checkout", "same-slot"])
def test_concurrent_checkouts(database, future_start, duplicate):
    first = checkout_body(future_start)
    other = (2, first) if duplicate else (3, checkout_body(future_start))
    ready = Barrier(2, timeout=5)

    def submit(attempt):
        account_id, body = attempt
        client = signed_in_client(account_id=account_id)
        ready.wait()
        return client.post("/api/checkout", json=body)

    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(submit, [(2, first), other]))

    assert sorted(result.status_code for result in results) == ([200, 201] if duplicate else [201, 409])
    if duplicate:
        assert results[0].json == results[1].json
    assert_booking_and_payment_counts(database, 1)


@pytest.mark.parametrize("path", ["/api/resident/history", "/api/resident/availability"])
def test_resident_read_routes_require_resident_session(demo_client, path):
    anonymous = demo_client.get(path, headers={"X-Tenant-ID": "2"})
    assert anonymous.status_code == 401
    assert anonymous.cache_control.no_store

    manager = signed_in_client(role="manager", account_id=1).get(path)
    assert manager.status_code == 403
    assert manager.cache_control.no_store


def test_resident_history_returns_own_paid_pending_and_legacy_bookings(demo_client, database, future_start):
    client = signed_in_client()
    other_resident = signed_in_client(account_id=3)
    assert other_resident.get("/api/resident/history").json == {"bookings": []}

    paid_request = checkout_body(future_start)
    paid = client.post("/api/checkout", json=paid_request)
    assert paid.status_code == 201
    receipt = paid.json["bookings"][0]

    pending_start = future_start - timedelta(hours=1)
    pending = reserve(demo_client, 2, 2, pending_start)
    assert pending.status_code == 201
    pending_booking = pending.json

    completed_start = future_start - timedelta(days=4)
    completed_end = completed_start + timedelta(minutes=35)
    database.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status)
        VALUES (2, 1, %s, %s, 'completed')
        """,
        (completed_start.replace(tzinfo=None), completed_end.replace(tzinfo=None)),
    )
    completed_id = database.lastrowid

    other = other_resident.post("/api/checkout", json=checkout_body(future_start + timedelta(days=1)))
    assert other.status_code == 201

    result = client.get("/api/resident/history")
    assert result.status_code == 200
    assert result.cache_control.no_store
    actual_paid, actual_pending, actual_completed = result.json["bookings"]
    database.execute("SELECT paid_at FROM payment WHERE payment_id = %s", (receipt["payment_id"],))
    paid_at = database.fetchone()["paid_at"].replace(tzinfo=timezone.utc)
    assert actual_paid == {
        "booking_id": receipt["booking_id"],
        "machine_id": 1,
        "machine_type": "washer",
        "start_at": receipt["start_at"],
        "end_at": receipt["end_at"],
        "status": "booked",
        "checkout_id": paid_request["checkout_id"],
        "payment": {
            "payment_id": receipt["payment_id"],
            "amount": "2.50",
            "cash_amount": "2.50",
            "points_redeemed": 0,
            "status": "paid",
            "paid_at": utc_stamp(paid_at),
        },
    }
    assert actual_pending["payment"] == {
    "payment_id": pending_booking["payment_id"],
    "amount": "2.50",
    "cash_amount": "2.50",
    "points_redeemed": 0,
    "status": "pending",
    "paid_at": None,
    }
    assert actual_completed == {
        "booking_id": completed_id,
        "machine_id": 1,
        "machine_type": "washer",
        "start_at": utc_stamp(completed_start),
        "end_at": utc_stamp(completed_end),
        "status": "completed",
        "checkout_id": None,
        "payment": None,
    }
    other_history = other_resident.get("/api/resident/history")
    assert [booking["booking_id"] for booking in other_history.json["bookings"]] == [
        other.json["bookings"][0]["booking_id"]
    ]


def read_availability(client, machine_id, *starts, dryer_id=None):
    query = [("machine_id", machine_id)]
    query.extend(("start_at", start.isoformat()) for start in starts)
    if dryer_id is not None:
        query.append(("dryer_id", dryer_id))
    return client.get("/api/resident/availability", query_string=query)


def test_resident_availability_keeps_slot_order_and_ignores_cancelled_bookings(
    demo_client, database, future_start,
):
    reservation = reserve(demo_client, 3, 1, future_start)
    assert reservation.status_code == 201
    cycle = timedelta(minutes=35)
    one_second = timedelta(seconds=1)
    offset = timezone(timedelta(hours=-5))
    starts = [
        (future_start + cycle).astimezone(offset),
        future_start - cycle + one_second,
        future_start - cycle,
        future_start + cycle - one_second,
        future_start - timedelta(days=4),
    ]

    client = signed_in_client()
    result = read_availability(client, 1, *starts)
    assert result.status_code == 200
    assert result.cache_control.no_store
    assert result.json == {
        "slots": [
            {"start_at": utc_stamp(start), "available": available}
            for start, available in zip(starts, [True, False, True, False, False])
        ]
    }

    assert cancel(demo_client, 3, reservation.json["booking_id"]).status_code == 200
    after_cancel = read_availability(client, 1, *starts)
    assert after_cancel.status_code == 200
    assert [slot["available"] for slot in after_cancel.json["slots"]] == [True, True, True, True, False]


def test_resident_availability_places_dryer_after_washer_cycle(database, future_start):
    blocked_dryer_start = future_start + timedelta(minutes=65)
    dryer_booking = checkout_body(blocked_dryer_start, machine_id=3, total="2.00")
    booked = signed_in_client(account_id=3).post("/api/checkout", json=dryer_booking)
    assert booked.status_code == 201

    client = signed_in_client()
    washer_only = read_availability(client, 1, future_start)
    assert washer_only.status_code == 200
    assert washer_only.json == {"slots": [{"start_at": utc_stamp(future_start), "available": True}]}

    adjacent_start = blocked_dryer_start - timedelta(minutes=35 + 45)
    with_dryer = read_availability(client, 1, future_start, adjacent_start, dryer_id=3)
    assert with_dryer.status_code == 200
    assert with_dryer.json == {
        "slots": [
            {"start_at": utc_stamp(future_start), "available": False},
            {"start_at": utc_stamp(adjacent_start), "available": True},
        ]
    }


def test_resident_availability_rejects_machines_in_other_buildings(database, future_start):
    result = read_availability(signed_in_client(), 5, future_start)
    assert result.status_code == 403
    assert "error" in result.json
    assert result.cache_control.no_store


def test_resident_can_reserve_the_same_machine_at_another_time(demo_client, database, future_start):
    client = signed_in_client()
    body = checkout_body(future_start)
    first = client.post("/api/checkout", json=body)
    assert first.status_code == 201

    overlap = client.post("/api/checkout", json=checkout_body(future_start + timedelta(minutes=1)))
    assert overlap.status_code == 409
    assert "already booked" in overlap.json["error"]

    next_slot = reserve(demo_client, 2, 1, future_start + timedelta(hours=2))
    assert next_slot.status_code == 201
    assert client.post("/api/checkout", json=checkout_body(future_start + timedelta(hours=3))).json["code"] == "booking_capacity"

    retry = client.post("/api/checkout", json=body)
    assert retry.status_code == 200
    assert retry.json == first.json
    assert_booking_and_payment_counts(database, 2)


def test_availability_is_per_slot_for_all_residents(database, future_start):
    resident = signed_in_client()
    other = signed_in_client(account_id=3)
    first = resident.post("/api/checkout", json=checkout_body(future_start))
    assert first.status_code == 201

    later = future_start + timedelta(hours=2)
    expected = {
        "slots": [
            {"start_at": utc_stamp(future_start), "available": False},
            {"start_at": utc_stamp(later), "available": True},
        ],
    }
    assert read_availability(resident, 1, future_start, later).json == expected
    assert read_availability(other, 1, future_start, later).json == expected
    assert read_availability(other, 2, future_start).json["slots"][0]["available"] is True
    assert other.post("/api/checkout", json=checkout_body(later)).status_code == 201


def test_cancelled_and_ended_bookings_allow_the_same_machine_again(database, future_start):
    past = future_start - timedelta(days=4)
    database.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status)
        VALUES (2, 1, %s, %s, 'booked'), (2, 1, %s, %s, 'cancelled')
        """,
        (past.replace(tzinfo=None), (past + timedelta(minutes=35)).replace(tzinfo=None),
         future_start.replace(tzinfo=None), (future_start + timedelta(minutes=35)).replace(tzinfo=None)),
    )
    client = signed_in_client()
    machine = next(item for item in client.get("/api/machines").json["machines"] if item["machine_id"] == 1)
    assert machine["reservation_count"] == 0
    assert client.post("/api/checkout", json=checkout_body(future_start)).status_code == 201


def test_checkout_can_add_a_dryer_the_resident_booked_at_another_time(database, future_start):
    client = signed_in_client(account_id=3)
    dryer = checkout_body(future_start + timedelta(hours=3), machine_id=3, total="2.00")
    assert client.post("/api/checkout", json=dryer).status_code == 201

    pair = client.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert pair.status_code == 201
    washer, paired_dryer = pair.json["bookings"]
    assert washer["end_at"] == paired_dryer["start_at"]
    assert_booking_and_payment_counts(database, 3)


def test_concurrent_same_resident_can_reserve_one_machine_at_different_times(database, future_start):
    ready = Barrier(2, timeout=5)

    def submit(start):
        client = signed_in_client()
        ready.wait()
        return client.post("/api/checkout", json=checkout_body(start))

    with ThreadPoolExecutor(max_workers=2) as workers:
        responses = list(workers.map(submit, [future_start, future_start + timedelta(hours=2)]))

    assert [response.status_code for response in responses] == [201, 201]
    assert_booking_and_payment_counts(database, 2)


def test_paired_checkout_updates_schedule_and_capacity_for_the_catalog(database, future_start):
    resident = signed_in_client()
    other = signed_in_client(account_id=3)
    before = resident.get("/api/machines")
    assert before.status_code == 200
    assert before.json["remaining_capacity"] == 2

    checkout = resident.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert checkout.status_code == 201
    own = resident.get("/api/machines")
    shared = other.get("/api/machines")
    assert own.json["remaining_capacity"] == 0
    assert shared.json["remaining_capacity"] == 3

    own_machines = {machine["machine_id"]: machine for machine in own.json["machines"]}
    shared_machines = {machine["machine_id"]: machine for machine in shared.json["machines"]}
    for booking in checkout.json["bookings"]:
        machine = own_machines[booking["machine_id"]]
        assert machine["status"] == "available"
        assert machine["reservation_count"] == 1
        assert machine["next_booking_at"] == booking["start_at"]
        assert machine["active_booking_until"] is None
        assert shared_machines[booking["machine_id"]]["next_booking_at"] == booking["start_at"]

    # At the booking limit the times are still shown; booking them is refused.
    full = read_availability(resident, 2, future_start)
    assert full.status_code == 200
    assert full.json["slots"][0]["available"] is True
    refused = resident.post("/api/checkout", json=checkout_body(future_start, machine_id=2))
    assert refused.status_code == 409
    assert refused.json["code"] == "booking_capacity"
    assert read_availability(other, 2, future_start).json["slots"][0]["available"] is True


def test_catalog_shows_in_use_during_an_active_reservation(database, future_start):
    database.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at)
        VALUES (2, 1, UTC_TIMESTAMP() - INTERVAL 2 MINUTE, UTC_TIMESTAMP() + INTERVAL 10 MINUTE),
               (3, 1, %s, %s)
        """,
        (future_start.replace(tzinfo=None), (future_start + timedelta(minutes=35)).replace(tzinfo=None)),
    )
    data = signed_in_client().get("/api/machines").json
    machine = next(item for item in data["machines"] if item["machine_id"] == 1)
    assert data["remaining_capacity"] == 1
    assert machine["status"] == "in_use"
    assert machine["service_status"] == "available"
    assert machine["reservation_count"] == 2
    assert machine["next_booking_at"] == utc_stamp(future_start)
    assert machine["active_booking_until"] < machine["next_booking_at"]


def test_manager_report_uses_paid_noncancelled_cycles_in_the_active_building(database, future_start):
    database.execute(
        """
        INSERT INTO manager (manager_id, building_id, name, email, password_hash)
        VALUES (101, 1, 'Report Manager', 'manager@report.test', 'unused'),
               (102, 2, 'Unassigned Manager', 'unassigned@report.test', 'unused')
        """
    )
    database.execute("INSERT INTO manager_building (manager_id, building_id) VALUES (101, 1), (101, 2)")
    database.execute(
        """
        INSERT INTO tenant (tenant_id, building_id, name, email, password_hash)
        VALUES (4, 2, 'Other Building Resident', 'other@report.test', 'unused')
        """
    )

    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert checkout.status_code == 201

    database.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status)
        VALUES (2, 2, UTC_TIMESTAMP() - INTERVAL 9 DAY, UTC_TIMESTAMP() - INTERVAL 8 DAY, 'completed')
        """
    )
    database.execute(
        "INSERT INTO payment (booking_id, amount, payment_status, paid_at) "
        "VALUES (%s, 8.00, 'paid', UTC_TIMESTAMP() - INTERVAL 8 DAY)",
        (database.lastrowid,),
    )
    database.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status)
        VALUES (2, 2, UTC_TIMESTAMP(), UTC_TIMESTAMP() + INTERVAL 35 MINUTE, 'cancelled')
        """
    )
    database.execute(
        "INSERT INTO payment (booking_id, amount, payment_status, paid_at) VALUES (%s, 9.00, 'paid', UTC_TIMESTAMP())",
        (database.lastrowid,),
    )
    other = signed_in_client(account_id=4).post(
        "/api/checkout", json=checkout_body(future_start, machine_id=5, total="3.00"),
    )
    assert other.status_code == 201

    assert app.test_client().get("/api/manager/reports").status_code == 401
    assert resident.get("/api/manager/reports").status_code == 403
    unassigned = signed_in_client(role="manager", account_id=102).get("/api/manager/reports")
    assert unassigned.status_code == 200
    assert unassigned.json["buildings"] == []
    assert unassigned.json["totals"]["revenue"] == "0.00"

    manager = signed_in_client(role="manager", account_id=101)
    response = manager.get("/api/manager/reports")
    assert response.status_code == 200
    assert "no-store" in response.headers["Cache-Control"]
    report = response.json

    # All of the manager's buildings by default, over the last 7 days.
    assert report["building_id"] is None
    assert report["commission_rate"] == "0.20"
    assert [building["name"] for building in report["buildings"]] == ["Booking Test Building", "Other Test Building"]
    assert report["totals"] == {
        "paid_bookings": 3, "cancelled_bookings": 1, "booked_minutes": 35 + 45 + 30,
        "payments": "7.50", "refunds": "0.00", "revenue": "7.50",
        "tumble_commission": "1.50", "building_share": "6.00",
        "gross_booking_value": "7.50", "points_redeemed": 0, "points_returned": 0,
    }
    first, second = report["buildings"]
    machines = {row["machine_id"]: row for row in first["machines"]}
    assert list(machines) == [1, 2, 3, 4]
    assert [machines[machine_id]["paid_bookings"] for machine_id in machines] == [1, 0, 1, 0]
    assert (machines[1]["revenue"], machines[1]["tumble_commission"], machines[1]["building_share"]) == (
        "2.50", "0.50", "2.00")
    assert (machines[3]["revenue"], machines[3]["tumble_commission"], machines[3]["building_share"]) == (
        "2.00", "0.40", "1.60")
    # A cancelled booking with no refund record is not counted as revenue.
    assert machines[2]["cancelled_bookings"] == 1 and machines[2]["revenue"] == "0.00"
    assert first["totals"]["building_share"] == "3.60"
    assert second["totals"]["revenue"] == "3.00"
    assert [row["machine_id"] for row in second["machines"]] == [5]
    assert len(report["daily"]) == 7
    assert report["daily"][0]["date"] == report["period"]["start_date"]
    assert report["daily"][-1]["date"] == report["period"]["end_date"]
    assert report["daily"][-1]["revenue"] == "7.50"
    assert all(row["revenue"] == "0.00" for row in report["daily"][:-1])

    # A wider date range picks up the older payment.
    start = (datetime.fromisoformat(report["period"]["end_date"]) - timedelta(days=9)).date().isoformat()
    wider = manager.get("/api/manager/reports", query_string={"start_date": start}).json
    assert len(wider["daily"]) == 10
    assert wider["totals"]["revenue"] == "15.50"

    # One building only.
    other_only = manager.get("/api/manager/reports", query_string={"building_id": 2}).json
    assert other_only["building_id"] == 2
    assert [building["building_id"] for building in other_only["buildings"]] == [2]
    assert other_only["totals"]["revenue"] == "3.00"
    assert other_only["totals"]["tumble_commission"] == "0.60"
    assert signed_in_client(role="manager", account_id=102).get(
        "/api/manager/reports", query_string={"building_id": 1}).status_code == 403

    for query in (
        {"building_id": "x"}, {"start_date": "2026-13-01"}, {"end_date": "tomorrow"},
        {"start_date": "2026-12-02", "end_date": "2026-12-01"},
        {"start_date": "2025-01-01", "end_date": "2026-12-01"},
    ):
        assert manager.get("/api/manager/reports", query_string=query).status_code == 400, query

    assert cancel_resident_booking(resident, checkout.json["bookings"][0]["booking_id"]).status_code == 200
    after_cancel = manager.get("/api/manager/reports", query_string={"building_id": 1}).json
    assert after_cancel["totals"]["paid_bookings"] == 0
    assert after_cancel["totals"]["cancelled_bookings"] == 3
    assert after_cancel["totals"]["payments"] == "4.50"
    assert after_cancel["totals"]["refunds"] == "4.50"
    assert after_cancel["totals"]["revenue"] == "0.00"


def test_unlimited_demo_and_catalog_track_openings_for_each_machine(database, future_start, monkeypatch):
    monkeypatch.setitem(app.config, "TUMBLE_UNLIMITED_BOOKINGS", True)
    resident = signed_in_client()
    other = signed_in_client(account_id=3)
    starts = [future_start + timedelta(hours=offset) for offset in range(3)]
    query = [("start_at", utc_stamp(start)) for start in starts]
    query.extend([
        ("start_at", starts[0].astimezone(timezone(timedelta(hours=-5))).isoformat()),
        ("start_at", utc_stamp(future_start - timedelta(days=4))),
    ])

    def openings(client):
        catalog = client.get("/api/machines", query_string=query)
        assert catalog.status_code == 200
        assert catalog.cache_control.no_store
        assert catalog.json["remaining_capacity"] is None
        return {item["machine_id"]: item["open_slot_count"] for item in catalog.json["machines"]}

    assert openings(resident) == {1: 3, 2: 3, 3: 3, 4: 0}
    assert resident.post("/api/checkout", json=checkout_body(starts[0])).status_code == 201
    assert openings(resident) == openings(other) == {1: 2, 2: 3, 3: 3, 4: 0}
    assert other.post("/api/checkout", json=checkout_body(starts[1], machine_id=3, total="2.00")).status_code == 201
    assert openings(resident) == {1: 2, 2: 3, 3: 2, 4: 0}

    for start in starts[1:]:
        assert resident.post("/api/checkout", json=checkout_body(start)).status_code == 201
    assert openings(resident) == openings(other) == {1: 0, 2: 3, 3: 2, 4: 0}
    assert read_availability(resident, 2, starts[1]).json["slots"][0]["available"] is True
    assert_booking_and_payment_counts(database, 4)


def test_catalog_rejects_a_start_without_timezone(database, future_start):
    response = signed_in_client().get(
        "/api/machines", query_string={"start_at": future_start.replace(tzinfo=None).isoformat()},
    )
    assert response.status_code == 400
    assert "start_at" in response.json["error"]


def cancel_resident_booking(client, booking_id, headers=None):
    return client.post(f"/api/resident/bookings/{booking_id}/cancel", json={}, headers=headers)


def test_cancel_resident_booking_requires_signed_in_resident(demo_client):
    anonymous = cancel_resident_booking(demo_client, 1, headers={"X-Tenant-ID": "2"})
    assert anonymous.status_code == 401
    assert anonymous.cache_control.no_store

    manager = cancel_resident_booking(signed_in_client(role="manager", account_id=1), 1)
    assert manager.status_code == 403
    assert manager.cache_control.no_store


def test_resident_cannot_cancel_another_residents_booking(database, future_start):
    owner = signed_in_client()
    checkout = owner.post("/api/checkout", json=checkout_body(future_start))
    assert checkout.status_code == 201
    booking_id = checkout.json["bookings"][0]["booking_id"]

    other = signed_in_client(account_id=3)
    forbidden = cancel_resident_booking(other, booking_id)
    unknown = cancel_resident_booking(other, booking_id + 1)
    assert forbidden.status_code == unknown.status_code == 404
    assert forbidden.json == unknown.json
    booking = owner.get("/api/resident/history").json["bookings"][0]
    assert booking["status"] == "booked"
    assert booking["payment"]["status"] == "paid"


@pytest.mark.parametrize(("machine_id", "total"), [(1, "2.50"), (3, "2.00")], ids=["washer", "dryer"])
def test_resident_cancels_standalone_booking_and_refunds_demo_payment(database, future_start, machine_id, total):
    resident = signed_in_client()
    body = checkout_body(future_start, machine_id=machine_id, total=total)
    paid = resident.post("/api/checkout", json=body)
    assert paid.status_code == 201
    original = resident.get("/api/resident/history").json["bookings"][0]
    other = signed_in_client(account_id=3)
    assert read_availability(other, machine_id, future_start).json["slots"][0]["available"] is False

    result = cancel_resident_booking(resident, original["booking_id"])
    assert result.status_code == 200
    assert result.cache_control.no_store
    expected = {
        **original,
        "status": "cancelled",
        "payment": {**original["payment"], "status": "refunded"},
    }
    assert {k: v for k, v in result.json["bookings"][0].items() if k != "cancellation"} == expected
    assert result.json["bookings"][0]["cancellation"]["refund_percent"] == 100
    assert result.json["bookings"][0]["cancellation"]["refund_amount"] == total
    assert resident.get("/api/resident/history").json == result.json
    assert read_availability(other, machine_id, future_start).json["slots"][0]["available"] is True
    repeated = cancel_resident_booking(resident, original["booking_id"])
    assert repeated.status_code == 200
    assert repeated.json == result.json

    retry = resident.post("/api/checkout", json=body)
    assert retry.status_code == 409
    assert retry.json["code"] == "checkout_cancelled"
    assert_booking_and_payment_counts(database, 1)


@pytest.mark.parametrize("cancel_index", [0, 1], ids=["via-washer", "via-dryer"])
def test_resident_cancels_washer_dryer_pair_and_reopens_its_exact_windows(database, future_start, cancel_index):
    resident = signed_in_client()
    other = signed_in_client(account_id=3)
    body = checkout_body(future_start, dryer_id=3, total="4.50")
    checkout = resident.post("/api/checkout", json=body)
    assert checkout.status_code == 201
    washer, dryer = checkout.json["bookings"]
    dryer_start = datetime.fromisoformat(dryer["start_at"])

    adjacent = other.post("/api/checkout", json=checkout_body(dryer_start))
    assert adjacent.status_code == 201
    assert resident.get("/api/machines").json["remaining_capacity"] == 0

    target = checkout.json["bookings"][cancel_index]["booking_id"]
    result = cancel_resident_booking(resident, target)
    assert result.status_code == 200
    cancelled = {row["booking_id"]: row for row in result.json["bookings"]}
    assert set(cancelled) == {washer["booking_id"], dryer["booking_id"]}
    for original in (washer, dryer):
        row = cancelled[original["booking_id"]]
        assert (row["start_at"], row["end_at"]) == (original["start_at"], original["end_at"])
        assert row["status"] == "cancelled"
        assert row["payment"]["status"] == "refunded"

    washer_slots = read_availability(other, 1, future_start, dryer_start).json["slots"]
    assert [slot["available"] for slot in washer_slots] == [True, False]
    assert read_availability(other, 3, dryer_start).json["slots"][0]["available"] is True
    other_history = other.get("/api/resident/history").json["bookings"]
    assert [row["booking_id"] for row in other_history] == [adjacent.json["bookings"][0]["booking_id"]]
    assert other_history[0]["status"] == "booked"
    assert other_history[0]["payment"]["status"] == "paid"
    assert resident.get("/api/machines").json["remaining_capacity"] == 2
    assert resident.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50")).status_code == 201


def test_resident_cannot_cancel_pair_if_washer_started_before_dryer(database, future_start):
    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert checkout.status_code == 201
    washer, dryer = checkout.json["bookings"]
    database.execute(
        """
        UPDATE booking
        SET start_at = CASE machine_id WHEN 1 THEN UTC_TIMESTAMP() - INTERVAL 1 MINUTE
                                      ELSE UTC_TIMESTAMP() + INTERVAL 34 MINUTE END,
            end_at = CASE machine_id WHEN 1 THEN UTC_TIMESTAMP() + INTERVAL 34 MINUTE
                                    ELSE UTC_TIMESTAMP() + INTERVAL 79 MINUTE END
        WHERE booking_id IN (%s, %s)
        """,
        (washer["booking_id"], dryer["booking_id"]),
    )
    original = resident.get("/api/resident/history").json

    result = cancel_resident_booking(resident, dryer["booking_id"])
    assert result.status_code == 409
    assert resident.get("/api/resident/history").json == original


def test_resident_cancels_one_machine_and_keeps_the_rest_of_the_checkout(database, future_start):
    resident = signed_in_client()
    other = signed_in_client(account_id=3)
    checkout = resident.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert checkout.status_code == 201
    washer, dryer = checkout.json["bookings"]
    dryer_start = datetime.fromisoformat(dryer["start_at"])
    url = f"/api/resident/bookings/{dryer['booking_id']}"

    quote = resident.get(url + "/cancellation-quote", query_string={"scope": "booking"})
    assert quote.status_code == 200
    assert quote.json["paid_total"] == quote.json["refund_total"] == "2.00"
    assert [item["booking_id"] for item in quote.json["bookings"]] == [dryer["booking_id"]]

    # The quote's booking list is the one machine, not the whole checkout.
    stale = resident.post(url + "/cancel", json={
        "scope": "booking", "expected_booking_ids": [washer["booking_id"], dryer["booking_id"]],
    })
    assert stale.status_code == 409
    assert stale.json["code"] == "refund_quote_changed"

    result = resident.post(url + "/cancel", json={
        "scope": "booking", "expected_refund_total": "2.00", "expected_booking_ids": [dryer["booking_id"]],
    })
    assert result.status_code == 200
    [cancelled] = result.json["bookings"]
    assert cancelled["booking_id"] == dryer["booking_id"]
    assert cancelled["status"] == "cancelled"
    assert cancelled["payment"]["status"] == "refunded"
    assert cancelled["cancellation"]["refund_amount"] == "2.00"

    history = {row["booking_id"]: row for row in resident.get("/api/resident/history").json["bookings"]}
    assert history[washer["booking_id"]]["status"] == "booked"
    assert history[washer["booking_id"]]["payment"]["status"] == "paid"
    assert "cancellation" not in history[washer["booking_id"]]
    assert read_availability(other, 3, dryer_start).json["slots"][0]["available"] is True
    assert read_availability(other, 1, future_start).json["slots"][0]["available"] is False

    # "Cancel all" now covers just the machine still booked; the dryer keeps its refund.
    rest_quote = resident.get(f"/api/resident/bookings/{washer['booking_id']}/cancellation-quote")
    assert rest_quote.status_code == 200
    assert [item["booking_id"] for item in rest_quote.json["bookings"]] == [washer["booking_id"]]
    rest = resident.post(f"/api/resident/bookings/{washer['booking_id']}/cancel", json={
        "expected_refund_total": "2.50", "expected_booking_ids": [washer["booking_id"]],
    })
    assert rest.status_code == 200
    assert [row["booking_id"] for row in rest.json["bookings"]] == [washer["booking_id"]]
    assert rest.json["bookings"][0]["cancellation"]["refund_amount"] == "2.50"
    history = {row["booking_id"]: row for row in resident.get("/api/resident/history").json["bookings"]}
    assert history[dryer["booking_id"]]["cancellation"] == cancelled["cancellation"]
    again = resident.post(f"/api/resident/bookings/{washer['booking_id']}/cancel", json={})
    assert again.status_code == 200
    assert {row["booking_id"] for row in again.json["bookings"]} == {washer["booking_id"], dryer["booking_id"]}


def test_one_machine_can_be_cancelled_after_an_earlier_one_started(database, future_start):
    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert checkout.status_code == 201
    washer, dryer = checkout.json["bookings"]
    database.execute(
        """
        UPDATE booking
        SET start_at = CASE machine_id WHEN 1 THEN UTC_TIMESTAMP() - INTERVAL 1 MINUTE
                                      ELSE UTC_TIMESTAMP() + INTERVAL 150 MINUTE END,
            end_at = CASE machine_id WHEN 1 THEN UTC_TIMESTAMP() + INTERVAL 34 MINUTE
                                    ELSE UTC_TIMESTAMP() + INTERVAL 195 MINUTE END
        WHERE booking_id IN (%s, %s)
        """,
        (washer["booking_id"], dryer["booking_id"]),
    )
    url = f"/api/resident/bookings/{dryer['booking_id']}"

    # The whole checkout can't be cancelled once the washer started.
    assert resident.post(url + "/cancel", json={}).status_code == 409
    assert resident.get(url + "/cancellation-quote", query_string={"scope": "booking"}).json["refund_percent"] == 50
    result = resident.post(url + "/cancel", json={"scope": "booking"})
    assert result.status_code == 200
    assert result.json["bookings"][0]["cancellation"]["refund_amount"] == "1.00"
    started = resident.post(f"/api/resident/bookings/{washer['booking_id']}/cancel", json={"scope": "booking"})
    assert started.status_code == 409
    assert started.json["code"] == "booking_started"


def test_cancellation_scope_must_be_known(database, future_start):
    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start))
    booking_id = checkout.json["bookings"][0]["booking_id"]
    url = f"/api/resident/bookings/{booking_id}"
    assert resident.get(url + "/cancellation-quote", query_string={"scope": "all"}).status_code == 400
    assert resident.post(url + "/cancel", json={"scope": ["booking"]}).status_code == 400
    assert resident.get("/api/resident/history").json["bookings"][0]["status"] == "booked"


def test_concurrent_cancellations_of_same_pair_return_one_refunded_reservation(database, future_start):
    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert checkout.status_code == 201
    booking_ids = [booking["booking_id"] for booking in checkout.json["bookings"]]
    ready = Barrier(2, timeout=5)

    def cancel_cycle(booking_id):
        client = signed_in_client()
        ready.wait()
        return cancel_resident_booking(client, booking_id)

    with ThreadPoolExecutor(max_workers=2) as workers:
        first, second = workers.map(cancel_cycle, booking_ids)

    assert first.status_code == second.status_code == 200
    assert first.json == second.json
    assert [row["booking_id"] for row in first.json["bookings"]] == booking_ids
    assert all(row["status"] == "cancelled" and row["payment"]["status"] == "refunded"
               for row in first.json["bookings"])
    assert_booking_and_payment_counts(database, 2)


def test_resident_cannot_cancel_completed_booking(database, future_start):
    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start))
    assert checkout.status_code == 201
    booking_id = checkout.json["bookings"][0]["booking_id"]
    database.execute("UPDATE booking SET status = 'completed' WHERE booking_id = %s", (booking_id,))

    result = cancel_resident_booking(resident, booking_id)
    assert result.status_code == 409
    booking = resident.get("/api/resident/history").json["bookings"][0]
    assert booking["status"] == "completed"
    assert booking["payment"]["status"] == "paid"


def test_resident_cancel_preserves_legacy_pending_and_missing_payments(demo_client, database, future_start):
    reserve_pending = reserve(demo_client, 2, 1, future_start)
    assert reserve_pending.status_code == 201
    pending = reserve_pending.json
    database.execute(
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (2, 2, %s, %s)",
        (future_start.replace(tzinfo=None), (future_start + timedelta(minutes=35)).replace(tzinfo=None)),
    )
    without_payment_id = database.lastrowid

    resident = signed_in_client()
    first = cancel_resident_booking(resident, pending["booking_id"])
    assert first.status_code == 200
    cancelled_pending, = first.json["bookings"]
    assert cancelled_pending["booking_id"] == pending["booking_id"]
    assert cancelled_pending["status"] == "cancelled"
    assert cancelled_pending["payment"] == {
    "payment_id": pending["payment_id"],
    "amount": "2.50",
    "cash_amount": "2.50",
    "points_redeemed": 0,
    "status": "pending",
    "paid_at": None,
    }
    other = next(row for row in resident.get("/api/resident/history").json["bookings"]
                 if row["booking_id"] == without_payment_id)
    assert other["status"] == "booked"

    second = cancel_resident_booking(resident, without_payment_id)
    assert second.status_code == 200
    assert {k: v for k, v in second.json["bookings"][0].items() if k != "cancellation"} == (
        {**other, "status": "cancelled", "payment": None}
    )
    assert second.json["bookings"][0]["cancellation"]["refund_amount"] == "0.00"


def test_resident_cancellation_rolls_back_pair_if_a_refund_update_fails(database, future_start):
    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50"))
    assert checkout.status_code == 201
    booking_id = checkout.json["bookings"][0]["booking_id"]
    original = resident.get("/api/resident/history").json
    database.execute(
        """
        CREATE TRIGGER reject_test_dryer_refund BEFORE UPDATE ON payment FOR EACH ROW
        SET NEW.amount = CASE WHEN NEW.payment_status = 'refunded' AND OLD.amount = 2.00
                              THEN -1.00 ELSE NEW.amount END
        """
    )
    try:
        failed = cancel_resident_booking(resident, booking_id)
        assert failed.status_code == 500
        assert resident.get("/api/resident/history").json == original
        assert resident.get("/api/machines").json["remaining_capacity"] == 0
    finally:
        database.execute("DROP TRIGGER reject_test_dryer_refund")

    assert cancel_resident_booking(resident, booking_id).status_code == 200


# Issue #45: refund policy, persisted refunds and quote validation.
@pytest.mark.parametrize(
    ("minutes", "percentage"),
    [(181, 100), (180, 100), (179, 50), (61, 50),
     (60, 50), (59, 0), (0, 0)],
)
def test_refund_policy_boundaries(minutes, percentage):
    from backend.bookings import refund_percentage

    now = datetime(2026, 12, 7, 12, 0)
    assert refund_percentage(now + timedelta(minutes=minutes), now) == percentage


def test_refund_rounds_half_up_to_cents():
    from decimal import Decimal
    from backend.bookings import calculate_refund

    now = datetime(2026, 12, 7, 12, 0)
    assert calculate_refund(Decimal("2.55"), now + timedelta(hours=2), now) == Decimal("1.28")


@pytest.mark.parametrize(
    ("minutes", "percentage", "refund", "payment_status"),
    [(240, 100, "2.50", "refunded"),
     (120, 50, "1.25", "refunded"),
     (30, 0, "0.00", "paid")],
    ids=["full", "half", "none"],
)
def test_time_based_refund_quote_and_persistence(
    database, future_start, minutes, percentage, refund, payment_status,
):
    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start))
    assert checkout.status_code == 201
    booking_id = checkout.json["bookings"][0]["booking_id"]

    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(minutes=minutes)
    database.execute(
        "UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s",
        (start, start + timedelta(minutes=35), booking_id),
    )

    quote = resident.get(f"/api/resident/bookings/{booking_id}/cancellation-quote")
    assert quote.status_code == 200
    assert quote.json["refund_percent"] == percentage
    assert quote.json["paid_total"] == "2.50"
    assert quote.json["refund_total"] == refund

    cancelled = resident.post(
        f"/api/resident/bookings/{booking_id}/cancel",
        json={"expected_refund_total": quote.json["refund_total"]},
    )
    assert cancelled.status_code == 200
    booking, = cancelled.json["bookings"]
    assert booking["status"] == "cancelled"
    assert booking["payment"]["amount"] == "2.50"
    assert booking["payment"]["status"] == payment_status
    assert booking["cancellation"]["refund_percent"] == percentage
    assert booking["cancellation"]["refund_amount"] == refund
    assert booking["cancellation"]["cancelled_at"].endswith("Z")
    assert resident.get("/api/resident/history").json["bookings"][0] == booking

    database.execute(
        "SELECT refund_percent, refund_amount FROM booking_cancellation WHERE booking_id = %s",
        (booking_id,),
    )
    row = database.fetchone()
    assert row["refund_percent"] == percentage
    assert format(row["refund_amount"], ".2f") == refund

    # A retry returns the original cancellation and does not create a new refund.
    again = resident.post(f"/api/resident/bookings/{booking_id}/cancel", json={})
    assert again.status_code == 200
    assert again.json == cancelled.json
    database.execute("SELECT COUNT(*) AS total FROM booking_cancellation WHERE booking_id = %s", (booking_id,))
    assert database.fetchone()["total"] == 1
    assert read_availability(
        signed_in_client(account_id=3), 1, start.replace(tzinfo=timezone.utc)
    ).json["slots"][0]["available"] is True


def test_stale_refund_quote_does_not_cancel(database, future_start):
    resident = signed_in_client()
    checkout = resident.post("/api/checkout", json=checkout_body(future_start))
    assert checkout.status_code == 201
    booking_id = checkout.json["bookings"][0]["booking_id"]
    url = f"/api/resident/bookings/{booking_id}"

    quote = resident.get(url + "/cancellation-quote")
    assert quote.status_code == 200
    assert quote.json["refund_total"] == "2.50"

    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=2)
    database.execute(
        "UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s",
        (start, start + timedelta(minutes=35), booking_id),
    )
    rejected = resident.post(url + "/cancel", json={"expected_refund_total": "2.50"})
    assert rejected.status_code == 409
    assert rejected.json["code"] == "refund_quote_changed"

    database.execute("SELECT status FROM booking WHERE booking_id = %s", (booking_id,))
    assert database.fetchone()["status"] == "booked"
    database.execute("SELECT COUNT(*) AS total FROM booking_cancellation WHERE booking_id = %s", (booking_id,))
    assert database.fetchone()["total"] == 0
    refreshed = resident.get(url + "/cancellation-quote")
    assert refreshed.json["refund_total"] == "1.25"
    assert resident.post(url + "/cancel", json={"expected_refund_total": "1.25"}).status_code == 200


def test_group_refund_rounds_once_and_persists_the_quoted_split(database):
    resident = signed_in_client()
    start = datetime.now(timezone.utc) + timedelta(hours=2)
    checkout = resident.post("/api/checkout", json=checkout_body(start, dryer_id=3, total="4.50"))
    assert checkout.status_code == 201
    washer, dryer = checkout.json["bookings"]
    database.execute(
        "UPDATE payment SET amount = 2.51 WHERE booking_id IN (%s, %s)",
        (washer["booking_id"], dryer["booking_id"]),
    )

    quote = resident.get(f"/api/resident/bookings/{dryer['booking_id']}/cancellation-quote").json
    assert quote["paid_total"] == "5.02"
    assert quote["refund_percent"] == 50
    assert quote["refund_total"] == "2.51"
    split = {item["booking_id"]: item["refund_amount"] for item in quote["bookings"]}
    assert sorted(split.values()) == ["1.25", "1.26"]
    cancelled = resident.post(
        f"/api/resident/bookings/{washer['booking_id']}/cancel",
        json={"expected_refund_total": quote["refund_total"]},
    )
    assert cancelled.status_code == 200
    database.execute("SELECT booking_id, refund_amount FROM booking_cancellation")
    assert {row["booking_id"]: str(row["refund_amount"]) for row in database.fetchall()} == split


def test_pair_refund_uses_washer_start_and_releases_both_slots(database, future_start):
    resident = signed_in_client()
    checkout = resident.post(
        "/api/checkout", json=checkout_body(future_start, dryer_id=3, total="4.50")
    )
    assert checkout.status_code == 201
    washer, dryer = checkout.json["bookings"]
    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=2)
    database.execute(
        "UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s",
        (start, start + timedelta(minutes=35), washer["booking_id"]),
    )
    database.execute(
        "UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s",
        (start + timedelta(minutes=35), start + timedelta(minutes=80), dryer["booking_id"]),
    )

    quote = resident.get(
        f"/api/resident/bookings/{dryer['booking_id']}/cancellation-quote"
    )
    assert quote.status_code == 200
    assert quote.json["refund_percent"] == 50
    assert quote.json["refund_total"] == "2.25"
    cancelled = resident.post(
        f"/api/resident/bookings/{dryer['booking_id']}/cancel",
        json={"expected_refund_total": "2.25"},
    )
    assert cancelled.status_code == 200
    rows = cancelled.json["bookings"]
    assert len(rows) == 2
    assert [row["cancellation"]["refund_amount"] for row in rows] == ["1.25", "1.00"]
    assert all(row["status"] == "cancelled" for row in rows)
    assert read_availability(
        signed_in_client(account_id=3), 1, start.replace(tzinfo=timezone.utc)
    ).json["slots"][0]["available"] is True
    assert read_availability(
        signed_in_client(account_id=3), 3,
        (start + timedelta(minutes=35)).replace(tzinfo=timezone.utc)
    ).json["slots"][0]["available"] is True


def test_report_retains_partial_and_zero_refund_revenue(database, future_start):
    database.execute(
        """
        INSERT INTO manager (building_id, name, email, password_hash)
        VALUES (1, 'Refund Manager', 'refund@report.test', 'unused')
        """
    )
    manager_id = database.lastrowid
    database.execute(
        "INSERT INTO manager_building (manager_id, building_id) VALUES (%s, 1)",
        (manager_id,),
    )
    resident = signed_in_client()
    manager = signed_in_client(role="manager", account_id=manager_id)
    paid = resident.post("/api/checkout", json=checkout_body(future_start))
    assert paid.status_code == 201
    booking_id = paid.json["bookings"][0]["booking_id"]

    # Cancel 2h before: retain $1.25 of a $2.50 payment.
    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=2)
    database.execute(
        "UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s",
        (start, start + timedelta(minutes=35), booking_id),
    )
    assert resident.post(
        f"/api/resident/bookings/{booking_id}/cancel",
        json={"expected_refund_total": "1.25"},
    ).status_code == 200
    report = manager.get("/api/manager/reports")
    assert report.status_code == 200
    assert report.json["totals"]["paid_bookings"] == 0
    assert report.json["totals"]["payments"] == "2.50"
    assert report.json["totals"]["refunds"] == "1.25"
    assert report.json["totals"]["revenue"] == "1.25"
    assert report.json["totals"]["tumble_commission"] == "0.25"
    assert report.json["totals"]["building_share"] == "1.00"

    # Cancel a different, paid $2.50 booking only 30m before: retain all $2.50.
    later = future_start + timedelta(days=1)
    second = resident.post(
        "/api/checkout", json=checkout_body(later, machine_id=2, total="2.50")
    )
    assert second.status_code == 201
    second_id = second.json["bookings"][0]["booking_id"]
    second_start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(minutes=30)
    database.execute(
        "UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s",
        (second_start, second_start + timedelta(minutes=35), second_id),
    )
    assert resident.post(
        f"/api/resident/bookings/{second_id}/cancel",
        json={"expected_refund_total": "0.00"},
    ).status_code == 200
    updated_report = manager.get("/api/manager/reports")
    assert updated_report.status_code == 200
    assert updated_report.json["totals"]["paid_bookings"] == 0
    assert updated_report.json["totals"]["revenue"] == "3.75"
    assert updated_report.json["totals"]["tumble_commission"] == "0.75"
    assert updated_report.json["totals"]["building_share"] == "3.00"


# Issues #40 and #44: manager machine changes persist and machine status follows bookings.
@pytest.fixture
def machine_manager(database):
    database.execute(
        "INSERT INTO manager (building_id, name, email, password_hash) VALUES (1, 'Machine Manager', %s, 'unused')",
        (f"machines-{uuid4().hex}@manager.test",),
    )
    manager_id = database.lastrowid
    database.execute("INSERT INTO manager_building (manager_id, building_id) VALUES (%s, 1)", (manager_id,))
    database.execute("SELECT machine_id, type, cost, duration_min, status, open_hour, close_hour FROM machine")
    original = database.fetchall()
    try:
        yield signed_in_client(role="manager", account_id=manager_id)
    finally:
        database.execute("DELETE FROM booking")
        database.execute("DELETE FROM machine WHERE machine_id > 5")
        for machine in original:
            database.execute(
                """
                UPDATE machine SET type = %s, cost = %s, duration_min = %s, status = %s,
                                   open_hour = %s, close_hour = %s
                WHERE machine_id = %s
                """,
                (
                    machine["type"], machine["cost"], machine["duration_min"], machine["status"],
                    machine["open_hour"], machine["close_hour"], machine["machine_id"],
                ),
            )
        database.execute("DELETE FROM manager WHERE manager_id = %s", (manager_id,))


def test_machine_changes_require_a_manager(database):
    body = {"type": "washer", "cost": "2.00", "duration_min": 30}
    assert app.test_client().post("/api/manager/machines", json=body).status_code == 401
    assert signed_in_client().post("/api/manager/machines", json=body).status_code == 403
    assert signed_in_client().patch("/api/manager/machines/1", json={"status": "maintenance"}).status_code == 403
    assert signed_in_client().delete("/api/manager/machines/1").status_code == 403


def test_manager_adds_edits_and_removes_a_machine(database, machine_manager):
    added = machine_manager.post(
        "/api/manager/machines", json={"type": "dryer", "cost": "3.25", "duration_min": 50, "status": "available"},
    )
    assert added.status_code == 201
    machine_id = added.json["machine_id"]
    assert added.json == {
        "machine_id": machine_id, "building_id": 1, "type": "dryer",
        "cost": "3.25", "duration_min": 50, "status": "available",
        "open_hour": 7, "close_hour": 22,
    }

    edited = machine_manager.patch(f"/api/manager/machines/{machine_id}", json={"cost": 4, "status": "maintenance"})
    assert edited.status_code == 200
    assert edited.json["cost"] == "4.00"

    listed = {row["machine_id"]: row for row in machine_manager.get("/api/machines").json["machines"]}
    assert listed[machine_id]["status"] == "maintenance"
    assert listed[machine_id]["cost"] == "4.00"
    assert listed[machine_id]["duration_min"] == 50

    removed = machine_manager.delete(f"/api/manager/machines/{machine_id}")
    assert removed.status_code == 200
    assert machine_id not in {row["machine_id"] for row in machine_manager.get("/api/machines").json["machines"]}
    assert machine_manager.delete(f"/api/manager/machines/{machine_id}").status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        {"type": "oven", "cost": "2.00", "duration_min": 30},
        {"type": "washer", "cost": "-1", "duration_min": 30},
        {"type": "washer", "cost": "10000", "duration_min": 30},
        {"type": "washer", "cost": "2.005", "duration_min": 30},
        {"type": "washer", "cost": True, "duration_min": 30},
        {"type": "washer", "cost": "2.00", "duration_min": 0},
        {"type": "washer", "cost": "2.00", "duration_min": 30.5},
        {"type": "washer", "cost": "2.00", "duration_min": 30, "status": "in_use"},
        {"type": "washer", "cost": "2.00", "duration_min": 30, "status": "Unavailable"},
        {"type": "washer", "cost": "2.00", "duration_min": 30, "status": ["available"]},
        {"type": ["washer"], "cost": "2.00", "duration_min": 30},
        [],
    ],
)
def test_unsupported_machine_values_are_rejected_without_database_errors(database, machine_manager, body):
    response = machine_manager.post("/api/manager/machines", json=body)
    assert response.status_code == 400
    assert "error" in response.json
    database.execute("SELECT COUNT(*) AS total FROM machine")
    assert database.fetchone()["total"] == 5


def test_manager_cannot_change_machines_in_other_buildings(database, machine_manager):
    assert machine_manager.patch("/api/manager/machines/5", json={"status": "maintenance"}).status_code == 404
    assert machine_manager.delete("/api/manager/machines/5").status_code == 404
    database.execute("SELECT status FROM machine WHERE machine_id = 5")
    assert database.fetchone()["status"] == "available"


def test_machine_with_history_cannot_be_removed_and_type_is_locked_by_reservations(
    database, machine_manager, future_start,
):
    assert signed_in_client().post("/api/checkout", json=checkout_body(future_start)).status_code == 201
    blocked = machine_manager.delete("/api/manager/machines/1")
    assert blocked.status_code == 409
    assert "Unavailable" in blocked.json["error"]
    assert machine_manager.patch("/api/manager/machines/1", json={"type": "dryer"}).status_code == 409
    assert machine_manager.patch("/api/manager/machines/1", json={"cost": "2.75"}).status_code == 200
    assert_booking_and_payment_counts(database, 1)


@pytest.mark.parametrize("status", ["maintenance", "out_of_order"])
def test_machines_out_of_service_cannot_be_booked(database, machine_manager, future_start, status):
    assert machine_manager.patch("/api/manager/machines/1", json={"status": status}).status_code == 200
    resident = signed_in_client()

    checkout = resident.post("/api/checkout", json=checkout_body(future_start))
    assert checkout.status_code == 409
    assert read_availability(resident, 1, future_start).json["slots"][0]["available"] is False
    catalog = resident.get("/api/machines", query_string={"start_at": utc_stamp(future_start)}).json
    machine = next(row for row in catalog["machines"] if row["machine_id"] == 1)
    assert machine["status"] == status
    assert machine["open_slot_count"] == 0

    assert machine_manager.patch("/api/manager/machines/1", json={"status": "available"}).status_code == 200
    assert resident.post("/api/checkout", json=checkout_body(future_start)).status_code == 201


def test_machine_is_in_use_only_while_a_reservation_covers_now(database, future_start):
    database.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, checked_in_at, cycle_ends_at)
        VALUES (2, 1, UTC_TIMESTAMP() - INTERVAL 5 MINUTE, UTC_TIMESTAMP() + INTERVAL 30 MINUTE,
                UTC_TIMESTAMP() - INTERVAL 4 MINUTE, UTC_TIMESTAMP() + INTERVAL 30 MINUTE)
        """
    )
    booking_id = database.lastrowid
    resident = signed_in_client(account_id=3)

    def status():
        return next(row for row in resident.get("/api/machines").json["machines"] if row["machine_id"] == 1)["status"]

    assert status() == "in_use"
    assert resident.get("/api/machines", query_string={"status": "in_use"}).json["machines"][0]["machine_id"] == 1

    # The cycle finishes: the next request settles the booking and the machine is free again.
    database.execute(
        "UPDATE booking SET end_at = UTC_TIMESTAMP() - INTERVAL 1 SECOND, "
        "cycle_ends_at = UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE booking_id = %s",
        (booking_id,),
    )
    assert status() == "available"
    database.execute("SELECT status FROM booking WHERE booking_id = %s", (booking_id,))
    assert database.fetchone()["status"] == "completed"


def test_catalog_rejects_unknown_status_filter(database):
    response = signed_in_client().get("/api/machines", query_string={"status": "broken"})
    assert response.status_code == 400


def test_manager_edits_building_details(database, machine_manager):
    database.execute("SELECT name, address FROM building WHERE building_id = 1")
    original = database.fetchone()
    try:
        response = machine_manager.put(
            "/api/manager/buildings/1", json={"name": "  Renamed Building ", "address": "1 New Street, Town, NY"},
        )
        assert response.status_code == 200
        assert response.json == {"building_id": 1, "name": "Renamed Building", "address": "1 New Street, Town, NY"}
        listed = machine_manager.get("/api/manager/buildings").json["buildings"]
        assert listed == [{"building_id": 1, "name": "Renamed Building", "address": "1 New Street, Town, NY"}]

        assert machine_manager.put("/api/manager/buildings/1", json={"name": "", "address": "x"}).status_code == 400
        assert machine_manager.put("/api/manager/buildings/2", json={"name": "A", "address": "B"}).status_code == 403
        assert signed_in_client().put("/api/manager/buildings/1", json={"name": "A", "address": "B"}).status_code == 403
    finally:
        database.execute(
            "UPDATE building SET name = %s, address = %s WHERE building_id = 1",
            (original["name"], original["address"]),
        )


def test_report_commission_totals_match_the_daily_breakdown(database):
    # Two 3-cent payments on one day, on different machines: 20% of each rounds to 1 cent (2 cents in all),
    # but 20% of the day's 6 cents rounds to 1 cent. Every figure must add up the per-machine amounts.
    database.execute(
        "INSERT INTO manager (building_id, name, email, password_hash) VALUES (1, 'Rounding Manager', %s, 'unused')",
        (f"rounding-{uuid4().hex}@report.test",),
    )
    manager_id = database.lastrowid
    database.execute("INSERT INTO manager_building (manager_id, building_id) VALUES (%s, 1)", (manager_id,))
    try:
        for machine_id in (1, 2):
            database.execute(
                """
                INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status)
                VALUES (2, %s, UTC_TIMESTAMP() - INTERVAL 2 HOUR, UTC_TIMESTAMP() - INTERVAL 1 HOUR, 'completed')
                """,
                (machine_id,),
            )
            database.execute(
                "INSERT INTO payment (booking_id, amount, payment_status, paid_at) "
                "VALUES (%s, 0.03, 'paid', UTC_TIMESTAMP())",
                (database.lastrowid,),
            )

        report = signed_in_client(role="manager", account_id=manager_id).get("/api/manager/reports").json
        machines = report["buildings"][0]["machines"]

        def total(rows, field):
            return sum(Decimal(row[field]) for row in rows)

        for field in ("tumble_commission", "building_share", "revenue"):
            overall = Decimal(report["totals"][field])
            assert total(report["daily"], field) == overall, field
            assert total(machines, field) == overall, field
            assert Decimal(report["buildings"][0]["totals"][field]) == overall, field
        assert report["totals"]["tumble_commission"] == "0.02"
        assert report["totals"]["building_share"] == "0.04"
        assert report["daily"][-1]["tumble_commission"] == "0.02"
    finally:
        database.execute("DELETE FROM manager WHERE manager_id = %s", (manager_id,))


# PR #73 review: subsidy allocation, half-up points, and cancellation quote freshness.
def seed_reward_balance(database, points):
    """Create a signed wallet entry linked to a historical completed booking."""
    database.execute(
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status) "
        "VALUES (2, 2, UTC_TIMESTAMP() - INTERVAL 3 DAY, "
        "UTC_TIMESTAMP() - INTERVAL 3 DAY + INTERVAL 35 MINUTE, 'completed')"
    )
    funding_booking = database.lastrowid
    database.execute(
        "INSERT INTO tenant_points_ledger (tenant_id, booking_id, event, points_delta, created_at) "
        "VALUES (2, %s, 'earned', %s, UTC_TIMESTAMP())",
        (funding_booking, points),
    )


def test_manager_gross_share_funded_by_tumble_points(database, future_start):
    seed_reward_balance(database, 350)
    database.execute("UPDATE machine SET cost = 3.50 WHERE machine_id = 1")
    database.execute(
        "INSERT INTO manager (building_id, name, email, password_hash) "
        "VALUES (1, 'Points Report Manager', %s, 'unused')",
        (f'points-report-{uuid4().hex}@test.example',),
    )
    manager_id = database.lastrowid
    database.execute(
        "INSERT INTO manager_building (manager_id, building_id) VALUES (%s, 1)",
        (manager_id,),
    )
    resident = signed_in_client()
    manager = signed_in_client(role='manager', account_id=manager_id)
    payload = checkout_body(future_start, total='3.50')
    payload['points_to_redeem'] = 350
    paid = resident.post('/api/checkout', json=payload)
    assert paid.status_code == 201, paid.json
    booking_id = paid.json['bookings'][0]['booking_id']
    database.execute('SELECT dev_revenue FROM payment WHERE booking_id = %s', (booking_id,))
    assert database.fetchone()['dev_revenue'] == Decimal('0.70')

    report = manager.get('/api/manager/reports').json['totals']
    assert (report['payments'], report['revenue'], report['building_share'],
            report['tumble_commission']) == ('0.00', '0.00', '2.80', '-2.80')
    assert (report['gross_booking_value'], report['points_redeemed'], report['points_returned']) == (
        '3.50', 350, 0
    )

    # A 50% cancellation returns 175 points and retains $1.75 of gross value.
    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=2)
    database.execute(
        'UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s',
        (start, start + timedelta(minutes=35), booking_id),
    )
    url = f'/api/resident/bookings/{booking_id}'
    quote = resident.get(url + '/cancellation-quote').json
    assert quote['refund_total'] == '0.00'
    assert quote['points_refund_total'] == 175
    cancelled = resident.post(url + '/cancel', json={
        'expected_refund_total': quote['refund_total'],
        'expected_points_refund_total': quote['points_refund_total'],
    })
    assert cancelled.status_code == 200, cancelled.json
    report = manager.get('/api/manager/reports').json['totals']
    assert (report['revenue'], report['building_share'], report['tumble_commission']) == (
        '0.00', '1.40', '-1.40'
    )
    assert (report['gross_booking_value'], report['points_redeemed'], report['points_returned']) == (
        '3.50', 350, 175
    )
    assert cancelled.json['bookings'][0]['cancellation']['points_returned'] == 175
    # Residents can still see the returned points after revisiting their history.
    history = resident.get('/api/resident/history').json['bookings']
    entry = next(row for row in history if row['booking_id'] == booking_id)
    assert entry['cancellation']['points_returned'] == 175
    assert entry['payment']['points_redeemed'] == 350
    # The module's MySQL fixture is shared between tests.
    database.execute("UPDATE machine SET cost = 2.50 WHERE machine_id = 1")


def test_points_quote_checks_both_components_and_rounds_half_up(database, future_start):
    database.execute("UPDATE machine SET cost = 2.50 WHERE machine_id = 1")
    seed_reward_balance(database, 25)
    resident = signed_in_client()
    body = checkout_body(future_start)
    body['points_to_redeem'] = 25
    created = resident.post('/api/checkout', json=body)
    assert created.status_code == 201, created.json
    booking_id = created.json['bookings'][0]['booking_id']
    url = f'/api/resident/bookings/{booking_id}'
    initial = resident.get(url + '/cancellation-quote').json
    assert initial['points_refund_total'] == 25

    # Move the booking into the 50% window. The refreshed quote must return 13,
    # not the floor-rounded 12 points, with $1.13 cash refund.
    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=2)
    database.execute(
        'UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s',
        (start, start + timedelta(minutes=35), booking_id),
    )
    current = resident.get(url + '/cancellation-quote').json
    assert (current['refund_total'], current['points_refund_total']) == ('1.13', 13)

    # Correct cash but stale points must still be rejected, with no writes.
    rejected = resident.post(url + '/cancel', json={
        'expected_refund_total': current['refund_total'],
        'expected_points_refund_total': initial['points_refund_total'],
    })
    assert rejected.status_code == 409 and rejected.json['code'] == 'refund_quote_changed'
    missing = resident.post(url + '/cancel', json={
        'expected_refund_total': current['refund_total'],
    })
    assert missing.status_code == 400
    database.execute('SELECT status FROM booking WHERE booking_id = %s', (booking_id,))
    assert database.fetchone()['status'] == 'booked'
    database.execute(
        "SELECT COUNT(*) AS count FROM tenant_points_ledger WHERE booking_id = %s AND event = 'returned'",
        (booking_id,),
    )
    assert database.fetchone()['count'] == 0

    confirmed = resident.post(url + '/cancel', json={
        'expected_refund_total': current['refund_total'],
        'expected_points_refund_total': current['points_refund_total'],
    })
    assert confirmed.status_code == 200, confirmed.json
    database.execute(
        "SELECT points_delta FROM tenant_points_ledger WHERE booking_id = %s AND event = 'returned'",
        (booking_id,),
    )
    assert database.fetchone()['points_delta'] == 13
    assert resident.post(url + '/cancel', json={}).status_code == 200
    database.execute(
        "SELECT COUNT(*) AS count FROM tenant_points_ledger WHERE booking_id = %s AND event = 'returned'",
        (booking_id,),
    )
    assert database.fetchone()['count'] == 1
