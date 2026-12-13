"""Integration tests for the resident Current Bookings API (check-in, forfeit, cycle completion).

Like test_bookings.py these need a disposable MySQL server:
    TUMBLE_TEST_MYSQL_PORT=3307 TUMBLE_TEST_MYSQL_PASSWORD=... pytest backend/tests/test_current_bookings.py

Booking times are set relative to the database clock (UTC_TIMESTAMP()) with margins of at least
30 seconds, so the tests do not depend on the speed of the machine running them.
"""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Barrier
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


def checkout(client, machine_id, start_at):
    return client.post("/api/checkout", json={
        "checkout_id": str(uuid4()),
        "machine_id": machine_id,
        "start_at": start_at.isoformat(timespec="seconds"),
        "expected_total": "2.50",
    })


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

    assert booking["start_at"] < booking["checked_in_at"] < booking["end_at"]
    assert booking["cycle_ends_at"] == booking["end_at"]
    row = stored(database, booking_id)
    assert row["cycle_ends_at"] == row["end_at"]


def test_late_check_in_preserves_an_already_reserved_adjacent_slot(database):
    booking_id = add_booking(database, start_in=-2 * MINUTE)
    reserved_end = stored(database, booking_id)["end_at"].replace(tzinfo=timezone.utc)
    next_booking = checkout(resident(3), 1, reserved_end)
    assert next_booking.status_code == 201

    result = check_in(resident(), booking_id)
    assert result.status_code == 200
    assert result.json["booking"]["cycle_ends_at"] == next_booking.json["bookings"][0]["start_at"]
    assert stored(database, booking_id)["end_at"] == reserved_end.replace(tzinfo=None)


def test_check_in_cannot_start_after_a_short_reservation_has_ended(database):
    booking_id = add_booking(database, start_in=-2 * MINUTE, minutes=1)
    client = resident()
    booking = listed(client)[booking_id]
    assert booking["check_in_closes_at"] == booking["end_at"]
    assert booking["status"] == "forfeited"
    assert booking["can_check_in"] is False
    assert check_in(client, booking_id).status_code == 409
    assert stored(database, booking_id)["checked_in_at"] is None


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


def test_demo_booking_releases_a_no_show_after_the_window(database, monkeypatch):
    demo = app.test_client()
    monkeypatch.setitem(app.config, "TUMBLE_BOOKING_DEMO", True)
    booking_id = add_booking(database, start_in=-2 * MINUTE, tenant_id=3, machine_id=2)
    retry_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    body = {"machine_id": 2, "start_at": retry_at.isoformat(timespec="seconds")}
    headers = {"X-Tenant-ID": "2"}

    blocked = demo.post("/api/bookings", json=body, headers=headers)
    assert blocked.status_code == 409
    assert "already booked" in blocked.json["error"]
    assert stored(database, booking_id)["status"] == "booked"

    database.execute(
        "UPDATE booking SET start_at = UTC_TIMESTAMP() - INTERVAL 6 MINUTE WHERE booking_id = %s",
        (booking_id,),
    )
    assert demo.post("/api/bookings", json=body, headers=headers).status_code == 201
    assert stored(database, booking_id)["status"] == "forfeited"


@pytest.mark.parametrize("path", ["/api/resident/availability", "/api/machines"])
def test_other_resident_can_see_a_no_show_slot_open(database, path):
    booking_id = add_booking(database, start_in=-6 * MINUTE, tenant_id=3, machine_id=2)
    retry_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    other = resident()

    response = other.get(path, query_string={
        "machine_id": 2, "start_at": retry_at.isoformat(timespec="seconds"),
    })
    assert response.status_code == 200
    if path == "/api/resident/availability":
        assert response.json["slots"][0]["available"] is True
    else:
        machine = next(item for item in response.json["machines"] if item["machine_id"] == 2)
        assert machine["open_slot_count"] == 1
        assert machine["active_booking_until"] is None
    assert stored(database, booking_id)["status"] == "forfeited"


def test_checkout_releases_a_no_show_without_a_prior_read(database):
    booking_id = add_booking(database, start_in=-6 * MINUTE, tenant_id=3, machine_id=2)
    retry_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    ready = Barrier(2, timeout=5)

    def try_checkout(tenant_id):
        client = resident(tenant_id)
        ready.wait()
        return checkout(client, 2, retry_at)

    with ThreadPoolExecutor(max_workers=2) as workers:
        responses = list(workers.map(try_checkout, (2, 3)))

    assert sorted(response.status_code for response in responses) == [201, 409]
    assert stored(database, booking_id)["status"] == "forfeited"
    history = resident(3).get("/api/resident/history").json["bookings"]
    forfeited = next(item for item in history if item["booking_id"] == booking_id)
    assert forfeited["status"] == "forfeited"
    assert forfeited["payment"]["status"] == "paid"


def test_checkout_keeps_an_active_check_in_reserved_after_the_window(database):
    booking_id = add_booking(database, start_in=-7 * MINUTE, tenant_id=3, checked_in_ago=5 * MINUTE)
    retry_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    result = checkout(resident(), 1, retry_at)
    assert result.status_code == 409
    assert "already booked" in result.json["error"]
    assert stored(database, booking_id)["status"] == "booked"


def test_no_shows_restore_booking_capacity(database):
    missed = [add_booking(database, start_in=-6 * MINUTE, machine_id=machine) for machine in (1, 2, 3)]
    own_catalog = resident().get("/api/machines")
    assert own_catalog.status_code == 200
    assert own_catalog.json["remaining_capacity"] == 3
    assert all(stored(database, booking_id)["status"] == "forfeited" for booking_id in missed)


def test_history_settles_no_shows_and_cycles_at_the_reserved_end(database):
    missed = add_booking(database, start_in=-6 * MINUTE)
    # The old timer still has two minutes left even though the reservation has ended.
    finished = add_booking(database, start_in=-36 * MINUTE, machine_id=2, checked_in_ago=33 * MINUTE)
    response = resident().get("/api/resident/history")
    assert response.status_code == 200
    assert {item["booking_id"]: item["status"] for item in response.json["bookings"]} == {
        missed: "forfeited", finished: "completed",
    }
    assert stored(database, missed)["status"] == "forfeited"
    assert stored(database, finished)["status"] == "completed"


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
    client = resident()
    start_at = (datetime.now(timezone.utc) + timedelta(hours=1)).replace(microsecond=0)
    receipt = checkout(client, 1, start_at)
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


def test_existing_running_cycle_cannot_display_time_past_its_reservation(database):
    booking_id = add_booking(database, start_in=-2 * MINUTE, checked_in_ago=90)
    booking = listed(resident())[booking_id]
    assert booking["status"] == "booked"
    assert booking["checked_in_at"] is not None
    assert booking["cycle_ends_at"] == booking["end_at"]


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


def test_points_wallet_awards_only_completed_paid_bookings(database):
    """Points are recorded once, not at checkout or on a forfeit/cancellation."""
    owner = resident()
    completed = add_booking(database, start_in=-7200, status='completed')
    forfeited = add_booking(database, start_in=-7200, machine_id=2, status='forfeited')
    pending = add_booking(database, start_in=-7200, machine_id=3, status='completed', paid=False)
    initial = owner.get('/api/resident/points')
    assert initial.status_code == 200
    assert initial.json['balance'] == 25
    assert initial.json['discount_value'] == '0.25'
    assert initial.json['activity'][0]['booking_id'] == completed
    assert owner.get('/api/resident/points').json['balance'] == 25
    database.execute("SELECT COUNT(*) AS n FROM tenant_points_ledger WHERE event = 'earned'")
    assert database.fetchone()['n'] == 1
    assert owner.get('/api/resident/bookings/current').status_code == 200
    assert owner.get('/api/resident/points').json['balance'] == 25
    assert forfeited != completed and pending != completed


def test_points_wallet_excludes_points_assisted_payments(database):
    owner = resident()
    booking_id = add_booking(database, start_in=-7200, status='completed')
    database.execute('UPDATE payment SET points_redeemed = 50 WHERE booking_id = %s', (booking_id,))
    assert owner.get('/api/resident/points').json['balance'] == 0


def test_points_wallet_has_resident_only_access(database):
    assert app.test_client().get('/api/resident/points').status_code == 401
    owner = resident()
    other = resident(tenant_id=3)
    add_booking(database, start_in=-7200, status='completed')
    assert owner.get('/api/resident/points').json['balance'] == 25
    assert other.get('/api/resident/points').json['balance'] == 0
