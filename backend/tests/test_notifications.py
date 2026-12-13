"""Resident bell events and upgrades, using the disposable MySQL test schemas."""

from datetime import datetime, timedelta

import pytest

from backend.migrate_db import migrate_database
from backend.tests.test_bookings import database, machine_manager, signed_in_client, test_database  # noqa: F401
from backend.tests.test_current_bookings import add_booking
from backend.tests.test_db_integration import upgrade_db  # noqa: F401
from backend.tests.test_machine_outages import take_offline


BELL = "/api/resident/notifications"


def alerts(client):
    response = client.get(BELL)
    assert response.status_code == 200, response.json
    return response.json


def test_reminders_use_building_time_and_expire_after_check_in(database, monkeypatch):
    resident = signed_in_client()
    booking = add_booking(database, start_in=1200, machine_id=3)
    start = datetime(2026, 7, 12, 17, 45)  # 1:45 PM in New York
    database.execute(
        "UPDATE booking SET start_at = %s, end_at = %s WHERE booking_id = %s",
        (start, start + timedelta(minutes=45), booking),
    )
    now = start - timedelta(minutes=31)
    monkeypatch.setattr("backend.notifications.database_now", lambda cursor: now)
    assert alerts(resident)["notifications"] == []
    now = start - timedelta(minutes=30)
    soon, = alerts(resident)["notifications"]
    assert soon["kind"] == "booking_soon"
    assert soon["body"] == "Dryer 3 starts at 1:45 PM."
    assert alerts(resident) == {"unread_count": 1, "notifications": [soon]}

    now = start + timedelta(minutes=2)
    closing, = alerts(resident)["notifications"]
    assert closing["kind"] == "checkin_closing"
    assert closing["body"] == "Dryer 3 check-in closes at 1:50 PM."
    assert alerts(resident)["unread_count"] == 1
    database.execute("UPDATE booking SET checked_in_at = %s, cycle_ends_at = end_at WHERE booking_id = %s",
                     (now, booking))
    assert alerts(resident) == {"unread_count": 0, "notifications": []}
    now = start + timedelta(minutes=45)
    done, = alerts(resident)["notifications"]
    assert done["kind"] == "cycle_done"
    assert done["body"] == "Dryer 3 cycle finished."


@pytest.mark.parametrize(("points", "paid", "outcome"), [
    (0, True, "$2.50 refunded."),
    (100, True, "$1.50 + 100 points refunded."),
    (250, True, "250 points refunded."),
    (0, False, "No charge."),
])
def test_outage_replaces_reminder_once_and_only_for_affected_resident(
    database, machine_manager, points, paid, outcome,
):
    resident = signed_in_client()
    other = signed_in_client(account_id=3)
    booking = add_booking(database, start_in=600, paid=paid)
    database.execute("UPDATE payment SET points_redeemed = %s WHERE booking_id = %s", (points, booking))
    assert alerts(resident)["notifications"][0]["kind"] == "booking_soon"
    take_offline(machine_manager, "out_of_order")
    assert take_offline(machine_manager)["cancelled_count"] == 0
    # A resident who was away still gets the event with its original timestamp.
    database.execute("UPDATE booking_cancellation SET cancelled_at = UTC_TIMESTAMP() - INTERVAL 2 DAY")
    alert, = alerts(resident)["notifications"]
    assert (alert["kind"], alert["booking_id"]) == ("machine_cancelled", booking)
    assert alert["body"] == f"Washer 1 is out of order. Booking cancelled · {outcome}"
    history, = resident.get("/api/resident/history").json["bookings"]
    assert alert["created_at"] == history["cancellation"]["cancelled_at"]
    assert alerts(resident) == {"unread_count": 1, "notifications": [alert]}
    assert alerts(other) == {"unread_count": 0, "notifications": []}
    assert other.post(f"{BELL}/{alert['notification_id']}/read").status_code == 404
    resident.post(BELL + "/read")
    assert alerts(resident)["unread_count"] == 0
    assert alerts(resident)["notifications"][0]["read_at"] is not None


def test_interrupted_cycle_does_not_generate_cycle_done(database, machine_manager):
    booking = add_booking(database, start_in=-600, checked_in_ago=550)
    take_offline(machine_manager)
    database.execute(
        """UPDATE booking SET cycle_ends_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE
           WHERE booking_id = %s""", (booking,),
    )
    alert, = alerts(signed_in_client())["notifications"]
    assert alert["kind"] == "machine_cancelled"


def test_old_banner_is_imported_only_for_recent_machine_cancellations(database):
    for reason, age in [("maintenance", 1), ("out_of_order", 25), (None, 2)]:
        booking = add_booking(database, start_in=age * 3600, status="cancelled")
        database.execute(
            """INSERT INTO booking_cancellation (booking_id, cancelled_at, reason, refund_percent, refund_amount)
               VALUES (%s, UTC_TIMESTAMP() - INTERVAL %s HOUR, %s, 100, 2.50)""",
            (booking, age, reason),
        )
    client = signed_in_client()
    alert, = alerts(client)["notifications"]
    assert alert["body"] == "Washer 1 cancelled · $2.50 refunded."
    assert alerts(client)["unread_count"] == 1


def test_upgrade_copies_recent_legacy_alert_without_refunding_again(database):
    booking = add_booking(database, start_in=3600, status="cancelled")
    database.execute(
        """INSERT INTO booking_cancellation (booking_id, cancelled_at, reason, refund_percent, refund_amount)
           VALUES (%s, UTC_TIMESTAMP() - INTERVAL 25 HOUR, 'maintenance', 100, 2.50)""", (booking,),
    )
    for _ in range(2):
        migrate_database()
        alert, = alerts(signed_in_client())["notifications"]
        assert alert["body"] == "Washer 1 cancelled · $2.50 refunded."
    database.execute("SELECT COUNT(*) AS n FROM booking_cancellation WHERE booking_id=%s", (booking,))
    assert database.fetchone()["n"] == 1


def test_bell_picks_up_and_retires_waitlist_offer(database, machine_manager):
    database.execute("UPDATE machine SET open_hour = 8, close_hour = 9 WHERE machine_id = 1")
    database.execute(
        """INSERT INTO waitlist_entry (tenant_id, building_id, machine_id, machine_type, requested_date, joined_at)
           VALUES (2, 1, 1, 'washer', UTC_DATE() + INTERVAL 2 DAY, UTC_TIMESTAMP(6))"""
    )
    entry = database.lastrowid
    try:
        client = signed_in_client()
        offer, = alerts(client)["notifications"]
        assert offer["kind"] == "waitlist_offer" and offer["offer_id"]
        assert alerts(client)["unread_count"] == 1
        result = client.post(f"/api/resident/waitlist/{entry}/skip", json={"offer_id": offer["offer_id"]})
        assert result.status_code == 200, result.json
        assert alerts(client) == {"unread_count": 0, "notifications": []}
    finally:
        database.execute("DELETE FROM booking_hold")
        database.execute("DELETE FROM waitlist_entry")
        database.execute("DELETE FROM notification")


def test_upgrade_preserves_notifications_and_read_receipts(upgrade_db):
    upgrade_db.execute("ALTER TABLE booking_cancellation DROP COLUMN notification_body")
    upgrade_db.execute(
        """ALTER TABLE notification DROP COLUMN offer_id, DROP CHECK chk_notification_kind,
           ADD CONSTRAINT chk_notification_kind CHECK (kind IN
               ('booking_soon', 'checkin_closing', 'cycle_done', 'waitlist_offer'))"""
    )
    upgrade_db.execute(
        """INSERT INTO notification (tenant_id, kind, body, created_at, read_at)
           VALUES (1, 'waitlist_offer', 'Old message', UTC_TIMESTAMP(), UTC_TIMESTAMP())"""
    )
    assert migrate_database() == [
        "migrate_cancellation_notices.sql", "migrate_notification_events.sql", "migrate_building_announcements.sql",
        "migrate_problem_resolved_notices.sql",
    ]
    assert migrate_database() == []
    upgrade_db.execute("SELECT body, read_at IS NOT NULL, offer_id FROM notification WHERE tenant_id = 1")
    assert upgrade_db.fetchall() == [("Old message", 1, None)]


def test_upgrade_creates_an_announcement_ready_inbox_when_absent(upgrade_db):
    upgrade_db.execute("DROP TABLE notification")
    assert migrate_database() == [
        "migrate_notifications.sql", "migrate_building_announcements.sql", "migrate_problem_resolved_notices.sql",
    ]
    assert migrate_database() == []


def test_upgrade_supports_full_announcements_and_keeps_existing_alerts(upgrade_db):
    upgrade_db.execute(
        """ALTER TABLE notification MODIFY COLUMN body VARCHAR(255) NOT NULL,
           DROP CHECK chk_notification_kind, ADD CONSTRAINT chk_notification_kind CHECK (kind IN
               ('booking_soon', 'checkin_closing', 'cycle_done', 'waitlist_offer', 'machine_cancelled'))"""
    )
    upgrade_db.execute(
        """INSERT INTO notification (tenant_id, kind, body, created_at, read_at)
           VALUES (1, 'machine_cancelled', 'Refunded', UTC_TIMESTAMP(), UTC_TIMESTAMP())"""
    )
    assert migrate_database() == ["migrate_building_announcements.sql", "migrate_problem_resolved_notices.sql"]
    assert migrate_database() == []
    upgrade_db.execute(
        """INSERT INTO notification (tenant_id, kind, body, created_at)
           VALUES (1, 'building_announcement', %s, UTC_TIMESTAMP())""", ("a" * 500,),
    )
    upgrade_db.execute("SELECT body, read_at IS NULL FROM notification WHERE tenant_id = 1 ORDER BY notification_id")
    assert upgrade_db.fetchall() == [("Refunded", 0), ("a" * 500, 1)]
