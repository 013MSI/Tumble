"""Resident carts, holds and checkout, using the disposable booking test schema."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from threading import Barrier
from uuid import uuid4

import pytest

from backend.app import app
from backend.tests.test_bookings import (
    assert_booking_and_payment_counts,
    checkout_body,
    database,
    machine_manager,
    read_availability,
    signed_in_client,
    test_database,
    utc_stamp,
)


@pytest.fixture(autouse=True)
def cart_inventory(database, monkeypatch):
    monkeypatch.setitem(app.config, "TUMBLE_UNLIMITED_BOOKINGS", False)
    database.execute("UPDATE tenant SET booking_capacity = 5")
    database.execute(
        """
        INSERT INTO machine (machine_id, building_id, type, cost, duration_min) VALUES
        (6, 1, 'washer', 2.75, 40), (7, 1, 'dryer', 2.00, 45), (8, 1, 'dryer', 2.00, 45)
        """
    )
    yield
    database.execute("DELETE FROM booking_hold")
    database.execute("DELETE FROM machine WHERE machine_id BETWEEN 6 AND 13")


@pytest.fixture
def start():
    # Leave room for several cycles on a single New York calendar day.
    return (datetime.now(timezone.utc) + timedelta(days=2)).replace(hour=16, minute=0, second=0, microsecond=0)


@pytest.fixture
def cart_url():
    return "/api/resident/cart/" + str(uuid4())


def item(machine_id, start):
    return {"machine_id": machine_id, "start_at": utc_stamp(start)}


def hold(client, url, items, expires_at=None, tenant_id=2):
    return client.put(
        url, json={"items": items, "expires_at": expires_at},
        headers={"X-Checkout-Resident-ID": str(tenant_id)},
    )


def checkout_request(cart):
    return {
        "cart_id": cart["cart_id"],
        "checkout_id": str(uuid4()),
        "items": cart["items"],
        "expected_total": format(sum(Decimal(row["amount"]) for row in cart["items"]), ".2f"),
    }


def pay(client, body):
    return client.post("/api/checkout", json=body, headers={"X-Checkout-Resident-ID": "2"})


@pytest.mark.parametrize("washers", range(6))
def test_checkout_all_five_machine_mixes(database, cart_url, start, washers):
    resident = signed_in_client()
    ids = range(9, 14)
    database.executemany(
        "INSERT INTO machine (type, machine_id, building_id, cost, duration_min) VALUES (%s, %s, 1, 2.50, 35)",
        [("washer" if index < washers else "dryer", machine_id) for index, machine_id in enumerate(ids)],
    )
    cart = hold(resident, cart_url, [item(machine_id, start) for machine_id in ids])
    assert cart.status_code == 200
    receipt = pay(resident, checkout_request(cart.json))
    assert receipt.status_code == 201
    bookings = receipt.json["bookings"]
    assert len(bookings) == 5
    assert sum(row["machine_type"] == "washer" for row in bookings) == washers
    assert all(row["start_at"] == utc_stamp(start) for row in bookings)


def test_five_machine_checkout_retries_and_releases_one_place_at_completion(database, cart_url, start):
    resident = signed_in_client()
    later = start + timedelta(minutes=40)
    selection = [item(7, later), item(1, start), item(2, start), item(6, start), item(3, later)]
    cart = hold(resident, cart_url, selection).json
    assert cart["remaining_capacity"] == 0
    assert resident.get("/api/machines").json["remaining_capacity"] == 0
    assert_booking_and_payment_counts(database, 0)

    body = checkout_request(cart)
    assert body["expected_total"] == "11.75"
    ready = Barrier(2, timeout=5)

    def submit(items):
        client = signed_in_client()
        ready.wait()
        return pay(client, {**body, "items": items})

    with ThreadPoolExecutor(max_workers=2) as workers:
        first, second = workers.map(submit, (body["items"], body["items"][::-1]))
    assert sorted([first.status_code, second.status_code]) == [200, 201]
    assert first.json == second.json
    assert first.json["total"] == "11.75"
    rows = first.json["bookings"]
    for booking, held in zip(rows, cart["items"]):
        assert {key: booking[key] for key in held} == held
    assert resident.get(cart_url).json["items"] == []
    assert resident.get("/api/machines").json["remaining_capacity"] == 0
    assert_booking_and_payment_counts(database, 5)

    changed = [*body["items"][:-1], {**body["items"][-1], "start_at": utc_stamp(start)}]
    assert pay(resident, {**body, "items": changed}).status_code == 409
    sixth = checkout_body(start, machine_id=8, total="2.00")
    assert pay(resident, sixth).json["code"] == "booking_capacity"
    assert hold(resident, cart_url, [item(8, start)]).json["code"] == "booking_capacity"

    database.execute(
        """
        UPDATE booking
        SET start_at = UTC_TIMESTAMP() - INTERVAL 40 MINUTE, end_at = UTC_TIMESTAMP() - INTERVAL 5 MINUTE,
            checked_in_at = UTC_TIMESTAMP() - INTERVAL 40 MINUTE, cycle_ends_at = UTC_TIMESTAMP() - INTERVAL 5 MINUTE
        WHERE booking_id = %s
        """,
        (rows[0]["booking_id"],),
    )
    assert resident.get("/api/machines").json["remaining_capacity"] == 1
    assert pay(resident, sixth).status_code == 201
    assert resident.get("/api/machines").json["remaining_capacity"] == 0


def test_hold_visibility_deadline_and_removal(database, cart_url, start):
    resident = signed_in_client()
    other = signed_in_client(account_id=3)
    original = hold(resident, cart_url, [item(1, start)]).json
    deadline = original["expires_at"]
    server_time = datetime.fromisoformat(original["server_time"].replace("Z", "+00:00"))
    assert datetime.fromisoformat(deadline.replace("Z", "+00:00")) - server_time == timedelta(minutes=5)
    assert original["remaining_capacity"] == 4
    assert other.get(cart_url).json["items"] == []
    assert hold(other, cart_url, [item(2, start)]).json["code"] == "checkout_account_changed"
    assert resident.get("/api/resident/history").json["bookings"] == []
    assert_booking_and_payment_counts(database, 0)

    query = {"machine_id": 1, "start_at": utc_stamp(start), "cart_id": original["cart_id"]}
    for client, available in ((resident, True), (other, False)):
        slots = client.get("/api/resident/availability", query_string=query).json["slots"]
        assert slots[0]["available"] is available
    assert read_availability(resident, 1, start).json["slots"][0]["available"] is False
    catalog = other.get("/api/machines", query_string={"start_at": utc_stamp(start)}).json
    assert next(m for m in catalog["machines"] if m["machine_id"] == 1)["open_slot_count"] == 0
    assert other.post("/api/checkout", json=checkout_body(start)).status_code == 409

    edited = hold(resident, cart_url, [item(1, start), item(2, start)], deadline).json
    assert edited["expires_at"] == deadline
    assert edited["remaining_capacity"] == 3
    headers = {"X-Checkout-Resident-ID": "2"}
    removed = resident.delete(cart_url + "/1", headers=headers).json
    assert removed["expires_at"] == deadline
    assert [row["machine_id"] for row in removed["items"]] == [2]
    assert read_availability(other, 1, start).json["slots"][0]["available"] is True
    cleared = resident.delete(cart_url, headers=headers).json
    assert cleared["expires_at"] is None
    assert cleared["items"] == []
    assert cleared["remaining_capacity"] == 5


def test_cart_replacement_rejects_the_whole_selection_on_failure(database, cart_url, start):
    resident = signed_in_client()
    original = hold(resident, cart_url, [item(1, start)]).json
    other = signed_in_client(account_id=3)
    assert other.post("/api/checkout", json=checkout_body(start, machine_id=2)).status_code == 201
    for selection, status in (
        ([], 400),
        ([item(1, start), item(1, start)], 400),
        ([item(1, start), item(1, start + timedelta(minutes=20))], 409),
        ([item(i, start) for i in (1, 2, 3, 6, 7, 8)], 400),
        ([item(3, start), item(5, start)], 403),
        ([item(3, start), item(4, start)], 409),
        ([item(3, start), item(2, start)], 409),
    ):
        assert hold(resident, cart_url, selection, original["expires_at"]).status_code == status
        assert resident.get(cart_url).json["items"] == original["items"]
    assert read_availability(other, 3, start).json["slots"][0]["available"] is True
    assert_booking_and_payment_counts(database, 1)


def test_one_machine_can_be_held_and_paid_at_several_times(database, cart_url, start):
    resident = signed_in_client()
    times = [start + timedelta(hours=offset) for offset in range(5)]
    cart = hold(resident, cart_url, [item(1, when) for when in times])
    assert cart.status_code == 200
    assert [row["machine_id"] for row in cart.json["items"]] == [1] * 5
    # Each time counts toward the five-booking limit.
    assert cart.json["remaining_capacity"] == 0
    sixth = hold(resident, cart_url, [item(1, when) for when in times] + [item(2, start)], cart.json["expires_at"])
    assert sixth.status_code == 400

    # Removing one time keeps the others on the same machine.
    removed = resident.delete(
        f"{cart_url}/1?start_at={utc_stamp(times[2])}",
        json={"expected_items": [item(1, when) for when in times], "expires_at": cart.json["expires_at"]},
        headers={"X-Checkout-Resident-ID": "2"},
    )
    assert removed.status_code == 200
    assert [row["start_at"] for row in removed.json["items"]] == [utc_stamp(when) for when in times if when != times[2]]
    assert removed.json["remaining_capacity"] == 1

    receipt = pay(resident, checkout_request(removed.json))
    assert receipt.status_code == 201
    assert [row["machine_id"] for row in receipt.json["bookings"]] == [1] * 4
    assert_booking_and_payment_counts(database, 4)
    assert resident.get(cart_url).json["items"] == []


def test_one_cart_can_hold_and_pay_for_times_on_different_days(database, cart_url, start):
    resident = signed_in_client()
    selection = [item(1, start), item(1, start + timedelta(days=1)), item(3, start + timedelta(days=3))]
    cart = hold(resident, cart_url, selection)
    assert cart.status_code == 200
    assert [row["start_at"] for row in cart.json["items"]] == [row["start_at"] for row in selection]
    assert cart.json["remaining_capacity"] == 2
    receipt = pay(resident, checkout_request(cart.json))
    assert receipt.status_code == 201
    assert len(receipt.json["bookings"]) == 3
    assert_booking_and_payment_counts(database, 3)


def test_concurrent_edits_of_one_cart_keep_the_first_successful_change(cart_url, start):
    resident = signed_in_client()
    initial = [item(1, start)]
    original = hold(resident, cart_url, initial).json
    ready = Barrier(2, timeout=5)

    def add(machine_id):
        client = signed_in_client()
        ready.wait()
        return client.put(cart_url, json={
            "expires_at": original["expires_at"],
            "expected_items": initial,
            "items": [*initial, item(machine_id, start)],
        })

    with ThreadPoolExecutor(max_workers=2) as workers:
        accepted, rejected = sorted(workers.map(add, [2, 3]), key=lambda response: response.status_code)
    assert accepted.status_code == 200
    assert rejected.status_code == 409
    assert rejected.json["code"] == "cart_changed"
    assert resident.get(cart_url).json["items"] == accepted.json["items"]
    for url in (cart_url, cart_url + "/1"):
        stale = resident.delete(url, json={"expected_items": initial})
        assert stale.status_code == 409
        assert stale.json["code"] == "cart_changed"
    assert resident.get(cart_url).json["items"] == accepted.json["items"]


def test_removing_last_machine_checks_its_time_and_renewed_deadline(database, cart_url, start):
    resident = signed_in_client()
    selection = [item(1, start)]
    original = hold(resident, cart_url, selection).json
    path = cart_url + "/1"
    stale = resident.delete(path, json={"expected_items": [item(1, start + timedelta(hours=1))]})
    assert stale.status_code == 409
    assert stale.json["code"] == "cart_changed"
    database.execute("UPDATE booking_hold SET expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 SECOND")
    renewed = resident.put(cart_url, json={"items": selection, "expected_items": [], "expires_at": None})
    assert renewed.status_code == 200
    assert renewed.json["expires_at"] != original["expires_at"]
    stale = resident.delete(path, json={"expected_items": selection, "expires_at": original["expires_at"]})
    assert stale.status_code == 409
    assert stale.json["code"] == "cart_changed"
    removed = resident.delete(path, json={"expected_items": selection, "expires_at": renewed.json["expires_at"]})
    assert removed.status_code == 200
    assert removed.json["items"] == []
    assert removed.json["remaining_capacity"] == 5


def test_expired_holds_require_renewal_and_can_be_taken_by_another_resident(database, cart_url, start):
    resident = signed_in_client()
    selection = [item(1, start), item(3, start)]
    original = hold(resident, cart_url, selection).json
    database.execute("UPDATE booking_hold SET expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 SECOND")
    assert resident.get("/api/machines").json["remaining_capacity"] == 5
    assert resident.get(cart_url).json["items"] == []
    assert pay(resident, checkout_request(original)).json["code"] == "cart_expired"
    assert hold(resident, cart_url, selection, original["expires_at"]).status_code == 409
    other = signed_in_client(account_id=3)
    assert other.post("/api/checkout", json=checkout_body(start)).status_code == 201
    assert hold(resident, cart_url, selection).status_code == 409
    assert resident.get(cart_url).json["items"] == []
    renewed = hold(resident, cart_url, [item(3, start)]).json
    assert renewed["expires_at"] != original["expires_at"]
    assert renewed["remaining_capacity"] == 4


def test_all_dryer_cart_on_one_local_day_cancels_as_a_group(machine_manager, cart_url, start):
    resident = signed_in_client()
    # The UTC date changes between these cycles. New York is still on the same day.
    selection = [item(3, start + timedelta(hours=7)), item(7, start + timedelta(hours=9)),
                 item(8, start + timedelta(hours=9))]
    body = checkout_request(hold(resident, cart_url, selection).json)
    receipt = pay(resident, body)
    assert receipt.status_code == 201
    target = receipt.json["bookings"][-1]["booking_id"]
    path = f"/api/resident/bookings/{target}"
    quote = resident.get(path + "/cancellation-quote").json
    assert quote["refund_total"] == "6.00"
    cancelled = resident.post(path + "/cancel", json={"expected_refund_total": "6.00"})
    assert cancelled.status_code == 200
    assert [row["status"] for row in cancelled.json["bookings"]] == ["cancelled"] * 3
    assert resident.get("/api/machines").json["remaining_capacity"] == 5
    assert pay(resident, body).json["code"] == "checkout_cancelled"
    report = machine_manager.get("/api/manager/reports").json["totals"]
    assert report["payments"] == report["refunds"] == "6.00"
    assert report["revenue"] == "0.00"


def test_held_machines_require_price_review_and_cannot_be_removed(database, machine_manager, cart_url, start):
    resident = signed_in_client()
    original = hold(resident, cart_url, [item(1, start), item(2, start)]).json
    assert machine_manager.delete("/api/manager/machines/1").status_code == 409
    assert machine_manager.patch("/api/manager/machines/1", json={"type": "dryer"}).status_code == 409
    # The total stays the same, but the resident reviewed different line prices.
    assert machine_manager.patch("/api/manager/machines/1", json={"cost": "2.75"}).status_code == 200
    assert machine_manager.patch("/api/manager/machines/2", json={"cost": "2.25"}).status_code == 200
    stale = pay(resident, checkout_request(original))
    assert stale.status_code == 409
    assert stale.json["code"] == "price_changed"
    assert_booking_and_payment_counts(database, 0)
    reviewed = resident.get(cart_url).json
    assert pay(resident, checkout_request(reviewed)).status_code == 201


def test_machine_duration_is_locked_only_while_held(machine_manager, cart_url, start):
    resident = signed_in_client()
    cart = hold(resident, cart_url, [item(1, start)]).json
    machine = "/api/manager/machines/1"
    assert machine_manager.patch(machine, json={"duration_min": 40}).status_code == 409
    assert machine_manager.patch(machine, json={"duration_min": 35, "cost": "2.75"}).status_code == 200
    reviewed = resident.get(cart_url).json
    assert reviewed["items"][0]["end_at"] == cart["items"][0]["end_at"]
    assert reviewed["items"][0]["amount"] == "2.75"
    assert pay(resident, checkout_request(reviewed)).status_code == 201
    assert machine_manager.patch(machine, json={"duration_min": 40}).status_code == 200


def test_cart_checkout_rolls_back_payments_and_preserves_holds(database, cart_url, start):
    resident = signed_in_client()
    original = hold(resident, cart_url, [item(1, start), item(3, start)]).json
    body = checkout_request(original)
    assert pay(resident, {**body, "expected_total": "4.00"}).status_code == 409
    changed = [{**body["items"][0], "end_at": utc_stamp(start + timedelta(minutes=50))}, body["items"][1]]
    assert pay(resident, {**body, "items": changed}).status_code == 409
    database.execute(
        """
        CREATE TRIGGER reject_cart_payment BEFORE INSERT ON payment FOR EACH ROW
        SET NEW.amount = CASE WHEN NEW.amount = 2.00 THEN -1.00 ELSE NEW.amount END
        """
    )
    try:
        assert pay(resident, body).status_code == 500
        assert_booking_and_payment_counts(database, 0)
        assert resident.get(cart_url).json["items"] == original["items"]
    finally:
        database.execute("DROP TRIGGER reject_cart_payment")
    receipt = pay(resident, body)
    assert receipt.status_code == 201
    assert_booking_and_payment_counts(database, 2)


@pytest.mark.parametrize("same_resident", [False, True], ids=["same-slot", "same-allowance"])
def test_competing_carts_cannot_double_hold_or_exceed_capacity(database, start, same_resident):
    ready = Barrier(2, timeout=5)

    def attempt(request):
        tenant_id, ids = request
        client = signed_in_client(account_id=tenant_id)
        url = "/api/resident/cart/" + str(uuid4())
        ready.wait()
        return hold(client, url, [item(i, start) for i in ids], tenant_id=tenant_id)

    second = (2, [6, 7, 8]) if same_resident else (3, [1, 6, 7])
    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(attempt, [(2, [1, 2, 3]), second]))
    assert sorted(response.status_code for response in results) == [200, 409]
    database.execute("SELECT COUNT(*) AS n FROM booking_hold")
    assert database.fetchone()["n"] == 3
    assert_booking_and_payment_counts(database, 0)
