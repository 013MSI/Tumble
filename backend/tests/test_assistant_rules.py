"""The booking assistant's no-AI phrase matcher, intent checks and follow-up merging."""

from datetime import date

import pytest

from backend.assistant_intent import InvalidIntent, empty_intent, merge_intent, normalize_intent
from backend.assistant_rules import parse_request

SATURDAY = date(2026, 12, 12)


def intent(**fields):
    return {**empty_intent(), **fields}


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("book me a washer tonight after 8", intent(machine_type="washer", date="2026-12-12", earliest_hour=20)),
        ("Dryer tomorrow", intent(machine_type="dryer", date="2026-12-13")),
        ("washer tomorrow at 7", intent(machine_type="washer", date="2026-12-13", earliest_hour=7, latest_hour=8)),
        ("washer tomorrow at 7pm", intent(machine_type="washer", date="2026-12-13", earliest_hour=19, latest_hour=20)),
        ("dryer tomorrow morning", intent(machine_type="dryer", date="2026-12-13", earliest_hour=7, latest_hour=12)),
        ("a washer this evening", intent(machine_type="washer", date="2026-12-12", earliest_hour=17, latest_hour=22)),
        ("washer monday between 6 and 9", intent(machine_type="washer", date="2026-12-14", earliest_hour=18, latest_hour=21)),
        ("washer 6-9pm dec 14", intent(machine_type="washer", date="2026-12-14", earliest_hour=18, latest_hour=21)),
        ("washer 12/15 from 10am to 1pm", intent(machine_type="washer", date="2026-12-15", earliest_hour=10, latest_hour=13)),
        ("washer before 10am tomorrow", intent(machine_type="washer", date="2026-12-13", latest_hour=10)),
        ("wash and dry tomorrow after 5:30", intent(date="2026-12-13", earliest_hour=18)),
        ("dryer in two days around noon", intent(machine_type="dryer", date="2026-12-14", earliest_hour=12, latest_hour=13)),
        ("day after tomorrow, washer", intent(machine_type="washer", date="2026-12-14")),
        ("next available dryer", intent(machine_type="dryer", soonest=True)),
        ("I need a washer asap", intent(machine_type="washer", soonest=True)),
        ("what about a dryer?", intent(machine_type="dryer")),
        ("what about tuesday?", intent(date="2026-12-15")),
        ("after 7 instead", intent(earliest_hour=7)),
        ("washer for tomorrow", intent(machine_type="washer", date="2026-12-13")),
        ("WASHER Tomorrow AFTER 8PM", intent(machine_type="washer", date="2026-12-13", earliest_hour=20)),
    ],
)
def test_common_phrases(message, expected):
    assert parse_request(message, SATURDAY) == expected


@pytest.mark.parametrize("message", ["hi", "hello there", "thanks!", "ok"])
def test_messages_without_details_ask_for_help(message):
    assert parse_request(message, SATURDAY)["action"] == "help"


@pytest.mark.parametrize("message", ["cancel my booking", "can I get a refund", "reschedule my washer"])
def test_cancelling_is_not_something_the_assistant_does(message):
    assert parse_request(message, SATURDAY)["action"] == "other"


def test_a_weekday_named_today_means_today():
    assert parse_request("washer saturday", SATURDAY)["date"] == "2026-12-12"


def test_a_follow_up_keeps_the_rest_of_the_previous_search():
    previous = intent(machine_type="washer", date="2026-12-13", earliest_hour=20)
    assert merge_intent(previous, intent(machine_type="dryer")) == dict(previous, machine_type="dryer")
    # A new time replaces the old window as a whole.
    previous = intent(machine_type="washer", earliest_hour=8, latest_hour=10)
    assert merge_intent(previous, intent(earliest_hour=18)) == intent(machine_type="washer", earliest_hour=18)
    assert merge_intent(previous, intent(action="help")) == intent(action="help")


@pytest.mark.parametrize(
    "data",
    [
        [],
        {"action": "book"},
        {"machine_type": "oven"},
        {"date": "tomorrow"},
        {"date": "2026-02-30"},
        {"earliest_hour": 24},
        {"latest_hour": 0},
        {"earliest_hour": True},
        {"earliest_hour": 9, "latest_hour": 9},
        {"soonest": "yes"},
    ],
)
def test_invalid_intents_are_rejected(data):
    with pytest.raises(InvalidIntent):
        normalize_intent(data)


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("I get off work at half past five tomorrow, need to dry clothes sometime after that",
         intent(machine_type="dryer", date="2026-12-13", earliest_hour=18)),
        ("washer at quarter to seven tomorrow",
         intent(machine_type="washer", date="2026-12-13", earliest_hour=19, latest_hour=20)),
        ("dryer tomorrow at quarter past 8pm",
         intent(machine_type="dryer", date="2026-12-13", earliest_hour=21, latest_hour=22)),
        ("washer tomorrow at 9am or later", intent(machine_type="washer", date="2026-12-13", earliest_hour=9)),
    ],
)
def test_spoken_times(message, expected):
    assert parse_request(message, SATURDAY) == expected


def test_a_time_window_wins_over_soonest():
    assert normalize_intent({"soonest": True, "earliest_hour": 20})["soonest"] is False
    assert normalize_intent({"soonest": True})["soonest"] is True
