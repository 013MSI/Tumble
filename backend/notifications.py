"""Resident notifications (issue #65).

Booking notifications are generated lazily, the same way bookings settle lazily: whenever a
resident loads their notifications (the bell), the server looks at their bookings and
creates any that have just become due. A UNIQUE index on (tenant_id, kind, booking_id)
keeps each booking event to a single notification, so repeated reads never duplicate.

Kinds:
  booking_soon     a booked reservation starts within STARTING_SOON_LEAD
  checkin_closing  the check-in window is open, not used yet, and about to close
  cycle_done       a checked-in cycle has finished
  machine_cancelled a machine outage or maintenance cancelled a booking
  waitlist_offer   a machine opened up for someone on the waitlist (created by waitlist.py)
  building_announcement  a manager posted a message to the building's current residents
  problem_resolved  a manager resolved a problem this resident reported (created by problems.py)

create_notification() is the shared primitive. Other modules (e.g. waitlist) import it
to record an alert inside their own transaction.
"""

from datetime import timedelta, timezone

from flask import Blueprint, g
from mysql.connector import Error as MySQLError

if __package__:
    from .bookings import (
        BUILDING_TIMEZONE, CHECK_IN_WINDOW, MYSQL_INT_MAX, BookingError, booking_database_error, booking_error,
        booking_transaction, database_now, get_booking_tenant, require_resident_id, utc_iso,
    )
else:
    from bookings import (
        BUILDING_TIMEZONE, CHECK_IN_WINDOW, MYSQL_INT_MAX, BookingError, booking_database_error, booking_error,
        booking_transaction, database_now, get_booking_tenant, require_resident_id, utc_iso,
    )

notifications = Blueprint("notifications", __name__, url_prefix="/api/resident/notifications")
notifications.register_error_handler(BookingError, booking_error)
notifications.register_error_handler(MySQLError, booking_database_error)

# How far ahead of each event the resident is told.
STARTING_SOON_LEAD = timedelta(minutes=30)
CHECKIN_CLOSING_LEAD = timedelta(minutes=3)
# Don't create events for bookings that are already long past (e.g. on first ever load).
NOTIFY_LOOKBACK = timedelta(hours=24)

VALID_KINDS = (
    "booking_soon", "checkin_closing", "cycle_done", "waitlist_offer", "machine_cancelled", "building_announcement",
    "problem_resolved",
)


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


def notify_building_residents(cursor, building_id, message, created_at):
    """Deliver one bell alert per current resident in the announcement's transaction."""
    cursor.execute(
        """
        INSERT INTO notification (tenant_id, kind, body, created_at)
        SELECT tenant_id, 'building_announcement', %s, %s FROM tenant WHERE building_id = %s
        """,
        (message, created_at, building_id),
    )
    return cursor.rowcount


def machine_label(machine_type):
    return machine_type if machine_type in ("washer", "dryer") else "machine"


def cancellation_message(machine_type, machine_id, refund, points, reason):
    amounts = []
    if refund:
        amounts.append(f"${refund:.2f}")
    if points:
        amounts.append(f"{points:,} {'point' if points == 1 else 'points'}")
    outcome = " + ".join(amounts) + " refunded" if amounts else "No charge"
    event = "cancelled" if reason == "maintenance" else "is out of order. Booking cancelled"
    return f"{machine_label(machine_type).title()} {machine_id} {event} · {outcome}."


def building_time(timestamp):
    local = timestamp.replace(tzinfo=timezone.utc).astimezone(BUILDING_TIMEZONE)
    return local.strftime("%I:%M %p").lstrip("0")


def deliver_cancellations(cursor, tenant_id, lookback):
    # All new outages carry their own message, even when the resident is away
    # for days. Only import older-format notices still covered by the old banner.
    cursor.execute(
        """
        SELECT b.booking_id, b.machine_id, m.type, c.notification_body, c.cancelled_at, c.reason,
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
            row["type"], row["machine_id"], row["refund_amount"], row["points_delta"], row["reason"],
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
        SELECT b.booking_id, b.machine_id, m.type AS machine_type, b.start_at, b.end_at, b.status,
               b.checked_in_at, b.cycle_ends_at
        FROM booking AS b
        JOIN machine AS m ON m.machine_id = b.machine_id
        WHERE b.tenant_id = %s
          AND (
                (b.status = 'booked' AND b.checked_in_at IS NULL AND b.start_at > %s AND b.start_at <= %s)
             OR (b.status IN ('booked', 'completed') AND b.checked_in_at IS NOT NULL
                 AND b.cycle_ends_at > %s AND b.cycle_ends_at <= %s)
          )
        """,
        (tenant_id, now - CHECK_IN_WINDOW, now + STARTING_SOON_LEAD, lookback, now),
    )
    for row in cursor.fetchall():
        label = f"{machine_label(row['machine_type']).title()} {row['machine_id']}"
        booking_id = row["booking_id"]
        start_at = row["start_at"]
        checkin_closes_at = min(start_at + CHECK_IN_WINDOW, row["end_at"])

        if row["checked_in_at"] is None and row["status"] == "booked":
            # Reminder that the booking is coming up.
            if now < start_at <= now + STARTING_SOON_LEAD:
                create_notification(
                    cursor, tenant_id, "booking_soon",
                    f"{label} starts at {building_time(start_at)}.", booking_id=booking_id,
                )
            # The check-in window is open and about to close.
            if start_at <= now < checkin_closes_at and checkin_closes_at - now <= CHECKIN_CLOSING_LEAD:
                create_notification(
                    cursor, tenant_id, "checkin_closing",
                    f"{label} check-in closes at {building_time(checkin_closes_at)}.", booking_id=booking_id,
                )

        # The cycle has finished.
        if row["cycle_ends_at"] is not None and row["cycle_ends_at"] <= now:
            create_notification(
                cursor, tenant_id, "cycle_done",
                f"{label} cycle finished.", booking_id=booking_id,
            )


def notification_view(row):
    return {
        "notification_id": row["notification_id"],
        "kind": row["kind"],
        "body": row["body"],
        "booking_id": row["booking_id"],
        "offer_id": row["offer_id"],
        "created_at": utc_iso(row["created_at"]),
        "read_at": utc_iso(row["read_at"]) if row["read_at"] is not None else None,
    }


@notifications.get("")
def list_notifications():
    # Waitlist creates alerts with create_notification from this module.
    if __package__:
        from .waitlist import refresh_waitlist
    else:
        from waitlist import refresh_waitlist

    tenant_id = g.resident_id
    with booking_transaction() as cursor:
        # Registering an alert needs the tenant FK. Lock before the waitlist
        # takes any machine locks, just like checkout and check-in.
        get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        now = database_now(cursor)
        refresh_waitlist(cursor, now, tenant_id)
        now = database_now(cursor)
        due_notifications(cursor, tenant_id, now)
        # Count the same visible alerts as the list, before applying its limit.
        # Keep legacy waitlist messages with no offer reference as plain text.
        cursor.execute(
            """
            SELECT n.notification_id, n.kind, n.body, n.booking_id, n.offer_id, n.created_at, n.read_at,
                   COUNT(CASE WHEN n.read_at IS NULL THEN 1 END) OVER () AS unread
            FROM notification n
            LEFT JOIN booking b ON b.booking_id = n.booking_id AND b.tenant_id = n.tenant_id
            LEFT JOIN waitlist_offer o ON o.offer_id = n.offer_id AND o.tenant_id = n.tenant_id
                AND o.status = 'active' AND o.expires_at > %s
            WHERE n.tenant_id = %s
              AND (n.offer_id IS NULL OR o.offer_id IS NOT NULL)
              AND (n.kind NOT IN ('booking_soon', 'checkin_closing', 'cycle_done')
                   OR (n.kind = 'cycle_done' AND b.status IN ('booked', 'completed'))
                   OR (b.status = 'booked' AND b.checked_in_at IS NULL AND b.end_at > %s
                       AND ((n.kind = 'booking_soon' AND b.start_at > %s)
                         OR (n.kind = 'checkin_closing' AND b.start_at > %s))))
            ORDER BY n.created_at DESC, n.notification_id DESC
            LIMIT 50
            """,
            (now, tenant_id, now, now, now - CHECK_IN_WINDOW),
        )
        rows = cursor.fetchall()
    items = [notification_view(row) for row in rows]
    return {"notifications": items, "unread_count": rows[0]["unread"] if rows else 0}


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
