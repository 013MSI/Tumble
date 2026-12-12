import re
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP

from flask import Blueprint, current_app, g, request, session
from mysql.connector import Error as MySQLError

if __package__:
    from .db import get_db
else:
    from db import get_db


bookings = Blueprint("bookings", __name__, url_prefix="/api/bookings")
checkout = Blueprint("checkout", __name__, url_prefix="/api/checkout")
resident = Blueprint("resident", __name__, url_prefix="/api/resident")
MYSQL_INT_MAX = 2_147_483_647
MAX_AVAILABILITY_STARTS = 50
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


def parse_start_at(value):
    timestamp = START_TIMESTAMP.fullmatch(value) if isinstance(value, str) else None
    if timestamp is not None:
        date_time, offset = timestamp.groups()
        try:
            # MySQL DATETIME stores these booking times at whole-second precision.
            date_time = datetime.fromisoformat(date_time + offset.replace("Z", "+00:00"))
            return date_time.astimezone(timezone.utc).replace(tzinfo=None)
        except (ValueError, OverflowError):
            pass
    raise BookingError("start_at must be an ISO 8601 timestamp with a timezone", 400)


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
    query = "SELECT building_id, type, duration_min, cost, status FROM machine WHERE machine_id = %s"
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


def check_machine_pair(machine_ids, machines):
    if len(machine_ids) == 2 and [machines[machine_id]["type"] for machine_id in machine_ids] != ["washer", "dryer"]:
        raise BookingError("An add-on dryer requires a washer and a dryer", 400)


def booking_end_at(start_at, machine):
    try:
        return start_at + timedelta(minutes=machine["duration_min"])
    except OverflowError:
        raise BookingError("The booking end time is outside the supported range", 400) from None


def remaining_capacity(cursor, tenant_id, capacity, now):
    if current_app.config.get("TUMBLE_UNLIMITED_BOOKINGS"):
        return None

    cursor.execute(
        """
        SELECT COUNT(*) AS active_bookings FROM booking
        WHERE tenant_id = %s AND status = 'booked' AND end_at > %s
        """,
        (tenant_id, now),
    )
    return max(0, capacity - cursor.fetchone()["active_bookings"])


def check_capacity(cursor, tenant_id, capacity, now, requested_count):
    remaining = remaining_capacity(cursor, tenant_id, capacity, now)
    if remaining is not None and requested_count > remaining:
        raise BookingError("Tenant has reached booking capacity", 409, code="booking_capacity")


def machine_slot_taken(cursor, machine_id, start_at, end_at):
    cursor.execute(
        """
        SELECT booking_id FROM booking
        WHERE machine_id = %s AND status = 'booked' AND start_at < %s AND end_at > %s
        LIMIT 1
        """,
        (machine_id, end_at, start_at),
    )
    return cursor.fetchone() is not None


def check_machine_slot(cursor, machine_id, start_at, end_at):
    if machine_slot_taken(cursor, machine_id, start_at, end_at):
        raise BookingError("Machine is already booked during this time", 409)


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
        settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=[machine_id])
        check_capacity(cursor, tenant_id, tenant["booking_capacity"], now, 1)
        check_machine_slot(cursor, machine_id, start_at, end_at)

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
    # The list price is retained; commission applies only to cash collected.
    cash_amount = reservation["amount"] - Decimal(points_redeemed) / 100
    dev_revenue = (cash_amount * Decimal("0.20")).quantize(Decimal("0.01"), ROUND_HALF_UP)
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


def read_checkout_selection():
    data = booking_input()
    checkout_id = data.get("checkout_id")
    if not isinstance(checkout_id, str) or CHECKOUT_ID.fullmatch(checkout_id) is None:
        raise BookingError("checkout_id must be a version 4 UUID", 400)
    checkout_id = checkout_id.lower()
    machine_id = parse_machine_id(data.get("machine_id"), "machine_id")
    dryer_id = data.get("dryer_id")
    machine_ids = [machine_id]
    if dryer_id is not None:
        machine_ids.append(parse_machine_id(dryer_id, "dryer_id"))
        if dryer_id == machine_id:
            raise BookingError("dryer_id must identify a different machine", 400)

    start_at = parse_start_at(data.get("start_at"))
    quoted_total = data.get("expected_total")
    if not isinstance(quoted_total, str) or EXPECTED_TOTAL.fullmatch(quoted_total) is None:
        raise BookingError("expected_total must be a nonnegative decimal string with at most two places", 400)
    expected_total = Decimal(quoted_total)
    return checkout_id, machine_ids, start_at, expected_total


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


@checkout.post("")
def create_checkout():
    tenant_id = require_resident_id(expected_id=request.headers.get("X-Checkout-Resident-ID"))
    checkout_id, machine_ids, start_at, expected_total = read_checkout_selection()
    # A checkout attempt saves the requested discount alongside its checkout UUID.
    # Never accept an invented/negative/overlarge balance from the client.
    data = request.get_json(silent=True)
    requested_points = data.get("points_to_redeem", 0)
    if type(requested_points) is not int or not 0 <= requested_points <= 1_000_000:
        raise BookingError("points_to_redeem must be a nonnegative integer", 400)

    with booking_transaction() as cursor:
        # Requests from the same resident serialize before checking the checkout ID.
        tenant = get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        existing = existing_checkout(cursor, tenant_id, checkout_id)
        if existing:
            if any(booking["booking_status"] == "cancelled" for booking in existing):
                raise BookingError("This checkout was cancelled", 409, code="checkout_cancelled")
            if any(booking["payment_id"] is None for booking in existing):
                raise BookingError("This checkout has an incomplete payment record", 409)
            if (
                [booking["machine_id"] for booking in existing] != machine_ids
                or existing[0]["start_at"] != start_at
                or sum(booking["amount"] for booking in existing) != expected_total
                or sum(booking["points_redeemed"] for booking in existing) != requested_points
            ):
                raise BookingError("This checkout ID was already used for a different selection", 409)
            for booking in existing:
                del booking["booking_status"]
            return checkout_receipt(checkout_id, existing), 200

        # Lock shared machines in ID order, even if the dryer runs after the washer.
        machines = {machine_id: get_booking_machine(cursor, machine_id, lock=True) for machine_id in sorted(machine_ids)}
        for machine in machines.values():
            check_machine_building(tenant, machine)
        check_machine_pair(machine_ids, machines)

        now = database_now(cursor)
        for machine in machines.values():
            check_machine_operational(machine)
        if start_at <= now:
            raise BookingError("start_at must be in the future", 400)
        settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=machine_ids)
        check_capacity(cursor, tenant_id, tenant["booking_capacity"], now, len(machine_ids))

        total = sum(machine["cost"] for machine in machines.values())
        if total != expected_total:
            raise BookingError("The total changed. Review the current prices before paying.", 409, code="price_changed")

        reservations = []
        for machine_id, cycle_start, cycle_end in reservation_intervals(machine_ids, machines, start_at):
            machine = machines[machine_id]
            check_machine_slot(cursor, machine_id, cycle_start, cycle_end)
            reservations.append({
                "machine_id": machine_id,
                "machine_type": machine["type"],
                "start_at": cycle_start,
                "end_at": cycle_end,
                "amount": machine["cost"],
            })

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

        get_booking_machine(cursor, reservation["machine_id"], lock=True)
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

    return booking_response(booking)


def query_machine_id(field, *, optional=False):
    values = request.args.getlist(field)
    if optional and not values:
        return None
    if len(values) != 1 or re.fullmatch(r"[0-9]{1,10}", values[0]) is None:
        raise BookingError(f"{field} must be a positive MySQL INT", 400)
    return parse_machine_id(int(values[0]), field)


def slot_available(cursor, machine_ids, machines, start_at, now):
    if start_at <= now or any(machine_out_of_service(machine) for machine in machines.values()):
        return False
    return not any(
        machine_slot_taken(cursor, machine_id, cycle_start, cycle_end)
        for machine_id, cycle_start, cycle_end in reservation_intervals(machine_ids, machines, start_at)
    )


@resident.get("/availability")
def resident_availability():
    tenant_id = require_resident_id()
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
        check_capacity(cursor, tenant_id, tenant["booking_capacity"], now, len(machine_ids))
        slots = [
            {"start_at": utc_iso(start_at), "available": slot_available(cursor, machine_ids, machines, start_at, now)}
            for start_at in starts
        ]
    return {"slots": slots}


BOOKING_HISTORY_QUERY = """
    SELECT b.booking_id, b.machine_id, m.type AS machine_type,
           b.start_at, b.end_at, b.status, b.checkout_id,
           p.payment_id, p.amount, p.points_redeemed, p.payment_status, p.paid_at,
           c.cancelled_at, c.refund_percent, c.refund_amount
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
        }

    return result



@resident.get("/bookings/<int:booking_id>/cancellation-quote")
def quote_resident_cancellation(booking_id):
    tenant_id = require_resident_id()

    if not 1 <= booking_id <= MYSQL_INT_MAX:
        raise BookingError("Invalid booking ID", 400)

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

        rows = cursor.fetchall()

        if not rows:
            raise BookingError("Booking not found", 404)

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

        paid_total = Decimal("0.00")
        refund_total = Decimal("0.00")
        items = []

        for row in rows:
            refund = Decimal("0.00")

            if (
                row["payment_status"] == "paid"
                and row["amount"] is not None
            ):
                cash_amount = row["amount"] - Decimal(row.get("points_redeemed") or 0) / 100
                paid_total += cash_amount
                refund = calculate_refund(
                    cash_amount, first_start, now
                )

            refund_total += refund

            items.append({
                "booking_id": row["booking_id"],
                "refund_amount": format(refund, ".2f"),
            })

        return {
            "refund_percent": percentage,
            "paid_total": format(paid_total, ".2f"),
            "refund_total": format(refund_total, ".2f"),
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

    expected_refund = data.get("expected_refund_total")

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

        for reservation in cursor.fetchall():
            get_booking_machine(
                cursor, reservation["machine_id"], lock=True
            )

        reservation_query = (
            BOOKING_HISTORY_QUERY
            + f"{scope} ORDER BY b.start_at, b.booking_id FOR UPDATE"
        )

        cursor.execute(reservation_query, params)
        rows = cursor.fetchall()

        if not rows:
            raise BookingError("Booking not found", 404)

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

        actual_refund_total = sum(
            (
                calculate_refund(
                    row["amount"] - Decimal(row.get("points_redeemed") or 0) / 100,
                    first_start, now
                )
                for row in rows
                if (
                    row["status"] == "booked"
                    and row["payment_status"] == "paid"
                    and row["amount"] is not None
                )
            ),
            Decimal("0.00"),
        )

        if (
            expected_refund is not None
            and expected_refund != actual_refund_total
        ):
            raise BookingError(
                "Refund amount changed. Review the latest quote.",
                409,
                code="refund_quote_changed",
            )


        for row in rows:
            if row["status"] == "cancelled":
                continue

            # Only money actually paid can be refunded.
            if (
                row["payment_status"] == "paid"
                and row["amount"] is not None
            ):
                refund_amount = calculate_refund(
                    row["amount"] - Decimal(row.get("points_redeemed") or 0) / 100,
                    first_start, now
                )
            else:
                refund_amount = Decimal("0.00")

            # Restore proportional points once, with the existing cancellation
            # lock and transaction. No return on a zero-refund cancellation.
            points_used = int(row.get("points_redeemed") or 0)
            return_points = points_used * refund_percent // 100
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

        cursor.execute(reservation_query, params)
        updated = cursor.fetchall()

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
