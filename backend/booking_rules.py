"""Booking rules shared by checkout, carts, waitlists, notifications and managers.

Each check runs inside the caller's transaction. Writers lock rows in one order:
tenant, then machines (by machine_id), then bookings and payments.
"""

from contextlib import contextmanager
from datetime import datetime, time, timedelta, timezone

from flask import current_app

from .cart import MAX_MACHINES
from .db import get_db
from .timeutil import LOCAL_TIMEZONE, local_time, utc_iso
from .web import ApiError, parse_timestamp

CHECK_IN_WINDOW = timedelta(minutes=5)


# Three days of hourly starts, plus the dryer times that follow a cart's washers.
MAX_AVAILABILITY_STARTS = 100


def parse_availability_starts(values):
    if not 1 <= len(values) <= MAX_AVAILABILITY_STARTS:
        raise ApiError(f"Provide between 1 and {MAX_AVAILABILITY_STARTS} start_at values", 400)
    return [parse_timestamp(value) for value in values]


@contextmanager
def booking_transaction():
    connection = get_db()
    connection.start_transaction(isolation_level="READ COMMITTED")
    try:
        with connection.cursor(dictionary=True) as cursor:
            yield cursor
        connection.commit()
    except Exception:
        connection.rollback()
        raise


def get_booking_tenant(cursor, tenant_id, *, lock=False, missing_status=404):
    query = "SELECT building_id, booking_capacity FROM tenant WHERE tenant_id = %s"
    cursor.execute(query + (" FOR UPDATE" if lock else ""), (tenant_id,))
    tenant = cursor.fetchone()
    if tenant is None:
        raise ApiError("Tenant not found", missing_status)
    return tenant


def get_booking_machine(cursor, machine_id, *, lock=False):
    query = (
        "SELECT building_id, type, duration_min, cost, status, open_hour, close_hour"
        " FROM machine WHERE machine_id = %s"
    )
    cursor.execute(query + (" FOR UPDATE" if lock else ""), (machine_id,))
    machine = cursor.fetchone()
    if machine is None:
        raise ApiError("Machine not found", 404)
    return machine


def lock_machines(cursor, items):
    machine_ids = sorted({item["machine_id"] for item in items})
    return {machine_id: get_booking_machine(cursor, machine_id, lock=True) for machine_id in machine_ids}


def database_now(cursor):
    cursor.execute("SELECT UTC_TIMESTAMP(6) AS now_utc")
    return cursor.fetchone()["now_utc"]


def settle_bookings(cursor, now, *, booking_id=None, tenant_id=None, machine_ids=()):
    """Persist time-based status changes for the bookings a request is using."""
    scopes = []
    params = []
    if booking_id is not None:
        scopes.append("booking_id = %s")
        params.append(booking_id)
    if tenant_id is not None:
        scopes.append("tenant_id = %s")
        params.append(tenant_id)
    if machine_ids:
        placeholders = ", ".join(["%s"] * len(machine_ids))
        scopes.append(f"machine_id IN ({placeholders})")
        params.extend(machine_ids)
    if not scopes:
        return

    cursor.execute(
        f"""
        UPDATE booking
        SET status = CASE WHEN checked_in_at IS NULL THEN 'forfeited' ELSE 'completed' END
        WHERE status = 'booked' AND ({" OR ".join(scopes)})
          AND (end_at <= %s OR cycle_ends_at <= %s OR (checked_in_at IS NULL AND start_at < %s))
        ORDER BY booking_id
        """,
        (*params, now, now, now - CHECK_IN_WINDOW),
    )


def booking_response(booking):
    return {
        **booking,
        "start_at": utc_iso(booking["start_at"]),
        "end_at": utc_iso(booking["end_at"]),
    }


def check_machine_building(tenant, machine):
    if tenant["building_id"] != machine["building_id"]:
        raise ApiError("Machine belongs to another building", 403)


OUT_OF_SERVICE_MESSAGES = {
    "out_of_order": "Machine is out of order",
    "maintenance": "Machine is under maintenance",
}


def machine_out_of_service(machine):
    return machine["status"] in OUT_OF_SERVICE_MESSAGES


def check_machine_operational(machine):
    if machine_out_of_service(machine):
        raise ApiError(OUT_OF_SERVICE_MESSAGES[machine["status"]], 409)


def format_hour(hour):
    hour %= 24
    return f"{hour % 12 or 12} {'AM' if hour < 12 else 'PM'}"


def machine_hours_label(machine):
    return f"{format_hour(machine['open_hour'])} to {format_hour(machine['close_hour'])}"


def machine_day_bounds(machine, start_at):
    """Opening and closing times, as naive UTC, on the building-local day of start_at."""
    local_day = local_time(start_at).date()
    midnight = datetime.combine(local_day, time())

    def to_utc(hour):
        local = (midnight + timedelta(hours=hour)).replace(tzinfo=LOCAL_TIMEZONE)
        return local.astimezone(timezone.utc).replace(tzinfo=None)

    return to_utc(machine["open_hour"]), to_utc(machine["close_hour"])


def within_machine_hours(machine, start_at, end_at):
    if machine["open_hour"] == 0 and machine["close_hour"] == 24:
        return True  # Open around the clock, so a late cycle may run past midnight.
    open_at, close_at = machine_day_bounds(machine, start_at)
    return open_at <= start_at and end_at <= close_at


def check_machine_hours(machine, machine_id, start_at, end_at):
    if not within_machine_hours(machine, start_at, end_at):
        raise ApiError(
            f"{machine['type'].title()} {machine_id} can be booked from {machine_hours_label(machine)}, "
            "and the cycle must finish by closing. Pick another time.",
            409,
            code="slot_unavailable",
        )


def check_machine_pair(machine_ids, machines):
    if len(machine_ids) == 2 and [machines[machine_id]["type"] for machine_id in machine_ids] != ["washer", "dryer"]:
        raise ApiError("An add-on dryer requires a washer and a dryer", 400)


def booking_end_at(start_at, machine):
    try:
        return start_at + timedelta(minutes=machine["duration_min"])
    except OverflowError:
        raise ApiError("The booking end time is outside the supported range", 400) from None


def reservation_intervals(machine_ids, machines, start_at):
    for machine_id in machine_ids:
        end_at = booking_end_at(start_at, machines[machine_id])
        yield machine_id, start_at, end_at
        start_at = end_at


def remaining_capacity(cursor, tenant_id, capacity, now, *, exclude_cart=None):
    if current_app.config.get("TUMBLE_UNLIMITED_BOOKINGS"):
        return None

    cursor.execute(
        """
        SELECT
            (SELECT COUNT(*) FROM booking
             WHERE tenant_id = %s AND status = 'booked' AND end_at > %s
               AND (checked_in_at IS NOT NULL OR start_at >= %s)
               AND (cycle_ends_at IS NULL OR cycle_ends_at > %s))
          + (SELECT COUNT(*) FROM booking_hold
             WHERE tenant_id = %s AND expires_at > %s AND (%s IS NULL OR cart_id <> %s))
          AS active_bookings
        """,
        (tenant_id, now, now - CHECK_IN_WINDOW, now, tenant_id, now, exclude_cart, exclude_cart),
    )
    return max(0, min(capacity, MAX_MACHINES) - cursor.fetchone()["active_bookings"])


def check_capacity(cursor, tenant_id, capacity, now, requested_count, *, exclude_cart=None):
    remaining = remaining_capacity(cursor, tenant_id, capacity, now, exclude_cart=exclude_cart)
    if remaining is not None and requested_count > remaining:
        raise ApiError("Tenant has reached booking capacity", 409, code="booking_capacity")


def machine_slot_taken(cursor, machine_id, start_at, end_at, now, *, exclude_hold=None):
    tenant_id, cart_id = exclude_hold or (None, None)
    cursor.execute(
        """
        SELECT 1 FROM booking
        WHERE machine_id = %s AND status = 'booked' AND start_at < %s AND end_at > %s
        UNION ALL
        SELECT 1 FROM booking_hold
        WHERE machine_id = %s AND expires_at > %s AND start_at < %s AND end_at > %s
          AND (%s IS NULL OR tenant_id <> %s OR cart_id <> %s)
        UNION ALL
        SELECT 1 FROM maintenance_window
        WHERE machine_id = %s AND start_at < %s AND end_at > %s
        LIMIT 1
        """,
        (machine_id, end_at, start_at, machine_id, now, end_at, start_at, cart_id, tenant_id, cart_id, machine_id, end_at, start_at),
    )
    return cursor.fetchone() is not None


def slot_available(cursor, machine_ids, machines, start_at, now, *, exclude_hold=None):
    if start_at <= now or any(machine_out_of_service(machine) for machine in machines.values()):
        return False
    intervals = list(reservation_intervals(machine_ids, machines, start_at))
    if not all(within_machine_hours(machines[machine_id], start, end) for machine_id, start, end in intervals):
        return False
    return not any(
        machine_slot_taken(cursor, machine_id, cycle_start, cycle_end, now, exclude_hold=exclude_hold)
        for machine_id, cycle_start, cycle_end in intervals
    )


def update_lines(cursor, machines, *, competing=False):
    # Call while holding the same machine locks used by checkout. This also
    # gives the next waiter priority if the previous offer has just expired.
    from .waitlist import advance_machine  # Imported here: waitlist imports this module.
    for machine_id, machine in machines.items():
        advance_machine(cursor, machine_id, machine, database_now(cursor), competing=competing)


def hand_off_expired_offers(tenant_id, items):
    # A subsequent competing checkout can fail. Commit a due handoff separately
    # so that rollback cannot undo the next resident's hold and notification.
    ids = sorted({item["machine_id"] for item in items})
    if not ids:
        return
    placeholders = ", ".join(["%s"] * len(ids))
    with booking_transaction() as cursor:
        cursor.execute(
            f"""SELECT DISTINCT e.machine_id FROM waitlist_entry e
                JOIN tenant t ON t.building_id = e.building_id AND t.tenant_id = %s
                JOIN waitlist_offer o USING (waitlist_id)
                WHERE e.machine_id IN ({placeholders}) AND o.status = 'active'
                  AND o.expires_at <= UTC_TIMESTAMP(6)""",
            (tenant_id, *ids),
        )
        expired = cursor.fetchall()
        if expired:
            update_lines(cursor, lock_machines(cursor, expired))
