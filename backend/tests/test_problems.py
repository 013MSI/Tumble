"""Problem reports and the manager bell, using the disposable MySQL test schema."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from backend.app import app
from backend.migrate_db import migrate_database
from backend.tests.test_bookings import database, machine_manager, signed_in_client, test_database  # noqa: F401
from backend.tests.test_current_bookings import add_booking
from backend.tests.test_db_integration import upgrade_db  # noqa: F401

REPORT = "/api/resident/problem-reports"
REPORTS = "/api/manager/problem-reports"
BELL = "/api/manager/notifications"
RESIDENT_BELL = "/api/resident/notifications"


def resolved_alerts(client):
    return [item for item in client.get(RESIDENT_BELL).json["notifications"] if item["kind"] == "problem_resolved"]


@pytest.fixture(autouse=True)
def clean_reports(database):
    yield
    database.execute("DELETE FROM problem_report")
    database.execute("DELETE FROM notification WHERE kind = 'problem_resolved'")


def send(client, machine_id=1, category="leaking", **extra):
    return client.post(REPORT, json={"machine_id": machine_id, "category": category, **extra})


def test_report_reaches_the_manager_and_is_resolved_once(database, machine_manager):
    sent = send(signed_in_client(), description="  Water by the door 💧\n")
    assert sent.status_code == 201, sent.json
    report_id = sent.json["report_id"]

    bell = machine_manager.get(BELL).json
    assert bell["unread_count"] == 1
    alert, = bell["notifications"]
    assert alert["body"] == "Washer 1 at Booking Test Building: Leaking"
    assert (alert["kind"], alert["report_id"], alert["read_at"]) == ("problem_report", report_id, None)
    assert machine_manager.post(BELL + "/read").json == {"marked_read": 1}
    assert machine_manager.get(BELL).json["unread_count"] == 0

    report, = machine_manager.get(REPORTS).json["reports"]
    assert report["description"] == "Water by the door 💧"
    assert (report["resident_name"], report["machine_status"]) == ("Test Resident", "available")
    assert report["resolved_at"] is None

    done = machine_manager.post(f"{REPORTS}/{report_id}/resolve")
    assert done.status_code == 200, done.json
    assert machine_manager.post(f"{REPORTS}/{report_id}/resolve").json == done.json
    report, = machine_manager.get(REPORTS).json["reports"]
    assert report["resolved_at"] == done.json["resolved_at"]
    assert machine_manager.get(BELL).json == {"unread_count": 0, "notifications": []}

    database.execute("UPDATE problem_report SET resolved_at = UTC_TIMESTAMP() - INTERVAL 31 DAY")
    assert machine_manager.get(REPORTS).json == {"reports": []}


def test_taking_the_machine_out_of_order_keeps_the_report_open(database, machine_manager):
    assert send(signed_in_client()).status_code == 201
    booking_id = add_booking(database, start_in=3600)
    report, = machine_manager.get(REPORTS).json["reports"]
    assert (report["reservation_count"], report["in_use"]) == (1, False)
    # The count shown on the page is the one the machine update checks.
    changed = machine_manager.patch("/api/manager/machines/1", json={
        "status": "out_of_order", "expected_reservation_count": report["reservation_count"],
    })
    assert changed.status_code == 200, changed.json
    assert changed.json["outage"]["cancelled_count"] == 1
    # The resident who lost the booking is told, whoever sent the report.
    alert, = signed_in_client().get("/api/resident/notifications").json["notifications"]
    assert (alert["kind"], alert["booking_id"]) == ("machine_cancelled", booking_id)
    assert alert["body"] == "Washer 1 is out of order. Booking cancelled · $2.50 refunded."
    report, = machine_manager.get(REPORTS).json["reports"]
    assert (report["machine_status"], report["resolved_at"], report["reservation_count"]) == ("out_of_order", None, 0)


def test_same_open_problem_is_reported_once_per_resident(database, machine_manager):
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: send(signed_in_client()), range(2)))
    assert sorted(result.status_code for result in results) == [201, 409]
    assert next(r for r in results if r.status_code == 409).json["code"] == "already_reported"
    assert send(signed_in_client(), category="noise_smell").status_code == 201
    assert send(signed_in_client(account_id=3)).status_code == 201
    assert machine_manager.get(BELL).json["unread_count"] == 3
    for report in machine_manager.get(REPORTS).json["reports"]:
        machine_manager.post(f"{REPORTS}/{report['report_id']}/resolve")
    # It can break again after being fixed.
    assert send(signed_in_client()).status_code == 201


@pytest.mark.parametrize("changes", [
    {"machine_id": None}, {"machine_id": "1"}, {"machine_id": True}, {"machine_id": 0}, {"machine_id": 2147483648},
    {"category": None}, {"category": []}, {"category": "bad"}, {"category": "other"},
    {"category": "other", "description": " \n"}, {"description": 5}, {"description": None},
    {"description": "a" * 501},
])
def test_invalid_report_is_rejected(database, changes):
    body = {"machine_id": 1, "category": "leaking", **changes}
    assert signed_in_client().post(REPORT, json=body).status_code == 400
    database.execute("SELECT COUNT(*) AS n FROM problem_report")
    assert database.fetchone()["n"] == 0


def test_access_is_limited_to_the_building(database, machine_manager):
    resident = signed_in_client()
    assert send(app.test_client()).status_code == 401
    assert send(machine_manager).status_code == 403
    assert send(resident, machine_id=5).status_code == 404
    assert send(resident, machine_id=999).status_code == 404
    for path in (REPORTS, BELL):
        assert app.test_client().get(path).status_code == 401
        assert resident.get(path).status_code == 403

    report_id = send(resident).json["report_id"]
    assert resident.post(f"{REPORTS}/{report_id}/resolve").status_code == 403
    # A manager who no longer runs the building loses its reports and alerts.
    manager_id = machine_manager.get("/api/auth/me").json["user"]["id"]
    database.execute("DELETE FROM manager_building WHERE manager_id = %s", (manager_id,))
    assert machine_manager.get(REPORTS).json == {"reports": []}
    assert machine_manager.get(BELL).json == {"unread_count": 0, "notifications": []}
    assert machine_manager.post(f"{REPORTS}/{report_id}/resolve").status_code == 404


def test_upgrade_adds_both_tables(upgrade_db):
    upgrade_db.execute("DROP TABLE manager_notification")
    assert migrate_database() == ["migrate_problem_reports.sql"]
    upgrade_db.execute("DROP TABLE manager_notification, problem_report")
    assert migrate_database() == ["migrate_problem_reports.sql"]
    assert migrate_database() == []


def test_resolving_a_report_tells_the_resident_once(database, machine_manager):
    resident = signed_in_client()
    report_id = send(resident, category="wont_start").json["report_id"]
    assert resolved_alerts(resident) == []

    done = machine_manager.post(f"{REPORTS}/{report_id}/resolve").json
    alert, = resolved_alerts(resident)
    assert alert["body"] == "Washer 1: your report (Won’t start) was resolved."
    assert (alert["created_at"], alert["read_at"], alert["booking_id"]) == (done["resolved_at"], None, None)

    # Resolving again keeps the original time and does not ring the resident twice.
    assert machine_manager.post(f"{REPORTS}/{report_id}/resolve").json == done
    assert resolved_alerts(resident) == [alert]


def test_upgrade_lets_the_inbox_hold_resolved_reports(upgrade_db):
    upgrade_db.execute(
        """ALTER TABLE notification DROP CHECK chk_notification_kind, ADD CONSTRAINT chk_notification_kind
           CHECK (kind IN ('booking_soon', 'checkin_closing', 'cycle_done', 'waitlist_offer', 'machine_cancelled',
                           'building_announcement'))"""
    )
    upgrade_db.execute(
        """INSERT INTO notification (tenant_id, kind, body, created_at, read_at)
           VALUES (1, 'building_announcement', 'Kept', UTC_TIMESTAMP(), UTC_TIMESTAMP())"""
    )
    assert migrate_database() == ["migrate_problem_resolved_notices.sql"]
    assert migrate_database() == []
    upgrade_db.execute(
        """INSERT INTO notification (tenant_id, kind, body, created_at)
           VALUES (1, 'problem_resolved', 'Fixed', UTC_TIMESTAMP())"""
    )
    upgrade_db.execute("SELECT body, read_at IS NULL FROM notification WHERE tenant_id = 1 ORDER BY notification_id")
    assert upgrade_db.fetchall()[-2:] == [("Kept", 0), ("Fixed", 1)]
