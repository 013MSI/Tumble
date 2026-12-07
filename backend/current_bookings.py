"""Resident "Current Bookings": list upcoming/active reservations and check in to them.

Lifecycle of a booking (all of it is stored in the `booking` table):

    booked ──check in from start_at until start_at + CHECK_IN_WINDOW──▶ booked + checked_in_at/cycle_ends_at set
       │                                                                       │
       │ no check-in by start_at + CHECK_IN_WINDOW                             │ cycle_ends_at reached
       ▼                                                                       ▼
    forfeited                                                              completed

Nothing runs in the background. Every request first "settles" the resident's bookings
(see settle_bookings), so the stored status is correct whenever it is read, including
after a page refresh. A forfeited or completed booking leaves status 'booked', so it
stops blocking the machine and counting toward the resident's booking capacity.

Check-in deliberately opens at start_at, not before it: POST /api/resident/bookings/<id>/cancel
refuses a booking once start_at has passed, so a checked-in booking can never be cancelled
and refunded.
"""

from datetime import timedelta

from flask import Blueprint, g
from mysql.connector import Error as MySQLError

if __package__:
    from .bookings import (
        MYSQL_INT_MAX, BookingError, booking_database_error, booking_error, booking_transaction,
        database_now, get_booking_tenant, require_resident_id, utc_iso,
    )
else:
    from bookings import (
        MYSQL_INT_MAX, BookingError, booking_database_error, booking_error, booking_transaction,
        database_now, get_booking_tenant, require_resident_id, utc_iso,
    )

current_bookings = Blueprint("current_bookings", __name__, url_prefix="/api/resident/bookings")
current_bookings.register_error_handler(BookingError, booking_error)
current_bookings.register_error_handler(MySQLError, booking_database_error)

# A resident can check in from start_at until CHECK_IN_WINDOW after it; after that the booking is forfeited.
CHECK_IN_WINDOW = timedelta(minutes=5)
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


def settle_bookings(cursor, tenant_id, now):
    """Persist the status changes that time alone has caused for one resident.

    Call inside booking_transaction() after the tenant row is locked.
    """
    # The check-in window closed and the resident never checked in: forfeit.
    cursor.execute(
        """
        UPDATE booking SET status = 'forfeited'
        WHERE tenant_id = %s AND status = 'booked' AND checked_in_at IS NULL AND start_at < %s
        """,
        (tenant_id, now - CHECK_IN_WINDOW),
    )
    # The cycle countdown reached zero: complete.
    cursor.execute(
        """
        UPDATE booking SET status = 'completed'
        WHERE tenant_id = %s AND status = 'booked' AND cycle_ends_at <= %s
        """,
        (tenant_id, now),
    )


def fetch_booking_rows(cursor, tenant_id, now, booking_id=None):
    """The resident's bookings that should be shown, soonest first, with machine and payment info."""
    query = """
        SELECT b.booking_id, b.machine_id, m.type AS machine_type, b.start_at, b.end_at,
               b.status, b.checked_in_at, b.cycle_ends_at, p.payment_status
        FROM booking b
        JOIN machine m ON m.machine_id = b.machine_id
        LEFT JOIN payment p ON p.booking_id = b.booking_id
        WHERE b.tenant_id = %s
    """
    params = [tenant_id]
    if booking_id is not None:
        query += " AND b.booking_id = %s"
        params.append(booking_id)
    else:
        query += """
            AND (b.status = 'booked'
                 OR (b.status IN ('completed', 'forfeited') AND b.end_at > %s))
        """
        params.append(now - SHOW_FINISHED_FOR)
    query += " ORDER BY b.start_at, b.booking_id"
    cursor.execute(query, tuple(params))
    return cursor.fetchall()


def optional_utc_iso(value):
    return None if value is None else utc_iso(value)


def booking_view(row, now):
    start_at = row["start_at"]
    closes_at = start_at + CHECK_IN_WINDOW
    can_check_in = (
        row["status"] == "booked"
        and row["checked_in_at"] is None
        and start_at <= now <= closes_at
        and (row["payment_status"] == "paid" or not REQUIRE_PAID_TO_CHECK_IN)
    )
    return {
        "booking_id": row["booking_id"],
        "machine_id": row["machine_id"],
        "machine_type": row["machine_type"],
        "start_at": utc_iso(start_at),
        "end_at": utc_iso(row["end_at"]),
        "status": row["status"],
        "payment_status": row["payment_status"],
        "check_in_opens_at": utc_iso(start_at),
        "check_in_closes_at": utc_iso(closes_at),
        "checked_in_at": optional_utc_iso(row["checked_in_at"]),
        "cycle_ends_at": optional_utc_iso(row["cycle_ends_at"]),
        "can_check_in": can_check_in,
    }


@current_bookings.get("/current")
def list_current_bookings():
    tenant_id = g.resident_id

    with booking_transaction() as cursor:
        # Same lock order as the other booking writes: the tenant row first.
        get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        now = database_now(cursor)
        settle_bookings(cursor, tenant_id, now)
        rows = fetch_booking_rows(cursor, tenant_id, now)

    return {
        # The browser clock can be wrong; the client shifts its timers by (server_time - its own time).
        "server_time": utc_iso(now.replace(microsecond=0)),
        "check_in_window_minutes": int(CHECK_IN_WINDOW.total_seconds() // 60),
        "bookings": [booking_view(row, now) for row in rows],
    }


@current_bookings.post("/<int:booking_id>/check-in")
def check_in(booking_id):
    if not 1 <= booking_id <= MYSQL_INT_MAX:
        raise BookingError("booking_id must be a positive MySQL INT", 400)
    tenant_id = g.resident_id
    refusal = None

    with booking_transaction() as cursor:
        get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        now = database_now(cursor)
        settle_bookings(cursor, tenant_id, now)

        # Lock only the booking row (never machine/payment too) to keep lock order tenant -> booking.
        cursor.execute(
            "SELECT booking_id FROM booking WHERE booking_id = %s AND tenant_id = %s FOR UPDATE",
            (booking_id, tenant_id),
        )
        if cursor.fetchone() is None:
            raise BookingError("Booking not found", 404)
        row = fetch_booking_rows(cursor, tenant_id, now, booking_id)[0]

        if row["checked_in_at"] is not None:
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
            # The countdown lasts as long as the cycle reserved for this booking.
            checked_in_at = now.replace(microsecond=0)
            cycle_ends_at = checked_in_at + (row["end_at"] - row["start_at"])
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
