"""What a resident asked the booking assistant for, in one validated shape.

Both the AI providers and the no-AI phrase matcher produce an intent. The
server, not the AI, then searches for open slots, so an intent can never book
anything by itself.

    action        "find" (search for times), "help" (show examples) or "other"
                  (something the assistant can't do, like cancelling)
    machine_type  "washer", "dryer", or None for either
    date          "YYYY-MM-DD" in building time, or None for the soonest days
    earliest_hour first start hour to consider (0-23), or None
    latest_hour   starts must be before this hour (1-24), or None
    soonest       True when the resident wants the next open time
"""

import re
from datetime import date as Date

ACTIONS = ("find", "help", "other")
MACHINE_TYPES = ("washer", "dryer")
TIME_FIELDS = ("earliest_hour", "latest_hour", "soonest")
DATE_PATTERN = re.compile(r"\d{4}-\d{2}-\d{2}", re.ASCII)


class InvalidIntent(ValueError):
    pass


def empty_intent(action="find"):
    return {
        "action": action, "machine_type": None, "date": None,
        "earliest_hour": None, "latest_hour": None, "soonest": False,
    }


def _hour(value, low, high, field):
    if value is None:
        return None
    if type(value) is not int or not low <= value <= high:
        raise InvalidIntent(f"{field} must be a whole hour from {low} to {high}")
    return value


def normalize_intent(data):
    """Check an intent from a provider or a client and return a clean copy."""
    if not isinstance(data, dict):
        raise InvalidIntent("intent must be an object")
    intent = empty_intent()
    if data.get("action", "find") not in ACTIONS:
        raise InvalidIntent("unknown action")
    intent["action"] = data.get("action", "find")

    machine_type = data.get("machine_type")
    if machine_type is not None and machine_type not in MACHINE_TYPES:
        raise InvalidIntent("machine_type must be washer, dryer or null")
    intent["machine_type"] = machine_type

    day = data.get("date")
    if day is not None:
        if not isinstance(day, str) or not DATE_PATTERN.fullmatch(day):
            raise InvalidIntent("date must be YYYY-MM-DD or null")
        try:
            Date.fromisoformat(day)
        except ValueError:
            raise InvalidIntent("date is not a calendar date") from None
    intent["date"] = day

    intent["earliest_hour"] = _hour(data.get("earliest_hour"), 0, 23, "earliest_hour")
    intent["latest_hour"] = _hour(data.get("latest_hour"), 1, 24, "latest_hour")
    if None not in (intent["earliest_hour"], intent["latest_hour"]) and intent["latest_hour"] <= intent["earliest_hour"]:
        raise InvalidIntent("latest_hour must be after earliest_hour")

    soonest = data.get("soonest", False)
    if type(soonest) is not bool:
        raise InvalidIntent("soonest must be true or false")
    # A time window is more specific than "the next open time".
    intent["soonest"] = soonest and intent["earliest_hour"] is None and intent["latest_hour"] is None
    return intent


def merge_intent(previous, current):
    """Apply a follow-up ("what about a dryer?") on top of the previous search."""
    if previous is None or current["action"] != "find":
        return current
    merged = dict(previous, action="find")
    if current["machine_type"] is not None:
        merged["machine_type"] = current["machine_type"]
    if current["date"] is not None:
        merged["date"] = current["date"]
    # A new time replaces the whole old window, so "after 6" drops an old "before 9".
    if any(current[field] not in (None, False) for field in TIME_FIELDS):
        for field in TIME_FIELDS:
            merged[field] = current[field]
    return merged


def has_details(intent):
    return intent["machine_type"] is not None or intent["date"] is not None or any(
        intent[field] not in (None, False) for field in TIME_FIELDS
    )
