"""Resident notifications (issue #65).

Notifications are generated lazily, the same way bookings settle lazily: whenever a
resident loads their notifications (the bell), the server looks at their bookings and
creates any that have just become due. A UNIQUE index on (tenant_id, kind, booking_id)
keeps each booking event to a single notification, so repeated reads never duplicate.

Kinds:
  booking_soon     a booked reservation starts within STARTING_SOON_LEAD
  checkin_closing  the check-in window is open, not used yet, and about to close
  cycle_done       a checked-in cycle has finished
  machine_cancelled a machine outage or maintenance cancelled a booking
  waitlist_offer   a machine opened up for someone on the waitlist (created by waitlist.py)

create_notification() is the shared primitive. Other modules (e.g. waitlist) import it
to record an alert inside their own transaction.
"""

from datetime import timedelta

from flask import Blueprint, g
from mysql.connector import Error as MySQLError

if __package__:
    from .bookings import (
        CHECK_IN_WINDOW, MYSQL_INT_MAX, BookingError, booking_database_error, booking_error,
        booking_transaction, database_now, require_resident_id, utc_iso,
    )
else:
    from bookings import (
        CHECK_IN_WINDOW, MYSQL_INT_MAX, BookingError, booking_database_error, booking_error,
        booking_transaction, database_now, require_resident_id, utc_iso,
    )

notifications = Blueprint("notifications", __name__, url_prefix="/api/resident/notifications")
notifications.register_error_handler(BookingError, booking_error)
notifications.register_error_handler(MySQLError, booking_database_error)

# How far ahead of each event the resident is told.
STARTING_SOON_LEAD = timedelta(minutes=30)
CHECKIN_CLOSING_LEAD = timedelta(minutes=3)
# Don't create events for bookings that are already long past (e.g. on first ever load).
NOTIFY_LOOKBACK = timedelta(hours=24)

VALID_KINDS = ("booking_soon", "checkin_closing", "cycle_done", "waitlist_offer", "machine_cancelled")


@notifications.after_request
def prevent_response_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@notifications.before_request
def identify_resident():
    g.resident_id = require_resident_id()


def create_notification(cursor, tenant_id, kind, body, *, booking_id=None, offer_id=None, created_at=None):
    """Insert a notification, ignoring a repeat of the same booking event.

    Returns True when a new row was created. Call this inside an open transaction;
    the caller commits. For booking-tied events pass booking_id so the UNIQUE index
    makes it fire once. waitlist_offer passes booking_id=None, so each offer is its
    own notification and the caller is responsible for only calling it once per offer.
    """
    if kind not in VALID_KINDS:
        raise ValueError(f"Unknown notification kind: {kind!r}")
    cursor.execute(
        """
        INSERT INTO notification (tenant_id, kind, booking_id, offer_id, body, created_at)
        VALUES (%s, %s, %s, %s, %s, COALESCE(%s, UTC_TIMESTAMP(6)))
        ON DUPLICATE KEY UPDATE notification_id = notification_id
        """,
        (tenant_id, kind, booking_id, offer_id, body, created_at),
    )
    return cursor.rowcount == 1


def machine_label(machine_type):
    return machine_type if machine_type in ("washer", "dryer") else "machine"


def cancellation_message(machine_type, machine_id, refund, points):
    amounts = []
    if refund:
        amounts.append(f"${refund:.2f}")
    if points:
        amounts.append(f"{points:,} {'point' if points == 1 else 'points'}")
    outcome = " + ".join(amounts) + " refunded" if amounts else "No charge"
    return f"{machine_label(machine_type).title()} {machine_id} offline · {outcome}"


def deliver_cancellations(cursor, tenant_id, lookback):
    # All new outages carry their own message, even when the resident is away
    # for days. Only import older-format notices still covered by the old banner.
    cursor.execute(
        """
        SELECT b.booking_id, b.machine_id, m.type, c.notification_body, c.cancelled_at,
               c.refund_amount, l.points_delta
        FROM booking b
        JOIN booking_cancellation c ON c.booking_id = b.booking_id
        JOIN machine m ON m.machine_id = b.machine_id
        LEFT JOIN tenant_points_ledger l ON l.booking_id = b.booking_id AND l.event = 'returned'
        WHERE b.tenant_id = %s AND b.status = 'cancelled' AND c.reason IS NOT NULL
          AND (c.notification_body IS NOT NULL OR c.cancelled_at > %s)
          AND NOT EXISTS (
              SELECT 1 FROM notification n
              WHERE n.tenant_id = b.tenant_id AND n.kind = 'machine_cancelled' AND n.booking_id = b.booking_id
          )
        """,
        (tenant_id, lookback),
    )
    for row in cursor.fetchall():
        body = row["notification_body"] or cancellation_message(
            row["type"], row["machine_id"], row["refund_amount"], row["points_delta"],
        )
        create_notification(
            cursor, tenant_id, "machine_cancelled", body,
            booking_id=row["booking_id"], created_at=row["cancelled_at"],
        )


def due_notifications(cursor, tenant_id, now):
    """Create any booking notifications that have become due for this resident."""
    lookback = now - NOTIFY_LOOKBACK
    deliver_cancellations(cursor, tenant_id, lookback)
    cursor.execute(
        """
        SELECT b.booking_id, m.type AS machine_type, b.start_at, b.status,
               b.checked_in_at, b.cycle_ends_at
        FROM booking AS b
        JOIN machine AS m ON m.machine_id = b.machine_id
        WHERE b.tenant_id = %s
          AND (
                (b.status = 'booked' AND b.checked_in_at IS NULL AND b.start_at > %s)
             OR (b.status IN ('booked', 'completed') AND b.checked_in_at IS NOT NULL AND b.cycle_ends_at > %s)
          )
        """,
        (tenant_id, lookback, lookback),
    )
    for row in cursor.fetchall():
        label = machine_label(row["machine_type"])
        booking_id = row["booking_id"]
        start_at = row["start_at"]
        checkin_closes_at = start_at + CHECK_IN_WINDOW

        if row["checked_in_at"] is None and row["status"] == "booked":
            # Reminder that the booking is coming up.
            if now < start_at <= now + STARTING_SOON_LEAD:
                create_notification(
                    cursor, tenant_id, "booking_soon",
                    f"Your {label} booking starts soon.", booking_id=booking_id,
                )
            # The check-in window is open and about to close.
            if start_at <= now < checkin_closes_at and checkin_closes_at - now <= CHECKIN_CLOSING_LEAD:
                create_notification(
                    cursor, tenant_id, "checkin_closing",
                    f"Check in to your {label} now — the window is closing.", booking_id=booking_id,
                )

        # The cycle has finished.
        if row["cycle_ends_at"] is not None and row["cycle_ends_at"] <= now:
            create_notification(
                cursor, tenant_id, "cycle_done",
                f"Your {label} cycle is done.", booking_id=booking_id,
            )


def notification_view(row):
    return {
        "notification_id": row["notification_id"],
        "kind": row["kind"],
        "body": row["body"],
        "booking_id": row["booking_id"],
        "created_at": utc_iso(row["created_at"]),
        "read_at": utc_iso(row["read_at"]) if row["read_at"] is not None else None,
    }


@notifications.get("")
def list_notifications():
    tenant_id = g.resident_id
    with booking_transaction() as cursor:
        now = database_now(cursor)
        due_notifications(cursor, tenant_id, now)
        cursor.execute(
            """
            SELECT notification_id, kind, body, booking_id, created_at, read_at
            FROM notification
            WHERE tenant_id = %s
            ORDER BY created_at DESC, notification_id DESC
            LIMIT 50
            """,
            (tenant_id,),
        )
        rows = cursor.fetchall()
        # Count every unread row, not just the 50 most recent ones listed above.
        cursor.execute(
            "SELECT COUNT(*) AS unread FROM notification WHERE tenant_id = %s AND read_at IS NULL",
            (tenant_id,),
        )
        unread = cursor.fetchone()["unread"]
    items = [notification_view(row) for row in rows]
    return {"notifications": items, "unread_count": unread}


@notifications.post("/read")
def mark_all_read():
    tenant_id = g.resident_id
    with booking_transaction() as cursor:
        cursor.execute(
            "UPDATE notification SET read_at = UTC_TIMESTAMP(6) WHERE tenant_id = %s AND read_at IS NULL",
            (tenant_id,),
        )
        updated = cursor.rowcount
    return {"marked_read": updated}


@notifications.post("/<int:notification_id>/read")
def mark_one_read(notification_id):
    if not 1 <= notification_id <= MYSQL_INT_MAX:
        raise BookingError("notification_id must be a positive MySQL INT", 400)
    tenant_id = g.resident_id
    with booking_transaction() as cursor:
        cursor.execute(
            """
            UPDATE notification SET read_at = UTC_TIMESTAMP(6)
            WHERE notification_id = %s AND tenant_id = %s AND read_at IS NULL
            """,
            (notification_id, tenant_id),
        )
        if cursor.rowcount == 0:
            # Either it doesn't exist, isn't theirs, or was already read.
            cursor.execute(
                "SELECT 1 FROM notification WHERE notification_id = %s AND tenant_id = %s",
                (notification_id, tenant_id),
            )
            if cursor.fetchone() is None:
                raise BookingError("Notification not found", 404)
    return {"notification_id": notification_id}
