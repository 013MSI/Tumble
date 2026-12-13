"""Resident waitlist (issue #64).

When every machine of a type is booked, a resident can join that type's waitlist for
their building. When a booking is later cancelled, its freed machine + time is offered
to the resident at the front of the line for CLAIM_WINDOW. If they don't claim in time,
their turn passes to the next person (they go to the back of the line).

Like the rest of Tumble, this is lazy: promotion happens whenever the waitlist is read
or claimed, so no background worker is needed. The module is self-contained — it reads
the booking table to find freed slots and never modifies bookings.py.
"""

from datetime import timedelta, timezone

from flask import Blueprint, g, request
from mysql.connector import Error as MySQLError

if __package__:
    from .assistant import candidate_starts
    from .bookings import (
        BUILDING_TIMEZONE, MYSQL_INT_MAX, BookingError, booking_database_error, booking_error,
        booking_transaction, check_capacity, check_machine_operational, check_machine_slot,
        database_now, get_booking_machine, get_booking_tenant, require_resident_id,
        settle_bookings, utc_iso,
    )
    from .notifications import create_notification, machine_label
    from .routes import MACHINE_COLUMNS, count_building_open_slots
else:
    from assistant import candidate_starts
    from bookings import (
        BUILDING_TIMEZONE, MYSQL_INT_MAX, BookingError, booking_database_error, booking_error,
        booking_transaction, check_capacity, check_machine_operational, check_machine_slot,
        database_now, get_booking_machine, get_booking_tenant, require_resident_id,
        settle_bookings, utc_iso,
    )
    from notifications import create_notification, machine_label
    from routes import MACHINE_COLUMNS, count_building_open_slots

waitlist = Blueprint("waitlist", __name__, url_prefix="/api/resident/waitlist")
waitlist.register_error_handler(BookingError, booking_error)
waitlist.register_error_handler(MySQLError, booking_database_error)

# How long the front of the line has to claim an offered slot.
CLAIM_WINDOW = timedelta(minutes=10)
MACHINE_TYPES = ("washer", "dryer")
# "Fully booked" uses the same window as the machines page's open-slot counts:
# every hourly start over the next three building days, from tomorrow.
FULLY_BOOKED_DAYS = 3


@waitlist.after_request
def prevent_response_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@waitlist.before_request
def identify_resident():
    g.resident_id = require_resident_id()


def parse_machine_type(value):
    if value not in MACHINE_TYPES:
        raise BookingError("machine_type must be 'washer' or 'dryer'", 400)
    return value


def expire_stale_offers(cursor, now):
    """An offer that ran out sends its owner to the back of the line."""
    cursor.execute(
        """
        UPDATE waitlist_entry
        SET status = 'waiting', joined_at = UTC_TIMESTAMP(6),
            offered_machine_id = NULL, offered_start_at = NULL,
            offered_end_at = NULL, offer_expires_at = NULL
        WHERE status = 'offered' AND offer_expires_at <= %s
        """,
        (now,),
    )


def active_groups(cursor):
    cursor.execute(
        """
        SELECT DISTINCT building_id, machine_type FROM waitlist_entry
        WHERE status IN ('waiting', 'offered')
        """
    )
    return cursor.fetchall()


def front_waiter(cursor, building_id, machine_type):
    cursor.execute(
        """
        SELECT waitlist_id, tenant_id FROM waitlist_entry
        WHERE building_id = %s AND machine_type = %s AND status = 'waiting'
        ORDER BY joined_at ASC, waitlist_id ASC
        LIMIT 1
        FOR UPDATE
        """,
        (building_id, machine_type),
    )
    return cursor.fetchone()


def next_free_slot(cursor, building_id, machine_type, now):
    """A future machine+time that a cancellation freed and nobody is using or holding."""
    cursor.execute(
        """
        SELECT b.machine_id, b.start_at, b.end_at
        FROM booking AS b
        JOIN machine AS m ON m.machine_id = b.machine_id
        WHERE m.building_id = %s AND m.type = %s AND m.status = 'available'
          AND b.status IN ('cancelled', 'forfeited')
          AND b.start_at > %s
          AND NOT EXISTS (
                SELECT 1 FROM booking AS a
                WHERE a.machine_id = b.machine_id AND a.status = 'booked'
                  AND a.start_at < b.end_at AND a.end_at > b.start_at
          )
          AND NOT EXISTS (
                SELECT 1 FROM waitlist_entry AS w
                WHERE w.status = 'offered'
                  AND w.offered_machine_id = b.machine_id
                  AND w.offered_start_at = b.start_at
          )
        ORDER BY b.start_at ASC, b.machine_id ASC
        LIMIT 1
        """,
        (building_id, machine_type, now),
    )
    return cursor.fetchone()


def promote_waitlist(cursor, now):
    """Offer freed slots to the front of each line that has no live offer yet."""
    expire_stale_offers(cursor, now)
    for group in active_groups(cursor):
        building_id, machine_type = group["building_id"], group["machine_type"]
        cursor.execute(
            """
            SELECT 1 FROM waitlist_entry
            WHERE building_id = %s AND machine_type = %s AND status = 'offered'
            LIMIT 1
            """,
            (building_id, machine_type),
        )
        if cursor.fetchone() is not None:
            continue  # someone already holds an offer for this line
        waiter = front_waiter(cursor, building_id, machine_type)
        if waiter is None:
            continue
        slot = next_free_slot(cursor, building_id, machine_type, now)
        if slot is None:
            continue
        cursor.execute(
            """
            UPDATE waitlist_entry
            SET status = 'offered', offered_machine_id = %s, offered_start_at = %s,
                offered_end_at = %s, offer_expires_at = %s
            WHERE waitlist_id = %s
            """,
            (slot["machine_id"], slot["start_at"], slot["end_at"],
             now + CLAIM_WINDOW, waiter["waitlist_id"]),
        )
        create_notification(
            cursor, waiter["tenant_id"], "waitlist_offer",
            f"A {machine_label(machine_type)} opened up. Claim it within 10 minutes.",
        )


def type_fully_booked(cursor, building_id, machine_type, now):
    """True when no working machine of this type has an open slot in the booking window.

    Raises when the building has no machines of this type at all.
    """
    cursor.execute(
        f"SELECT {MACHINE_COLUMNS} FROM machine WHERE building_id = %s AND type = %s",
        (building_id, machine_type),
    )
    machines = cursor.fetchall()
    if not machines:
        raise BookingError(f"This building has no {machine_type}s", 409, code="no_machines")
    today = now.replace(tzinfo=timezone.utc).astimezone(BUILDING_TIMEZONE).date()
    days = [today + timedelta(days=offset) for offset in range(1, FULLY_BOOKED_DAYS + 1)]
    starts = candidate_starts(days, 0, 24, now)
    open_slots = count_building_open_slots(cursor, building_id, machines, starts, now)
    return not any(open_slots.values())


def entry_view(row, now):
    offer = None
    if row["status"] == "offered" and row["offer_expires_at"] is not None:
        seconds_left = max(0, int((row["offer_expires_at"] - now).total_seconds()))
        offer = {
            "machine_id": row["offered_machine_id"],
            "start_at": utc_iso(row["offered_start_at"]),
            "end_at": utc_iso(row["offered_end_at"]),
            "expires_at": utc_iso(row["offer_expires_at"]),
            "seconds_left": seconds_left,
        }
    return {
        "waitlist_id": row["waitlist_id"],
        "machine_type": row["machine_type"],
        "status": row["status"],
        "position": row["position"],
        "offer": offer,
    }


def my_entries(cursor, tenant_id):
    cursor.execute(
        """
        SELECT e.waitlist_id, e.machine_type, e.status, e.offered_machine_id,
               e.offered_start_at, e.offered_end_at, e.offer_expires_at,
               (SELECT COUNT(*) FROM waitlist_entry AS ahead
                  WHERE ahead.building_id = e.building_id
                    AND ahead.machine_type = e.machine_type
                    AND ahead.status IN ('waiting', 'offered')
                    AND (ahead.joined_at < e.joined_at
                         OR (ahead.joined_at = e.joined_at AND ahead.waitlist_id < e.waitlist_id))
               ) AS position
        FROM waitlist_entry AS e
        WHERE e.tenant_id = %s AND e.status IN ('waiting', 'offered')
        ORDER BY e.machine_type
        """,
        (tenant_id,),
    )
    return cursor.fetchall()


@waitlist.get("")
def list_waitlist():
    tenant_id = g.resident_id
    with booking_transaction() as cursor:
        now = database_now(cursor)
        promote_waitlist(cursor, now)
        rows = my_entries(cursor, tenant_id)
    return {
        "entries": [entry_view(row, now) for row in rows],
        "claim_window_minutes": int(CLAIM_WINDOW.total_seconds() // 60),
    }


@waitlist.post("")
def join_waitlist():
    tenant_id = g.resident_id
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise BookingError("Expected a JSON object", 400)
    machine_type = parse_machine_type(data.get("machine_type"))

    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, lock=True)
        building_id = tenant["building_id"]
        now = database_now(cursor)

        cursor.execute(
            """
            SELECT 1 FROM waitlist_entry
            WHERE tenant_id = %s AND machine_type = %s AND status IN ('waiting', 'offered')
            LIMIT 1
            """,
            (tenant_id, machine_type),
        )
        if cursor.fetchone() is not None:
            raise BookingError("You are already on this waitlist", 409, code="already_waiting")

        if not type_fully_booked(cursor, building_id, machine_type, now):
            raise BookingError(
                f"A {machine_type} still has open times. Book one instead of joining the waitlist.",
                409, code="machines_available",
            )

        cursor.execute(
            """
            INSERT INTO waitlist_entry (tenant_id, building_id, machine_type, status, joined_at)
            VALUES (%s, %s, %s, 'waiting', UTC_TIMESTAMP(6))
            """,
            (tenant_id, building_id, machine_type),
        )
        promote_waitlist(cursor, now)
        rows = my_entries(cursor, tenant_id)
    return {"entries": [entry_view(row, now) for row in rows]}, 201


@waitlist.post("/<int:waitlist_id>/leave")
def leave_waitlist(waitlist_id):
    if not 1 <= waitlist_id <= MYSQL_INT_MAX:
        raise BookingError("waitlist_id must be a positive MySQL INT", 400)
    tenant_id = g.resident_id
    with booking_transaction() as cursor:
        cursor.execute(
            """
            UPDATE waitlist_entry
            SET status = 'left', offered_machine_id = NULL, offered_start_at = NULL,
                offered_end_at = NULL, offer_expires_at = NULL
            WHERE waitlist_id = %s AND tenant_id = %s AND status IN ('waiting', 'offered')
            """,
            (waitlist_id, tenant_id),
        )
        if cursor.rowcount == 0:
            raise BookingError("Waitlist entry not found", 404)
        now = database_now(cursor)
        promote_waitlist(cursor, now)
    return {"waitlist_id": waitlist_id, "status": "left"}


@waitlist.post("/<int:waitlist_id>/claim")
def claim_offer(waitlist_id):
    if not 1 <= waitlist_id <= MYSQL_INT_MAX:
        raise BookingError("waitlist_id must be a positive MySQL INT", 400)
    tenant_id = g.resident_id

    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, lock=True)
        now = database_now(cursor)
        # Apply any expiries first so a lapsed offer can't be claimed.
        expire_stale_offers(cursor, now)

        cursor.execute(
            """
            SELECT offered_machine_id, offered_start_at, offered_end_at, offer_expires_at, status
            FROM waitlist_entry
            WHERE waitlist_id = %s AND tenant_id = %s
            FOR UPDATE
            """,
            (waitlist_id, tenant_id),
        )
        entry = cursor.fetchone()
        if entry is None:
            raise BookingError("Waitlist entry not found", 404)
        if entry["status"] != "offered" or entry["offer_expires_at"] <= now:
            promote_waitlist(cursor, now)
            raise BookingError("This offer is no longer available", 409, code="offer_expired")

        machine_id = entry["offered_machine_id"]
        start_at = entry["offered_start_at"]
        end_at = entry["offered_end_at"]

        machine = get_booking_machine(cursor, machine_id, lock=True)
        if machine["building_id"] != tenant["building_id"]:
            raise BookingError("Machine belongs to another building", 403)
        check_machine_operational(machine)
        settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=[machine_id])
        # A waitlist claim is a booking like any other, so it counts toward the limit.
        check_capacity(cursor, tenant_id, tenant["booking_capacity"], now, 1)
        # Make sure the freed slot is still free before taking it.
        check_machine_slot(cursor, machine_id, start_at, end_at, now)

        cursor.execute(
            "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (%s, %s, %s, %s)",
            (tenant_id, machine_id, start_at, end_at),
        )
        booking_id = cursor.lastrowid
        amount = machine["cost"]
        cursor.execute(
            "INSERT INTO payment (booking_id, amount) VALUES (%s, %s)",
            (booking_id, amount),
        )
        payment_id = cursor.lastrowid
        cursor.execute(
            """UPDATE waitlist_entry
               SET status = 'claimed', offered_machine_id = NULL, offered_start_at = NULL,
                   offered_end_at = NULL, offer_expires_at = NULL
               WHERE waitlist_id = %s""",
            (waitlist_id,),
        )
        booking = {
            "booking_id": booking_id,
            "machine_id": machine_id,
            "start_at": utc_iso(start_at),
            "end_at": utc_iso(end_at),
            "status": "booked",
            "payment_id": payment_id,
            "amount": format(amount, ".2f"),
        }
    return {"booking": booking}, 201
