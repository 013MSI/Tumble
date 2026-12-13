"""Manager announcements and resident inboxes in a disposable MySQL schema."""

import pytest

from backend.app import app
from backend.tests.test_bookings import database, machine_manager, signed_in_client, test_database  # noqa: F401
from backend.tests.test_notifications import BELL, alerts


ANNOUNCEMENTS = "/api/manager/announcements"


@pytest.fixture(autouse=True)
def clean_announcements(database):
    yield
    database.execute("DELETE FROM notification")
    database.execute("DELETE FROM announcement")
    database.execute("DELETE FROM tenant WHERE tenant_id = 4")


def assert_nothing_sent(database):
    database.execute(
        "SELECT (SELECT COUNT(*) FROM announcement) AS posts, (SELECT COUNT(*) FROM notification) AS alerts"
    )
    assert database.fetchone() == {"posts": 0, "alerts": 0}


def test_announcement_reaches_current_residents_once_with_independent_read_receipts(database, machine_manager):
    database.execute(
        """INSERT INTO tenant (tenant_id, building_id, name, email, password_hash)
           VALUES (4, 2, 'Neighbor', 'neighbor@booking.test', 'unused')"""
    )
    resident = signed_in_client()
    message = "Laundry room update\n" + "é" * 480
    assert len(message) == 500
    sent = machine_manager.post(ANNOUNCEMENTS, json={"building_id": 1, "message": f"  {message}\n"})
    assert sent.status_code == 201, sent.json
    assert sent.json == {"message": message, "recipient_count": 2}
    database.execute("SELECT building_id, message FROM announcement")
    assert database.fetchall() == [{"building_id": 1, "message": message}]
    database.execute("SELECT tenant_id FROM notification ORDER BY tenant_id")
    assert database.fetchall() == [{"tenant_id": 2}, {"tenant_id": 3}]

    alert, = alerts(resident)["notifications"]
    assert (alert["kind"], alert["body"]) == ("building_announcement", message)
    assert alert["booking_id"] is None and alert["offer_id"] is None and alert["read_at"] is None
    assert alerts(resident) == {"unread_count": 1, "notifications": [alert]}
    assert resident.post(BELL + "/read").json == {"marked_read": 1}
    assert alerts(resident)["unread_count"] == 0
    assert alerts(signed_in_client(account_id=4)) == {"unread_count": 0, "notifications": []}

    # A resident who was offline still gets both messages, even if sent within the same second.
    assert machine_manager.post(ANNOUNCEMENTS, json={"message": "Open again."}).status_code == 201
    offline = alerts(signed_in_client(account_id=3))
    assert offline["unread_count"] == 2
    assert [item["body"] for item in offline["notifications"]] == ["Open again.", message]
    assert alerts(resident)["unread_count"] == 1


@pytest.mark.parametrize("changes", [
    {"message": " \n\t"}, {"message": "a" * 501}, {"message": None}, {"message": 5},
    {"building_id": True}, {"building_id": "1"}, {"building_id": 0}, {"building_id": 2147483648},
    {"building_id": None},
])
def test_invalid_announcement_is_rejected(database, machine_manager, changes):
    response = machine_manager.post(ANNOUNCEMENTS, json={"message": "Test", **changes})
    assert response.status_code == 400
    assert_nothing_sent(database)


def test_only_manager_of_active_building_can_post(database, machine_manager):
    body = {"building_id": 1, "message": "Test"}
    assert app.test_client().post(ANNOUNCEMENTS, json=body).status_code == 401
    assert signed_in_client().post(ANNOUNCEMENTS, json=body).status_code == 403
    assert machine_manager.post(ANNOUNCEMENTS, json={**body, "building_id": 2}).status_code == 403

    # Simulate the manager switching to another building while the first draft is open.
    manager_id = machine_manager.get("/api/auth/me").json["user"]["id"]
    database.execute("INSERT INTO manager_building (manager_id, building_id) VALUES (%s, 2)", (manager_id,))
    assert machine_manager.patch("/api/manager/buildings/2").status_code == 200
    assert machine_manager.post(ANNOUNCEMENTS, json=body).status_code == 409
    assert_nothing_sent(database)
    sent = machine_manager.post(ANNOUNCEMENTS, json={**body, "building_id": 2})
    assert sent.status_code == 201 and sent.json["recipient_count"] == 0
    database.execute("SELECT building_id FROM announcement")
    assert database.fetchall() == [{"building_id": 2}]


def test_failed_inbox_delivery_rolls_back_announcement(database, machine_manager):
    database.execute(
        """CREATE TRIGGER reject_test_announcement BEFORE INSERT ON notification FOR EACH ROW
           SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Test inbox delivery failure'"""
    )
    try:
        failed = machine_manager.post(ANNOUNCEMENTS, json={"building_id": 1, "message": "Test"})
        assert 500 <= failed.status_code < 600
        assert_nothing_sent(database)
    finally:
        database.execute("DROP TRIGGER reject_test_announcement")
