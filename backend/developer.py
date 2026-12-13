"""Developer dashboard: Tumble's own revenue and adoption across every building (issue #86).

Revenue uses the manager report's math (reports.py), so a building's figures here always
match what its managers see. Tumble's net is its 20% commission minus the Tumble Points it
pays for, and can be negative. Dates are UTC payment dates, like the manager report.
"""

from datetime import date, timedelta

from flask import Blueprint

if __package__:
    from .auth import current_account, current_developer
    from .bookings import BookingError, booking_error, database_now, utc_iso
    from .db import get_db
    from .reports import (
        COMMISSION_RATE, NO_STORE_HEADERS, activity_rows, add_activity, add_totals, empty_totals,
        formatted, report_period, split_revenue, sum_totals,
    )
else:
    from auth import current_account, current_developer
    from bookings import BookingError, booking_error, database_now, utc_iso
    from db import get_db
    from reports import (
        COMMISSION_RATE, NO_STORE_HEADERS, activity_rows, add_activity, add_totals, empty_totals,
        formatted, report_period, split_revenue, sum_totals,
    )


developer = Blueprint("developer", __name__, url_prefix="/api/developer")
developer.register_error_handler(BookingError, booking_error)

GROWTH_MONTHS = 12
MONTH_FORMAT = "%Y-%m"
# A booking counts as "paid" the same way the manager report counts paid_bookings.
PAID_BOOKING = "b.status <> 'cancelled' AND p.payment_status = 'paid'"


@developer.after_request
def prevent_caching(response):
    response.headers.update(NO_STORE_HEADERS)
    return response


def require_developer():
    account = current_developer()
    if account is not None:
        return account
    if current_account() is not None:
        raise BookingError("Developer access required", 403)
    raise BookingError("Login required", 401)


def optional_iso(value):
    return utc_iso(value) if value is not None else None


def placeholders(values):
    return ", ".join(["%s"] * len(values))


def machine_activity(cursor, building_ids, start_date, end_date):
    """Per-machine and per-day totals. Each machine's day is split once, as in the manager report."""
    days = (end_date - start_date).days + 1
    daily = {start_date + timedelta(days=offset): empty_totals() for offset in range(days)}
    per_machine = {}
    if building_ids:
        for row in activity_rows(cursor, building_ids, start_date, end_date):
            part = split_revenue(add_activity(empty_totals(), row))
            add_totals(per_machine.setdefault(row["machine_id"], empty_totals()), part)
            add_totals(daily[row["paid_date"]], part)
    return per_machine, daily


def previous_period(start_date, end_date):
    length = (end_date - start_date).days + 1
    end = start_date - timedelta(days=1)
    return end - timedelta(days=length - 1), end


def period_json(start_date, end_date):
    return {"start_date": start_date.isoformat(), "end_date": end_date.isoformat()}


def active_residents(cursor, building_ids, start_date, end_date):
    """Residents with a paid booking in the period: (count per building, overall count)."""
    if not building_ids:
        return {}, 0
    where = (
        f"FROM booking AS b JOIN payment AS p ON p.booking_id = b.booking_id"
        f" JOIN machine AS m ON m.machine_id = b.machine_id"
        f" WHERE m.building_id IN ({placeholders(building_ids)}) AND {PAID_BOOKING}"
        f" AND p.paid_at >= %s AND p.paid_at < %s"
    )
    params = (*building_ids, start_date, end_date + timedelta(days=1))
    cursor.execute(f"SELECT m.building_id, COUNT(DISTINCT b.tenant_id) AS residents {where} GROUP BY m.building_id",
                   params)
    by_building = {row["building_id"]: row["residents"] for row in cursor.fetchall()}
    cursor.execute(f"SELECT COUNT(DISTINCT b.tenant_id) AS residents {where}", params)
    return by_building, cursor.fetchone()["residents"]


def last_payments(cursor, building_ids):
    """The latest payment date per building, over all time."""
    if not building_ids:
        return {}
    cursor.execute(
        f"""
        SELECT m.building_id, MAX(p.paid_at) AS last_paid_at
        FROM payment AS p
        JOIN booking AS b ON b.booking_id = p.booking_id
        JOIN machine AS m ON m.machine_id = b.machine_id
        WHERE m.building_id IN ({placeholders(building_ids)}) AND p.payment_status IN ('paid', 'refunded')
        GROUP BY m.building_id
        """,
        tuple(building_ids),
    )
    return {row["building_id"]: row["last_paid_at"] for row in cursor.fetchall()}


def points_outstanding(cursor, building_id=None):
    """Unspent Tumble Points residents hold. Each point is $0.01 of discount Tumble will fund."""
    if building_id is None:
        cursor.execute("SELECT COALESCE(SUM(points_delta), 0) AS points FROM tenant_points_ledger")
    else:
        cursor.execute(
            "SELECT COALESCE(SUM(l.points_delta), 0) AS points FROM tenant_points_ledger AS l"
            " JOIN tenant AS t ON t.tenant_id = l.tenant_id WHERE t.building_id = %s",
            (building_id,),
        )
    return int(cursor.fetchone()["points"])


def month_starts(today, count=GROWTH_MONTHS):
    months = []
    year, month = today.year, today.month
    for _ in range(count):
        months.append(date(year, month, 1))
        year, month = (year, month - 1) if month > 1 else (year - 1, 12)
    return months[::-1]


def growth(cursor, today):
    """Activity and sign-ups for each of the last 12 UTC calendar months."""
    months = month_starts(today)
    rows = {month.strftime(MONTH_FORMAT): {
        "month": month.strftime(MONTH_FORMAT), "active_buildings": 0, "active_residents": 0,
        "new_buildings": 0, "new_residents": 0, "new_managers": 0,
    } for month in months}
    since = months[0]

    # Booking history covers every month, including before sign-up dates were recorded.
    # The month format is a parameter: the MySQL C extension doesn't unescape %% in query text.
    cursor.execute(
        f"""
        SELECT DATE_FORMAT(p.paid_at, %s) AS month,
               COUNT(DISTINCT m.building_id) AS buildings, COUNT(DISTINCT b.tenant_id) AS residents
        FROM booking AS b
        JOIN payment AS p ON p.booking_id = b.booking_id
        JOIN machine AS m ON m.machine_id = b.machine_id
        WHERE {PAID_BOOKING} AND p.paid_at >= %s
        GROUP BY month
        """,
        (MONTH_FORMAT, since),
    )
    for row in cursor.fetchall():
        if row["month"] in rows:
            rows[row["month"]]["active_buildings"] = row["buildings"]
            rows[row["month"]]["active_residents"] = row["residents"]

    untracked = {}
    # Only these fixed table names are put into SQL text.
    for table, key in (("building", "buildings"), ("tenant", "residents"), ("manager", "managers")):
        cursor.execute(
            f"SELECT DATE_FORMAT(created_at, %s) AS month, COUNT(*) AS joined FROM {table}"
            " WHERE created_at >= %s GROUP BY month",
            (MONTH_FORMAT, since),
        )
        for row in cursor.fetchall():
            if row["month"] in rows:
                rows[row["month"]]["new_" + key] = row["joined"]
        cursor.execute(f"SELECT COUNT(*) AS untracked FROM {table} WHERE created_at IS NULL")
        untracked[key] = cursor.fetchone()["untracked"]
    return {"months": list(rows.values()), "untracked": untracked}


def report_header(now, start_date, end_date):
    previous_start, previous_end = previous_period(start_date, end_date)
    return {
        "generated_at": utc_iso(now.replace(microsecond=0)),
        "period": period_json(start_date, end_date),
        "previous_period": period_json(previous_start, previous_end),
        "commission_rate": format(COMMISSION_RATE, ".2f"),
    }


def daily_json(daily):
    return [{"date": day.isoformat(), **formatted(totals)} for day, totals in daily.items()]


@developer.get("/overview")
def overview():
    require_developer()
    with get_db().cursor(dictionary=True) as cursor:
        now = database_now(cursor)
        start_date, end_date = report_period(now.date())
        previous_start, previous_end = previous_period(start_date, end_date)
        cursor.execute(
            """
            SELECT b.building_id, b.name, b.address, b.created_at,
                   (SELECT COUNT(*) FROM machine AS m WHERE m.building_id = b.building_id) AS machine_count,
                   (SELECT COUNT(*) FROM tenant AS t WHERE t.building_id = b.building_id) AS resident_count,
                   (SELECT COUNT(*) FROM manager_building AS mb WHERE mb.building_id = b.building_id)
                       AS manager_count
            FROM building AS b
            ORDER BY b.name, b.building_id
            """
        )
        buildings = cursor.fetchall()
        building_ids = [building["building_id"] for building in buildings]
        cursor.execute("SELECT machine_id, building_id FROM machine")
        machine_building = {row["machine_id"]: row["building_id"] for row in cursor.fetchall()}

        per_machine, daily = machine_activity(cursor, building_ids, start_date, end_date)
        previous_machines, _ = machine_activity(cursor, building_ids, previous_start, previous_end)
        residents_by_building, residents_active = active_residents(cursor, building_ids, start_date, end_date)
        last_paid = last_payments(cursor, building_ids)
        points = points_outstanding(cursor)
        cursor.execute("SELECT COUNT(*) AS managers FROM manager")
        manager_count = cursor.fetchone()["managers"]
        trends = growth(cursor, now.date())

    per_building = {building_id: empty_totals() for building_id in building_ids}
    for machine_id, totals in per_machine.items():
        if machine_building.get(machine_id) in per_building:
            add_totals(per_building[machine_building[machine_id]], totals)

    building_rows = [{
        "building_id": building["building_id"],
        "name": building["name"],
        "address": building["address"],
        "created_at": optional_iso(building["created_at"]),
        "machine_count": building["machine_count"],
        "resident_count": building["resident_count"],
        "manager_count": building["manager_count"],
        "active_residents": residents_by_building.get(building["building_id"], 0),
        "last_paid_at": optional_iso(last_paid.get(building["building_id"])),
        "totals": formatted(per_building[building["building_id"]]),
    } for building in buildings]

    totals = sum_totals(per_building.values())
    return {
        **report_header(now, start_date, end_date),
        "totals": {
            **formatted(totals),
            "building_count": len(buildings),
            "active_buildings": sum(row["totals"]["paid_bookings"] > 0 for row in building_rows),
            "resident_count": sum(building["resident_count"] for building in buildings),
            "active_residents": residents_active,
            "manager_count": manager_count,
        },
        "previous_totals": formatted(sum_totals(previous_machines.values())),
        "points_outstanding": points,
        "daily": daily_json(daily),
        "buildings": building_rows,
        "growth": trends,
    }


@developer.get("/buildings/<int:building_id>")
def building_detail(building_id):
    require_developer()
    with get_db().cursor(dictionary=True) as cursor:
        now = database_now(cursor)
        start_date, end_date = report_period(now.date())
        previous_start, previous_end = previous_period(start_date, end_date)
        cursor.execute(
            """
            SELECT b.building_id, b.name, b.address, b.created_at,
                   (SELECT COUNT(*) FROM tenant AS t WHERE t.building_id = b.building_id) AS resident_count
            FROM building AS b WHERE b.building_id = %s
            """,
            (building_id,),
        )
        building = cursor.fetchone()
        if building is None:
            raise BookingError("Building not found", 404)
        cursor.execute(
            """
            SELECT m.manager_id, m.name, m.email, m.created_at
            FROM manager_building AS mb JOIN manager AS m ON m.manager_id = mb.manager_id
            WHERE mb.building_id = %s ORDER BY m.name, m.manager_id
            """,
            (building_id,),
        )
        managers = cursor.fetchall()
        cursor.execute(
            """
            SELECT machine_id, type, cost, duration_min, status, open_hour, close_hour
            FROM machine WHERE building_id = %s ORDER BY machine_id
            """,
            (building_id,),
        )
        machines = cursor.fetchall()

        per_machine, daily = machine_activity(cursor, [building_id], start_date, end_date)
        previous_machines, _ = machine_activity(cursor, [building_id], previous_start, previous_end)
        _, residents_active = active_residents(cursor, [building_id], start_date, end_date)
        last_paid = last_payments(cursor, [building_id]).get(building_id)
        points = points_outstanding(cursor, building_id)

    machine_rows = [{
        "machine_id": machine["machine_id"],
        "machine_type": machine["type"],
        "cost": format(machine["cost"], ".2f"),
        "duration_min": machine["duration_min"],
        "status": machine["status"],
        "open_hour": machine["open_hour"],
        "close_hour": machine["close_hour"],
        **formatted(per_machine.get(machine["machine_id"], empty_totals())),
    } for machine in machines]
    current = [per_machine[machine["machine_id"]] for machine in machines if machine["machine_id"] in per_machine]
    previous = [previous_machines[machine["machine_id"]] for machine in machines
                if machine["machine_id"] in previous_machines]

    return {
        **report_header(now, start_date, end_date),
        "building": {
            "building_id": building["building_id"],
            "name": building["name"],
            "address": building["address"],
            "created_at": optional_iso(building["created_at"]),
            "resident_count": building["resident_count"],
            "active_residents": residents_active,
            "last_paid_at": optional_iso(last_paid),
            "points_outstanding": points,
        },
        "managers": [{
            "manager_id": manager["manager_id"],
            "name": manager["name"],
            "email": manager["email"],
            "created_at": optional_iso(manager["created_at"]),
        } for manager in managers],
        "machines": machine_rows,
        "totals": formatted(sum_totals(current)),
        "previous_totals": formatted(sum_totals(previous)),
        "daily": daily_json(daily),
    }
