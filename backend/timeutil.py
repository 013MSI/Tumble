"""Time zone and timestamp formatting. MySQL stores every time as naive UTC."""

from datetime import timezone
from zoneinfo import ZoneInfo

# Every Tumble building is in New York City, so one zone decides booking days and hours.
LOCAL_TIMEZONE = ZoneInfo("America/New_York")


def utc_iso(timestamp):
    return timestamp.isoformat(timespec="seconds") + "Z"


def precise_utc_iso(timestamp):
    return timestamp.isoformat(timespec="microseconds") + "Z"


def optional_utc_iso(timestamp):
    return utc_iso(timestamp) if timestamp is not None else None


def local_time(timestamp):
    """A naive UTC time as an aware time in LOCAL_TIMEZONE."""
    return timestamp.replace(tzinfo=timezone.utc).astimezone(LOCAL_TIMEZONE)


def clock_label(timestamp):
    """A naive UTC time as a local clock time such as 4:30 PM."""
    return local_time(timestamp).strftime("%I:%M %p").lstrip("0")
