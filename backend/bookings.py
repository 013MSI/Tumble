import re
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, g, request
from mysql.connector import Error as MySQLError

if __package__:
    from .db import get_db
else:
    from db import get_db


bookings = Blueprint("bookings", __name__, url_prefix="/api/bookings")
MYSQL_INT_MAX = 2_147_483_647
START_TIMESTAMP = re.compile(
    r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?"
    r"(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
    re.ASCII,
)


class BookingError(Exception):
    def __init__(self, message, status):
        super().__init__(message)
        self.status = status


@bookings.errorhandler(BookingError)
def booking_error(error):
    return {"error": str(error)}, error.status


@bookings.errorhandler(MySQLError)
def booking_database_error(error):
    current_app.logger.error("Booking database operation failed", exc_info=error)
    return {"error": "Booking database operation failed"}, 500


@bookings.before_request
def identify_demo_tenant():
    # The demo header is only for local testing until login supplies the tenant.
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


def lock_tenant(cursor, tenant_id):
    cursor.execute(
        "SELECT building_id, booking_capacity FROM tenant WHERE tenant_id = %s FOR UPDATE",
        (tenant_id,),
    )
    tenant = cursor.fetchone()
    if tenant is None:
        raise BookingError("Tenant not found", 404)
    return tenant


def lock_machine(cursor, machine_id):
    cursor.execute(
        "SELECT building_id, duration_min, cost, status FROM machine WHERE machine_id = %s FOR UPDATE",
        (machine_id,),
    )
    machine = cursor.fetchone()
    if machine is None:
        raise BookingError("Machine not found", 404)
    return machine


def database_now(cursor):
    cursor.execute("SELECT UTC_TIMESTAMP(6) AS now_utc")
    return cursor.fetchone()["now_utc"]


def booking_response(booking):
    return {
        **booking,
        "start_at": booking["start_at"].isoformat(timespec="seconds") + "Z",
        "end_at": booking["end_at"].isoformat(timespec="seconds") + "Z",
    }


@bookings.post("")
def create_booking():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise BookingError("Expected a JSON object", 400)
    machine_id = data.get("machine_id")
    if type(machine_id) is not int or not 1 <= machine_id <= MYSQL_INT_MAX:
        raise BookingError("machine_id must be a positive MySQL INT", 400)
    start_at = parse_start_at(data.get("start_at"))
    tenant_id = g.booking_tenant_id

    with booking_transaction() as cursor:
        # Every booking write takes the tenant lock before the machine lock.
        tenant = lock_tenant(cursor, tenant_id)
        machine = lock_machine(cursor, machine_id)
        if tenant["building_id"] != machine["building_id"]:
            raise BookingError("Machine belongs to another building", 403)
        if machine["status"] == "out_of_order":
            raise BookingError("Machine is out of order", 409)

        now = database_now(cursor)
        if start_at <= now:
            raise BookingError("start_at must be in the future", 400)
        try:
            end_at = start_at + timedelta(minutes=machine["duration_min"])
        except OverflowError:
            raise BookingError("The booking end time is outside the supported range", 400) from None

        cursor.execute(
            """
            SELECT COUNT(*) AS active_bookings FROM booking
            WHERE tenant_id = %s AND status = 'booked' AND end_at > %s
            """,
            (tenant_id, now),
        )
        if cursor.fetchone()["active_bookings"] >= tenant["booking_capacity"]:
            raise BookingError("Tenant has reached booking capacity", 409)

        cursor.execute(
            """
            SELECT booking_id FROM booking
            WHERE machine_id = %s AND status = 'booked' AND start_at < %s AND end_at > %s
            LIMIT 1
            """,
            (machine_id, end_at, start_at),
        )
        if cursor.fetchone() is not None:
            raise BookingError("Machine is already booked during this time", 409)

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


@bookings.post("/<int:booking_id>/cancel")
def cancel_booking(booking_id):
    if not 1 <= booking_id <= MYSQL_INT_MAX:
        raise BookingError("booking_id must be a positive MySQL INT", 400)
    tenant_id = g.booking_tenant_id

    with booking_transaction() as cursor:
        lock_tenant(cursor, tenant_id)
        cursor.execute(
            "SELECT machine_id FROM booking WHERE booking_id = %s AND tenant_id = %s",
            (booking_id, tenant_id),
        )
        reservation = cursor.fetchone()
        if reservation is None:
            raise BookingError("Booking not found", 404)

        lock_machine(cursor, reservation["machine_id"])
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
