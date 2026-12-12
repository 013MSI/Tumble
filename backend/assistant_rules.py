"""Understand common booking phrases without AI.

Used when no AI provider is configured, and as the fallback when the provider
fails (rate limit, timeout, bad output). It reads only the newest message;
follow-ups work because the endpoint merges the result with the previous search.

Examples: "washer tomorrow after 8", "dryer tonight", "book me a washer on
friday between 6 and 9pm", "next available dryer", "what about thursday?".
"""

import re
from datetime import timedelta

if __package__:
    from .assistant_intent import empty_intent, has_details
else:
    from assistant_intent import empty_intent, has_details

WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
WEEKDAY_PATTERN = r"\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?\b"
MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
NUMBER_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
}
# Start-time windows for words like "evening": (earliest_hour, latest_hour).
PERIODS = {
    "morning": (7, 12),
    "afternoon": (12, 17),
    "evening": (17, 22),
    "tonight": (17, 24),
    "night": (18, 24),
}
LATE_WORDS = re.compile(r"\b(tonight|evening|afternoon|night|pm|p\.m\.)\b")
TIME = r"(noon|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?|" + "|".join(NUMBER_WORDS) + r")"
RANGE = re.compile(r"\b(?:between|from)\s+" + TIME + r"\s*(?:and|to|until|till|-)\s*" + TIME)
DASH_RANGE = re.compile(r"\b" + TIME + r"\s*(?:-|to)\s*" + TIME + r"\b")
AFTER = re.compile(r"\b(?:after|from|past|later than|no earlier than|starting at|starting)\s+" + TIME)
BEFORE = re.compile(r"\b(?:before|by|until|till|earlier than|no later than)\s+" + TIME)
AT = re.compile(r"\b(?:at|around)\s+" + TIME)
BARE = re.compile(r"\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.))")
SOONEST = re.compile(
    r"\b(now|asap|as soon as possible|soonest|next available|next open|earliest|right away|first available)\b"
)
AFTER_THAT = re.compile(r"\b(?:after (?:that|then|it)|any ?time after|or later)\b")
OTHER = re.compile(r"\b(cancel\w*|refund\w*|reschedul\w*|delete|remove|change my booking)\b")


def _clock(token, late_context):
    """Turn "8", "8:30pm", "eight" or "noon" into (hour, minute, has_suffix)."""
    token = token.strip()
    if token == "noon":
        return 12, 0, True
    if token == "midnight":
        return 24, 0, True
    if token in NUMBER_WORDS:
        token = str(NUMBER_WORDS[token])
    match = re.fullmatch(r"(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?", token)
    if match is None:
        return None
    hour, minute = int(match.group(1)), int(match.group(2) or 0)
    suffix = (match.group(3) or "").replace(".", "")
    if not 0 <= hour <= 23 or minute > 59 or (suffix and not 1 <= hour <= 12):
        return None
    if suffix == "pm" and hour != 12:
        hour += 12
    elif suffix == "am" and hour == 12:
        hour = 0
    elif not suffix and hour < 12 and (late_context or 1 <= hour <= 6):
        # People rarely mean 1-6 AM for laundry, and "tonight at 8" means 8 PM.
        hour += 12
    return hour, minute, bool(suffix)


def _start_hour(clock):
    """The first whole-hour start at or after a clock time ("after 8:30" -> 9)."""
    hour, minute, _ = clock
    return min(hour + (1 if minute else 0), 24)


def _range(first, second, late_context):
    start = _clock(first, late_context)
    end = _clock(second, late_context)
    if start is None or end is None:
        return None
    # "6-9pm": an end suffix applies to an unmarked start when that keeps the order.
    if end[2] and not start[2] and end[0] >= 12 and start[0] + 12 <= end[0]:
        start = (start[0] + 12, start[1], True)
    end_hour = end[0]
    if end_hour <= start[0] and end_hour + 12 <= 24:
        end_hour += 12
    return _start_hour(start), end_hour


def _bounds(text, late):
    """ "after 8" and "before 10", alone or together."""
    after = AFTER.search(text)
    before = BEFORE.search(text)
    start = _clock(after.group(1), late) if after else None
    end = _clock(before.group(1), late) if before else None
    earliest = _start_hour(start) if start else None
    latest = end[0] if end else None
    if earliest is not None and earliest >= 24:
        earliest = None
    if earliest is not None and latest is not None and latest <= earliest:
        latest = None
    if earliest is None and latest is None:
        return None
    return earliest, latest


def _window(text):
    late = bool(LATE_WORDS.search(text))
    for pattern in (RANGE, DASH_RANGE):
        match = pattern.search(text)
        if match:
            window = _range(match.group(1), match.group(2), late)
            if window and window[0] < window[1]:
                return window
    bounds = _bounds(text, late)
    if bounds:
        return bounds
    at = AT.search(text) or BARE.search(text)
    if at:
        clock = _clock(at.group(1), late)
        if clock and clock[0] < 24:
            hour = _start_hour(clock)
            # "I'm free at 5:30, any time after that" means from then on.
            if AFTER_THAT.search(text):
                return hour, None
            return hour, min(hour + 1, 24)
    for word, window in PERIODS.items():
        if re.search(r"\b" + word + r"\b", text):
            return window
    return None


def _date(text, today):
    if re.search(r"\bday after tomorrow\b", text):
        return today + timedelta(days=2)
    if re.search(r"\b(tomorrow|tmrw|tmr|tomorow|tommorow)\b", text):
        return today + timedelta(days=1)
    if re.search(r"\b(today|tonight|this (morning|afternoon|evening))\b", text):
        return today
    match = re.search(r"\bin (\d|one|two|three) days?\b", text)
    if match:
        days = match.group(1)
        return today + timedelta(days=int(days) if days.isdigit() else NUMBER_WORDS[days])
    match = re.search(WEEKDAY_PATTERN, text)
    if match:
        index = next(i for i, name in enumerate(WEEKDAYS) if name.startswith(match.group(1)[:3]))
        return today + timedelta(days=(index - today.weekday()) % 7)
    match = re.search(r"\b(" + "|".join(MONTHS) + r")[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b", text)
    if match:
        return _calendar_date(today, MONTHS.index(match.group(1)) + 1, int(match.group(2)))
    match = re.search(r"\b(\d{1,2})/(\d{1,2})\b", text)
    if match:
        return _calendar_date(today, int(match.group(1)), int(match.group(2)))
    return None


def _calendar_date(today, month, day):
    for year in (today.year, today.year + 1):
        try:
            candidate = today.replace(year=year, month=month, day=day)
        except ValueError:
            return None
        if candidate >= today:
            return candidate
    return None


def _spoken_times(text):
    """Rewrite "half past five" as "5:30", "quarter to six" as "5:45" and so on."""
    # The hour, then an optional am/pm that stays attached to the rewritten time.
    number = r"(\d{1,2}|" + "|".join(NUMBER_WORDS) + r")(\s*(?:am|pm|a\.m\.|p\.m\.))?\b"

    def hour_of(word):
        return int(word) if word.isdigit() else NUMBER_WORDS[word]

    def rewrite(minutes, offset=0):
        def replace(match):
            hour = (hour_of(match.group(1)) + offset - 1) % 12 + 1
            return f"{hour}:{minutes}{match.group(2) or ''}"
        return replace

    text = re.sub(r"\bhalf past " + number, rewrite("30"), text)
    text = re.sub(r"\bquarter past " + number, rewrite("15"), text)
    return re.sub(r"\bquarter (?:to|till) " + number, rewrite("45", offset=-1), text)


def parse_request(message, today):
    """Read one message into an intent. `today` is the building's calendar date."""
    text = _spoken_times(" ".join(message.lower().replace("’", "'").split()))
    intent = empty_intent()

    washer = re.search(r"\b(wash|washer|washers|washing|washing machine)\b", text)
    dryer = re.search(r"\b(dry|dryer|dryers|drying)\b", text)
    if washer and not dryer:
        intent["machine_type"] = "washer"
    elif dryer and not washer:
        intent["machine_type"] = "dryer"

    day = _date(text, today)
    intent["date"] = day.isoformat() if day else None

    window = _window(text)
    if window:
        intent["earliest_hour"], intent["latest_hour"] = window
    intent["soonest"] = bool(SOONEST.search(text)) and not window

    if OTHER.search(text):
        intent["action"] = "other"
    elif not has_details(intent):
        intent["action"] = "help"
    return intent
