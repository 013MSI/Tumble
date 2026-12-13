"""Booking assistant endpoint (issue #69), against the disposable MySQL test schema."""

from datetime import datetime, time, timedelta, timezone
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from backend import assistant as assistant_module
from backend.app import app
from backend.assistant_ai import ProviderError
from backend.tests.test_bookings import database, machine_manager, signed_in_client, test_database

__all__ = ["database", "machine_manager", "test_database"]  # Fixtures shared with test_bookings.

NEW_YORK = ZoneInfo("America/New_York")
URL = "/api/resident/assistant"


def local(hour, days=1):
    day = datetime.now(NEW_YORK).date() + timedelta(days=days)
    return datetime.combine(day, time(hour), tzinfo=NEW_YORK)


def stamp(value):
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def stored(value):
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def local_hour(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(NEW_YORK).hour


@pytest.fixture(autouse=True)
def rules_only(monkeypatch, database):
    # No network in tests: use the phrase matcher unless a test fakes a provider.
    monkeypatch.setenv("TUMBLE_ASSISTANT_PROVIDER", "rules")
    monkeypatch.setitem(app.config, "TUMBLE_UNLIMITED_BOOKINGS", False)
    yield
    database.execute("DELETE FROM booking_hold")
    database.execute("DELETE FROM booking")
    database.execute("UPDATE machine SET open_hour = 0, close_hour = 24")


def ask(message, **extra):
    return signed_in_client().post(URL, json={"message": message, **extra})


def counts(database):
    database.execute(
        "SELECT (SELECT COUNT(*) FROM booking) AS bookings, (SELECT COUNT(*) FROM payment) AS payments,"
        " (SELECT COUNT(*) FROM booking_hold) AS holds"
    )
    return database.fetchone()


def test_proposes_open_times_in_the_window_without_booking_anything(database):
    before = counts(database)
    response = ask("book me a washer tomorrow after 8pm")
    assert response.status_code == 200
    body = response.json
    assert body["source"] == "rules"
    assert body["reply"].startswith("Here are open washer times tomorrow after 8 PM.")
    assert "Nothing is booked until you pay" in body["reply"]
    assert [local_hour(row["start_at"]) for row in body["proposals"]] == [20, 21, 22]
    assert {row["machine_type"] for row in body["proposals"]} == {"washer"}
    assert {row["machine_id"] for row in body["proposals"]} <= {1, 2}  # Building 5's washer is elsewhere.
    assert body["proposals"][0]["amount"] == "2.50"
    assert body["intent"]["earliest_hour"] == 20
    assert counts(database) == before


def test_booked_held_and_out_of_service_machines_are_skipped(database):
    for machine_id in (1, 2):
        database.execute(
            "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (3, %s, %s, %s)",
            (machine_id, stored(local(20)), stored(local(20) + timedelta(minutes=35))),
        )
    database.execute(
        "INSERT INTO booking_hold (tenant_id, cart_id, machine_id, start_at, end_at, expires_at)"
        " VALUES (3, %s, 3, %s, %s, UTC_TIMESTAMP() + INTERVAL 5 MINUTE)",
        (str(uuid4()), stored(local(20)), stored(local(20) + timedelta(minutes=45))),
    )
    washers = ask("washer tomorrow after 8pm").json["proposals"]
    assert local_hour(washers[0]["start_at"]) == 21

    dryers = ask("dryer tomorrow after 8pm").json["proposals"]
    assert {row["machine_id"] for row in dryers} == {3}  # Dryer 4 is out of order.
    assert local_hour(dryers[0]["start_at"]) == 21


def test_closed_hours_lead_to_the_closest_open_times(database):
    database.execute("UPDATE machine SET open_hour = 9, close_hour = 17 WHERE machine_id IN (1, 2)")
    body = ask("washer tomorrow after 8pm").json
    assert body["reply"].startswith("I couldn’t find an open washer tomorrow after 8 PM")
    assert body["proposals"]
    for row in body["proposals"]:
        assert 9 <= local_hour(row["start_at"]) <= 16


def test_a_follow_up_changes_only_what_it_mentions():
    first = ask("washer tomorrow after 8pm").json
    second = ask("what about a dryer?", previous_intent=first["intent"]).json
    assert second["intent"]["machine_type"] == "dryer"
    assert second["intent"]["earliest_hour"] == 20
    assert {row["machine_id"] for row in second["proposals"]} == {3}


def test_held_cart_times_are_skipped_on_any_day(database):
    cart_id = str(uuid4())
    held = signed_in_client().put(
        "/api/resident/cart/" + cart_id,
        json={"items": [{"machine_id": 1, "start_at": stamp(local(10))}]},
        headers={"X-Checkout-Resident-ID": "2"},
    )
    assert held.status_code == 200
    # A cart can span days, so a cart for tomorrow doesn't limit the search.
    body = ask("washer in 2 days", cart_id=cart_id).json
    assert "Your cart is for" not in body["reply"]
    assert body["proposals"]
    later = (datetime.now(NEW_YORK) + timedelta(days=2)).date()
    for row in body["proposals"]:
        assert datetime.fromisoformat(row["start_at"].replace("Z", "+00:00")).astimezone(NEW_YORK).date() == later

    # The washer already in the cart can be offered again, but not over its held time.
    at_ten = ask("washer tomorrow at 10am", cart_id=cart_id).json["proposals"]
    assert {"machine_id": 1, "start_at": stamp(local(10))} not in [
        {"machine_id": row["machine_id"], "start_at": row["start_at"]} for row in at_ten
    ]
    later = ask("washer tomorrow after 8pm", cart_id=cart_id).json["proposals"]
    assert 1 in {row["machine_id"] for row in later}


def test_booking_limit_stops_new_proposals(database):
    for hour in (9, 11):  # The test resident may hold two bookings.
        database.execute(
            "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (2, 1, %s, %s)",
            (stored(local(hour)), stored(local(hour) + timedelta(minutes=35))),
        )
    body = ask("washer tomorrow").json
    assert "booking limit" in body["reply"] and body["proposals"] == []


@pytest.mark.parametrize(
    ("message", "reply_start"),
    [
        ("hi", "I can find open washer and dryer times"),
        ("cancel my booking", "I can only find times to book"),
        ("washer in 5 days", "I can book from today through"),
    ],
)
def test_help_other_and_out_of_range_replies(message, reply_start):
    body = ask(message).json
    assert body["reply"].startswith(reply_start)
    assert body["proposals"] == []


class FakeProvider:
    def __init__(self, result):
        self.result = result
        self.calls = []

    def interpret(self, message, context):
        self.calls.append((message, context))
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def test_an_ai_provider_reads_the_message(monkeypatch):
    tomorrow = local(0).date().isoformat()
    fake = FakeProvider({
        "action": "find", "machine_type": "dryer", "date": tomorrow,
        "earliest_hour": 18, "latest_hour": 20, "soonest": False,
    })
    monkeypatch.setattr(assistant_module, "configured_provider", lambda: fake)
    body = ask("something to dry my clothes tomorrow evening, ideally 6 or 7").json
    assert body["source"] == "ai"
    assert [local_hour(row["start_at"]) for row in body["proposals"]] == [18, 19]
    message, context = fake.calls[0]
    assert message.startswith("something to dry") and context["dates"][1] == (tomorrow, "tomorrow")


def test_a_failing_provider_falls_back_to_phrase_matching(monkeypatch):
    monkeypatch.setattr(assistant_module, "configured_provider", lambda: FakeProvider(ProviderError("HTTP 429")))
    body = ask("washer tomorrow after 8pm").json
    assert body["source"] == "rules"
    assert [local_hour(row["start_at"]) for row in body["proposals"]] == [20, 21, 22]


def test_only_residents_can_ask(machine_manager):
    from backend.app import app as flask_app
    assert flask_app.test_client().post(URL, json={"message": "washer"}).status_code == 401
    assert machine_manager.post(URL, json={"message": "washer"}).status_code == 403


@pytest.mark.parametrize(
    "body",
    [[], {}, {"message": ""}, {"message": "   "}, {"message": 5}, {"message": "x" * 301},
     {"message": "washer", "cart_id": "not-a-uuid"}],
)
def test_invalid_requests_are_rejected(body):
    assert signed_in_client().post(URL, json=body).status_code == 400


def test_a_tampered_previous_intent_is_ignored():
    body = ask("washer tomorrow", previous_intent={"machine_type": "oven", "earliest_hour": 99}).json
    assert body["intent"]["machine_type"] == "washer"
