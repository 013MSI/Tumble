"""Waitlist joining/claiming and notification counts, using the disposable booking test schema."""

from datetime import datetime, timedelta, timezone

import pytest

from backend.app import app
from backend.tests.test_bookings import database, signed_in_client, test_database  # noqa: F401


@pytest.fixture(autouse=True)
def waitlist_state(database, monkeypatch):
    monkeypatch.setitem(app.config, "TUMBLE_UNLIMITED_BOOKINGS", False)
    yield
    database.execute("DELETE FROM waitlist_entry")
    database.execute("DELETE FROM notification")
    database.execute("UPDATE machine SET status = 'available' WHERE machine_id IN (1, 2)")


def utc_now():
    return datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)


def join(client, machine_type="washer"):
    return client.post("/api/resident/waitlist", json={"machine_type": machine_type})


def test_join_is_refused_while_a_machine_of_that_type_has_open_times(database):
    refused = join(signed_in_client())
    assert refused.status_code == 409
    assert refused.json["code"] == "machines_available"
    database.execute("SELECT COUNT(*) AS n FROM waitlist_entry")
    assert database.fetchone()["n"] == 0


def test_join_is_allowed_once_no_washer_can_be_booked(database):
    database.execute("UPDATE machine SET status = 'maintenance' WHERE machine_id IN (1, 2)")
    joined = join(signed_in_client())
    assert joined.status_code == 201, joined.json
    assert [entry["machine_type"] for entry in joined.json["entries"]] == ["washer"]


def offer_washer(database, tenant_id=2):
    start = utc_now().replace(minute=0, second=0) + timedelta(days=2)
    database.execute(
        """
        INSERT INTO waitlist_entry (tenant_id, building_id, machine_type, status, joined_at,
                                    offered_machine_id, offered_start_at, offered_end_at, offer_expires_at)
        VALUES (%s, 1, 'washer', 'offered', UTC_TIMESTAMP(6), 1, %s, %s,
                UTC_TIMESTAMP(6) + INTERVAL 10 MINUTE)
        """,
        (tenant_id, start, start + timedelta(minutes=35)),
    )
    return database.lastrowid, start


def test_claim_counts_toward_the_booking_limit(database):
    waitlist_id, start = offer_washer(database)
    # Tenant 2 may hold two bookings; fill both on another machine.
    later = start + timedelta(hours=3)
    for offset in (0, 1):
        database.execute(
            "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (2, 2, %s, %s)",
            (later + timedelta(hours=offset), later + timedelta(hours=offset, minutes=35)),
        )
    resident = signed_in_client()

    refused = resident.post(f"/api/resident/waitlist/{waitlist_id}/claim")
    assert refused.status_code == 409
    assert refused.json["code"] == "booking_capacity"
    database.execute("SELECT COUNT(*) AS n FROM booking WHERE machine_id = 1")
    assert database.fetchone()["n"] == 0

    database.execute("DELETE FROM booking WHERE machine_id = 2 AND start_at = %s", (later,))
    claimed = resident.post(f"/api/resident/waitlist/{waitlist_id}/claim")
    assert claimed.status_code == 201, claimed.json
    assert claimed.json["booking"]["machine_id"] == 1


def test_unread_count_includes_notifications_beyond_the_listed_fifty(database):
    for _ in range(60):
        database.execute(
            "INSERT INTO notification (tenant_id, kind, body, created_at) "
            "VALUES (2, 'waitlist_offer', 'A washer opened up.', UTC_TIMESTAMP(6))"
        )
    result = signed_in_client().get("/api/resident/notifications").json
    assert len(result["notifications"]) == 50
    assert result["unread_count"] == 60
