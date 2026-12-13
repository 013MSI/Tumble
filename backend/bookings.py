import re
from contextlib import contextmanager
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from zoneinfo import ZoneInfo

from flask import Blueprint, current_app, g, request, session
from mysql.connector import Error as MySQLError

if __package__:
    from .cart import HOLD_DURATION, MAX_MACHINES, read_holds, remove_holds, replace_holds
    from .db import get_db
else:
    from cart import HOLD_DURATION, MAX_MACHINES, read_holds, remove_holds, replace_holds
    from db import get_db


bookings = Blueprint("bookings", __name__, url_prefix="/api/bookings")
checkout = Blueprint("checkout", __name__, url_prefix="/api/checkout")
resident = Blueprint("resident", __name__, url_prefix="/api/resident")
MYSQL_INT_MAX = 2_147_483_647
# Three days of hourly starts, plus the dryer times that follow a cart's washers.
MAX_AVAILABILITY_STARTS = 100
START_TIMESTAMP = re.compile(
    r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?"
    r"(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
    re.ASCII,
)
CHECKOUT_ID = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
    re.ASCII | re.IGNORECASE,
)
EXPECTED_TOTAL = re.compile(r"[0-9]{1,5}(?:\.[0-9]{1,2})?", re.ASCII)
CHECK_IN_WINDOW = timedelta(minutes=5)
BUILDING_TIMEZONE = ZoneInfo("America/New_York")


class BookingError(Exception):
    def __init__(self, message, status, code=None):
        super().__init__(message)
        self.status = status
        self.code = code


@resident.errorhandler(BookingError)
@checkout.errorhandler(BookingError)
@bookings.errorhandler(BookingError)
def booking_error(error):
    body = {"error": str(error)}
    if error.code:
        body["code"] = error.code
    return body, error.status


@resident.errorhandler(MySQLError)
@checkout.errorhandler(MySQLError)
@bookings.errorhandler(MySQLError)
def booking_database_error(error):
    if error.errno in (1205, 1213):  # Lock wait timeout or deadlock. The transaction was rolled back.
        return {"error": "The booking changed during your request. Refresh and try again.",
                "code": "booking_conflict"}, 409
    current_app.logger.error("Booking database operation failed", exc_info=error)
    return {"error": "Booking database operation failed"}, 500


@resident.after_request
def prevent_resident_response_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@bookings.before_request
def identify_demo_tenant():
    # Keep this testing route opt-in. Resident checkout uses the signed session.
    if not current_app.config["TUMBLE_BOOKING_DEMO"] or request.remote_addr not in ("127.0.0.1", "::1"):
        raise BookingError("Not found", 404)
    if request.method == "OPTIONS":
        return

    tenant_id = request.headers.get("X-Tenant-ID")
    if tenant_id is None:
        raise BookingError("X-Tenant-ID is required", 401)
    if not re.fullmatch(r"[0-9]{1,10}", tenant_id) or not 1 <= int(tenant_id) <= MYSQL_INT_MAX:
        raise BookingError("X-Tenant-ID must be a positive MySQL INT", 400)
    g.booking_tenant_id = int(tenant_id)


def booking_input():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise BookingError("Expected a JSON object", 400)
    return data


def parse_machine_id(value, field):
    if type(value) is not int or not 1 <= value <= MYSQL_INT_MAX:
        raise BookingError(f"{field} must be a positive MySQL INT", 400)
    return value


def parse_start_at(value, field="start_at"):
    timestamp = START_TIMESTAMP.fullmatch(value) if isinstance(value, str) else None
    if timestamp is not None:
        date_time, offset = timestamp.groups()
        try:
            # MySQL DATETIME stores these booking times at whole-second precision.
            date_time = datetime.fromisoformat(date_time + offset.replace("Z", "+00:00"))
            return date_time.astimezone(timezone.utc).replace(tzinfo=None)
        except (ValueError, OverflowError):
            pass
    raise BookingError(f"{field} must be an ISO 8601 timestamp with a timezone", 400)


def parse_availability_starts(values):
    if not 1 <= len(values) <= MAX_AVAILABILITY_STARTS:
        raise BookingError(f"Provide between 1 and {MAX_AVAILABILITY_STARTS} start_at values", 400)
    return [parse_start_at(value) for value in values]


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
        raise BookingError("Tenant not found", missing_status)
    return tenant


def get_booking_machine(cursor, machine_id, *, lock=False):
    query = (
        "SELECT building_id, type, duration_min, cost, status, open_hour, close_hour"
        " FROM machine WHERE machine_id = %s"
    )
    cursor.execute(query + (" FOR UPDATE" if lock else ""), (machine_id,))
    machine = cursor.fetchone()
    if machine is None:
        raise BookingError("Machine not found", 404)
    return machine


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


def utc_iso(timestamp):
    return timestamp.isoformat(timespec="seconds") + "Z"


def refund_percentage(start_at, now):
    time_remaining = start_at - now

    if time_remaining >= timedelta(hours=3):
        return 100

    if time_remaining >= timedelta(hours=1):
        return 50

    return 0


def calculate_refund(amount, start_at, now):
    percentage = refund_percentage(start_at, now)

    return (
        Decimal(str(amount))
        * Decimal(percentage)
        / Decimal("100")
    ).quantize(
        Decimal("0.01"),
        rounding=ROUND_HALF_UP,
    )


def checkout_refunds(rows, first_start, now):
    # Allocate the rounded group total in booking order. Each new line gets
    # the difference so two half-cent remainders become exactly one cent.
    paid = refunded = Decimal("0.00")
    allocations = {}
    for row in rows:
        refund = Decimal("0.00")
        if row["status"] == "booked" and row["payment_status"] == "paid" and row["amount"] is not None:
            # Refund only cash actually collected; redeemed points are returned
            # separately by the cancellation ledger transaction.
            paid += row["amount"] - Decimal(row.get("points_redeemed") or 0) / 100
            total = calculate_refund(paid, first_start, now)
            refund = total - refunded
            refunded = total
        allocations[row["booking_id"]] = refund
    return paid, refunded, allocations


def checkout_points_refunds(rows, refund_percent):
    """Half-up points restitution, rounded once across a paired checkout.

    A 25-point item refunded at 50% returns 13 points. Two such items
    return 25 points in all (13 + 12), not 26.
    """
    redeemed = restored = 0
    allocations = {}
    for row in rows:
        points = 0
        if row["status"] == "booked" and row["payment_status"] == "paid":
            redeemed += int(row.get("points_redeemed") or 0)
            rounded = int(
                (Decimal(redeemed) * Decimal(refund_percent) / Decimal(100))
                .quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            )
            points = rounded - restored
            restored = rounded
        allocations[row["booking_id"]] = points
    return redeemed, restored, allocations


def booking_response(booking):
    return {
        **booking,
        "start_at": utc_iso(booking["start_at"]),
        "end_at": utc_iso(booking["end_at"]),
    }


def check_machine_building(tenant, machine):
    if tenant["building_id"] != machine["building_id"]:
        raise BookingError("Machine belongs to another building", 403)


OUT_OF_SERVICE_MESSAGES = {
    "out_of_order": "Machine is out of order",
    "maintenance": "Machine is under maintenance",
}


def machine_out_of_service(machine):
    return machine["status"] in OUT_OF_SERVICE_MESSAGES


def check_machine_operational(machine):
    if machine_out_of_service(machine):
        raise BookingError(OUT_OF_SERVICE_MESSAGES[machine["status"]], 409)


def format_hour(hour):
    hour %= 24
    return f"{hour % 12 or 12} {'AM' if hour < 12 else 'PM'}"


def machine_hours_label(machine):
    return f"{format_hour(machine['open_hour'])} to {format_hour(machine['close_hour'])}"


def machine_day_bounds(machine, start_at):
    """Opening and closing times, as naive UTC, on the building-local day of start_at."""
    local_day = start_at.replace(tzinfo=timezone.utc).astimezone(BUILDING_TIMEZONE).date()
    midnight = datetime.combine(local_day, time())

    def to_utc(hour):
        local = (midnight + timedelta(hours=hour)).replace(tzinfo=BUILDING_TIMEZONE)
        return local.astimezone(timezone.utc).replace(tzinfo=None)

    return to_utc(machine["open_hour"]), to_utc(machine["close_hour"])


def within_machine_hours(machine, start_at, end_at):
    if machine["open_hour"] == 0 and machine["close_hour"] == 24:
        return True  # Open around the clock, so a late cycle may run past midnight.
    open_at, close_at = machine_day_bounds(machine, start_at)
    return open_at <= start_at and end_at <= close_at


def check_machine_hours(machine, machine_id, start_at, end_at):
    if not within_machine_hours(machine, start_at, end_at):
        raise BookingError(
            f"{machine['type'].title()} {machine_id} can be booked from {machine_hours_label(machine)}, "
            "and the cycle must finish by closing. Pick another time.",
            409,
            code="slot_unavailable",
        )


def check_machine_pair(machine_ids, machines):
    if len(machine_ids) == 2 and [machines[machine_id]["type"] for machine_id in machine_ids] != ["washer", "dryer"]:
        raise BookingError("An add-on dryer requires a washer and a dryer", 400)


def booking_end_at(start_at, machine):
    try:
        return start_at + timedelta(minutes=machine["duration_min"])
    except OverflowError:
        raise BookingError("The booking end time is outside the supported range", 400) from None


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
        raise BookingError("Tenant has reached booking capacity", 409, code="booking_capacity")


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


def check_machine_slot(cursor, machine_id, start_at, end_at, now):
    if machine_slot_taken(cursor, machine_id, start_at, end_at, now):
        raise BookingError("Machine is already booked during this time", 409)


def update_lines(cursor, machines, *, competing=False):
    # Call while holding the same machine locks used by checkout. This also
    # gives the next waiter priority if the previous offer has just expired.
    if __package__:
        from .waitlist import advance_machine
    else:
        from waitlist import advance_machine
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


def cart_offer(cursor, tenant_id, cart_id):
    cursor.execute(
        "SELECT * FROM waitlist_offer WHERE tenant_id = %s AND cart_id = %s",
        (tenant_id, cart_id),
    )
    return cursor.fetchone()


def reservation_intervals(machine_ids, machines, start_at):
    for machine_id in machine_ids:
        end_at = booking_end_at(start_at, machines[machine_id])
        yield machine_id, start_at, end_at
        start_at = end_at


@bookings.post("")
def create_booking():
    data = booking_input()
    machine_id = parse_machine_id(data.get("machine_id"), "machine_id")
    start_at = parse_start_at(data.get("start_at"))
    tenant_id = g.booking_tenant_id

    hand_off_expired_offers(tenant_id, [{"machine_id": machine_id}])
    with booking_transaction() as cursor:
        # Every booking write takes the tenant lock before the machine lock.
        tenant = get_booking_tenant(cursor, tenant_id, lock=True)
        machine = get_booking_machine(cursor, machine_id, lock=True)
        check_machine_building(tenant, machine)

        now = database_now(cursor)
        check_machine_operational(machine)
        if start_at <= now:
            raise BookingError("start_at must be in the future", 400)
        end_at = booking_end_at(start_at, machine)
        check_machine_hours(machine, machine_id, start_at, end_at)
        settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=[machine_id])
        update_lines(cursor, {machine_id: machine}, competing=True)
        check_capacity(cursor, tenant_id, tenant["booking_capacity"], now, 1)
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
        booking = {
            "booking_id": booking_id,
            "machine_id": machine_id,
            "start_at": start_at,
            "end_at": end_at,
            "status": "booked",
            "payment_id": cursor.lastrowid,
            "amount": format(amount, ".2f"),
        }
    return booking_response(booking), 201


def existing_checkout(cursor, tenant_id, checkout_id):
    cursor.execute(
        """
        SELECT b.booking_id, b.machine_id, m.type AS machine_type, b.start_at, b.end_at,
               b.status AS booking_status, p.payment_id, p.amount, p.points_redeemed, p.payment_status
        FROM booking AS b
        JOIN machine AS m ON m.machine_id = b.machine_id
        LEFT JOIN payment AS p ON p.booking_id = b.booking_id
        WHERE b.tenant_id = %s AND b.checkout_id = %s
        ORDER BY b.start_at, b.booking_id
        """,
        (tenant_id, checkout_id),
    )
    return cursor.fetchall()


def checkout_receipt(checkout_id, rows):
    return {
        "checkout_id": checkout_id,
        "total": format(sum(booking["amount"] for booking in rows), ".2f"),
        "points_redeemed": sum(int(booking.get("points_redeemed", 0)) for booking in rows),
        "cash_paid": format(
            sum((booking["amount"] - Decimal(booking.get("points_redeemed", 0)) / 100) for booking in rows),
            ".2f",
        ),
        "bookings": [
            booking_response({**booking, "amount": format(booking["amount"], ".2f")})
            for booking in rows
        ],
    }


def record_paid_booking(cursor, tenant_id, checkout_id, reservation, paid_at, points_redeemed=0):
    cursor.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, checkout_id)
        VALUES (%s, %s, %s, %s, %s)
        """,
        (tenant_id, reservation["machine_id"], reservation["start_at"], reservation["end_at"], checkout_id),
    )
    booking_id = cursor.lastrowid
    # The 20% gross commission is recorded before Tumble funds points discounts.
    dev_revenue = (reservation["amount"] * Decimal("0.20")).quantize(
        Decimal("0.01"), ROUND_HALF_UP,
    )
    cursor.execute(
        "INSERT INTO payment (booking_id, amount, dev_revenue, points_redeemed, payment_status, paid_at) "
        "VALUES (%s, %s, %s, %s, 'paid', %s)",
        (booking_id, reservation["amount"], dev_revenue, points_redeemed, paid_at),
    )
    payment_id = cursor.lastrowid
    if points_redeemed:
        cursor.execute(
            "INSERT INTO tenant_points_ledger (tenant_id, booking_id, event, points_delta, created_at) "
            "VALUES (%s, %s, 'redeemed', %s, %s)",
            (tenant_id, booking_id, -points_redeemed, paid_at),
        )
    return {
        **reservation,
        "booking_id": booking_id,
        "payment_id": payment_id,
        "points_redeemed": points_redeemed,
        "payment_status": "paid",
    }


def parse_uuid(value, field):
    if not isinstance(value, str) or CHECKOUT_ID.fullmatch(value) is None:
        raise BookingError(f"{field} must be a version 4 UUID", 400)
    return value.lower()


def parse_amount(value, field):
    if not isinstance(value, str) or EXPECTED_TOTAL.fullmatch(value) is None:
        raise BookingError(f"{field} must be a nonnegative decimal string with at most two places", 400)
    return Decimal(value)


def parse_cart_items(values, *, checkout_snapshot=False):
    if not isinstance(values, list) or not 1 <= len(values) <= MAX_MACHINES:
        raise BookingError(f"Select between 1 and {MAX_MACHINES} machines", 400)
    items = []
    slots = set()
    for value in values:
        if not isinstance(value, dict):
            raise BookingError("Each cart item must be an object", 400)
        machine_id = parse_machine_id(value.get("machine_id"), "machine_id")
        start_at = parse_start_at(value.get("start_at"))
        # One machine can appear several times, each at its own start time.
        if (machine_id, start_at) in slots:
            raise BookingError("Choose each machine time only once per checkout", 400)
        slots.add((machine_id, start_at))
        item = {"machine_id": machine_id, "start_at": start_at}
        if checkout_snapshot:
            if value.get("machine_type") not in ("washer", "dryer"):
                raise BookingError("machine_type must be washer or dryer", 400)
            item.update(
                machine_type=value["machine_type"],
                end_at=parse_start_at(value.get("end_at"), "end_at"),
                amount=parse_amount(value.get("amount"), "amount"),
            )
        items.append(item)
    # New receipts and retries must agree even if the UI has reordered the cart.
    return sorted(items, key=lambda item: (item["start_at"], item["machine_id"]))


def read_checkout_selection(data):
    if "cart_id" in data or "items" in data:
        if any(field in data for field in ("machine_id", "dryer_id", "start_at")):
            raise BookingError("Use either a cart or a single-machine selection", 400)
        return parse_uuid(data.get("cart_id"), "cart_id"), parse_cart_items(data.get("items"), checkout_snapshot=True)

    # Stored single/paired requests can still be retried, including after a deployment.
    machine_id = parse_machine_id(data.get("machine_id"), "machine_id")
    items = [{"machine_id": machine_id, "start_at": parse_start_at(data.get("start_at"))}]
    dryer_id = data.get("dryer_id")
    if dryer_id is not None:
        items.append({"machine_id": parse_machine_id(dryer_id, "dryer_id")})
        if dryer_id == machine_id:
            raise BookingError("dryer_id must identify a different machine", 400)
    return None, items


def require_resident_id(*, expected_id=None):
    identity = session.get("user")
    tenant_id = identity.get("id") if isinstance(identity, dict) else None
    if type(tenant_id) is not int or not 1 <= tenant_id <= MYSQL_INT_MAX:
        raise BookingError("Login required", 401)
    if expected_id is not None and (identity.get("role") != "tenant" or str(tenant_id) != expected_id):
        raise BookingError(
            "Your account changed. Review the booking again with your current account.",
            409,
            code="checkout_account_changed",
        )
    if identity.get("role") != "tenant":
        raise BookingError("Resident access required", 403)
    return tenant_id


def lock_machines(cursor, items):
    machine_ids = sorted({item["machine_id"] for item in items})
    return {machine_id: get_booking_machine(cursor, machine_id, lock=True) for machine_id in machine_ids}


def check_cart_overlap(reservations):
    # Holds in the same cart don't block each other in machine_slot_taken,
    # so two times on one machine must be checked against each other here.
    for index, first in enumerate(reservations):
        for second in reservations[index + 1:]:
            if (
                first["machine_id"] == second["machine_id"]
                and first["start_at"] < second["end_at"] and second["start_at"] < first["end_at"]
            ):
                label = f"{first['machine_type'].title()} {first['machine_id']}"
                raise BookingError(
                    f"Your {label} times overlap. Pick another time.", 409, code="slot_unavailable"
                )


def validate_selection(cursor, tenant_id, tenant, machines, items, now, cart_id):
    machine_ids = list(dict.fromkeys(item["machine_id"] for item in items))
    for machine_id in machine_ids:
        machine = machines[machine_id]
        check_machine_building(tenant, machine)
        if cart_id and machine_out_of_service(machine):
            label = f"{machine['type'].title()} {machine_id}"
            raise BookingError(f"{label} is out of service. Pick another machine.", 409, code="slot_unavailable")
        check_machine_operational(machine)
    if cart_id is None:
        check_machine_pair(machine_ids, machines)
    settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=machine_ids)
    check_capacity(cursor, tenant_id, tenant["booking_capacity"], now, len(items), exclude_cart=cart_id)

    reservations = []
    for item in items:
        machine_id = item["machine_id"]
        machine = machines[machine_id]
        # Only legacy add-on dryers omit their start.
        start_at = item["start_at"] if "start_at" in item else reservations[-1]["end_at"]
        if start_at <= now:
            raise BookingError("start_at must be in the future", 400)
        end_at = booking_end_at(start_at, machine)
        check_machine_hours(machine, machine_id, start_at, end_at)
        if machine_slot_taken(cursor, machine_id, start_at, end_at, now, exclude_hold=(tenant_id, cart_id)):
            label = f"{machine['type'].title()} {machine_id}"
            raise BookingError(f"{label} is already booked or held at that time.", 409, code="slot_unavailable")
        reservations.append({
            "machine_id": machine_id,
            "machine_type": machine["type"],
            "start_at": start_at,
            "end_at": end_at,
            "amount": machine["cost"],
        })
    check_cart_overlap(reservations)
    return reservations


def precise_utc_iso(timestamp):
    return timestamp.isoformat(timespec="microseconds") + "Z"


def cart_response(cursor, tenant_id, tenant, cart_id, now):
    rows = read_holds(cursor, tenant_id, cart_id, now)
    return {
        "cart_id": cart_id,
        "server_time": precise_utc_iso(now),
        "expires_at": precise_utc_iso(rows[0]["expires_at"]) if rows else None,
        "remaining_capacity": remaining_capacity(cursor, tenant_id, tenant["booking_capacity"], now),
        "items": [
            {
                "machine_id": row["machine_id"],
                "machine_type": row["machine_type"],
                "start_at": utc_iso(row["start_at"]),
                "end_at": utc_iso(row["end_at"]),
                "amount": format(row["amount"], ".2f"),
            }
            for row in rows
        ],
    }


def cart_expired():
    return BookingError("Your hold expired. Check availability again.", 409, code="cart_expired")


def cart_changed():
    return BookingError("Your cart changed. Review the machines and times again.", 409, code="cart_changed")


def cart_deadline(previous, expected_deadline, now):
    # One deadline covers every line. A delayed edit must never create a fresh hold.
    if not previous:
        if expected_deadline is not None:
            raise cart_expired()
        return now + HOLD_DURATION
    deadline = previous[0]["expires_at"]
    if expected_deadline != precise_utc_iso(deadline):
        raise cart_changed()
    return deadline


def check_cart_snapshot(previous, expected_items):
    # The deadline stays fixed across edits, so a second tab can still have an
    # outdated list. Compare the original selections while holding the tenant lock.
    if expected_items is None:
        return
    expected = [] if expected_items == [] else parse_cart_items(expected_items)
    current = [{"machine_id": row["machine_id"], "start_at": row["start_at"]} for row in previous]
    if expected != current:
        raise cart_changed()


@resident.route("/cart/<cart_id>", methods=["GET", "PUT", "DELETE"])
@resident.delete("/cart/<cart_id>/<int:machine_id>")
def resident_cart(cart_id, machine_id=None):
    tenant_id = require_resident_id(expected_id=request.headers.get("X-Checkout-Resident-ID"))
    cart_id = parse_uuid(cart_id, "cart_id")
    start_at = None
    if machine_id is not None:
        parse_machine_id(machine_id, "machine_id")
        # With several times on one machine, start_at picks the one to release.
        if "start_at" in request.args:
            start_at = parse_start_at(request.args["start_at"])
    has_body = request.method == "PUT" or (request.method == "DELETE" and bool(request.get_data()))
    data = booking_input() if has_body else {}
    items = parse_cart_items(data.get("items")) if request.method == "PUT" else []

    if items:
        hand_off_expired_offers(tenant_id, items)
    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        now = database_now(cursor)
        if request.method in ("PUT", "DELETE"):
            if cart_offer(cursor, tenant_id, cart_id):
                raise BookingError("Use the waitlist to manage this offer.", 409, code="offer_cart")
            previous = read_holds(cursor, tenant_id, cart_id, now)
            machines = lock_machines(cursor, previous + items)
            # While waiting for the machines, a hold can expire or a manager
            # can release it by taking the machine out of service.
            now = database_now(cursor)
            previous = read_holds(cursor, tenant_id, cart_id, now)
            if request.method == "PUT" or data.get("expires_at") is not None:
                deadline = cart_deadline(previous, data.get("expires_at"), now)
            check_cart_snapshot(previous, data.get("expected_items"))
        if request.method == "PUT":
            update_lines(cursor, machines, competing=True)
            reservations = validate_selection(cursor, tenant_id, tenant, machines, items, now, cart_id)
            replace_holds(cursor, tenant_id, cart_id, reservations, now, deadline)
        else:
            if request.method == "DELETE":
                remove_holds(cursor, tenant_id, cart_id, machine_id, start_at)
            settle_bookings(cursor, now, tenant_id=tenant_id)
        return cart_response(cursor, tenant_id, tenant, cart_id, now)


def replay_checkout(checkout_id, existing, items, expected_total, requested_points=0):
    cancelled = sum(booking["booking_status"] == "cancelled" for booking in existing)
    if cancelled == len(existing):
        raise BookingError("This checkout was cancelled", 409, code="checkout_cancelled")
    if cancelled:
        raise BookingError(
            "Some bookings were cancelled. Check History for your remaining bookings and refunds.",
            409, code="checkout_partially_cancelled",
        )
    if any(booking["payment_id"] is None for booking in existing):
        raise BookingError("This checkout has an incomplete payment record", 409)
    # Compare every normalized field reviewed by the resident. Old requests only
    # supplied a machine ID and the first start time, so compare those fields for them.
    if (
        len(existing) != len(items)
        or any(row[key] != value for row, item in zip(existing, items) for key, value in item.items())
        or sum(booking["amount"] for booking in existing) != expected_total
        or sum(int(booking.get("points_redeemed") or 0) for booking in existing) != requested_points
    ):
        raise BookingError("This checkout ID was already used for a different selection", 409)
    for booking in existing:
        del booking["booking_status"]
    return checkout_receipt(checkout_id, existing)


@checkout.post("")
def create_checkout():
    tenant_id = require_resident_id(expected_id=request.headers.get("X-Checkout-Resident-ID"))
    data = booking_input()
    checkout_id = parse_uuid(data.get("checkout_id"), "checkout_id")
    expected_total = parse_amount(data.get("expected_total"), "expected_total")
    cart_id, items = read_checkout_selection(data)
    # Points must be bound to this exact checkout attempt and its UUID.
    requested_points = data.get("points_to_redeem", 0)
    if type(requested_points) is not int or not 0 <= requested_points <= 1_000_000:
        raise BookingError("points_to_redeem must be a nonnegative integer", 400)

    if not cart_id:
        hand_off_expired_offers(tenant_id, items)
    with booking_transaction() as cursor:
        # Retry before looking for holds: a successful payment already consumed them.
        tenant = get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        existing = existing_checkout(cursor, tenant_id, checkout_id)
        if existing:
            return replay_checkout(checkout_id, existing, items, expected_total, requested_points), 200

        machines = lock_machines(cursor, items)
        offer = cart_offer(cursor, tenant_id, cart_id) if cart_id else None
        if not cart_id:
            update_lines(cursor, machines, competing=True)
        now = database_now(cursor)
        if offer and (offer["status"] != "active" or offer["expires_at"] <= now or offer["start_at"] <= now):
            raise BookingError("This waitlist offer has ended.", 409, code="offer_expired")
        if cart_id:
            holds = read_holds(cursor, tenant_id, cart_id, now)
            if not holds:
                raise cart_expired()
            if len(holds) != len(items) or any(
                hold[key] != item[key]
                for hold, item in zip(holds, items)
                for key in ("machine_id", "start_at", "end_at")
            ):
                raise cart_changed()

        reservations = validate_selection(cursor, tenant_id, tenant, machines, items, now, cart_id)
        if sum(row["amount"] for row in reservations) != expected_total or (
            cart_id and any(row["amount"] != item["amount"] for row, item in zip(reservations, items))
        ):
            raise BookingError("A price changed. Review the current prices before paying.", 409, code="price_changed")
        if cart_id and reservations != items:
            raise cart_changed()

        # Lock order: resident -> machines -> booking/payment -> points ledger.
        # This and the resident wallet serialize awards and deductions under the
        # same resident lock, so concurrent checkouts cannot overspend points.
        if requested_points:
            if __package__:
                from .rewards import award_completed_bookings, point_balance, allocate_redemption
            else:
                from rewards import award_completed_bookings, point_balance, allocate_redemption
            award_completed_bookings(cursor, tenant_id, now)
            if requested_points > point_balance(cursor, tenant_id):
                raise BookingError("Your points balance changed. Review your discount.", 409,
                                   code="points_balance_changed")
            if requested_points > int(expected_total * 100):
                raise BookingError("You cannot redeem more points than your total.", 400)
            distribution = allocate_redemption([row["amount"] for row in reservations], requested_points)
        else:
            distribution = [0] * len(reservations)

        paid = [
            record_paid_booking(cursor, tenant_id, checkout_id, reservation, now, redemption)
            for reservation, redemption in zip(reservations, distribution)
        ]
        if offer:
            if __package__:
                from .waitlist import finish_offer
            else:
                from waitlist import finish_offer
            if offer["expires_at"] <= database_now(cursor):
                raise BookingError("This waitlist offer has ended.", 409, code="offer_expired")
            finish_offer(cursor, offer, "claimed")
        elif cart_id:
            remove_holds(cursor, tenant_id, cart_id)
    return checkout_receipt(checkout_id, paid), 201


@bookings.post("/<int:booking_id>/cancel")
def cancel_booking(booking_id):
    if not 1 <= booking_id <= MYSQL_INT_MAX:
        raise BookingError("booking_id must be a positive MySQL INT", 400)
    tenant_id = g.booking_tenant_id

    with booking_transaction() as cursor:
        get_booking_tenant(cursor, tenant_id, lock=True)
        cursor.execute(
            "SELECT machine_id FROM booking WHERE booking_id = %s AND tenant_id = %s",
            (booking_id, tenant_id),
        )
        reservation = cursor.fetchone()
        if reservation is None:
            raise BookingError("Booking not found", 404)

        machine = get_booking_machine(cursor, reservation["machine_id"], lock=True)
        cursor.execute(
            """
            SELECT booking_id, machine_id, start_at, end_at, status FROM booking
            WHERE booking_id = %s AND tenant_id = %s FOR UPDATE
            """,
            (booking_id, tenant_id),
        )
        booking = cursor.fetchone()
        if booking is None:
            raise BookingError("Booking not found", 404)
        if booking["status"] == "cancelled":
            return booking_response(booking)
        if booking["status"] != "booked":
            raise BookingError("Only booked reservations can be cancelled", 409)

        cursor.execute(
            "SELECT payment_status FROM payment WHERE booking_id = %s FOR UPDATE",
            (booking_id,),
        )
        payment = cursor.fetchone()
        if booking["start_at"] <= database_now(cursor):
            raise BookingError("This booking has already started", 409)
        if payment is None or payment["payment_status"] != "pending":
            raise BookingError("Only bookings with a pending payment can be cancelled", 409)

        cursor.execute("UPDATE booking SET status = 'cancelled' WHERE booking_id = %s", (booking_id,))
        booking["status"] = "cancelled"
        update_lines(cursor, {reservation["machine_id"]: machine})

    return booking_response(booking)


def query_machine_id(field, *, optional=False):
    values = request.args.getlist(field)
    if optional and not values:
        return None
    if len(values) != 1 or re.fullmatch(r"[0-9]{1,10}", values[0]) is None:
        raise BookingError(f"{field} must be a positive MySQL INT", 400)
    return parse_machine_id(int(values[0]), field)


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


@resident.get("/availability")
def resident_availability():
    tenant_id = require_resident_id()
    cart_id = parse_uuid(request.args["cart_id"], "cart_id") if "cart_id" in request.args else None
    machine_id = query_machine_id("machine_id")
    dryer_id = query_machine_id("dryer_id", optional=True)
    machine_ids = [machine_id]
    if dryer_id is not None:
        if dryer_id == machine_id:
            raise BookingError("dryer_id must identify a different machine", 400)
        machine_ids.append(dryer_id)

    starts = parse_availability_starts(request.args.getlist("start_at"))

    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, missing_status=401)
        machines = {selected_id: get_booking_machine(cursor, selected_id) for selected_id in machine_ids}
        for machine in machines.values():
            check_machine_building(tenant, machine)
        check_machine_pair(machine_ids, machines)
        now = database_now(cursor)
        settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=machine_ids)
        # Residents at their booking limit may still look at times. Holding a
        # cart and checking out enforce the limit.
        slots = [
            {
                "start_at": utc_iso(start_at),
                "available": slot_available(
                    cursor, machine_ids, machines, start_at, now, exclude_hold=(tenant_id, cart_id)
                ),
            }
            for start_at in starts
        ]
    return {"slots": slots}


BOOKING_HISTORY_QUERY = """
    SELECT b.booking_id, b.machine_id, m.type AS machine_type,
           b.start_at, b.end_at, b.status, b.checkout_id,
           p.payment_id, p.amount, p.points_redeemed, p.payment_status, p.paid_at,
           c.cancelled_at, c.refund_percent, c.refund_amount, c.reason,
           -- A subquery, so FOR UPDATE on the outer query does not lock the ledger.
           (SELECT l.points_delta FROM tenant_points_ledger AS l
            WHERE l.booking_id = b.booking_id AND l.event = 'returned') AS points_returned
    FROM booking AS b
    JOIN machine AS m ON m.machine_id = b.machine_id
    LEFT JOIN payment AS p ON p.booking_id = b.booking_id
    LEFT JOIN booking_cancellation AS c
        ON c.booking_id = b.booking_id
"""



def history_entry(booking):
    payment_id = booking.pop("payment_id")
    amount = booking.pop("amount")
    payment_status = booking.pop("payment_status")
    points_redeemed = booking.pop("points_redeemed") or 0
    paid_at = booking.pop("paid_at")

    cancelled_at = booking.pop("cancelled_at")
    refund_percent = booking.pop("refund_percent")
    refund_amount = booking.pop("refund_amount")
    reason = booking.pop("reason")
    points_returned = booking.pop("points_returned") or 0

    payment = None

    if payment_id is not None:
        payment = {
            "payment_id": payment_id,
            "amount": format(amount, ".2f"),
            "cash_amount": format(amount - Decimal(points_redeemed) / 100, ".2f"),
            "points_redeemed": points_redeemed,
            "status": payment_status,
            "paid_at": utc_iso(paid_at) if paid_at is not None else None,
        }

    result = booking_response({
        **booking,
        "payment": payment,
    })

    if cancelled_at is not None:
        result["cancellation"] = {
            "cancelled_at": utc_iso(cancelled_at),
            "refund_percent": refund_percent,
            "refund_amount": format(refund_amount, ".2f"),
            "points_returned": points_returned,
        }
        if reason is not None:
            result["cancellation"]["reason"] = reason

    return result


def resident_cancellation_rows(rows, booking_id):
    """Outages have their own refunds and don't set the remaining checkout's cutoff."""
    if not rows:
        raise BookingError("Booking not found", 404)
    remaining = [row for row in rows if row["reason"] not in OUT_OF_SERVICE_MESSAGES]
    if not any(row["booking_id"] == booking_id for row in remaining):
        # A stale button for the failed machine must never cancel its siblings.
        raise BookingError(
            "This machine went out of service. Review your updated bookings.",
            409, code="booking_not_cancellable",
        )
    return remaining


CANCELLATION_SCOPES = ("checkout", "booking")


def cancellation_scope(value):
    """'checkout' cancels every remaining machine; 'booking' just the one selected."""
    if value is None:
        return "checkout"
    if value not in CANCELLATION_SCOPES:
        raise BookingError("scope must be 'checkout' or 'booking'", 400)
    return value


def scoped_cancellation_rows(rows, booking_id, scope):
    # A single booking is cancelled on its own terms: its own start time sets
    # the cutoff and the refund, and the rest of its checkout stays booked.
    rows = resident_cancellation_rows(rows, booking_id)
    if scope == "booking":
        return [row for row in rows if row["booking_id"] == booking_id]
    # "Cancel all" covers the machines still booked. Machines the resident
    # already cancelled one at a time keep their own refund and cutoff. When
    # everything is cancelled, the full list makes a repeated request a no-op.
    return [row for row in rows if row["status"] != "cancelled"] or rows


@resident.get("/bookings/<int:booking_id>/cancellation-quote")
def quote_resident_cancellation(booking_id):
    tenant_id = require_resident_id()

    if not 1 <= booking_id <= MYSQL_INT_MAX:
        raise BookingError("Invalid booking ID", 400)
    cancel_scope = cancellation_scope(request.args.get("scope"))

    with get_db().cursor(dictionary=True) as cursor:
        get_booking_tenant(
            cursor, tenant_id, missing_status=401
        )

        cursor.execute(
            """
            SELECT checkout_id
            FROM booking
            WHERE tenant_id = %s AND booking_id = %s
            """,
            (tenant_id, booking_id),
        )

        selected = cursor.fetchone()

        if selected is None:
            raise BookingError("Booking not found", 404)

        if selected["checkout_id"] is None:
            scope = (
                "WHERE b.tenant_id = %s "
                "AND b.booking_id = %s"
            )
            params = (tenant_id, booking_id)
        else:
            scope = (
                "WHERE b.tenant_id = %s "
                "AND b.checkout_id = %s"
            )
            params = (
                tenant_id,
                selected["checkout_id"],
            )

        cursor.execute(
            BOOKING_HISTORY_QUERY
            + f"{scope} ORDER BY b.start_at, b.booking_id",
            params,
        )

        rows = scoped_cancellation_rows(cursor.fetchall(), booking_id, cancel_scope)

        if any(row["status"] != "booked" for row in rows):
            raise BookingError(
                "Only booked reservations can be cancelled",
                409,
                code="booking_not_cancellable",
            )

        now = database_now(cursor)
        first_start = rows[0]["start_at"]

        if first_start <= now:
            raise BookingError(
                "This booking has already started",
                409,
                code="booking_started",
            )

        percentage = refund_percentage(first_start, now)

        paid_total, refund_total, allocations = checkout_refunds(rows, first_start, now)
        points_paid, points_refund, point_allocations = checkout_points_refunds(rows, percentage)
        items = [
            {
                "booking_id": key,
                "refund_amount": format(value, ".2f"),
                "points_refund": point_allocations[key],
            }
            for key, value in allocations.items()
        ]

        return {
            "refund_percent": percentage,
            "paid_total": format(paid_total, ".2f"),
            "refund_total": format(refund_total, ".2f"),
            "points_paid_total": points_paid,
            "points_refund_total": points_refund,
            "quoted_at": utc_iso(now),
            "bookings": items,
        }


@resident.post("/bookings/<int:booking_id>/cancel")
def cancel_resident_booking(booking_id):
    tenant_id = require_resident_id()

    if not 1 <= booking_id <= MYSQL_INT_MAX:
        raise BookingError(
            "booking_id must be a positive MySQL INT", 400
        )

    data = booking_input()
    cancel_scope = cancellation_scope(data.get("scope"))

    expected_refund = data.get("expected_refund_total")
    expected_points = data.get("expected_points_refund_total")
    if expected_points is not None and (
        type(expected_points) is not int or not 0 <= expected_points <= 1_000_000
    ):
        raise BookingError("expected_points_refund_total must be a nonnegative integer", 400)
    expected_ids = data.get("expected_booking_ids")
    if expected_ids is not None and (
        not isinstance(expected_ids, list) or not 1 <= len(expected_ids) <= MAX_MACHINES
        or any(type(value) is not int or not 1 <= value <= MYSQL_INT_MAX for value in expected_ids)
        or len(set(expected_ids)) != len(expected_ids)
    ):
        raise BookingError("expected_booking_ids must contain distinct booking IDs", 400)

    if expected_refund is not None:
        if (
            not isinstance(expected_refund, str)
            or EXPECTED_TOTAL.fullmatch(expected_refund) is None
        ):
            raise BookingError(
                "expected_refund_total must be a decimal amount",
                400,
            )

        expected_refund = Decimal(expected_refund)

    with booking_transaction() as cursor:

        get_booking_tenant(
            cursor, tenant_id, lock=True, missing_status=401
        )

        cursor.execute(
            """
            SELECT checkout_id FROM booking
            WHERE tenant_id = %s AND booking_id = %s
            """,
            (tenant_id, booking_id),
        )

        selected = cursor.fetchone()

        if selected is None:
            raise BookingError("Booking not found", 404)

        checkout_id = selected["checkout_id"]

        if checkout_id is None:
            scope = (
                "WHERE b.tenant_id = %s AND b.booking_id = %s"
            )
            params = (tenant_id, booking_id)
        else:
            scope = (
                "WHERE b.tenant_id = %s AND b.checkout_id = %s"
            )
            params = (tenant_id, checkout_id)

        # Preserve the existing database lock order:
        # resident, machines, then bookings.
        cursor.execute(
            f"""
            SELECT b.machine_id FROM booking AS b
            {scope}
            ORDER BY b.machine_id
            """,
            params,
        )

        machines = lock_machines(cursor, cursor.fetchall())

        reservation_query = (
            BOOKING_HISTORY_QUERY
            + f"{scope} ORDER BY b.start_at, b.booking_id FOR UPDATE"
        )

        cursor.execute(reservation_query, params)
        rows = scoped_cancellation_rows(cursor.fetchall(), booking_id, cancel_scope)
        # Even a $0 quote can go stale if the composition of the checkout changed.
        if expected_ids is not None and set(expected_ids) != {row["booking_id"] for row in rows}:
            raise BookingError(
                "Your bookings changed. Review the latest quote.",
                409, code="refund_quote_changed",
            )

        # Prevent duplicate cancellation and refunds.
        if all(row["status"] == "cancelled" for row in rows):
            return {
                "bookings": [history_entry(row) for row in rows]
            }

        if any(
            row["status"] not in ("booked", "cancelled")
            for row in rows
        ):
            raise BookingError(
                "Only booked reservations can be cancelled",
                409,
                code="booking_not_cancellable",
            )

        if any(
            row["payment_status"] not in ("paid", "pending", None)
            for row in rows
            if row["status"] == "booked"
        ):
            raise BookingError(
                "The payment cannot be cancelled in its current state",
                409,
            )

        # Use database time to prevent client clock manipulation.
        now = database_now(cursor)
        first_start = rows[0]["start_at"]

        if first_start <= now:
            raise BookingError(
                "This booking has already started",
                409,
                code="booking_started",
            )

        
        refund_percent = refund_percentage(first_start, now)

        _, actual_refund_total, allocations = checkout_refunds(rows, first_start, now)
        _, actual_points_refund, point_allocations = checkout_points_refunds(rows, refund_percent)

        # Legacy cash-only clients may cancel without a quote; a points-assisted
        # checkout must confirm BOTH cash and points, even when one value is zero.
        points_assisted = any(
            row["status"] == "booked" and row["payment_status"] == "paid"
            and int(row.get("points_redeemed") or 0) > 0 for row in rows
        )
        if (points_assisted and (expected_refund is None or expected_points is None)) or (
            expected_points is not None and expected_refund is None
        ):
            raise BookingError("Both cash and points refund quotes are required.", 400)

        if (expected_refund is not None and expected_refund != actual_refund_total) or (
            expected_points is not None and expected_points != actual_points_refund
        ):
            raise BookingError(
                "Cash or points refund changed. Review the latest quote.",
                409, code="refund_quote_changed",
            )

        for row in rows:
            if row["status"] == "cancelled":
                continue

            refund_amount = allocations[row["booking_id"]]

            # Use exactly the quoted half-up allocation under the tenant lock.
            return_points = point_allocations[row["booking_id"]]
            if return_points:
                cursor.execute(
                    "INSERT INTO tenant_points_ledger (tenant_id, booking_id, event, points_delta, created_at) "
                    "VALUES (%s, %s, 'returned', %s, %s)",
                    (tenant_id, row["booking_id"], return_points, now),
                )

            # Record the cancellation regardless of refund amount.
            cursor.execute(
                """
                INSERT INTO booking_cancellation
                    (booking_id, cancelled_at,
                     refund_percent, refund_amount)
                VALUES (%s, %s, %s, %s)
                """,
                (
                    row["booking_id"],
                    now,
                    refund_percent,
                    refund_amount,
                ),
            )

            # Release the machine's reserved time slot.
            cursor.execute(
                """
                UPDATE booking
                SET status = 'cancelled'
                WHERE booking_id = %s
                """,
                (row["booking_id"],),
            )

            # A zero-refund cancellation retains its paid status.
            # A positive refund is recorded as simulated/refunded.
            if refund_amount > 0 or return_points:
                cursor.execute(
                    """
                    UPDATE payment
                    SET payment_status = 'refunded'
                    WHERE booking_id = %s
                      AND payment_status = 'paid'
                    """,
                    (row["booking_id"],),
                )

        # Report the machines this request covered, now cancelled.
        update_lines(cursor, machines)
        covered = {row["booking_id"] for row in rows}
        cursor.execute(reservation_query, params)
        updated = [
            row for row in resident_cancellation_rows(cursor.fetchall(), booking_id)
            if row["booking_id"] in covered
        ]

    return {
        "bookings": [history_entry(row) for row in updated]
    }

@resident.get("/history")
def resident_history():
    tenant_id = require_resident_id()
    with booking_transaction() as cursor:
        get_booking_tenant(cursor, tenant_id, missing_status=401)
        settle_bookings(cursor, database_now(cursor), tenant_id=tenant_id)
        cursor.execute(
            BOOKING_HISTORY_QUERY + """
            WHERE b.tenant_id = %s
            ORDER BY b.start_at DESC, b.booking_id DESC
            """,
            (tenant_id,),
        )
        rows = cursor.fetchall()
    return {"bookings": [history_entry(booking) for booking in rows]}
