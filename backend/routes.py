import re
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from flask import Blueprint, request

if __package__:
    from .auth import current_account
    from .bookings import (
        BookingError, booking_end_at, booking_error, booking_transaction, database_now,
        get_booking_tenant, machine_out_of_service, parse_availability_starts, remaining_capacity,
        settle_bookings, utc_iso,
    )
    from .db import get_db
else:
    from auth import current_account
    from bookings import (
        BookingError, booking_end_at, booking_error, booking_transaction, database_now,
        get_booking_tenant, machine_out_of_service, parse_availability_starts, remaining_capacity,
        settle_bookings, utc_iso,
    )
    from db import get_db

health = Blueprint("health", __name__)
machines = Blueprint("machines", __name__, url_prefix="/api")
buildings = Blueprint("buildings", __name__, url_prefix="/api")
NO_STORE_HEADERS = {"Cache-Control": "no-store"}
REPORT_DAYS = 7
MACHINE_COLUMNS = "machine_id, building_id, type, cost, duration_min, status"
# What residents and managers see. in_use is never stored: it means a reservation covers the current time.
MACHINE_STATUSES = ("available", "in_use", "maintenance", "out_of_order")
# What a manager can set.
SERVICE_STATUSES = ("available", "maintenance", "out_of_order")
MACHINE_TYPES = ("washer", "dryer")
MAX_MACHINE_COST = Decimal("9999.99")
MAX_CYCLE_MINUTES = 240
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


def read_machine_fields(*, partial):
    """Validate a manager's machine fields. Unsupported values are rejected before they reach MySQL."""
    data = json_object("Invalid machine details")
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

    if not fields:
        raise BookingError("Provide at least one of type, cost, duration_min, or status", 400)
    return fields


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


def count_building_open_slots(cursor, building_id, machines, starts, now):
    future_starts = {start for start in starts if start > now}
    working_machines = [machine for machine in machines if not machine_out_of_service(machine)]
    if not future_starts or not working_machines:
        return {}

    earliest_start = min(future_starts)
    latest_start = max(future_starts)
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
        """,
        (building_id, latest_end, earliest_start),
    )
    windows = defaultdict(list)
    for row in cursor.fetchall():
        windows[row["machine_id"]].append((row["start_at"], row["end_at"]))

    counts = {}
    for machine in working_machines:
        machine_id = machine["machine_id"]
        booked_windows = windows[machine_id]
        count = 0
        for start_at in future_starts:
            end_at = booking_end_at(start_at, machine)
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
            open_slots = count_building_open_slots(cursor, building_id, rows, starts, now)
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


def upcoming_reservations(cursor, machine_id):
    cursor.execute(
        """
        SELECT COUNT(*) AS upcoming FROM booking
        WHERE machine_id = %s AND status = 'booked' AND end_at > UTC_TIMESTAMP()
        """,
        (machine_id,),
    )
    return cursor.fetchone()["upcoming"]


def machine_response(machine):
    return {**machine, "cost": format(machine["cost"], ".2f")}


def manager_transaction():
    # End the read transaction left open by the account lookup before starting a fresh one.
    get_db().commit()
    return booking_transaction()


@machines.post("/manager/machines")
def add_machine():
    account = require_manager()
    fields = read_machine_fields(partial=False)
    building_id = account["building_id"]
    with manager_transaction() as cursor:
        if not manager_has_building(cursor, account["id"], building_id):
            raise BookingError("Building access denied", 403)
        cursor.execute(
            "INSERT INTO machine (building_id, type, cost, duration_min, status) VALUES (%s, %s, %s, %s, %s)",
            (building_id, fields["type"], fields["cost"], fields["duration_min"], fields["status"]),
        )
        machine = {"machine_id": cursor.lastrowid, "building_id": building_id, **fields}
    return machine_response(machine), 201


@machines.patch("/manager/machines/<int:machine_id>")
def edit_machine(machine_id):
    account = require_manager()
    fields = read_machine_fields(partial=True)
    with manager_transaction() as cursor:
        machine = managed_machine(cursor, account["id"], machine_id)
        if fields.get("type", machine["type"]) != machine["type"] and upcoming_reservations(cursor, machine_id):
            raise BookingError("This machine has upcoming reservations, so its type can't change", 409)
        # Column names come from read_machine_fields, never from the request.
        assignments = ", ".join(f"{column} = %s" for column in fields)
        cursor.execute(
            f"UPDATE machine SET {assignments} WHERE machine_id = %s",
            (*fields.values(), machine_id),
        )
    return machine_response({**machine, **fields})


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
        cursor.execute("DELETE FROM machine WHERE machine_id = %s", (machine_id,))
    return {"machine_id": machine_id, "removed": True}


def building_report_rows(cursor, building_id, start_date, end_date):
    cursor.execute(
        """
        SELECT m.machine_id, m.type AS machine_type, DATE(p.paid_at) AS paid_date,
               COUNT(CASE
                   WHEN p.payment_id IS NOT NULL AND b.status <> 'cancelled'
                        AND p.payment_status = 'paid' THEN p.payment_id
                   ELSE NULL END) AS booking_count,
               COALESCE(SUM(CASE
                   WHEN p.payment_id IS NULL THEN 0
                   WHEN b.status <> 'cancelled' AND p.payment_status = 'paid'
                       THEN p.amount - p.dev_revenue
                   WHEN b.status = 'cancelled' AND c.booking_id IS NOT NULL
                        AND p.payment_status IN ('paid', 'refunded')
                       THEN CASE WHEN p.amount > 0 THEN
                           (p.amount - c.refund_amount)
                           - ROUND(p.dev_revenue *
                               (p.amount - c.refund_amount) / p.amount, 2)
                           ELSE 0 END
                   ELSE 0 END), 0) AS net_revenue
        FROM machine AS m
        LEFT JOIN booking AS b ON b.machine_id = m.machine_id
        LEFT JOIN payment AS p ON p.booking_id = b.booking_id
               AND p.paid_at >= %s AND p.paid_at < %s
        LEFT JOIN booking_cancellation AS c ON c.booking_id = b.booking_id
        WHERE m.building_id = %s
        GROUP BY m.machine_id, m.type, DATE(p.paid_at)
        ORDER BY m.machine_id, DATE(p.paid_at)
        """,
        (start_date, end_date + timedelta(days=1), building_id),
    )
    return cursor.fetchall()

@buildings.get("/manager/reports")
def manager_reports():
    account = current_account()
    if not account:
        return {"error": "Login required"}, 401, NO_STORE_HEADERS
    if account["role"] != "manager":
        return {"error": "Manager access required"}, 403, NO_STORE_HEADERS

    building_id = account["building_id"]
    with get_db().cursor(dictionary=True) as cursor:
        if not manager_has_building(cursor, account["id"], building_id):
            return {"error": "Building access denied"}, 403, NO_STORE_HEADERS
        today = database_now(cursor).date()
        start_date = today - timedelta(days=REPORT_DAYS - 1)
        rows = building_report_rows(cursor, building_id, start_date, today)

    daily_revenue = {start_date + timedelta(days=day): Decimal("0.00") for day in range(REPORT_DAYS)}
    machine_bookings = {}
    for row in rows:
        machine = machine_bookings.setdefault(row["machine_id"], {
            "machine_id": row["machine_id"],
            "machine_type": row["machine_type"],
            "count": 0,
        })
        machine["count"] += row["booking_count"]
        if row["paid_date"] is not None:
            daily_revenue[row["paid_date"]] += row["net_revenue"]

    return {
        "building_name": account["building_name"],
        "period": {"start_date": start_date.isoformat(), "end_date": today.isoformat()},
        "total_bookings": sum(machine["count"] for machine in machine_bookings.values()),
        "net_revenue": format(sum(daily_revenue.values()), ".2f"),
        "machine_bookings": list(machine_bookings.values()),
        "daily_revenue": [
            {"date": date.isoformat(), "net_revenue": format(amount, ".2f")}
            for date, amount in daily_revenue.items()
        ],
    }, 200, NO_STORE_HEADERS
