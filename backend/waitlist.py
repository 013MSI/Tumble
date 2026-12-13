"""Resident waitlists, scoped to one machine and one building-local day.

The machine lock serializes offers with bookings, holds and maintenance. Advance
the line during cancellation and polling, and before another writer can take an
expired offer. No worker or browser timer is responsible for reserving a slot.
"""

from datetime import date, timedelta, timezone
from uuid import uuid4

from flask import Blueprint, g, request
from mysql.connector import Error as MySQLError

if __package__:
    from .assistant import candidate_starts
    from .bookings import (
        BUILDING_TIMEZONE, BookingError, booking_database_error, booking_end_at, booking_error,
        booking_input, booking_transaction, check_machine_building, database_now, get_booking_machine,
        get_booking_tenant, machine_out_of_service, machine_slot_taken, parse_machine_id,
        precise_utc_iso, query_machine_id, remaining_capacity, require_resident_id, utc_iso, within_machine_hours,
    )
    from .notifications import create_notification
else:
    from assistant import candidate_starts
    from bookings import (
        BUILDING_TIMEZONE, BookingError, booking_database_error, booking_end_at, booking_error,
        booking_input, booking_transaction, check_machine_building, database_now, get_booking_machine,
        get_booking_tenant, machine_out_of_service, machine_slot_taken, parse_machine_id,
        precise_utc_iso, query_machine_id, remaining_capacity, require_resident_id, utc_iso, within_machine_hours,
    )
    from notifications import create_notification

waitlist = Blueprint("waitlist", __name__, url_prefix="/api/resident/waitlist")
waitlist.register_error_handler(BookingError, booking_error)
waitlist.register_error_handler(MySQLError, booking_database_error)

CLAIM_WINDOW = timedelta(minutes=10)
BOOKING_DAYS = 30


@waitlist.after_request
def prevent_response_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@waitlist.before_request
def identify_resident():
    g.resident_id = require_resident_id()


def building_time(value):
    return value.replace(tzinfo=timezone.utc).astimezone(BUILDING_TIMEZONE)


def requested_day(value, now):
    try:
        day = date.fromisoformat(value)
    except (ValueError, TypeError):
        raise BookingError("Choose a booking date (YYYY-MM-DD).", 400) from None
    if day.isoformat() != value or not 1 <= (day - building_time(now).date()).days <= BOOKING_DAYS:
        raise BookingError("Choose a date in the next 30 days.", 400)
    return day


def day_slots(machine, day, now):
    if machine_out_of_service(machine):
        return []
    starts = candidate_starts([day], machine["open_hour"], machine["close_hour"], now)
    return [(start, booking_end_at(start, machine)) for start in starts
            if within_machine_hours(machine, start, booking_end_at(start, machine))]


def fully_booked(cursor, machine_id, machine, day, now):
    """Only actual reservations count. A cart or outage cannot make a day full."""
    slots = day_slots(machine, day, now)
    if not slots:
        return False
    cursor.execute(
        """SELECT start_at, end_at FROM booking WHERE machine_id = %s AND status = 'booked'
           AND start_at < %s AND end_at > %s""",
        (machine_id, slots[-1][1], slots[0][0]),
    )
    bookings = cursor.fetchall()
    return all(any(row["start_at"] < end and row["end_at"] > start for row in bookings)
               for start, end in slots)


def finish_offer(cursor, offer, outcome):
    """Caller already holds the machine lock. Preserve the offered time in history."""
    cursor.execute(
        "UPDATE waitlist_offer SET status = %s WHERE offer_id = %s AND status = 'active'",
        (outcome, offer["offer_id"]),
    )
    if not cursor.rowcount:
        raise BookingError("This offer has already ended.", 409, code="offer_expired")
    cursor.execute("DELETE FROM booking_hold WHERE tenant_id = %s AND cart_id = %s",
                   (offer["tenant_id"], offer["cart_id"]))
    cursor.execute(
        """UPDATE waitlist_entry SET status = %s, offered_machine_id = NULL, offered_start_at = NULL,
           offered_end_at = NULL, offer_expires_at = NULL WHERE waitlist_id = %s""",
        ("claimed" if outcome == "claimed" else "waiting", offer["waitlist_id"]),
    )


def release_machine_offers(cursor, machine_id, window=None):
    """An outage releases the hold even if the resident is already reviewing payment."""
    sql = """SELECT o.* FROM waitlist_offer o JOIN waitlist_entry e USING (waitlist_id)
             WHERE e.machine_id = %s AND o.status = 'active'"""
    args = [machine_id]
    if window:
        sql += " AND e.offered_start_at < %s AND e.offered_end_at > %s"
        args.extend([window[1], window[0]])
    cursor.execute(sql, tuple(args))
    for offer in cursor.fetchall():
        finish_offer(cursor, offer, "released")


def reserve_offer(cursor, waiter, machine, start, end, now):
    cart_id = str(uuid4())
    deadline = min(start, now + CLAIM_WINDOW)
    tenant_id = waiter["tenant_id"]
    machine_id = waiter["machine_id"]
    cursor.execute(
        """INSERT INTO booking_hold (tenant_id, cart_id, machine_id, start_at, end_at, expires_at)
           VALUES (%s, %s, %s, %s, %s, %s)""",
        (tenant_id, cart_id, machine_id, start, end, deadline),
    )
    cursor.execute(
        """INSERT INTO waitlist_offer (waitlist_id, tenant_id, cart_id, start_at, expires_at)
           VALUES (%s, %s, %s, %s, %s)""",
        (waiter["waitlist_id"], tenant_id, cart_id, start, deadline),
    )
    offer_id = cursor.lastrowid
    cursor.execute(
        """UPDATE waitlist_entry SET status = 'offered', offered_machine_id = %s, offered_start_at = %s,
           offered_end_at = %s, offer_expires_at = %s WHERE waitlist_id = %s""",
        (machine_id, start, end, deadline, waiter["waitlist_id"]),
    )
    clock = building_time(start).strftime("%I:%M %p").lstrip("0")
    create_notification(cursor, tenant_id, "waitlist_offer",
                        f"{machine['type'].title()} {machine_id} is available at {clock}.",
                        offer_id=offer_id)


def advance_day(cursor, machine_id, machine, day, now):
    slots = day_slots(machine, day, now)
    cursor.execute(
        """SELECT o.*, h.end_at FROM waitlist_offer o
           JOIN waitlist_entry e USING (waitlist_id)
           LEFT JOIN booking_hold h ON h.tenant_id = o.tenant_id AND h.cart_id = o.cart_id
           WHERE e.machine_id = %s AND e.requested_date = %s AND o.status = 'active'""",
        (machine_id, day),
    )
    for offer in cursor.fetchall():
        if offer["expires_at"] <= now:
            finish_offer(cursor, offer, "expired")
        elif (offer["start_at"], offer["end_at"]) not in slots:
            finish_offer(cursor, offer, "released")

    if day < building_time(now).date() or (not slots and not machine_out_of_service(machine)):
        cursor.execute(
            """UPDATE waitlist_entry SET status = 'expired'
               WHERE machine_id = %s AND requested_date = %s AND status = 'waiting'""",
            (machine_id, day),
        )
        return True
    if not slots:
        return True

    cursor.execute(
        """SELECT waitlist_id, tenant_id, machine_id FROM waitlist_entry
           WHERE machine_id = %s AND requested_date = %s AND status = 'waiting'
           ORDER BY joined_at, waitlist_id""",
        (machine_id, day),
    )
    waiting = cursor.fetchall()
    if not waiting:
        return True
    cursor.execute(
        """SELECT o.waitlist_id, o.start_at FROM waitlist_offer o JOIN waitlist_entry e USING (waitlist_id)
           WHERE e.machine_id = %s AND e.requested_date = %s AND e.status = 'waiting'""",
        (machine_id, day),
    )
    seen = {(o["waitlist_id"], o["start_at"]) for o in cursor.fetchall()}
    for start, end in slots:
        if not waiting:
            break
        if machine_slot_taken(cursor, machine_id, start, end, now):
            continue
        for waiter in waiting:
            if (waiter["waitlist_id"], start) in seen:
                continue
            # Other booking paths lock the resident before the machine. Never
            # wait for that resident in reverse order or let someone jump ahead.
            tenant_id = waiter["tenant_id"]
            cursor.execute("SELECT booking_capacity FROM tenant WHERE tenant_id = %s FOR UPDATE SKIP LOCKED",
                           (tenant_id,))
            tenant = cursor.fetchone()
            if tenant is None:
                return False
            if remaining_capacity(cursor, tenant_id, tenant["booking_capacity"], now) == 0:
                continue
            reserve_offer(cursor, waiter, machine, start, end, now)
            waiting.remove(waiter)
            break
    return True


def advance_machine(cursor, machine_id, machine, now, *, competing=False):
    """Run with the machine already locked, including before an ordinary cart write."""
    cursor.execute(
        """UPDATE waitlist_entry SET status = 'expired' WHERE machine_id = %s
           AND machine_type <> %s AND status = 'waiting'""",
        (machine_id, machine["type"]),
    )
    cursor.execute(
        """SELECT DISTINCT requested_date FROM waitlist_entry
           WHERE machine_id = %s AND status IN ('waiting','offered') ORDER BY requested_date""",
        (machine_id,),
    )
    for row in cursor.fetchall():
        if not advance_day(cursor, machine_id, machine, row["requested_date"], now) and competing:
            raise BookingError("A waitlist offer is being processed. Please try again.", 409, code="slot_unavailable")


def refresh_waitlist(cursor, now, tenant_id):
    # A bell poll on any resident page can advance that resident's lines.
    cursor.execute(
        """SELECT DISTINCT machine_id FROM waitlist_entry WHERE tenant_id = %s
           AND machine_id IS NOT NULL AND status IN ('waiting','offered') ORDER BY machine_id""",
        (tenant_id,),
    )
    for row in cursor.fetchall():
        machine_id = row["machine_id"]
        machine = get_booking_machine(cursor, machine_id, lock=True)
        advance_machine(cursor, machine_id, machine, database_now(cursor))


def my_entries(cursor, tenant_id, now):
    cursor.execute(
        """SELECT e.waitlist_id, e.machine_id, e.machine_type, e.requested_date, e.status,
                  e.offered_start_at, e.offered_end_at, o.cart_id, o.offer_id, o.expires_at, m.cost,
                  (SELECT COUNT(*) FROM waitlist_entry a
                   WHERE a.machine_id = e.machine_id AND a.requested_date = e.requested_date
                     AND a.status IN ('waiting','offered')
                     AND (a.joined_at, a.waitlist_id) < (e.joined_at, e.waitlist_id)) AS position
           FROM waitlist_entry e LEFT JOIN machine m ON m.machine_id = e.machine_id
           LEFT JOIN waitlist_offer o ON o.waitlist_id = e.waitlist_id AND o.status = 'active'
           WHERE e.tenant_id = %s AND e.status IN ('waiting','offered')
           ORDER BY e.requested_date, e.machine_id""",
        (tenant_id,),
    )
    entries = []
    for row in cursor.fetchall():
        offer = None
        if row["offer_id"]:
            offer = {
                "offer_id": row["offer_id"], "cart_id": row["cart_id"], "machine_id": row["machine_id"],
                "start_at": utc_iso(row["offered_start_at"]), "end_at": utc_iso(row["offered_end_at"]),
                "expires_at": precise_utc_iso(row["expires_at"]), "amount": format(row["cost"], ".2f"),
                "seconds_left": max(0, int((row["expires_at"] - now).total_seconds())),
            }
        entries.append({
            "waitlist_id": row["waitlist_id"], "machine_id": row["machine_id"], "machine_type": row["machine_type"],
            "date": row["requested_date"].isoformat() if row["requested_date"] else None,
            "status": row["status"], "position": row["position"], "offer": offer,
        })
    return entries


def waitlist_response(cursor, tenant_id, eligible=False):
    now = database_now(cursor)
    return {
        "entries": my_entries(cursor, tenant_id, now),
        "server_time": precise_utc_iso(now),
        "eligible": eligible,
        "claim_window_minutes": int(CLAIM_WINDOW.total_seconds() // 60),
    }


@waitlist.get("")
def list_waitlist():
    tenant_id = g.resident_id
    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        now = database_now(cursor)
        refresh_waitlist(cursor, now, tenant_id)
        eligible = False
        if "machine_id" in request.args or "date" in request.args:
            machine_id = query_machine_id("machine_id")
            day = requested_day(request.args.get("date"), now)
            machine = get_booking_machine(cursor, machine_id)
            check_machine_building(tenant, machine)
            eligible = fully_booked(cursor, machine_id, machine, day, now)
        return waitlist_response(cursor, tenant_id, eligible)


@waitlist.post("")
def join_waitlist():
    tenant_id = g.resident_id
    body = booking_input()
    machine_id = parse_machine_id(body.get("machine_id"), "machine_id")
    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, lock=True)
        machine = get_booking_machine(cursor, machine_id, lock=True)
        check_machine_building(tenant, machine)
        now = database_now(cursor)
        day = requested_day(body.get("date"), now)
        cursor.execute(
            """SELECT 1 FROM waitlist_entry WHERE tenant_id = %s AND machine_id = %s AND requested_date = %s
               AND status IN ('waiting','offered') LIMIT 1""",
            (tenant_id, machine_id, day),
        )
        if cursor.fetchone():
            raise BookingError("You're already on this waitlist.", 409, code="already_waiting")
        if not fully_booked(cursor, machine_id, machine, day, now):
            raise BookingError("This machine is not fully booked for that date.", 409, code="not_fully_booked")
        cursor.execute(
            """INSERT INTO waitlist_entry (tenant_id, building_id, machine_type, machine_id, requested_date, joined_at)
               VALUES (%s, %s, %s, %s, %s, %s)""",
            (tenant_id, tenant["building_id"], machine["type"], machine_id, day, now),
        )
        return waitlist_response(cursor, tenant_id), 201


@waitlist.post("/<int:waitlist_id>/leave")
@waitlist.post("/<int:waitlist_id>/skip")
def leave_or_skip(waitlist_id):
    tenant_id = g.resident_id
    parse_machine_id(waitlist_id, "waitlist_id")
    skip = request.path.endswith("/skip")
    offer_id = parse_machine_id(booking_input().get("offer_id"), "offer_id") if skip else None
    with booking_transaction() as cursor:
        get_booking_tenant(cursor, tenant_id, lock=True)
        cursor.execute(
            """SELECT machine_id FROM waitlist_entry WHERE waitlist_id = %s AND tenant_id = %s
               AND status IN ('waiting','offered')""", (waitlist_id, tenant_id),
        )
        row = cursor.fetchone()
        if not row:
            raise BookingError("Waitlist entry not found.", 404)
        machine_id = row["machine_id"]
        machine = get_booking_machine(cursor, machine_id, lock=True) if machine_id else None
        cursor.execute(
            "SELECT * FROM waitlist_offer WHERE waitlist_id = %s AND status = 'active' FOR UPDATE",
            (waitlist_id,),
        )
        offer = cursor.fetchone()
        if skip and (not offer or offer["offer_id"] != offer_id):
            raise BookingError("This offer has already ended.", 409, code="offer_expired")
        if offer:
            finish_offer(cursor, offer, "skipped" if skip else "released")
        if not skip:
            cursor.execute(
                """UPDATE waitlist_entry SET status = 'left', offered_machine_id = NULL,
                   offered_start_at = NULL, offered_end_at = NULL, offer_expires_at = NULL
                   WHERE waitlist_id = %s AND status IN ('waiting','offered')""", (waitlist_id,),
            )
        if machine:
            advance_machine(cursor, machine_id, machine, database_now(cursor))
        return waitlist_response(cursor, tenant_id)
