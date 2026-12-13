"""Integration coverage for real machine/day queues, holds, payments and bell alerts."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from threading import Barrier
from uuid import uuid4

import pytest

from backend.app import app
from backend.bookings import BUILDING_TIMEZONE
from backend.tests.test_bookings import (
    checkout_body, database, machine_manager, signed_in_client, test_database, utc_stamp,
)
from backend.tests.test_cart import checkout_request, hold, item

LINE = "/api/resident/waitlist"
BELL = "/api/resident/notifications"
CART = "/api/resident/cart/"
PAY = "/api/checkout"


@pytest.fixture(autouse=True)
def waitlist_state(database, monkeypatch):
    monkeypatch.setitem(app.config, "TUMBLE_UNLIMITED_BOOKINGS", False)
    database.execute("UPDATE machine SET open_hour=12, close_hour=13, status='available' WHERE machine_id=1")
    database.execute("INSERT INTO tenant (tenant_id,building_id,name,email,password_hash,booking_capacity) "
                     "VALUES (4,1,'Third','third@booking.test','unused',3)")
    yield
    for table in ("waitlist_entry", "notification", "booking_hold", "maintenance_window"):
        database.execute("DELETE FROM " + table)
    database.execute("DELETE FROM tenant WHERE tenant_id=4")


@pytest.fixture
def start():
    return (datetime.now(BUILDING_TIMEZONE) + timedelta(days=2)).replace(
        hour=12, minute=0, second=0, microsecond=0
    ).astimezone(timezone.utc)


def target(start):
    return {"machine_id": 1, "date": start.astimezone(BUILDING_TIMEZONE).date().isoformat()}


def book(start):
    r = signed_in_client(account_id=3).post(PAY, json=checkout_body(start))
    assert r.status_code == 201, r.json
    return r.json["bookings"][0]["booking_id"]


def cancel(booking_id):
    r = signed_in_client(account_id=3).post(f"/api/resident/bookings/{booking_id}/cancel", json={})
    assert r.status_code == 200, r.json


def join(client, start):
    response = client.post(LINE, json=target(start))
    assert response.status_code == 201, response.json
    return response.json["entries"][0]["waitlist_id"]


def offer(client):
    r = client.get(LINE)
    assert r.status_code == 200, r.json
    return r.json["entries"][0]["offer"]


def prepare(start):
    a = signed_in_client()
    booked = book(start)
    entry = join(a, start)
    cancel(booked)
    return a, entry, offer(a)


def test_join_requires_a_fully_reserved_machine_and_day(database, start):
    a = signed_in_client()
    assert a.post(LINE, json=target(start)).status_code == 409
    for unavailable in ("out_of_order", "maintenance"):
        database.execute("UPDATE machine SET status=%s WHERE machine_id=1", (unavailable,))
        assert a.post(LINE, json=target(start)).status_code == 409
    database.execute("UPDATE machine SET status='available' WHERE machine_id=1")
    assert a.post(LINE, json={**target(start), "machine_id": 5}).status_code == 403
    assert a.post(LINE, json={"machine_type": "washer"}).status_code == 400
    assert a.post(LINE, json=target(start + timedelta(days=31))).status_code == 400
    book(start)
    assert a.get(LINE, query_string=target(start)).json["eligible"]
    assert not a.get(LINE, query_string=target(start + timedelta(days=1))).json["eligible"]
    database.execute("UPDATE machine SET close_hour=14 WHERE machine_id=1")
    assert not a.get(LINE, query_string=target(start)).json["eligible"]
    database.execute("UPDATE machine SET close_hour=13 WHERE machine_id=1")
    join(a, start)
    assert a.post(LINE, json=target(start)).json["code"] == "already_waiting"


@pytest.mark.parametrize("blocked", ["cart", "maintenance"])
def test_holds_and_maintenance_never_trigger_an_offer(database, start, blocked):
    a = signed_in_client()
    booked = book(start)
    join(a, start)
    database.execute("UPDATE booking SET status='cancelled' WHERE booking_id=%s", (booked,))
    begin = start.replace(tzinfo=None)
    end = begin + timedelta(minutes=35)
    if blocked == "cart":
        database.execute("INSERT INTO booking_hold VALUES(3,%s,1,%s,%s,UTC_TIMESTAMP(6)+INTERVAL 4 MINUTE)",
                         (str(uuid4()), begin, end))
    else:
        database.execute("INSERT INTO maintenance_window(machine_id,start_at,end_at) VALUES(1,%s,%s)", (begin, end))
    assert not a.get(LINE, query_string=target(start)).json["eligible"]
    assert offer(a) is None
    assert a.get(BELL).json["unread_count"] == 0


def test_cancellation_exclusively_holds_the_time_and_notifies_before_book_page(database, start):
    a, b = signed_in_client(), signed_in_client(account_id=4)
    booked = book(start)
    join(a, start)
    join(b, start)
    cancel(booked)
    database.execute("SELECT COUNT(*) AS n FROM booking_hold WHERE tenant_id=2")
    assert database.fetchone()["n"] == 1
    notice, = a.get(BELL).json["notifications"]
    opening = offer(a)
    assert notice["offer_id"] == opening["offer_id"]
    assert 590 <= opening["seconds_left"] <= 600
    assert opening["start_at"] == utc_stamp(start)
    assert opening["amount"] == "2.50"
    assert offer(b) is None
    assert b.post(PAY, json=checkout_body(start)).status_code == 409
    assert hold(b, CART + str(uuid4()), [item(1, start)], tenant_id=4).status_code == 409
    url = CART + opening["cart_id"]
    assert hold(a, url, [item(1, start)]).status_code == 409
    assert a.delete(url).status_code == 409
    assert b.get(url).json["items"] == []
    assert a.get(BELL).json["unread_count"] == 1


def test_offer_checkout_uses_points_and_preserves_the_regular_cart(database, start):
    a = signed_in_client()
    cart = CART + str(uuid4())
    regular = hold(a, cart, [item(2, start)]).json
    database.execute("INSERT INTO booking(tenant_id,machine_id,start_at,end_at,status) "
                     "VALUES(2,2,UTC_TIMESTAMP()-INTERVAL 3 HOUR,UTC_TIMESTAMP()-INTERVAL 2 HOUR,'completed')")
    database.execute("INSERT INTO tenant_points_ledger(tenant_id,booking_id,event,points_delta,created_at) "
                     "VALUES(2,%s,'earned',75,UTC_TIMESTAMP(6))", (database.lastrowid,))
    a, entry, opening = prepare(start)
    body = checkout_request(a.get(CART + opening["cart_id"]).json)
    body["points_to_redeem"] = 76
    assert a.post(PAY, json=body).json["code"] == "points_balance_changed"
    assert offer(a)["offer_id"] == opening["offer_id"]
    body["points_to_redeem"] = 75
    receipt = a.post(PAY, json=body)
    assert receipt.status_code == 201, receipt.json
    assert receipt.json["cash_paid"] == "1.75"
    booking, = receipt.json["bookings"]
    assert booking["payment_status"] == "paid"
    assert a.post(PAY, json=body).status_code == 200
    assert a.get(LINE).json["entries"] == []
    assert a.get(BELL).json["unread_count"] == 0
    assert a.get(cart).json["items"] == regular["items"]
    database.execute("UPDATE booking SET start_at=UTC_TIMESTAMP()-INTERVAL 1 MINUTE, "
                     "end_at=UTC_TIMESTAMP()+INTERVAL 34 MINUTE WHERE booking_id=%s", (booking["booking_id"],))
    assert a.post(f"/api/resident/bookings/{booking['booking_id']}/check-in").status_code == 200


@pytest.mark.parametrize("timeout", [False, True])
def test_skip_or_expiry_hands_off_once_and_preserves_different_openings(database, start, timeout):
    a, b = signed_in_client(), signed_in_client(account_id=4)
    database.execute("UPDATE machine SET close_hour=14 WHERE machine_id=1")
    first, later = book(start), book(start + timedelta(hours=1))
    entry = join(a, start)
    second = join(b, start)
    assert b.get(LINE).json["entries"][0]["position"] == 1
    cancel(first)
    opening = offer(a)
    body = checkout_request(a.get(CART + opening["cart_id"]).json)
    if timeout:
        database.execute("UPDATE waitlist_offer SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND")
        database.execute("UPDATE booking_hold SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND")
        assert a.post(PAY, json=body).json["code"] == "offer_expired"
        assert b.get(BELL).json["unread_count"] == 1
    else:
        assert a.post(f"{LINE}/{entry}/skip", json={"offer_id": opening["offer_id"]}).status_code == 200
    assert offer(a) is None
    assert offer(b)["start_at"] == opening["start_at"]
    assert b.post(f"{LINE}/{second}/leave").status_code == 200
    assert offer(a) is None
    cancel(later)
    assert offer(a)["start_at"] == utc_stamp(start + timedelta(hours=1))
    assert a.post(f"{LINE}/{entry}/skip", json={"offer_id": opening["offer_id"]}).status_code == 409


def test_expired_offer_handoff_survives_a_conflicting_cart_write(database, start):
    first, second = signed_in_client(), signed_in_client(account_id=4)
    booked = book(start)
    join(first, start)
    join(second, start)
    cancel(booked)
    database.execute("UPDATE waitlist_offer SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND")
    database.execute("UPDATE booking_hold SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND")
    response = hold(signed_in_client(account_id=3), CART + str(uuid4()), [item(1, start)], tenant_id=3)
    assert response.status_code == 409
    database.execute("SELECT tenant_id FROM waitlist_offer WHERE status='active'")
    assert database.fetchall() == [{"tenant_id": 4}]


def test_expired_no_shows_do_not_skip_the_first_waiter(database, start):
    first, second = signed_in_client(), signed_in_client(account_id=4)
    booked = book(start)
    join(first, start)
    join(second, start)
    database.execute("INSERT INTO booking(tenant_id,machine_id,start_at,end_at) VALUES "
                     "(2,2,UTC_TIMESTAMP()-INTERVAL 7 MINUTE,UTC_TIMESTAMP()+INTERVAL 28 MINUTE),"
                     "(2,3,UTC_TIMESTAMP()-INTERVAL 7 MINUTE,UTC_TIMESTAMP()+INTERVAL 38 MINUTE)")
    cancel(booked)
    assert offer(first)
    assert offer(second) is None


def test_bell_recovers_a_missed_cancellation_without_opening_waitlist(database, start):
    a = signed_in_client()
    booked = book(start)
    join(a, start)
    database.execute("UPDATE booking SET status='cancelled' WHERE booking_id=%s", (booked,))
    assert a.get(BELL).json["notifications"][0]["kind"] == "waitlist_offer"
    assert a.get(BELL).json["unread_count"] == 1


def test_outage_invalidates_active_offer_and_checkout(database, start, machine_manager):
    a, entry, opening = prepare(start)
    body = checkout_request(a.get(CART + opening["cart_id"]).json)
    offline = machine_manager.patch("/api/manager/machines/1", json={"status": "out_of_order"})
    assert offline.json["outage"]["released_holds"] == 1
    assert a.post(PAY, json=body).status_code == 409
    assert offer(a) is None
    assert a.get(BELL).json["unread_count"] == 0


def test_payment_rejects_a_started_offer_even_if_the_timer_is_live(database, start):
    a, entry, opening = prepare(start)
    body = checkout_request(a.get(CART + opening["cart_id"]).json)
    database.execute("UPDATE waitlist_offer SET start_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND")
    assert a.post(PAY, json=body).json["code"] == "offer_expired"


def test_capacity_checked_at_payment_and_simultaneous_payments_cannot_double_book(database, start):
    a, entry, opening = prepare(start)
    body = checkout_request(a.get(CART + opening["cart_id"]).json)
    database.execute("INSERT INTO booking(tenant_id,machine_id,start_at,end_at) "
                     "VALUES(2,2,%s,%s),(2,3,%s,%s)", (start, start+timedelta(hours=1))*2)
    assert a.post(PAY, json=body).json["code"] == "booking_capacity"
    database.execute("DELETE FROM booking WHERE tenant_id=2")
    barrier = Barrier(2, timeout=5)

    def pay_once():
        client = signed_in_client()
        barrier.wait()
        return client.post(PAY, json={**body, "checkout_id": str(uuid4())}).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: pay_once(), range(2)))
    assert sorted(results) == [201, 409]
    database.execute("SELECT COUNT(*) AS n FROM booking WHERE tenant_id=2")
    assert database.fetchone()["n"] == 1


def test_unread_count_includes_notifications_beyond_the_listed_fifty(database):
    for _ in range(60):
        database.execute(
            "INSERT INTO notification (tenant_id, kind, body, created_at) "
            "VALUES (2, 'waitlist_offer', 'A washer opened up.', UTC_TIMESTAMP(6))"
        )
    result = signed_in_client().get(BELL).json
    assert len(result["notifications"]) == 50
    assert result["unread_count"] == 60
