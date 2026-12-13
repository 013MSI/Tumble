"""Manager reports: usage, bookings, revenue and Tumble's commission (issue #19)."""

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from flask import Blueprint, request

if __package__:
    from .auth import current_account
    from .bookings import BookingError, booking_error, database_now, utc_iso
    from .db import get_db
else:
    from auth import current_account
    from bookings import BookingError, booking_error, database_now, utc_iso
    from db import get_db


reports = Blueprint("reports", __name__, url_prefix="/api/manager")
reports.register_error_handler(BookingError, booking_error)

NO_STORE_HEADERS = {"Cache-Control": "no-store"}
DEFAULT_DAYS = 7
MAX_DAYS = 366
# Building keeps 80% of gross retained list value; Tumble funds reward subsidies.
COMMISSION_RATE = Decimal("0.20")
CENT = Decimal("0.01")
MONEY_FIELDS = ("payments", "refunds", "revenue", "tumble_commission", "building_share")
# Gross (list) amounts drive the building's share. gross_payments is reported as
# gross_booking_value; gross_refunds is only an intermediate (cash refunds + points returned).
GROSS_FIELDS = ("gross_payments", "gross_refunds")
# points_redeemed and points_returned are whole Tumble Points (100 points = $1.00).
COUNT_FIELDS = ("paid_bookings", "cancelled_bookings", "booked_minutes", "points_redeemed", "points_returned")


@reports.after_request
def prevent_report_caching(response):
    response.headers.update(NO_STORE_HEADERS)
    return response


def require_manager():
    account = current_account()
    if not account:
        raise BookingError("Login required", 401)
    if account["role"] != "manager":
        raise BookingError("Manager access required", 403)
    return account


def parse_date(field, default):
    value = request.args.get(field)
    if value is None or value == "":
        return default
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise BookingError(f"{field} must be a date in YYYY-MM-DD format", 400) from None


def report_period(today):
    end_date = parse_date("end_date", today)
    start_date = parse_date("start_date", end_date - timedelta(days=DEFAULT_DAYS - 1))
    if start_date > end_date:
        raise BookingError("start_date must be on or before end_date", 400)
    if (end_date - start_date).days + 1 > MAX_DAYS:
        raise BookingError(f"Choose a date range of at most {MAX_DAYS} days", 400)
    return start_date, end_date


def selected_building_id():
    selected = request.args.get("building_id", "all")
    if selected in ("", "all"):
        return None
    if not selected.isascii() or not selected.isdigit() or len(selected) > 10:
        raise BookingError("building_id must be a building ID or all", 400)
    return int(selected)


def report_buildings(cursor, manager_id):
    """The manager's buildings, or just the one in ?building_id=. All of them by default."""
    selected = selected_building_id()
    cursor.execute(
        """
        SELECT b.building_id, b.name, b.address
        FROM building AS b
        JOIN manager_building AS mb ON mb.building_id = b.building_id
        WHERE mb.manager_id = %s
        ORDER BY b.name, b.building_id
        """,
        (manager_id,),
    )
    buildings = cursor.fetchall()
    if selected is None:
        return buildings
    chosen = [building for building in buildings if building["building_id"] == selected]
    if not chosen:
        raise BookingError("Building access denied", 403)
    return chosen


def activity_rows(cursor, building_ids, start_date, end_date):
    """Payments made during the period, per machine and payment date (UTC)."""
    placeholders = ", ".join(["%s"] * len(building_ids))
    cursor.execute(
        f"""
        SELECT m.machine_id, DATE(p.paid_at) AS paid_date,
               SUM(b.status <> 'cancelled' AND p.payment_status = 'paid') AS paid_bookings,
               SUM(b.status = 'cancelled') AS cancelled_bookings,
               SUM(CASE WHEN b.status <> 'cancelled' AND p.payment_status = 'paid'
                        THEN TIMESTAMPDIFF(MINUTE, b.start_at, b.end_at) ELSE 0 END) AS booked_minutes,
               -- A cancelled booking with no refund record and a payment still marked paid is legacy
               -- data with an unknown refund, so it is left out of revenue.
               SUM(CASE WHEN b.status = 'cancelled' AND c.booking_id IS NULL AND p.payment_status = 'paid'
                        THEN 0 ELSE (p.amount - COALESCE(p.points_redeemed, 0) / 100) END) AS payments,
               SUM(CASE
                   WHEN b.status <> 'cancelled' THEN 0
                   WHEN c.booking_id IS NOT NULL THEN c.refund_amount
                   WHEN p.payment_status = 'refunded' THEN p.amount - COALESCE(p.points_redeemed, 0) / 100
                   ELSE 0 END) AS refunds,
               SUM(CASE WHEN b.status = 'cancelled' AND c.booking_id IS NULL AND p.payment_status = 'paid'
                        THEN 0 ELSE p.amount END) AS gross_payments,
               SUM(CASE
                   WHEN b.status <> 'cancelled' THEN 0
                   WHEN c.booking_id IS NOT NULL THEN c.refund_amount + COALESCE(restored.points_returned, 0) / 100
                   WHEN p.payment_status = 'refunded' THEN p.amount
                   ELSE 0 END) AS gross_refunds,
               SUM(CASE WHEN b.status = 'cancelled' AND c.booking_id IS NULL AND p.payment_status = 'paid'
                        THEN 0 ELSE COALESCE(p.points_redeemed, 0) END) AS points_redeemed,
               SUM(CASE
                   WHEN b.status <> 'cancelled' THEN 0
                   WHEN c.booking_id IS NOT NULL THEN COALESCE(restored.points_returned, 0)
                   WHEN p.payment_status = 'refunded' THEN COALESCE(p.points_redeemed, 0)
                   ELSE 0 END) AS points_returned
        FROM machine AS m
        JOIN booking AS b ON b.machine_id = m.machine_id
        JOIN payment AS p ON p.booking_id = b.booking_id
        LEFT JOIN booking_cancellation AS c ON c.booking_id = b.booking_id
        LEFT JOIN (
            SELECT booking_id, SUM(points_delta) AS points_returned
            FROM tenant_points_ledger
            WHERE event = 'returned'
            GROUP BY booking_id
        ) AS restored ON restored.booking_id = b.booking_id
        WHERE m.building_id IN ({placeholders})
          AND p.payment_status IN ('paid', 'refunded')
          AND p.paid_at >= %s AND p.paid_at < %s
        GROUP BY m.machine_id, DATE(p.paid_at)
        """,
        (*building_ids, start_date, end_date + timedelta(days=1)),
    )
    return cursor.fetchall()


def empty_totals():
    return {**{field: 0 for field in COUNT_FIELDS},
            **{field: Decimal("0.00") for field in MONEY_FIELDS + GROSS_FIELDS}}


def add_activity(totals, row):
    for field in COUNT_FIELDS:
        totals[field] += int(row[field] or 0)
    totals["payments"] += row["payments"] or 0
    totals["refunds"] += row["refunds"] or 0
    totals["gross_payments"] += row["gross_payments"] or 0
    totals["gross_refunds"] += row["gross_refunds"] or 0
    return totals


def split_revenue(totals):
    """Cash retained is split after Tumble covers points redeemed but not returned.

    The building earns 80% of retained *gross/list* value. Tumble's net may
    be negative when subsidizing points; net cash equals the two shares.
    """
    totals["revenue"] = totals["payments"] - totals["refunds"]
    retained_gross = totals["gross_payments"] - totals["gross_refunds"]
    totals["building_share"] = (retained_gross * (Decimal("1") - COMMISSION_RATE)).quantize(
        CENT, ROUND_HALF_UP,
    )
    totals["tumble_commission"] = totals["revenue"] - totals["building_share"]
    return totals


def add_totals(totals, part):
    for field in COUNT_FIELDS + MONEY_FIELDS + GROSS_FIELDS:
        totals[field] += part[field]
    return totals


def sum_totals(parts):
    totals = empty_totals()
    for part in parts:
        add_totals(totals, part)
    return totals


def formatted(totals):
    return {
        **{field: totals[field] for field in COUNT_FIELDS},
        **{field: format(totals[field], ".2f") for field in MONEY_FIELDS},
        "gross_booking_value": format(totals["gross_payments"], ".2f"),
    }


@reports.get("/reports")
def manager_report():
    account = require_manager()
    with get_db().cursor(dictionary=True) as cursor:
        now = database_now(cursor)
        start_date, end_date = report_period(now.date())
        buildings = report_buildings(cursor, account["id"])
        building_ids = [building["building_id"] for building in buildings]
        machines = []
        rows = []
        if building_ids:
            placeholders = ", ".join(["%s"] * len(building_ids))
            cursor.execute(
                f"SELECT machine_id, building_id, type FROM machine WHERE building_id IN ({placeholders})"
                " ORDER BY machine_id",
                tuple(building_ids),
            )
            machines = cursor.fetchall()
            rows = activity_rows(cursor, building_ids, start_date, end_date)

    days = (end_date - start_date).days + 1
    daily = {start_date + timedelta(days=offset): empty_totals() for offset in range(days)}
    per_machine = {machine["machine_id"]: empty_totals() for machine in machines}
    # The commission is rounded once, for each machine on each day. Every other figure (machine,
    # building, daily and overall totals) adds up those rounded amounts, so they always agree.
    for row in rows:
        if row["machine_id"] not in per_machine:
            continue
        part = split_revenue(add_activity(empty_totals(), row))
        add_totals(per_machine[row["machine_id"]], part)
        add_totals(daily[row["paid_date"]], part)

    machines_by_building = {building_id: [] for building_id in building_ids}
    for machine in machines:
        machines_by_building[machine["building_id"]].append({
            "machine_id": machine["machine_id"],
            "machine_type": machine["type"],
            **formatted(per_machine[machine["machine_id"]]),
        })

    building_reports = []
    for building in buildings:
        building_id = building["building_id"]
        machine_totals = [per_machine[machine["machine_id"]] for machine in machines
                          if machine["building_id"] == building_id]
        building_reports.append({
            **building,
            "totals": formatted(sum_totals(machine_totals)),
            "machines": machines_by_building[building_id],
        })

    return {
        "generated_at": utc_iso(now.replace(microsecond=0)),
        "period": {"start_date": start_date.isoformat(), "end_date": end_date.isoformat()},
        "commission_rate": format(COMMISSION_RATE, ".2f"),
        # None means the report covers all of the manager's buildings.
        "building_id": selected_building_id(),
        "buildings": building_reports,
        "totals": formatted(sum_totals(per_machine.values())),
        "daily": [
            {"date": day.isoformat(), **formatted(totals)}
            for day, totals in daily.items()
        ],
    }
