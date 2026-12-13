"""Booking hours per machine: managers set them, and every booking path respects them."""

from datetime import datetime, time, timedelta, timezone
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from backend.tests.test_bookings import (
    assert_booking_and_payment_counts,
    database,
    machine_manager,
    read_availability,
    signed_in_client,
    test_database,
    utc_stamp,
)

__all__ = ["database", "machine_manager", "test_database"]  # Fixtures shared with test_bookings.

NEW_YORK = ZoneInfo("America/New_York")


def local_time(hour, minute=0, days=2):
    """A wall-clock time in the building's time zone, a few days from now."""
    day = datetime.now(NEW_YORK).date() + timedelta(days=days)
    return datetime.combine(day, time(hour, minute), tzinfo=NEW_YORK)


def set_hours(database, open_hour, close_hour, machine_ids=(1, 2, 3)):
    placeholders = ", ".join(["%s"] * len(machine_ids))
    database.execute(
        f"UPDATE machine SET open_hour = %s, close_hour = %s WHERE machine_id IN ({placeholders})",
        (open_hour, close_hour, *machine_ids),
    )


@pytest.fixture
def hours_reset(database):
    yield
    database.execute("DELETE FROM booking_hold")
    database.execute("UPDATE machine SET open_hour = 0, close_hour = 24")


def hold(client, machine_id, start_at):
    return client.put(
        "/api/resident/cart/" + str(uuid4()),
        json={"items": [{"machine_id": machine_id, "start_at": utc_stamp(start_at)}]},
        headers={"X-Checkout-Resident-ID": "2"},
    )


def test_availability_offers_only_times_whose_cycle_fits_the_hours(database, hours_reset):
    set_hours(database, 9, 17)
    starts = [local_time(8), local_time(9), local_time(16), local_time(16, 30), local_time(17)]
    response = read_availability(signed_in_client(), 1, *starts)  # Washer 1 runs 35 minutes.
    assert response.status_code == 200
    assert [slot["available"] for slot in response.json["slots"]] == [False, True, True, False, False]


def test_a_paired_dryer_must_also_finish_by_its_closing_time(database, hours_reset):
    set_hours(database, 9, 17, machine_ids=(1,))
    set_hours(database, 9, 16, machine_ids=(3,))
    # The washer ends at 3:35 PM and the 45-minute dryer would end at 4:20 PM.
    response = read_availability(signed_in_client(), 1, local_time(15), dryer_id=3)
    assert response.json["slots"][0]["available"] is False
    response = read_availability(signed_in_client(), 1, local_time(14), dryer_id=3)
    assert response.json["slots"][0]["available"] is True


def test_cart_and_checkout_refuse_a_time_outside_the_hours(database, hours_reset):
    set_hours(database, 9, 17)
    resident = signed_in_client()
    early = hold(resident, 1, local_time(8))
    assert early.status_code == 409
    assert early.json["code"] == "slot_unavailable"
    assert "9 AM to 5 PM" in early.json["error"]

    late = resident.post(
        "/api/checkout",
        json={
            "checkout_id": str(uuid4()), "machine_id": 1,
            "start_at": local_time(16, 45).isoformat(), "expected_total": "2.50",
        },
        headers={"X-Checkout-Resident-ID": "2"},
    )
    assert late.status_code == 409
    assert_booking_and_payment_counts(database, 0)

    assert hold(resident, 1, local_time(9)).status_code == 200


def test_open_around_the_clock_allows_a_cycle_past_midnight(database, hours_reset):
    response = read_availability(signed_in_client(), 1, local_time(23, 50))
    assert response.json["slots"][0]["available"] is True


def test_catalog_counts_only_open_hours(database, hours_reset):
    set_hours(database, 9, 12, machine_ids=(1,))
    starts = [local_time(hour) for hour in range(7, 15)]
    response = signed_in_client().get(
        "/api/machines", query_string=[("start_at", utc_stamp(start)) for start in starts],
    )
    counts = {row["machine_id"]: row["open_slot_count"] for row in response.json["machines"]}
    assert counts[1] == 3  # 9, 10 and 11 AM.
    assert counts[2] == len(starts)


def test_new_machines_default_to_7am_to_10pm_and_hours_can_be_edited(database, machine_manager, hours_reset):
    added = machine_manager.post("/api/manager/machines", json={"type": "washer", "cost": "2.00", "duration_min": 30})
    assert (added.json["open_hour"], added.json["close_hour"]) == (7, 22)

    machine_id = added.json["machine_id"]
    edited = machine_manager.patch(f"/api/manager/machines/{machine_id}", json={"open_hour": 6, "close_hour": 23})
    assert edited.status_code == 200
    assert (edited.json["open_hour"], edited.json["close_hour"]) == (6, 23)
    assert edited.json["bookings_outside_hours"] == 0

    listed = {row["machine_id"]: row for row in machine_manager.get("/api/machines").json["machines"]}
    assert (listed[machine_id]["open_hour"], listed[machine_id]["close_hour"]) == (6, 23)


@pytest.mark.parametrize(
    "body",
    [
        {"open_hour": 24},
        {"open_hour": -1},
        {"close_hour": 0},
        {"close_hour": 25},
        {"open_hour": True},
        {"open_hour": "7"},
        {"open_hour": 7.5},
        {"open_hour": 22, "close_hour": 22},
        {"open_hour": 23},  # After the machine's 10 PM closing.
        {"open_hour": 21, "close_hour": 22, "duration_min": 90},
    ],
)
def test_invalid_machine_hours_are_rejected(database, machine_manager, hours_reset, body):
    set_hours(database, 7, 22)
    response = machine_manager.patch("/api/manager/machines/1", json=body)
    assert response.status_code == 400
    database.execute("SELECT open_hour, close_hour, duration_min FROM machine WHERE machine_id = 1")
    assert database.fetchone() == {"open_hour": 7, "close_hour": 22, "duration_min": 35}


def test_manager_sets_hours_for_every_machine_in_the_building(database, machine_manager, hours_reset):
    response = machine_manager.put("/api/manager/buildings/1/machine-hours", json={"open_hour": 8, "close_hour": 20})
    assert response.status_code == 200
    assert response.json == {
        "building_id": 1, "open_hour": 8, "close_hour": 20,
        "machines_updated": 4, "bookings_outside_hours": 0,
    }
    database.execute("SELECT building_id, open_hour, close_hour FROM machine ORDER BY machine_id")
    rows = database.fetchall()
    assert all((row["open_hour"], row["close_hour"]) == (8, 20) for row in rows if row["building_id"] == 1)
    assert all((row["open_hour"], row["close_hour"]) == (0, 24) for row in rows if row["building_id"] == 2)


def test_shorter_hours_keep_existing_bookings_and_report_them(database, machine_manager, hours_reset):
    database.execute(
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (2, 1, %s, %s)",
        (stored_utc(local_time(21)), stored_utc(local_time(21, 35))),
    )
    response = machine_manager.put("/api/manager/buildings/1/machine-hours", json={"open_hour": 7, "close_hour": 20})
    assert response.json["bookings_outside_hours"] == 1
    database.execute("SELECT status FROM booking")
    assert database.fetchone()["status"] == "booked"

    single = machine_manager.patch("/api/manager/machines/1", json={"close_hour": 21})
    assert single.json["bookings_outside_hours"] == 1


def stored_utc(value):
    """MySQL keeps booking times as naive UTC."""
    return value.astimezone(timezone.utc).replace(tzinfo=None)


@pytest.mark.parametrize(
    "body", [{}, {"open_hour": 8}, {"open_hour": 20, "close_hour": 8}, {"open_hour": 21, "close_hour": 22}],
)
def test_invalid_building_hours_change_nothing(database, machine_manager, hours_reset, body):
    # One hour can't fit a 75-minute cycle, so 9-10 PM is refused for the whole building.
    database.execute("UPDATE machine SET duration_min = 75 WHERE machine_id = 3")
    try:
        response = machine_manager.put("/api/manager/buildings/1/machine-hours", json=body)
        assert response.status_code == 400
        database.execute("SELECT COUNT(*) AS changed FROM machine WHERE open_hour <> 0 OR close_hour <> 24")
        assert database.fetchone()["changed"] == 0
    finally:
        database.execute("UPDATE machine SET duration_min = 45 WHERE machine_id = 3")


def test_only_the_building_manager_can_set_hours(database, machine_manager, hours_reset):
    body = {"open_hour": 8, "close_hour": 20}
    assert signed_in_client().put("/api/manager/buildings/1/machine-hours", json=body).status_code == 403
    assert machine_manager.put("/api/manager/buildings/2/machine-hours", json=body).status_code == 403
