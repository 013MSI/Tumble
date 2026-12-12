"""Booking assistant (issue #69): a resident describes a time, the server proposes open slots.

POST /api/resident/assistant  {"message": "...", "previous_intent": {...}?, "cart_id": "..."?}
returns {"reply", "proposals", "intent", "source"}.

The AI (or the no-AI phrase matcher) only reads the message into an intent.
This module searches the database for open slots and writes the reply, so the
answer never claims a time that isn't open. Nothing here creates a booking,
payment or hold: the resident confirms a proposal, which goes through the
normal cart and checkout.
"""

from datetime import date, datetime, time, timedelta, timezone

from flask import Blueprint, current_app

if __package__:
    from .assistant_ai import ProviderError, configured_provider
    from .assistant_intent import InvalidIntent, merge_intent, normalize_intent
    from .assistant_rules import parse_request
    from .bookings import (
        BUILDING_TIMEZONE, BookingError, booking_end_at, booking_error, booking_input, booking_transaction,
        database_now, format_hour, get_booking_tenant, machine_out_of_service, parse_uuid,
        remaining_capacity, require_resident_id, utc_iso, within_machine_hours,
    )
    from .cart import MAX_MACHINES, read_holds
    from .db import get_db
else:
    from assistant_ai import ProviderError, configured_provider
    from assistant_intent import InvalidIntent, merge_intent, normalize_intent
    from assistant_rules import parse_request
    from bookings import (
        BUILDING_TIMEZONE, BookingError, booking_end_at, booking_error, booking_input, booking_transaction,
        database_now, format_hour, get_booking_tenant, machine_out_of_service, parse_uuid,
        remaining_capacity, require_resident_id, utc_iso, within_machine_hours,
    )
    from cart import MAX_MACHINES, read_holds
    from db import get_db

assistant = Blueprint("assistant", __name__, url_prefix="/api/resident")
assistant.register_error_handler(BookingError, booking_error)

MAX_MESSAGE_LENGTH = 300
MAX_PROPOSALS = 3
BOOKING_DAYS = 4  # Today and the next three days.
HELP_REPLY = (
    "I can find open washer and dryer times and add one to your cart. "
    "Try “washer tomorrow after 6pm”, “dryer tonight” or “next available washer”."
)
OTHER_REPLY = "I can only find times to book. To cancel or change a booking, go to History."
CONFIRM_NOTE = "Pick one to add it to your cart. Nothing is booked until you pay."


@assistant.after_request
def prevent_assistant_response_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


def read_request():
    data = booking_input()
    message = data.get("message")
    if not isinstance(message, str) or not message.strip():
        raise BookingError("Type a message for the assistant", 400)
    message = " ".join(message.split())
    if len(message) > MAX_MESSAGE_LENGTH:
        raise BookingError(f"Keep messages under {MAX_MESSAGE_LENGTH} characters", 400)
    previous = None
    if data.get("previous_intent") is not None:
        try:
            previous = normalize_intent(data["previous_intent"])
        except InvalidIntent:
            previous = None  # A stale or edited intent just starts a fresh search.
    cart_id = parse_uuid(data["cart_id"], "cart_id") if data.get("cart_id") else None
    return message, previous, cart_id


def day_name(day, today):
    if day == today:
        return "today"
    if day == today + timedelta(days=1):
        return "tomorrow"
    return day.strftime("%A")


def day_phrase(day, today):
    name = day_name(day, today)
    if name in ("today", "tomorrow"):
        return name
    return f"on {name}, {day.strftime('%b')} {day.day}"


def hour_phrase(hour):
    return "midnight" if hour == 24 else format_hour(hour)


def window_phrase(intent):
    earliest, latest = intent["earliest_hour"], intent["latest_hour"]
    if earliest is not None and latest is not None:
        if latest == earliest + 1:
            return f" at {hour_phrase(earliest)}"
        return f" between {hour_phrase(earliest)} and {hour_phrase(latest)}"
    if earliest is not None:
        return f" after {hour_phrase(earliest)}"
    if latest is not None:
        return f" before {hour_phrase(latest)}"
    return ""


def type_phrase(intent):
    return intent["machine_type"] or "washer or dryer"


def interpret(message, previous, today):
    """Read the message with the configured AI, falling back to the phrase matcher."""
    provider = configured_provider()
    if provider is not None:
        context = {
            "now": datetime.now(BUILDING_TIMEZONE).strftime("%A %Y-%m-%d %H:%M"),
            "dates": [
                ((today + timedelta(days=offset)).isoformat(), day_name(today + timedelta(days=offset), today))
                for offset in range(BOOKING_DAYS)
            ],
            "previous": previous,
        }
        try:
            return provider.interpret(message, context), "ai"
        except ProviderError as error:
            current_app.logger.warning("Booking assistant fell back to phrase matching: %s", error)
    return parse_request(message, today), "rules"


def local_start(day, hour):
    """A building-time hour as naive UTC, or None when daylight saving skips it."""
    local = datetime.combine(day, time()) + timedelta(hours=hour)
    aware = local.replace(tzinfo=BUILDING_TIMEZONE)
    round_trip = aware.astimezone(timezone.utc).astimezone(BUILDING_TIMEZONE).replace(tzinfo=None)
    if round_trip != local:
        return None
    return aware.astimezone(timezone.utc).replace(tzinfo=None)


def candidate_starts(days, earliest, latest, now):
    starts = []
    for day in days:
        for hour in range(earliest, latest):
            start = local_start(day, hour)
            if start is not None and start > now:
                starts.append(start)
    return starts


def building_machines(cursor, building_id, machine_type, excluded_ids):
    cursor.execute(
        """
        SELECT machine_id, type, cost, duration_min, status, open_hour, close_hour
        FROM machine WHERE building_id = %s ORDER BY machine_id
        """,
        (building_id,),
    )
    return [
        machine for machine in cursor.fetchall()
        if not machine_out_of_service(machine)
        and machine["machine_id"] not in excluded_ids
        and machine_type in (None, machine["type"])
    ]


def open_matches(cursor, building_id, machines, starts, now):
    """Every (start, end, machine) that is inside the machine's hours and not booked or held."""
    if not machines or not starts:
        return []
    latest_end = max(starts) + timedelta(minutes=max(machine["duration_min"] for machine in machines))
    cursor.execute(
        """
        SELECT b.machine_id, b.start_at, b.end_at
        FROM booking AS b JOIN machine AS m ON m.machine_id = b.machine_id
        WHERE m.building_id = %s AND b.status = 'booked' AND b.start_at < %s AND b.end_at > %s
        UNION ALL
        SELECT h.machine_id, h.start_at, h.end_at
        FROM booking_hold AS h JOIN machine AS m ON m.machine_id = h.machine_id
        WHERE m.building_id = %s AND h.expires_at > %s AND h.start_at < %s AND h.end_at > %s
        UNION ALL
        SELECT w.machine_id, w.start_at, w.end_at
        FROM maintenance_window AS w JOIN machine AS m ON m.machine_id = w.machine_id
        WHERE m.building_id = %s AND w.start_at < %s AND w.end_at > %s
        """,
        (building_id, latest_end, min(starts), building_id, now, latest_end, min(starts), building_id, latest_end, min(starts)),
    )
    taken = {}
    for row in cursor.fetchall():
        taken.setdefault(row["machine_id"], []).append((row["start_at"], row["end_at"]))
    matches = []
    for start in starts:
        for machine in machines:
            end = booking_end_at(start, machine)
            if not within_machine_hours(machine, start, end):
                continue
            if any(busy_start < end and busy_end > start for busy_start, busy_end in taken.get(machine["machine_id"], [])):
                continue
            matches.append((start, end, machine))
    return matches


def pick(matches, key):
    """Up to three proposals at different start times, preferring the cheaper machine at each time."""
    chosen, seen = [], set()
    for match in sorted(matches, key=lambda match: (key(match), match[2]["cost"], match[2]["machine_id"])):
        if match[0] in seen:
            continue
        seen.add(match[0])
        chosen.append(match)
        if len(chosen) == MAX_PROPOSALS:
            break
    return sorted(chosen, key=lambda match: match[0])


def proposal(match):
    start, end, machine = match
    return {
        "machine_id": machine["machine_id"],
        "machine_type": machine["type"],
        "start_at": utc_iso(start),
        "end_at": utc_iso(end),
        "amount": format(machine["cost"], ".2f"),
    }


def search(cursor, building_id, machines, intent, days, today, now):
    """Find proposals and the sentence that introduces them. `days` are all bookable days."""
    earliest = intent["earliest_hour"] or 0
    latest = intent["latest_hour"] or 24
    search_days = [date.fromisoformat(intent["date"])] if intent["date"] else days
    when = (day_phrase(search_days[0], today) if intent["date"] else "") + window_phrase(intent)
    asked = f"{type_phrase(intent)} {when}".strip()

    matches = open_matches(cursor, building_id, machines, candidate_starts(search_days, earliest, latest, now), now)
    if matches:
        if intent["soonest"] or not when:
            return pick(matches, key=lambda match: match[0]), f"Here are the next open {type_phrase(intent)} times. "
        return pick(matches, key=lambda match: match[0]), f"Here are open {type_phrase(intent)} times {when}. "

    # Nothing in the window: offer the open times closest to what they asked for.
    target = local_start(search_days[0], earliest) or now
    wider = days[days.index(search_days[0]):] if search_days[0] in days else search_days
    matches = open_matches(cursor, building_id, machines, candidate_starts(wider, 0, 24, now), now)
    if matches:
        closest = pick(matches, key=lambda match: abs(match[0] - target))
        return closest, f"I couldn’t find an open {asked}. These are the closest open times. "
    last = days[-1]
    return [], f"I couldn’t find any open {type_phrase(intent)} times through {day_name(last, today)}, " \
        f"{last.strftime('%b')} {last.day}."


def respond(reply, intent, source, proposals=()):
    return {"reply": reply, "proposals": list(proposals), "intent": intent, "source": source}


@assistant.post("/assistant")
def ask_assistant():
    tenant_id = require_resident_id()
    message, previous, cart_id = read_request()
    today = datetime.now(BUILDING_TIMEZONE).date()
    days = [today + timedelta(days=offset) for offset in range(BOOKING_DAYS)]

    intent, source = interpret(message, previous, today)
    intent = merge_intent(previous, intent)
    if intent["action"] == "help":
        return respond(HELP_REPLY, previous, source)
    if intent["action"] == "other":
        return respond(OTHER_REPLY, previous, source)

    notes = []
    if intent["date"] is not None:
        if date.fromisoformat(intent["date"]) not in days:
            last = days[-1]
            reply = f"I can book from today through {day_name(last, today)}, {last.strftime('%b')} {last.day}. " \
                "Try a day in that range."
            return respond(reply, dict(intent, date=None), source)

    # End the read transaction left open by the account lookup before starting a fresh one.
    get_db().commit()
    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, missing_status=401)
        now = database_now(cursor)
        holds = read_holds(cursor, tenant_id, cart_id, now) if cart_id else []
        remaining = remaining_capacity(cursor, tenant_id, tenant["booking_capacity"], now, exclude_cart=cart_id)
        if len(holds) >= MAX_MACHINES or (remaining is not None and remaining - len(holds) <= 0):
            reply = "You’ve reached your booking limit, so I can’t add another machine. Check your cart or History."
            return respond(reply, intent, source)

        search_intent = intent
        if holds:
            # Everything in one cart is on the same day, like the Book page.
            cart_day = holds[0]["start_at"].replace(tzinfo=timezone.utc).astimezone(BUILDING_TIMEZONE).date()
            if intent["date"] not in (None, cart_day.isoformat()):
                notes.append(f"Your cart is for {day_phrase(cart_day, today)}, so I looked on that day.")
            search_intent = dict(intent, date=cart_day.isoformat())
        machines = building_machines(
            cursor, tenant["building_id"], intent["machine_type"], {hold["machine_id"] for hold in holds},
        )
        matches, lead = search(cursor, tenant["building_id"], machines, search_intent, days, today, now)

    reply = " ".join(notes + [lead + (CONFIRM_NOTE if matches else "")]).strip()
    return respond(reply, intent, source, (proposal(match) for match in matches))
