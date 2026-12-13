"""Problem reports (issue #66).

A resident reports a machine in their building. Every manager of that building gets a
bell alert, and the report stays open until one of them resolves it. Resolving it puts a
bell alert in the reporting resident's inbox. Taking the machine
out of order goes through PATCH /api/manager/machines/<id>, which handles the refunds;
it leaves the report open, because the machine still needs fixing.
"""

from datetime import timedelta

from flask import Blueprint
from mysql.connector import Error as MySQLError

if __package__:
    from .bookings import (
        MYSQL_INT_MAX, BookingError, booking_database_error, booking_error, booking_transaction, database_now,
        get_booking_machine, get_booking_tenant, require_resident_id, settle_bookings, utc_iso,
    )
    from .notifications import create_notification, machine_label
    from .routes import json_object, manager_transaction, optional_utc_iso, require_manager
else:
    from bookings import (
        MYSQL_INT_MAX, BookingError, booking_database_error, booking_error, booking_transaction, database_now,
        get_booking_machine, get_booking_tenant, require_resident_id, settle_bookings, utc_iso,
    )
    from notifications import create_notification, machine_label
    from routes import json_object, manager_transaction, optional_utc_iso, require_manager

problems = Blueprint("problems", __name__, url_prefix="/api")
problems.register_error_handler(BookingError, booking_error)
problems.register_error_handler(MySQLError, booking_database_error)

CATEGORIES = {
    "wont_start": "Won’t start",
    "stopped": "Stopped mid-cycle",
    "leaking": "Leaking",
    "poor_results": "Not cleaning or drying",
    "noise_smell": "Strange noise or smell",
    "broken_part": "Door or part broken",
    "other": "Other",
}
MAX_DESCRIPTION = 500
# Resolved reports stay on the manager's page for this long.
SHOW_RESOLVED_FOR = timedelta(days=30)


@problems.after_request
def prevent_response_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@problems.post("/resident/problem-reports")
def report_problem():
    tenant_id = require_resident_id()
    data = json_object("Invalid problem report")
    machine_id = data.get("machine_id")
    if type(machine_id) is not int or not 1 <= machine_id <= MYSQL_INT_MAX:
        raise BookingError("machine_id must be a positive MySQL INT", 400)
    category = data.get("category")
    if not isinstance(category, str) or category not in CATEGORIES:
        raise BookingError("Choose what’s wrong", 400)
    description = data.get("description", "")
    if not isinstance(description, str):
        raise BookingError("description must be text", 400)
    description = description.strip()
    if len(description) > MAX_DESCRIPTION:
        raise BookingError(f"Use {MAX_DESCRIPTION} characters or fewer", 400)
    if category == "other" and not description:
        raise BookingError("Describe the problem", 400)

    with booking_transaction() as cursor:
        # The lock also makes a double submit wait, so the check below sees the first report.
        tenant = get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        machine = get_booking_machine(cursor, machine_id)
        if machine["building_id"] != tenant["building_id"]:
            raise BookingError("Machine not found", 404)
        cursor.execute(
            """
            SELECT 1 FROM problem_report
            WHERE tenant_id = %s AND machine_id = %s AND category = %s AND resolved_at IS NULL LIMIT 1
            """,
            (tenant_id, machine_id, category),
        )
        if cursor.fetchone() is not None:
            raise BookingError(
                "You already reported this. Your building manager has it.", 409, code="already_reported",
            )
        now = database_now(cursor)
        cursor.execute(
            """
            INSERT INTO problem_report (machine_id, tenant_id, category, description, created_at)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (machine_id, tenant_id, category, description, now),
        )
        report_id = cursor.lastrowid
        cursor.execute(
            "INSERT INTO manager_notification (manager_id, report_id)"
            " SELECT manager_id, %s FROM manager_building WHERE building_id = %s",
            (report_id, machine["building_id"]),
        )
    return {
        "report_id": report_id,
        "machine_id": machine_id,
        "category": category,
        "description": description,
        "created_at": utc_iso(now),
    }, 201


@problems.get("/manager/problem-reports")
def list_problem_reports():
    """Open reports and recently resolved ones, across every building this manager runs."""
    account = require_manager()
    with manager_transaction() as cursor:
        now = database_now(cursor)
        cursor.execute(
            """
            SELECT r.report_id, r.machine_id, r.category, r.description, r.created_at, r.resolved_at,
                   m.type AS machine_type, m.status AS machine_status,
                   b.building_id, b.name AS building_name, t.name AS resident_name
            FROM problem_report AS r
            JOIN machine AS m ON m.machine_id = r.machine_id
            JOIN manager_building AS mb ON mb.building_id = m.building_id AND mb.manager_id = %s
            JOIN building AS b ON b.building_id = m.building_id
            JOIN tenant AS t ON t.tenant_id = r.tenant_id
            WHERE r.resolved_at IS NULL OR r.resolved_at > %s
            ORDER BY r.created_at DESC, r.report_id DESC
            """,
            (account["id"], now - SHOW_RESOLVED_FOR),
        )
        reports = cursor.fetchall()
        # The bookings a machine would lose if it were taken out of order now.
        machine_ids = sorted({row["machine_id"] for row in reports if row["resolved_at"] is None})
        schedule = {}
        if machine_ids:
            settle_bookings(cursor, now, machine_ids=machine_ids)
            placeholders = ", ".join(["%s"] * len(machine_ids))
            cursor.execute(
                f"""
                SELECT machine_id, COUNT(*) AS reservation_count, MAX(start_at <= %s) AS active
                FROM booking WHERE status = 'booked' AND end_at > %s AND machine_id IN ({placeholders})
                GROUP BY machine_id
                """,
                (now, now, *machine_ids),
            )
            schedule = {row["machine_id"]: row for row in cursor.fetchall()}
    for row in reports:
        reserved = schedule.get(row["machine_id"], {})
        row["created_at"] = utc_iso(row["created_at"])
        row["resolved_at"] = optional_utc_iso(row["resolved_at"])
        row["reservation_count"] = reserved.get("reservation_count", 0)
        row["in_use"] = bool(reserved.get("active"))
    return {"reports": reports}


@problems.post("/manager/problem-reports/<int:report_id>/resolve")
def resolve_problem_report(report_id):
    """Close a report. Resolving it again keeps the original time."""
    account = require_manager()
    with manager_transaction() as cursor:
        cursor.execute(
            """
            SELECT r.resolved_at, r.tenant_id, r.category, r.machine_id, m.type AS machine_type
            FROM problem_report AS r
            JOIN machine AS m ON m.machine_id = r.machine_id
            JOIN manager_building AS mb ON mb.building_id = m.building_id
            WHERE r.report_id = %s AND mb.manager_id = %s
            FOR UPDATE OF r
            """,
            (report_id, account["id"]),
        )
        report = cursor.fetchone()
        if report is None:
            raise BookingError("Report not found", 404)
        resolved_at = report["resolved_at"]
        if resolved_at is None:
            resolved_at = database_now(cursor)
            cursor.execute(
                "UPDATE problem_report SET resolved_at = %s WHERE report_id = %s", (resolved_at, report_id),
            )
            # Only the first resolve gets here, so the resident hears about it once.
            create_notification(
                cursor, report["tenant_id"], "problem_resolved",
                f"{machine_label(report['machine_type']).title()} {report['machine_id']}: "
                f"your report ({CATEGORIES[report['category']]}) was resolved.",
                created_at=resolved_at,
            )
    return {"report_id": report_id, "resolved_at": utc_iso(resolved_at)}


@problems.get("/manager/notifications")
def list_manager_notifications():
    """The manager's bell, in the same shape as the resident's. Resolved reports drop out."""
    account = require_manager()
    with manager_transaction() as cursor:
        cursor.execute(
            """
            SELECT r.report_id, r.category, r.created_at, r.machine_id, m.type AS machine_type,
                   b.name AS building_name, n.read_at,
                   COUNT(CASE WHEN n.read_at IS NULL THEN 1 END) OVER () AS unread
            FROM manager_notification AS n
            JOIN problem_report AS r ON r.report_id = n.report_id
            JOIN machine AS m ON m.machine_id = r.machine_id
            JOIN manager_building AS mb ON mb.building_id = m.building_id AND mb.manager_id = n.manager_id
            JOIN building AS b ON b.building_id = m.building_id
            WHERE n.manager_id = %s AND r.resolved_at IS NULL
            ORDER BY r.created_at DESC, r.report_id DESC
            LIMIT 50
            """,
            (account["id"],),
        )
        rows = cursor.fetchall()
    return {
        "unread_count": rows[0]["unread"] if rows else 0,
        "notifications": [
            {
                "notification_id": row["report_id"],
                "kind": "problem_report",
                "report_id": row["report_id"],
                "body": f"{row['machine_type'].title()} {row['machine_id']} at {row['building_name']}: "
                        f"{CATEGORIES[row['category']]}",
                "created_at": utc_iso(row["created_at"]),
                "read_at": optional_utc_iso(row["read_at"]),
            }
            for row in rows
        ],
    }


@problems.post("/manager/notifications/read")
def mark_manager_notifications_read():
    account = require_manager()
    with manager_transaction() as cursor:
        cursor.execute(
            "UPDATE manager_notification SET read_at = UTC_TIMESTAMP(6) WHERE manager_id = %s AND read_at IS NULL",
            (account["id"],),
        )
        updated = cursor.rowcount
    return {"marked_read": updated}
