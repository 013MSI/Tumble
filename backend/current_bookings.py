"""Resident "Current Bookings": list upcoming/active reservations and check in to them.

Lifecycle of a booking (all of it is stored in the `booking` table):

    booked ──check in from start_at until start_at + CHECK_IN_WINDOW──▶ booked + checked_in_at/cycle_ends_at set
       │                                                                       │
       │ no check-in by start_at + CHECK_IN_WINDOW                             │ cycle_ends_at reached
       ▼                                                                       ▼
    forfeited                                                              completed

Booking reads and writes settle the reservations they use. Forfeited and completed
bookings stop blocking the machine or counting toward the resident's booking capacity.

Residents cannot cancel after start_at. A machine outage can still interrupt a
checked-in cycle, in which case its cancellation preserves the original check-in.
"""

from datetime import timedelta

from flask import Blueprint, g
from mysql.connector import Error as MySQLError

if __package__:
    from .bookings import (
        CHECK_IN_WINDOW, MYSQL_INT_MAX, BookingError, booking_database_error, booking_error, booking_transaction,
        database_now, get_booking_machine, get_booking_tenant, require_resident_id, settle_bookings, utc_iso,
    )
else:
    from bookings import (
        CHECK_IN_WINDOW, MYSQL_INT_MAX, BookingError, booking_database_error, booking_error, booking_transaction,
        database_now, get_booking_machine, get_booking_tenant, require_resident_id, settle_bookings, utc_iso,
    )

current_bookings = Blueprint("current_bookings", __name__, url_prefix="/api/resident/bookings")
current_bookings.register_error_handler(BookingError, booking_error)
current_bookings.register_error_handler(MySQLError, booking_database_error)

# Finished (completed or forfeited) bookings stay visible for this long.
SHOW_FINISHED_FOR = timedelta(hours=24)
# Checking in needs a confirmed payment. Set to False to allow check-in while payment is pending.
REQUIRE_PAID_TO_CHECK_IN = True


@current_bookings.after_request
def prevent_response_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@current_bookings.before_request
def identify_resident():
    g.resident_id = require_resident_id()


def fetch_booking_rows(cursor, tenant_id, now, booking_id=None):
    """The resident's bookings that should be shown, soonest first, with machine and payment info."""
    query = """
        SELECT b.booking_id, b.machine_id, m.type AS machine_type, b.start_at, b.end_at,
               b.status, b.checked_in_at, b.cycle_ends_at, p.payment_status,
               c.cancelled_at, c.reason, c.refund_amount
        FROM booking b
        JOIN machine m ON m.machine_id = b.machine_id
        LEFT JOIN payment p ON p.booking_id = b.booking_id
        LEFT JOIN booking_cancellation c ON c.booking_id = b.booking_id
        WHERE b.tenant_id = %s
    """
    params = [tenant_id]
    if booking_id is not None:
        query += " AND b.booking_id = %s"
        params.append(booking_id)
    else:
        query += """
            AND (b.status = 'booked'
                 OR (b.status IN ('completed', 'forfeited') AND b.end_at > %s)
                 OR (b.status = 'cancelled' AND c.reason IS NOT NULL AND c.cancelled_at > %s))
        """
        params.extend([now - SHOW_FINISHED_FOR, now - SHOW_FINISHED_FOR])
    query += " ORDER BY c.cancelled_at DESC, b.start_at, b.booking_id"
    cursor.execute(query, tuple(params))
    return cursor.fetchall()


def optional_utc_iso(value):
    return None if value is None else utc_iso(value)


def booking_view(row, now):
    start_at = row["start_at"]
    end_at = row["end_at"]
    closes_at = min(start_at + CHECK_IN_WINDOW, end_at)
    cycle_ends_at = row["cycle_ends_at"]
    if cycle_ends_at is not None:
        cycle_ends_at = min(cycle_ends_at, end_at)
    can_check_in = (
        row["status"] == "booked"
        and row["checked_in_at"] is None
        and start_at <= now <= closes_at
        and now < end_at
        and (row["payment_status"] == "paid" or not REQUIRE_PAID_TO_CHECK_IN)
    )
    return {
        "booking_id": row["booking_id"],
        "machine_id": row["machine_id"],
        "machine_type": row["machine_type"],
        "start_at": utc_iso(start_at),
        "end_at": utc_iso(end_at),
        "status": row["status"],
        "payment_status": row["payment_status"],
        "check_in_opens_at": utc_iso(start_at),
        "check_in_closes_at": utc_iso(closes_at),
        "checked_in_at": optional_utc_iso(row["checked_in_at"]),
        "cycle_ends_at": optional_utc_iso(cycle_ends_at),
        "can_check_in": can_check_in,
    }


@current_bookings.get("/current")
def list_current_bookings():
    tenant_id = g.resident_id

    with booking_transaction() as cursor:
        # Same lock order as the other booking writes: the tenant row first.
        get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        now = database_now(cursor)
        settle_bookings(cursor, now, tenant_id=tenant_id)
        rows = fetch_booking_rows(cursor, tenant_id, now)

    return {
        # The browser clock can be wrong; the client shifts its timers by (server_time - its own time).
        "server_time": utc_iso(now.replace(microsecond=0)),
        "check_in_window_minutes": int(CHECK_IN_WINDOW.total_seconds() // 60),
        "bookings": [booking_view(row, now) for row in rows if row["status"] != "cancelled"],
        "outage_cancellations": [
            {
                "booking_id": row["booking_id"],
                "machine_id": row["machine_id"],
                "machine_type": row["machine_type"],
                "start_at": utc_iso(row["start_at"]),
                "reason": row["reason"],
                "refund_amount": format(row["refund_amount"], ".2f"),
                "cancelled_at": utc_iso(row["cancelled_at"]),
            }
            for row in rows if row["status"] == "cancelled"
        ],
    }


@current_bookings.post("/<int:booking_id>/check-in")
def check_in(booking_id):
    if not 1 <= booking_id <= MYSQL_INT_MAX:
        raise BookingError("booking_id must be a positive MySQL INT", 400)
    tenant_id = g.resident_id
    refusal = None

    with booking_transaction() as cursor:
        get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)

        # Serialize check-ins with outages in the same tenant, machine, booking lock order as checkout.
        cursor.execute(
            "SELECT machine_id FROM booking WHERE booking_id = %s AND tenant_id = %s",
            (booking_id, tenant_id),
        )
        reservation = cursor.fetchone()
        if reservation is None:
            raise BookingError("Booking not found", 404)
        get_booking_machine(cursor, reservation["machine_id"], lock=True)

        # Read the clock after locking the row so a queued check-in cannot use an expired window.
        cursor.execute(
            "SELECT booking_id FROM booking WHERE booking_id = %s AND tenant_id = %s FOR UPDATE",
            (booking_id, tenant_id),
        )
        if cursor.fetchone() is None:
            raise BookingError("Booking not found", 404)
        now = database_now(cursor)
        settle_bookings(cursor, now, booking_id=booking_id)
        row = fetch_booking_rows(cursor, tenant_id, now, booking_id)[0]

        if row["status"] == "cancelled":
            refusal = "A cancelled booking can't be checked in"
        elif row["checked_in_at"] is not None:
            pass  # Checking in twice is harmless; report the existing check-in.
        elif row["status"] == "forfeited":
            refusal = "The check-in window closed, so this booking was forfeited"
        elif row["status"] != "booked":
            refusal = f"A {row['status']} booking can't be checked in"
        elif now < row["start_at"]:
            refusal = "Check-in isn't open yet"
        elif REQUIRE_PAID_TO_CHECK_IN and row["payment_status"] != "paid":
            refusal = "Payment must be confirmed before you can check in"
        else:
            # Let late arrivals use the remainder of the reserved slot.
            checked_in_at = now.replace(microsecond=0)
            cycle_ends_at = row["end_at"]
            cursor.execute(
                "UPDATE booking SET checked_in_at = %s, cycle_ends_at = %s WHERE booking_id = %s",
                (checked_in_at, cycle_ends_at, booking_id),
            )
            row["checked_in_at"] = checked_in_at
            row["cycle_ends_at"] = cycle_ends_at

    # Raised after the transaction block so a forfeit made by settle_bookings() is committed, not rolled back.
    if refusal is not None:
        raise BookingError(refusal, 409)

    return {"server_time": utc_iso(now.replace(microsecond=0)), "booking": booking_view(row, now)}
