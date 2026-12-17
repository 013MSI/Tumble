"""Machine outages, using the disposable booking and cart test database."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from threading import Barrier

import pytest

from backend import booking_rules, current_bookings, routes
from backend.tests.test_bookings import (
    assert_booking_and_payment_counts,
    checkout_body,
    database,
    machine_manager,
    signed_in_client,
    test_database,
)
from backend.tests.test_cart import cart_inventory, cart_url, checkout_request, hold, item, pay, start
from backend.tests.test_current_bookings import add_booking, check_in, stored


MACHINE = "/api/manager/machines/1"
CURRENT = "/api/resident/bookings/current"
HISTORY = "/api/resident/history"


def take_offline(manager, status="maintenance"):
    response = manager.patch(MACHINE, json={"status": status})
    assert response.status_code == 200
    assert response.json["status"] == status
    return response.json["outage"]


@pytest.mark.parametrize("status", ["maintenance", "out_of_order"])
def test_outage_refunds_each_resident_once_at_the_original_price(database, machine_manager, start, status):
    first = signed_in_client()
    second = signed_in_client(account_id=3)
    original = checkout_body(start)
    assert pay(first, original).status_code == 201
    assert second.post("/api/checkout", json=checkout_body(start + timedelta(hours=1))).status_code == 201
    assert machine_manager.patch(MACHINE, json={"cost": "3.25"}).status_code == 200
    clients = (first, second)
    before = [client.get(HISTORY).json["bookings"][0] for client in clients]

    assert take_offline(machine_manager, status) == {
        "cancelled_count": 2, "refund_total": "5.00", "released_holds": 0,
    }
    for client, booking in zip(clients, before):
        row, = client.get(HISTORY).json["bookings"]
        assert row["status"] == "cancelled"
        assert row["payment"] == {**booking["payment"], "status": "refunded"}
        cancellation = row["cancellation"]
        assert cancellation["reason"] == status
        assert cancellation["refund_percent"] == 100
        assert cancellation["refund_amount"] == "2.50"
        current = client.get(CURRENT).json
        assert current["bookings"] == []
        assert current["outage_cancellations"] == [{
            "booking_id": booking["booking_id"], "machine_id": 1, "machine_type": "washer",
            "start_at": booking["start_at"], "reason": status, "refund_amount": "2.50",
            "cancelled_at": cancellation["cancelled_at"],
        }]
        assert client.get("/api/machines").json["remaining_capacity"] == 5

    assert pay(first, original).json["code"] == "checkout_cancelled"
    for repeated in (status, "out_of_order", "maintenance"):
        assert take_offline(machine_manager, repeated) == {
            "cancelled_count": 0, "refund_total": "0.00", "released_holds": 0,
        }
    assert machine_manager.patch(MACHINE, json={"status": "available"}).status_code == 200
    assert_booking_and_payment_counts(database, 2)
    totals = machine_manager.get("/api/manager/reports").json["totals"]
    assert totals["payments"] == totals["refunds"] == "5.00"
    assert totals["revenue"] == totals["tumble_commission"] == totals["building_share"] == "0.00"
    assert totals["cancelled_bookings"] == 2
    assert totals["booked_minutes"] == totals["paid_bookings"] == 0
    database.execute("UPDATE booking_cancellation SET cancelled_at = UTC_TIMESTAMP() - INTERVAL 25 HOUR")
    assert first.get(CURRENT).json["outage_cancellations"] == []
    assert first.get(HISTORY).json["bookings"][0]["cancellation"]["reason"] == status
    assert pay(first, checkout_body(start, total="3.25")).status_code == 201


@pytest.mark.parametrize(
    "start_in, checked_in_ago, status",
    [
        (-60, None, "cancelled"),       # Still in the five-minute check-in window.
        (-600, 540, "cancelled"),       # Interrupted mid-cycle.
        (-600, None, "forfeited"),      # No earlier request has settled this no-show.
        (-2400, 2340, "completed"),
    ],
)
def test_outage_settles_elapsed_bookings_before_refunding(
    database, machine_manager, start_in, checked_in_ago, status,
):
    resident = signed_in_client()
    booking_id = add_booking(database, start_in=start_in, checked_in_ago=checked_in_ago)
    result = take_offline(machine_manager)
    # Inspect storage before a resident read could settle an elapsed booking.
    assert stored(database, booking_id)["status"] == status
    row, = resident.get(HISTORY).json["bookings"]
    if status == "cancelled":
        assert result["refund_total"] == "2.50"
        assert row["payment"]["status"] == "refunded"
        assert check_in(resident, booking_id).status_code == 409
    else:
        assert result["refund_total"] == "0.00"
        assert result["cancelled_count"] == 0
        assert row["payment"]["status"] == "paid"
        assert "cancellation" not in row


def test_pending_and_missing_payments_do_not_produce_refunds(database, machine_manager):
    pending = add_booking(database, start_in=600, paid=False)
    missing = add_booking(database, start_in=3600, paid=False)
    database.execute("DELETE FROM payment WHERE booking_id = %s", (missing,))
    assert take_offline(machine_manager) == {
        "cancelled_count": 2, "refund_total": "0.00", "released_holds": 0,
    }
    rows = {row["booking_id"]: row for row in signed_in_client().get(HISTORY).json["bookings"]}
    assert rows[pending]["payment"]["status"] == "pending"
    assert rows[missing]["payment"] is None
    for row in rows.values():
        assert row["status"] == "cancelled"
        assert row["cancellation"]["refund_amount"] == "0.00"


def test_outage_releases_only_affected_cart_holds(database, machine_manager, cart_url, start):
    resident = signed_in_client()
    other = signed_in_client(account_id=3)
    original = hold(resident, cart_url, [item(1, start), item(2, start)]).json
    assert hold(other, cart_url, [item(1, start + timedelta(hours=1))], tenant_id=3).status_code == 200
    assert take_offline(machine_manager) == {
        "cancelled_count": 0, "refund_total": "0.00", "released_holds": 2,
    }
    assert pay(resident, checkout_request(original)).status_code == 409
    assert_booking_and_payment_counts(database, 0)
    assert other.get(cart_url).json["items"] == []
    revised = resident.get(cart_url).json
    assert revised["items"] == [original["items"][1]]
    assert revised["expires_at"] == original["expires_at"]
    assert revised["remaining_capacity"] == 4
    assert pay(resident, checkout_request(revised)).status_code == 201


@pytest.mark.parametrize("minutes, dryer_refund", [(10, "0.00"), (45, "1.00")])
def test_partial_outage_preserves_the_dryer_and_requotes_its_own_start(
    database, machine_manager, minutes, dryer_refund,
):
    resident = signed_in_client()
    start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(minutes=minutes)
    body = checkout_body(start, dryer_id=3, total="4.50")
    washer, dryer = pay(resident, body).json["bookings"]
    washer_id, dryer_id = washer["booking_id"], dryer["booking_id"]
    washer_url = f"/api/resident/bookings/{washer_id}"
    dryer_url = f"/api/resident/bookings/{dryer_id}"
    previous = resident.get(dryer_url + "/cancellation-quote").json
    assert previous["refund_total"] == "0.00"

    assert take_offline(machine_manager)["refund_total"] == "2.50"
    replay = pay(resident, body)
    assert replay.status_code == 409
    assert replay.json["code"] == "checkout_partially_cancelled"
    assert_booking_and_payment_counts(database, 2)
    # At ten minutes the old and new totals are identical, but the selections differ.
    stale = resident.post(dryer_url + "/cancel", json={
        "expected_refund_total": previous["refund_total"], "expected_booking_ids": [washer_id, dryer_id],
    })
    assert stale.status_code == 409
    assert stale.json["code"] == "refund_quote_changed"
    stale_target = resident.post(washer_url + "/cancel", json={})
    assert stale_target.status_code == 409
    survivor, = resident.get(CURRENT).json["bookings"]
    assert survivor["booking_id"] == dryer_id
    assert survivor["payment_status"] == "paid"
    assert resident.get("/api/machines").json["remaining_capacity"] == 4
    quote = resident.get(dryer_url + "/cancellation-quote").json
    assert quote["bookings"] == [
        {"booking_id": dryer_id, "refund_amount": dryer_refund, "points_refund": 0}
    ]
    assert quote["points_refund_total"] == 0
    assert quote["paid_total"] == "2.00"
    assert quote["refund_total"] == dryer_refund
    cancelled = resident.post(dryer_url + "/cancel", json={
        "expected_refund_total": dryer_refund,
        "expected_points_refund_total": quote["points_refund_total"],
        "expected_booking_ids": [dryer_id],
    })
    assert cancelled.status_code == 200
    row, = cancelled.json["bookings"]
    assert row["booking_id"] == dryer_id
    assert row["cancellation"]["refund_amount"] == dryer_refund
    assert pay(resident, body).json["code"] == "checkout_cancelled"


def test_manager_must_review_a_changed_count_but_can_retry_the_same_outage(database, machine_manager, start):
    resident = signed_in_client()
    assert pay(resident, checkout_body(start)).status_code == 201
    change = {"status": "out_of_order", "expected_reservation_count": 0}
    stale = machine_manager.patch(MACHINE, json=change)
    assert stale.status_code == 409
    assert stale.json["code"] == "outage_changed"
    database.execute("SELECT status FROM machine WHERE machine_id = 1")
    assert database.fetchone()["status"] == "available"
    row, = resident.get(CURRENT).json["bookings"]
    assert row["payment_status"] == "paid"

    confirmed = {**change, "expected_reservation_count": 1}
    accepted = machine_manager.patch(MACHINE, json=confirmed)
    assert accepted.status_code == 200
    assert accepted.json["outage"]["refund_total"] == "2.50"
    retry = machine_manager.patch(MACHINE, json=confirmed)
    assert retry.status_code == 200
    assert retry.json["outage"] == {"cancelled_count": 0, "refund_total": "0.00", "released_holds": 0}
    assert machine_manager.get("/api/manager/reports").json["totals"]["refunds"] == "2.50"


def test_outage_refund_failure_rolls_back_status_bookings_and_holds(database, machine_manager, cart_url, start):
    resident = signed_in_client()
    assert pay(resident, checkout_body(start)).status_code == 201
    assert pay(resident, checkout_body(start + timedelta(hours=1))).status_code == 201
    cart = hold(resident, cart_url, [item(1, start + timedelta(hours=2))]).json
    history = resident.get(HISTORY).json
    database.execute(
        """
        CREATE TRIGGER reject_outage_refund BEFORE UPDATE ON payment FOR EACH ROW
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Test refund failure'
        """
    )
    try:
        failed = machine_manager.patch(MACHINE, json={"status": "maintenance"})
        assert 500 <= failed.status_code < 600
        database.execute("SELECT status FROM machine WHERE machine_id = 1")
        assert database.fetchone()["status"] == "available"
        assert resident.get(HISTORY).json == history
        assert resident.get(cart_url).json["items"] == cart["items"]
    finally:
        database.execute("DROP TRIGGER reject_outage_refund")
    assert take_offline(machine_manager) == {
        "cancelled_count": 2, "refund_total": "5.00", "released_holds": 1,
    }


def test_checkout_racing_with_outage_never_leaves_an_active_charge(database, machine_manager, start):
    ready = Barrier(2, timeout=5)

    def checkout():
        client = signed_in_client()
        ready.wait()
        return pay(client, checkout_body(start))

    with ThreadPoolExecutor(max_workers=1) as workers:
        purchase = workers.submit(checkout)
        ready.wait()
        outage = take_offline(machine_manager)
        response = purchase.result()
    assert response.status_code in (201, 409)
    rows = signed_in_client().get(HISTORY).json["bookings"]
    if response.status_code == 201:
        row, = rows
        assert row["status"] == "cancelled"
        assert row["payment"]["status"] == "refunded"
        assert outage["refund_total"] == "2.50"
    else:
        assert rows == []
        assert outage["refund_total"] == "0.00"
    assert_booking_and_payment_counts(database, len(rows))


def race_with_outage(monkeypatch, manager, resident_module, resident_request, outage_first):
    # Hold the first transaction's real MySQL machine lock until the other
    # transaction reaches the same lock. Both orders run without timing sleeps.
    ready = Barrier(2, timeout=5)

    def ordered_lock(lock_machine, first):
        def acquire(*args, **kwargs):
            if not first:
                ready.wait()
            machine = lock_machine(*args, **kwargs)
            if first:
                ready.wait()
            return machine
        return acquire

    with monkeypatch.context() as patch:
        patch.setattr(routes, "managed_machine", ordered_lock(routes.managed_machine, outage_first))
        patch.setattr(
            resident_module, "get_booking_machine", ordered_lock(resident_module.get_booking_machine, not outage_first),
        )
        with ThreadPoolExecutor(max_workers=1) as workers:
            request = workers.submit(resident_request)
            outage = take_offline(manager)
            return outage, request.result()


@pytest.mark.parametrize("outage_first", [True, False], ids=["outage-first", "check-in-first"])
def test_check_in_racing_with_outage_always_ends_in_a_full_refund(
    database, machine_manager, monkeypatch, outage_first,
):
    resident = signed_in_client()
    booking_id = add_booking(database, start_in=-60)
    outage, response = race_with_outage(
        monkeypatch, machine_manager, current_bookings, lambda: check_in(resident, booking_id), outage_first,
    )
    assert response.status_code == (409 if outage_first else 200)
    assert outage["cancelled_count"] == 1
    assert outage["refund_total"] == "2.50"
    booking = stored(database, booking_id)
    assert (booking["checked_in_at"] is None) == outage_first
    assert booking["status"] == "cancelled"
    assert check_in(resident, booking_id).status_code == 409
    row, = resident.get(HISTORY).json["bookings"]
    assert row["payment"]["status"] == "refunded"
    assert row["cancellation"]["refund_amount"] == "2.50"
    assert row["cancellation"]["reason"] == "maintenance"


@pytest.mark.parametrize("outage_first", [True, False], ids=["outage-first", "resident-first"])
def test_resident_cancellation_racing_with_outage_records_only_the_first_refund(
    database, machine_manager, monkeypatch, outage_first,
):
    resident = signed_in_client()
    start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(hours=2)
    booking, = pay(resident, checkout_body(start)).json["bookings"]
    booking_id = booking["booking_id"]

    def cancel():
        return resident.post(f"/api/resident/bookings/{booking_id}/cancel", json={
            "expected_booking_ids": [booking_id], "expected_refund_total": "1.25",
        })

    outage, response = race_with_outage(monkeypatch, machine_manager, booking_rules, cancel, outage_first)
    assert response.status_code == (409 if outage_first else 200)
    assert outage["cancelled_count"] == (1 if outage_first else 0)
    assert outage["refund_total"] == ("2.50" if outage_first else "0.00")
    row, = resident.get(HISTORY).json["bookings"]
    assert row["status"] == "cancelled"
    assert row["payment"]["status"] == "refunded"
    assert row["cancellation"].get("reason") == ("maintenance" if outage_first else None)
    refund = "2.50" if outage_first else "1.25"
    assert row["cancellation"]["refund_amount"] == refund
    assert machine_manager.get("/api/manager/reports").json["totals"]["refunds"] == refund
    assert_booking_and_payment_counts(database, 1)
