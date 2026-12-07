"""Integration tests for the resident Current Bookings API (check-in, forfeit, cycle completion).

Like test_bookings.py these need a disposable MySQL server:
    TUMBLE_TEST_MYSQL_PORT=3307 TUMBLE_TEST_MYSQL_PASSWORD=... pytest backend/tests/test_current_bookings.py

Booking times are set relative to the database clock (UTC_TIMESTAMP()) with margins of at least
30 seconds, so the tests do not depend on the speed of the machine running them.
"""

import os
from pathlib import Path
from uuid import uuid4

import mysql.connector
import pytest

from backend.app import app

MINUTE = 60


@pytest.fixture(scope="module")
def test_database():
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
    database = "tumble_current_bookings_test_" + uuid4().hex
    schema_path = Path(__file__).resolve().parents[2] / "db" / "schema.sql"
    schema_and_seed = schema_path.read_text(encoding="utf-8").split("USE tumble;", 1)[1]
    schema, seed_marker, _ = schema_and_seed.partition("\n-- Sample data")
    assert seed_marker, "Could not separate the table definitions from the demo data"

    fixture_data = """
    INSERT INTO building (building_id, name, address) VALUES (1, 'Test Building', '100 Test Street');
    INSERT INTO tenant (tenant_id, building_id, name, email, password_hash, booking_capacity) VALUES
        (2, 1, 'Test Resident', 'resident@booking.test', 'unused', 3),
        (3, 1, 'Other Resident', 'other@booking.test', 'unused', 3);
    INSERT INTO manager (manager_id, building_id, name, email, password_hash) VALUES
        (1, 1, 'Test Manager', 'manager@booking.test', 'unused');
    INSERT INTO machine (machine_id, building_id, type, cost, duration_min, status) VALUES
        (1, 1, 'washer', 2.50, 35, 'available'),
        (2, 1, 'washer', 2.50, 35, 'available'),
        (3, 1, 'dryer', 2.00, 45, 'available');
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


def resident(tenant_id=2):
    client = app.test_client()
    with client.session_transaction() as session:
        session["user"] = {"role": "tenant", "id": tenant_id}
    return client


def add_booking(database, *, start_in, tenant_id=2, machine_id=1, minutes=35, status="booked",
                paid=True, checked_in_ago=None):
    """Insert a booking whose start is `start_in` seconds from now (negative = already started)."""
    cycle = "NULL"
    checked_in = "NULL"
    if checked_in_ago is not None:
        checked_in = f"UTC_TIMESTAMP() - INTERVAL {checked_in_ago} SECOND"
        cycle = f"UTC_TIMESTAMP() - INTERVAL {checked_in_ago} SECOND + INTERVAL {minutes} MINUTE"
    database.execute(
        f"""
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status, checked_in_at, cycle_ends_at)
        VALUES (%s, %s, UTC_TIMESTAMP() + INTERVAL {start_in} SECOND,
                UTC_TIMESTAMP() + INTERVAL {start_in} SECOND + INTERVAL {minutes} MINUTE, %s, {checked_in}, {cycle})
        """,
        (tenant_id, machine_id, status),
    )
    booking_id = database.lastrowid
    database.execute(
        "INSERT INTO payment (booking_id, amount, payment_status, paid_at) VALUES (%s, 2.50, %s, %s)",
        (booking_id, "paid" if paid else "pending", None if not paid else "2000-01-01 00:00:00"),
    )
    return booking_id


def stored(database, booking_id):
    database.execute("SELECT * FROM booking WHERE booking_id = %s", (booking_id,))
    return database.fetchone()


def listed(client):
    response = client.get("/api/resident/bookings/current")
    assert response.status_code == 200
    return {item["booking_id"]: item for item in response.json["bookings"]}


def check_in(client, booking_id):
    return client.post(f"/api/resident/bookings/{booking_id}/check-in")


# --- access -------------------------------------------------------------------------------------


def test_requires_a_logged_in_resident(database):
    anonymous = app.test_client()
    assert anonymous.get("/api/resident/bookings/current").status_code == 401
    assert anonymous.post("/api/resident/bookings/1/check-in").status_code == 401

    manager = app.test_client()
    with manager.session_transaction() as session:
        session["user"] = {"role": "manager", "id": 1}
    assert manager.get("/api/resident/bookings/current").status_code == 403
    assert manager.post("/api/resident/bookings/1/check-in").status_code == 403


# --- listing ------------------------------------------------------------------------------------


def test_lists_only_this_residents_current_bookings(database):
    soon = add_booking(database, start_in=30 * MINUTE)
    later = add_booking(database, start_in=3 * 60 * MINUTE, machine_id=3, minutes=45)
    add_booking(database, start_in=40 * MINUTE, machine_id=2, status="cancelled")
    add_booking(database, start_in=40 * MINUTE, machine_id=2, tenant_id=3)
    add_booking(database, start_in=-30 * 60 * MINUTE, status="completed")  # finished over a day ago

    response = resident().get("/api/resident/bookings/current")
    assert response.status_code == 200
    assert response.json["check_in_window_minutes"] == 5
    assert response.json["server_time"].endswith("Z")
    assert [item["booking_id"] for item in response.json["bookings"]] == [soon, later]

    first = response.json["bookings"][0]
    assert first["machine_id"] == 1 and first["machine_type"] == "washer"
    assert first["status"] == "booked" and first["payment_status"] == "paid"
    assert first["start_at"].endswith("Z") and first["end_at"].endswith("Z")
    assert first["checked_in_at"] is None and first["cycle_ends_at"] is None
    assert first["can_check_in"] is False


# --- check-in window ----------------------------------------------------------------------------


@pytest.mark.parametrize("start_in", [30, 4 * MINUTE])
def test_cannot_check_in_before_the_start_time(database, start_in):
    booking_id = add_booking(database, start_in=start_in)  # the window opens at the start time
    client = resident()
    assert listed(client)[booking_id]["can_check_in"] is False

    result = check_in(client, booking_id)
    assert result.status_code == 409
    assert "open" in result.json["error"]
    assert stored(database, booking_id)["checked_in_at"] is None


@pytest.mark.parametrize("start_in", [-5, -30, -2 * MINUTE, -4 * MINUTE])
def test_can_check_in_within_five_minutes_after_the_start_time(database, start_in):
    booking_id = add_booking(database, start_in=start_in)
    client = resident()
    assert listed(client)[booking_id]["can_check_in"] is True

    result = check_in(client, booking_id)
    assert result.status_code == 200
    booking = result.json["booking"]
    assert booking["status"] == "booked" and booking["checked_in_at"] is not None
    assert booking["can_check_in"] is False

    # The cycle countdown is the reserved duration (35 minutes) counted from the check-in.
    database.execute(
        "SELECT TIMESTAMPDIFF(SECOND, checked_in_at, cycle_ends_at) AS cycle_seconds, "
        "ABS(TIMESTAMPDIFF(SECOND, checked_in_at, UTC_TIMESTAMP())) AS since_check_in "
        "FROM booking WHERE booking_id = %s",
        (booking_id,),
    )
    row = database.fetchone()
    assert row["cycle_seconds"] == 35 * 60
    assert row["since_check_in"] <= 5


def test_check_in_is_idempotent(database):
    booking_id = add_booking(database, start_in=-MINUTE)
    client = resident()
    first = check_in(client, booking_id)
    again = check_in(client, booking_id)
    assert again.status_code == 200
    assert again.json["booking"]["checked_in_at"] == first.json["booking"]["checked_in_at"]
    assert again.json["booking"]["cycle_ends_at"] == first.json["booking"]["cycle_ends_at"]


def test_cannot_check_in_to_someone_elses_or_a_missing_booking(database):
    booking_id = add_booking(database, start_in=-MINUTE)
    assert check_in(resident(3), booking_id).status_code == 404
    assert check_in(resident(), booking_id + 1000).status_code == 404
    assert stored(database, booking_id)["checked_in_at"] is None


def test_check_in_needs_confirmed_payment(database):
    booking_id = add_booking(database, start_in=-MINUTE, paid=False)
    client = resident()
    assert listed(client)[booking_id]["can_check_in"] is False
    result = check_in(client, booking_id)
    assert result.status_code == 409
    assert "Payment" in result.json["error"]
    assert stored(database, booking_id)["checked_in_at"] is None


# --- forfeit ------------------------------------------------------------------------------------


def test_missing_the_window_forfeits_and_persists(database):
    booking_id = add_booking(database, start_in=-6 * MINUTE)  # window closed about a minute ago
    assert stored(database, booking_id)["status"] == "booked"

    booking = listed(resident())[booking_id]
    assert booking["status"] == "forfeited" and booking["can_check_in"] is False
    assert stored(database, booking_id)["status"] == "forfeited"  # written to the database

    # Still forfeited for a brand new session, and it can no longer be checked in.
    assert listed(resident())[booking_id]["status"] == "forfeited"
    result = check_in(resident(), booking_id)
    assert result.status_code == 409 and "forfeited" in result.json["error"]
    assert stored(database, booking_id)["status"] == "forfeited"
    assert stored(database, booking_id)["checked_in_at"] is None


def test_late_check_in_attempt_forfeits_instead_of_rolling_back(database):
    booking_id = add_booking(database, start_in=-7 * MINUTE)
    result = check_in(resident(), booking_id)
    assert result.status_code == 409
    assert stored(database, booking_id)["status"] == "forfeited"


def test_forfeiting_releases_the_machine(database):
    demo = app.test_client()
    app.config["TUMBLE_BOOKING_DEMO"] = True
    try:
        add_booking(database, start_in=-6 * MINUTE, tenant_id=3, machine_id=2)  # runs until about 29 min from now
        from datetime import datetime, timedelta, timezone

        retry_at = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat(timespec="seconds")
        body = {"machine_id": 2, "start_at": retry_at}
        headers = {"X-Tenant-ID": "2"}

        blocked = demo.post("/api/bookings", json=body, headers=headers)
        assert blocked.status_code == 409 and "already booked" in blocked.json["error"]

        listed(resident(3))  # settles the other resident's overdue booking
        assert demo.post("/api/bookings", json=body, headers=headers).status_code == 201
    finally:
        app.config["TUMBLE_BOOKING_DEMO"] = False


def test_a_checked_in_booking_can_no_longer_be_cancelled(database):
    booking_id = add_booking(database, start_in=-MINUTE)
    client = resident()
    assert check_in(client, booking_id).status_code == 200

    cancel = client.post(f"/api/resident/bookings/{booking_id}/cancel", json={})
    assert cancel.status_code == 409
    assert stored(database, booking_id)["status"] == "booked"
    database.execute("SELECT payment_status FROM payment WHERE booking_id = %s", (booking_id,))
    assert database.fetchone()["payment_status"] == "paid"  # no refund


def test_a_forfeited_booking_cannot_be_cancelled_or_refunded(database):
    booking_id = add_booking(database, start_in=-6 * MINUTE)
    client = resident()
    assert listed(client)[booking_id]["status"] == "forfeited"

    cancel = client.post(f"/api/resident/bookings/{booking_id}/cancel", json={})
    assert cancel.status_code == 409 and cancel.json["code"] == "booking_not_cancellable"
    database.execute("SELECT payment_status FROM payment WHERE booking_id = %s", (booking_id,))
    assert database.fetchone()["payment_status"] == "paid"  # the resident keeps the forfeit


def test_works_with_a_booking_made_through_checkout(database):
    """A real /api/checkout booking is paid, appears in the list, and can be checked in once it starts."""
    from datetime import datetime, timedelta, timezone

    client = resident()
    start_at = (datetime.now(timezone.utc) + timedelta(hours=1)).replace(microsecond=0)
    receipt = client.post("/api/checkout", json={
        "checkout_id": str(uuid4()),
        "machine_id": 1,
        "start_at": start_at.isoformat().replace("+00:00", "Z"),
        "expected_total": "2.50",
    })
    assert receipt.status_code == 201
    booking_id = receipt.json["bookings"][0]["booking_id"]

    booking = listed(client)[booking_id]
    assert booking["payment_status"] == "paid" and booking["can_check_in"] is False
    assert check_in(client, booking_id).status_code == 409  # not started yet

    # Move the booking so it started a minute ago, as if the time had come.
    database.execute(
        "UPDATE booking SET start_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE, "
        "end_at = UTC_TIMESTAMP() + INTERVAL 34 MINUTE WHERE booking_id = %s",
        (booking_id,),
    )
    assert listed(client)[booking_id]["can_check_in"] is True
    assert check_in(client, booking_id).status_code == 200


# --- cycle countdown and completion -------------------------------------------------------------


def test_running_cycle_reports_when_it_ends(database):
    booking_id = add_booking(database, start_in=-2 * MINUTE, checked_in_ago=90)
    booking = listed(resident())[booking_id]
    assert booking["status"] == "booked"
    assert booking["checked_in_at"] is not None
    # 35 minute cycle, checked in 90 seconds ago.
    from datetime import datetime

    server_now = datetime.fromisoformat(booking["checked_in_at"].rstrip("Z")).timestamp()
    remaining = datetime.fromisoformat(booking["cycle_ends_at"].rstrip("Z")).timestamp() - server_now
    assert remaining == 35 * 60


def test_finished_cycle_becomes_completed_and_persists(database):
    booking_id = add_booking(database, start_in=-40 * MINUTE, checked_in_ago=36 * MINUTE)
    booking = listed(resident())[booking_id]
    assert booking["status"] == "completed"
    assert stored(database, booking_id)["status"] == "completed"
    assert listed(resident())[booking_id]["status"] == "completed"  # a fresh session sees the same


def test_checked_in_booking_is_never_forfeited(database):
    booking_id = add_booking(database, start_in=-10 * MINUTE, checked_in_ago=9 * MINUTE)
    assert listed(resident())[booking_id]["status"] == "booked"
    assert stored(database, booking_id)["status"] == "booked"


# --- schema -------------------------------------------------------------------------------------


def test_schema_rejects_inconsistent_check_in_data(database):
    booking_id = add_booking(database, start_in=30 * MINUTE)
    with pytest.raises(mysql.connector.Error):
        database.execute("UPDATE booking SET cycle_ends_at = UTC_TIMESTAMP() WHERE booking_id = %s", (booking_id,))
    with pytest.raises(mysql.connector.Error):
        database.execute("UPDATE booking SET status = 'napping' WHERE booking_id = %s", (booking_id,))
    with pytest.raises(mysql.connector.Error):  # checked in without a cycle end
        database.execute("UPDATE booking SET checked_in_at = UTC_TIMESTAMP() WHERE booking_id = %s", (booking_id,))
