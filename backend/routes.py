import re
from collections import defaultdict
from decimal import Decimal

from flask import Blueprint, request

if __package__:
    from .auth import current_account
    from .bookings import (
        MYSQL_INT_MAX, BookingError, booking_end_at, booking_error, booking_transaction, database_now,
        get_booking_tenant, machine_out_of_service, parse_availability_starts, parse_start_at, remaining_capacity,
        settle_bookings, utc_iso, within_machine_hours,
    )
    from .db import get_db
    from .notifications import notify_building_residents
    from .outages import cancel_machine_bookings
else:
    from auth import current_account
    from bookings import (
        MYSQL_INT_MAX, BookingError, booking_end_at, booking_error, booking_transaction, database_now,
        get_booking_tenant, machine_out_of_service, parse_availability_starts, parse_start_at, remaining_capacity,
        settle_bookings, utc_iso, within_machine_hours,
    )
    from db import get_db
    from notifications import notify_building_residents
    from outages import cancel_machine_bookings

health = Blueprint("health", __name__)
machines = Blueprint("machines", __name__, url_prefix="/api")
buildings = Blueprint("buildings", __name__, url_prefix="/api")
NO_STORE_HEADERS = {"Cache-Control": "no-store"}
MACHINE_COLUMNS = "machine_id, building_id, type, cost, duration_min, status, open_hour, close_hour"
# What residents and managers see. in_use is never stored: it means a reservation covers the current time.
MACHINE_STATUSES = ("available", "in_use", "maintenance", "out_of_order")
# What a manager can set.
SERVICE_STATUSES = ("available", "maintenance", "out_of_order")
MACHINE_TYPES = ("washer", "dryer")
MAX_MACHINE_COST = Decimal("9999.99")
MAX_CYCLE_MINUTES = 240
DEFAULT_OPEN_HOUR = 7
DEFAULT_CLOSE_HOUR = 22
COST_PATTERN = re.compile(r"[0-9]{1,4}(?:\.[0-9]{1,2})?", re.ASCII)

machines.register_error_handler(BookingError, booking_error)
buildings.register_error_handler(BookingError, booking_error)


def require_manager():
    account = current_account()
    if not account:
        raise BookingError("Login required", 401)
    if account["role"] != "manager":
        raise BookingError("Manager access required", 403)
    return account


def json_object(message):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise BookingError(message, 400)
    return data


def read_building_details():
    data = json_object("Invalid building details")
    name = data.get("name", "")
    address = data.get("address", "")
    if not isinstance(name, str) or not isinstance(address, str):
        raise BookingError("Invalid building details", 400)
    name = name.strip()
    address = address.strip()
    if not name or not address or len(name) > 100 or len(address) > 255:
        raise BookingError("Invalid building name or address", 400)
    return name, address


def parse_machine_cost(cost):
    if type(cost) in (int, float):
        cost = str(cost)
    if not isinstance(cost, str) or COST_PATTERN.fullmatch(cost.strip()) is None:
        raise BookingError(f"cost must be between 0.00 and {MAX_MACHINE_COST} with at most two decimal places", 400)
    return Decimal(cost.strip())


def read_machine_fields(data, *, partial):
    """Validate a manager's machine fields. Unsupported values are rejected before they reach MySQL."""
    fields = {}

    if "type" in data or not partial:
        if data.get("type") not in MACHINE_TYPES:
            raise BookingError("type must be washer or dryer", 400)
        fields["type"] = data["type"]

    if "cost" in data or not partial:
        fields["cost"] = parse_machine_cost(data.get("cost"))

    if "duration_min" in data or not partial:
        duration = data.get("duration_min")
        if type(duration) is not int or not 1 <= duration <= MAX_CYCLE_MINUTES:
            raise BookingError(f"duration_min must be a whole number from 1 to {MAX_CYCLE_MINUTES}", 400)
        fields["duration_min"] = duration

    if "status" in data or not partial:
        status = data.get("status", "available")
        if status not in SERVICE_STATUSES:
            raise BookingError("status must be available, maintenance, or out_of_order", 400)
        fields["status"] = status

    fields.update(read_hours(data, partial=True))
    if not partial:
        fields.setdefault("open_hour", DEFAULT_OPEN_HOUR)
        fields.setdefault("close_hour", DEFAULT_CLOSE_HOUR)

    if not fields:
        raise BookingError("Provide at least one of type, cost, duration_min, status, open_hour, or close_hour", 400)
    return fields


def read_hours(data, *, partial):
    """Booking hours are whole hours in the building's local time: open 0-23, close 1-24."""
    hours = {}
    for field, low, high in (("open_hour", 0, 23), ("close_hour", 1, 24)):
        if field in data or not partial:
            value = data.get(field)
            if type(value) is not int or not low <= value <= high:
                raise BookingError(f"{field} must be a whole hour from {low} to {high}", 400)
            hours[field] = value
    return hours


def check_machine_schedule(machine):
    if machine["open_hour"] >= machine["close_hour"]:
        raise BookingError("Closing time must be after opening time", 400)
    if machine["duration_min"] > (machine["close_hour"] - machine["open_hour"]) * 60:
        raise BookingError(
            f"A {machine['duration_min']}-minute cycle doesn't fit between opening and closing. Widen the hours.", 400
        )


def bookings_outside_hours(cursor, machines_by_id, now):
    """Count upcoming paid bookings that fall outside each machine's (new) hours. They stay valid."""
    if not machines_by_id:
        return 0
    placeholders = ", ".join(["%s"] * len(machines_by_id))
    cursor.execute(
        f"""
        SELECT machine_id, start_at, end_at FROM booking
        WHERE status = 'booked' AND end_at > %s AND machine_id IN ({placeholders})
        """,
        (now, *machines_by_id),
    )
    return sum(
        not within_machine_hours(machines_by_id[row["machine_id"]], row["start_at"], row["end_at"])
        for row in cursor.fetchall()
    )


@health.route("/")
def home():
    return {"message": "Backend is running "}


@buildings.get("/buildings")
def list_buildings():
    """List buildings so residents can pick theirs when signing up."""
    with get_db().cursor(dictionary=True) as cursor:
        cursor.execute("SELECT building_id, name, address FROM building ORDER BY name")
        rows = cursor.fetchall()

    return {"buildings": rows}


def manager_has_building(cursor, manager_id, building_id):
    cursor.execute(
        "SELECT building_id FROM manager_building WHERE manager_id = %s AND building_id = %s",
        (manager_id, building_id),
    )
    return cursor.fetchone() is not None


def building_machine_schedule(cursor, building_id, now):
    cursor.execute(
        """
        SELECT b.machine_id,
               MAX(CASE WHEN b.start_at <= %s THEN b.end_at END) AS active_booking_until,
               MIN(CASE WHEN b.start_at > %s THEN b.start_at END) AS next_booking_at,
               COUNT(*) AS reservation_count
        FROM booking AS b
        JOIN machine AS m ON m.machine_id = b.machine_id
        WHERE m.building_id = %s AND b.status = 'booked' AND b.end_at > %s
        GROUP BY b.machine_id
        """,
        (now, now, building_id, now),
    )
    return {row["machine_id"]: row for row in cursor.fetchall()}


def count_building_open_slots(cursor, building_id, machines, starts, now, dryer_starts=()):
    future_starts = {start for start in starts if start > now}
    dryer_options = future_starts.union(start for start in dryer_starts if start > now)
    working_machines = [machine for machine in machines if not machine_out_of_service(machine)]
    if not dryer_options or not working_machines:
        return {}

    earliest_start = min(dryer_options)
    latest_start = max(dryer_options)
    longest_cycle = max(working_machines, key=lambda machine: machine["duration_min"])
    latest_end = booking_end_at(latest_start, longest_cycle)
    # Fetch the building's booked windows once for all candidate machines and starts.
    cursor.execute(
        """
        SELECT b.machine_id, b.start_at, b.end_at
        FROM booking AS b
        JOIN machine AS m ON m.machine_id = b.machine_id
        WHERE m.building_id = %s AND b.status = 'booked'
          AND b.start_at < %s AND b.end_at > %s
        UNION ALL
        SELECT h.machine_id, h.start_at, h.end_at
        FROM booking_hold AS h
        JOIN machine AS m ON m.machine_id = h.machine_id
        WHERE m.building_id = %s AND h.expires_at > %s
          AND h.start_at < %s AND h.end_at > %s
        UNION ALL
        SELECT w.machine_id, w.start_at, w.end_at
        FROM maintenance_window AS w JOIN machine AS m ON m.machine_id = w.machine_id
        WHERE m.building_id = %s AND w.start_at < %s AND w.end_at > %s
        """,
        (building_id, latest_end, earliest_start, building_id, now, latest_end, earliest_start, building_id, latest_end, earliest_start),
    )
    windows = defaultdict(list)
    for row in cursor.fetchall():
        windows[row["machine_id"]].append((row["start_at"], row["end_at"]))

    counts = {}
    for machine in working_machines:
        machine_id = machine["machine_id"]
        booked_windows = windows[machine_id]
        count = 0
        options = dryer_options if machine["type"] == "dryer" else future_starts
        for start_at in options:
            end_at = booking_end_at(start_at, machine)
            if not within_machine_hours(machine, start_at, end_at):
                continue
            if not any(booked_start < end_at and booked_end > start_at for booked_start, booked_end in booked_windows):
                count += 1
        counts[machine_id] = count
    return counts


def optional_utc_iso(value):
    return utc_iso(value) if value is not None else None


def live_machine_status(machine):
    if machine_out_of_service(machine):
        return machine["status"]
    return "in_use" if machine["active_booking_until"] is not None else "available"


@machines.after_request
def prevent_machine_response_caching(response):
    response.headers.update(NO_STORE_HEADERS)
    return response


@machines.get("/machines")
def list_machines():
    account = current_account()

    if not account:
        return {"error": "Login required"}, 401

    conditions = []
    params = []

    building_id = account["building_id"]

    if "building_id" in request.args:
        building_id = request.args.get("building_id", type=int)
        if building_id is None or not 1 <= building_id <= 2_147_483_647:
            return {"error": "building_id must be a positive MySQL INT"}, 400

    if account["role"] == "manager":
        with get_db().cursor(dictionary=True) as cursor:
            if not manager_has_building(cursor, account["id"], building_id):
                return {"error": "Building access denied"}, 403
    elif building_id != account["building_id"]:
        return {"error": "Building access denied"}, 403

    conditions.append("building_id = %s")
    params.append(building_id)

    machine_type = request.args.get("type")
    if machine_type is not None:
        if machine_type not in ("washer", "dryer"):
            return {"error": "type must be washer or dryer"}, 400
        conditions.append("type = %s")
        params.append(machine_type)

    status = request.args.get("status")
    if status is not None and status not in MACHINE_STATUSES:
        return {"error": "status must be " + ", ".join(MACHINE_STATUSES[:-1]) + ", or " + MACHINE_STATUSES[-1]}, 400

    start_values = request.args.getlist("start_at")
    starts = parse_availability_starts(start_values) if start_values else None
    dryer_values = request.args.getlist("dryer_start_at")
    dryer_starts = parse_availability_starts(dryer_values) if dryer_values else []

    query = "SELECT " + MACHINE_COLUMNS + " FROM machine"
    query += " WHERE " + " AND ".join(conditions)
    query += " ORDER BY machine_id"

    tenant_id = account["id"] if account["role"] == "tenant" else None
    # Finish the account and access lookups before starting the booking transaction.
    get_db().commit()
    with booking_transaction() as cursor:
        cursor.execute(query, tuple(params))
        rows = cursor.fetchall()
        now = database_now(cursor)
        settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=[machine["machine_id"] for machine in rows])
        schedule = building_machine_schedule(cursor, building_id, now)
        for machine in rows:
            reservation = schedule.get(machine["machine_id"], {})
            machine["active_booking_until"] = optional_utc_iso(reservation.get("active_booking_until"))
            machine["next_booking_at"] = optional_utc_iso(reservation.get("next_booking_at"))
            machine["reservation_count"] = reservation.get("reservation_count", 0)
            machine["service_status"] = machine["status"]
            machine["status"] = live_machine_status(machine)

        if status is not None:
            rows = [machine for machine in rows if machine["status"] == status]

        if starts is not None:
            open_slots = count_building_open_slots(cursor, building_id, rows, starts, now, dryer_starts)
            for machine in rows:
                machine["open_slot_count"] = open_slots.get(machine["machine_id"], 0)

        result = {"machines": rows}
        if tenant_id is not None:
            tenant = get_booking_tenant(cursor, tenant_id, missing_status=401)
            result["remaining_capacity"] = remaining_capacity(cursor, tenant_id, tenant["booking_capacity"], now)

    return result


@buildings.route("/manager/buildings", methods=["GET", "POST"])
def manager_buildings():
    account = current_account()

    if not account:
        return {"error": "Login required"}, 401

    if account["role"] != "manager":
        return {"error": "Manager access required"}, 403

    manager_id = account["id"]
    connection = get_db()

    with connection.cursor(dictionary=True) as cursor:
        if request.method == "POST":
            name, address = read_building_details()

            cursor.execute(
                "INSERT INTO building (name, address) VALUES (%s, %s)",
                (name, address),
            )
            building_id = cursor.lastrowid

            cursor.execute(
                "INSERT INTO manager_building (manager_id, building_id) VALUES (%s, %s)",
                (manager_id, building_id),
            )

            connection.commit()

            return {
                "building_id": building_id,
                "name": name,
                "address": address,
            }, 201

        cursor.execute(
            """
            SELECT b.building_id, b.name, b.address
            FROM building b
            JOIN manager_building mb ON b.building_id = mb.building_id
            WHERE mb.manager_id = %s
            ORDER BY b.name
            """,
            (manager_id,),
        )

        return {"buildings": cursor.fetchall()}


@buildings.route("/manager/buildings/<int:building_id>", methods=["PATCH", "DELETE"])
def manage_building(building_id):
    account = current_account()

    if not account:
        return {"error": "Login required"}, 401

    if account["role"] != "manager":
        return {"error": "Manager access required"}, 403

    manager_id = account["id"]
    connection = get_db()

    with connection.cursor(dictionary=True) as cursor:
        cursor.execute(
            "SELECT manager_id FROM manager WHERE manager_id = %s FOR UPDATE",
            (manager_id,),
        )
        cursor.fetchone()

        cursor.execute(
            "SELECT building_id FROM manager_building WHERE manager_id = %s FOR UPDATE",
            (manager_id,),
        )
        assigned = [row["building_id"] for row in cursor.fetchall()]

        if building_id not in assigned:
            return {"error": "Building access denied"}, 403

        if request.method == "PATCH":
            cursor.execute(
                "UPDATE manager SET building_id = %s WHERE manager_id = %s",
                (building_id, manager_id),
            )
        else:
            if len(assigned) == 1:
                return {"error": "Keep at least one building"}, 400

            remaining = [bid for bid in assigned if bid != building_id]

            cursor.execute(
                """
                UPDATE manager SET building_id = %s
                WHERE manager_id = %s AND building_id = %s
                """,
                (remaining[0], manager_id, building_id),
            )

            cursor.execute(
                "DELETE FROM manager_building WHERE manager_id = %s AND building_id = %s",
                (manager_id, building_id),
            )

        connection.commit()

    return {"message": "Building updated successfully"}


@buildings.put("/manager/buildings/<int:building_id>")
def edit_building(building_id):
    account = require_manager()
    name, address = read_building_details()
    connection = get_db()
    with connection.cursor(dictionary=True) as cursor:
        if not manager_has_building(cursor, account["id"], building_id):
            raise BookingError("Building access denied", 403)
        cursor.execute(
            "UPDATE building SET name = %s, address = %s WHERE building_id = %s",
            (name, address, building_id),
        )
        connection.commit()
    return {"building_id": building_id, "name": name, "address": address}


@buildings.put("/manager/buildings/<int:building_id>/machine-hours")
def set_building_machine_hours(building_id):
    """Give every machine in the building the same booking hours."""
    account = require_manager()
    hours = read_hours(json_object("Invalid booking hours"), partial=False)
    with manager_transaction() as cursor:
        if not manager_has_building(cursor, account["id"], building_id):
            raise BookingError("Building access denied", 403)
        cursor.execute(
            f"SELECT {MACHINE_COLUMNS} FROM machine WHERE building_id = %s ORDER BY machine_id FOR UPDATE",
            (building_id,),
        )
        machines_by_id = {machine["machine_id"]: {**machine, **hours} for machine in cursor.fetchall()}
        check_machine_schedule({"duration_min": 1, **hours})
        for machine in machines_by_id.values():
            check_machine_schedule(machine)
        cursor.execute(
            "UPDATE machine SET open_hour = %s, close_hour = %s WHERE building_id = %s",
            (hours["open_hour"], hours["close_hour"], building_id),
        )
        outside = bookings_outside_hours(cursor, machines_by_id, database_now(cursor))
    return {
        "building_id": building_id,
        **hours,
        "machines_updated": len(machines_by_id),
        "bookings_outside_hours": outside,
    }


def managed_machine(cursor, manager_id, machine_id):
    """Lock and return a machine in one of the manager's buildings."""
    cursor.execute(
        f"""
        SELECT {", ".join("m." + column.strip() for column in MACHINE_COLUMNS.split(","))}
        FROM machine AS m
        JOIN manager_building AS mb ON mb.building_id = m.building_id
        WHERE m.machine_id = %s AND mb.manager_id = %s
        FOR UPDATE
        """,
        (machine_id, manager_id),
    )
    machine = cursor.fetchone()
    if machine is None:
        raise BookingError("Machine not found", 404)
    return machine


def has_active_hold(cursor, machine_id):
    cursor.execute(
        "SELECT 1 FROM booking_hold WHERE machine_id = %s AND expires_at > UTC_TIMESTAMP(6) LIMIT 1",
        (machine_id,),
    )
    return cursor.fetchone() is not None


def upcoming_reservations(cursor, machine_id):
    cursor.execute(
        """
        SELECT COUNT(*) AS upcoming FROM booking
        WHERE machine_id = %s AND status = 'booked' AND end_at > UTC_TIMESTAMP()
        """,
        (machine_id,),
    )
    return cursor.fetchone()["upcoming"] or has_active_hold(cursor, machine_id)


def machine_response(machine):
    return {**machine, "cost": format(machine["cost"], ".2f")}


def manager_transaction():
    # End the read transaction left open by the account lookup before starting a fresh one.
    get_db().commit()
    return booking_transaction()


@machines.post("/manager/machines")
def add_machine():
    account = require_manager()
    fields = read_machine_fields(json_object("Invalid machine details"), partial=False)
    check_machine_schedule(fields)
    building_id = account["building_id"]
    with manager_transaction() as cursor:
        if not manager_has_building(cursor, account["id"], building_id):
            raise BookingError("Building access denied", 403)
        cursor.execute(
            """
            INSERT INTO machine (building_id, type, cost, duration_min, status, open_hour, close_hour)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                building_id, fields["type"], fields["cost"], fields["duration_min"], fields["status"],
                fields["open_hour"], fields["close_hour"],
            ),
        )
        machine = {"machine_id": cursor.lastrowid, "building_id": building_id, **fields}
    return machine_response(machine), 201


@machines.patch("/manager/machines/<int:machine_id>")
def edit_machine(machine_id):
    account = require_manager()
    data = json_object("Invalid machine details")
    fields = read_machine_fields(data, partial=True)
    offline = "status" in fields and machine_out_of_service(fields)
    expected_count = data.get("expected_reservation_count")
    if "expected_reservation_count" in data:
        if not offline or type(expected_count) is not int or expected_count < 0:
            raise BookingError("Provide a nonnegative expected_reservation_count when taking a machine offline", 400)
    with manager_transaction() as cursor:
        machine = managed_machine(cursor, account["id"], machine_id)
        updated = {**machine, **fields}
        check_machine_schedule(updated)
        if fields.get("type", machine["type"]) != machine["type"] and upcoming_reservations(cursor, machine_id):
            raise BookingError("This machine has upcoming reservations, so its type can't change", 409)
        duration_changed = fields.get("duration_min", machine["duration_min"]) != machine["duration_min"]
        if duration_changed and has_active_hold(cursor, machine_id):
            raise BookingError("Wait until the resident’s cart hold ends to change the cycle length.", 409)
        if offline:
            updated["outage"] = cancel_machine_bookings(cursor, machine, fields["status"], expected_count=expected_count)
        # Column names come from read_machine_fields, never from the request.
        assignments = ", ".join(f"{column} = %s" for column in fields)
        cursor.execute(
            f"UPDATE machine SET {assignments} WHERE machine_id = %s",
            (*fields.values(), machine_id),
        )
        if "open_hour" in fields or "close_hour" in fields:
            updated["bookings_outside_hours"] = bookings_outside_hours(
                cursor, {machine_id: updated}, database_now(cursor)
            )
    return machine_response(updated)


@machines.delete("/manager/machines/<int:machine_id>")
def remove_machine(machine_id):
    account = require_manager()
    with manager_transaction() as cursor:
        managed_machine(cursor, account["id"], machine_id)
        # Deleting a machine would cascade to its bookings and payments and change past reports.
        cursor.execute("SELECT 1 FROM booking WHERE machine_id = %s LIMIT 1", (machine_id,))
        if cursor.fetchone() is not None:
            raise BookingError(
                "This machine has booking history, so it can't be removed. Mark it Unavailable instead.", 409
            )
        if has_active_hold(cursor, machine_id):
            raise BookingError("This machine is held in a resident’s cart. Try again after the hold expires.", 409)
        cursor.execute("DELETE FROM machine WHERE machine_id = %s", (machine_id,))
    return {"machine_id": machine_id, "removed": True}


@machines.post("/manager/machines/<int:machine_id>/maintenance-windows")
def schedule_maintenance(machine_id):
    account = require_manager()
    data = json_object("Invalid maintenance window")
    start = parse_start_at(data.get("start_at"))
    end = parse_start_at(data.get("end_at"), "end_at")
    with manager_transaction() as cursor:
        machine = managed_machine(cursor, account["id"], machine_id)
        now = database_now(cursor)
        if start <= now or end <= start:
            raise BookingError("Choose a future start and a later end", 400)
        settle_bookings(cursor, now, machine_ids=[machine_id])
        cursor.execute("SELECT 1 FROM maintenance_window WHERE machine_id=%s AND start_at < %s AND end_at > %s LIMIT 1", (machine_id, end, start))
        if cursor.fetchone():
            raise BookingError("Maintenance windows overlap", 409)
        cursor.execute("INSERT INTO maintenance_window (machine_id,start_at,end_at) VALUES (%s,%s,%s)", (machine_id,start,end))
        # Same refund rules as an outage: cash actually paid is refunded and redeemed points are returned.
        result = cancel_machine_bookings(cursor, machine, "maintenance", window=(start, end))
        cursor.execute("INSERT INTO announcement (building_id,message,created_at) VALUES (%s,%s,%s)", (machine["building_id"], f"Machine {machine_id}: scheduled maintenance from {utc_iso(start)} to {utc_iso(end)}.", now))
    return {"cancelled_count": result["cancelled_count"], "refund_total": result["refund_total"]}, 201


@buildings.post("/manager/announcements")
def post_announcement():
    account = require_manager()
    data = json_object("Invalid announcement")
    building_id = data.get("building_id", account["building_id"])
    if type(building_id) is not int or not 1 <= building_id <= MYSQL_INT_MAX:
        raise BookingError("building_id must be a positive MySQL INT", 400)
    message = data["message"].strip() if isinstance(data.get("message"), str) else ""
    if not 1 <= len(message) <= 500:
        raise BookingError("Enter a message of 1–500 characters", 400)
    with manager_transaction() as cursor:
        # Hold the active building and assignment stable if another tab switches buildings.
        cursor.execute(
            """
            SELECT m.building_id FROM manager AS m
            JOIN manager_building AS mb ON mb.manager_id = m.manager_id
            WHERE m.manager_id = %s AND mb.building_id = %s
            FOR SHARE
            """,
            (account["id"], building_id),
        )
        manager = cursor.fetchone()
        if manager is None:
            raise BookingError("Building access denied", 403)
        if manager["building_id"] != building_id:
            raise BookingError("The active building changed. Check the building and try again.", 409)

        # announcement.created_at stores whole seconds. Use exactly that time for the bell, too.
        created_at = database_now(cursor).replace(microsecond=0)
        cursor.execute(
            "INSERT INTO announcement (building_id, message, created_at) VALUES (%s, %s, %s)",
            (building_id, message, created_at),
        )
        recipient_count = notify_building_residents(cursor, building_id, message, created_at)
    return {"message": message, "recipient_count": recipient_count}, 201


@buildings.get("/resident/announcements")
def resident_announcements():
    account = current_account()
    if not account:
        raise BookingError("Login required", 401)
    if account["role"] != "tenant":
        raise BookingError("Resident access required", 403)
    with get_db().cursor(dictionary=True) as cursor:
        cursor.execute("SELECT announcement_id,message FROM announcement WHERE building_id=%s ORDER BY announcement_id DESC LIMIT 10", (account["building_id"],))
        return {"announcements": cursor.fetchall()}, 200, NO_STORE_HEADERS
