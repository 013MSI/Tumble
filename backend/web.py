"""Shared building blocks for the API blueprints: the error type, its JSON handlers and input parsing."""

import re
from datetime import datetime, timezone
from decimal import Decimal

from flask import Blueprint, current_app, request
from mysql.connector import Error as MySQLError

MYSQL_INT_MAX = 2_147_483_647
UUID4 = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
    re.ASCII | re.IGNORECASE,
)
AMOUNT = re.compile(r"[0-9]{1,5}(?:\.[0-9]{1,2})?", re.ASCII)
TIMESTAMP = re.compile(
    r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?"
    r"(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
    re.ASCII,
)


class ApiError(Exception):
    """An error the client caused or can act on, sent back as {"error", "code"} JSON."""

    def __init__(self, message, status, code=None):
        super().__init__(message)
        self.status = status
        self.code = code


def api_error(error):
    body = {"error": str(error)}
    if error.code:
        body["code"] = error.code
    return body, error.status


def database_error(error):
    if error.errno in (1205, 1213):  # Lock wait timeout or deadlock. The transaction was rolled back.
        return {"error": "The booking changed during your request. Refresh and try again.",
                "code": "booking_conflict"}, 409
    current_app.logger.error("Booking database operation failed", exc_info=error)
    return {"error": "Booking database operation failed"}, 500


def api_blueprint(name, import_name, url_prefix=None, *, database_errors=False):
    """A blueprint that answers ApiError with JSON.

    With database_errors, MySQL errors also get a JSON reply here: a retry hint for
    deadlocks, otherwise a 500. Without it, the app-wide handler reports them as 503.
    """
    blueprint = Blueprint(name, import_name, url_prefix=url_prefix)
    blueprint.register_error_handler(ApiError, api_error)
    if database_errors:
        blueprint.register_error_handler(MySQLError, database_error)
    return blueprint


def read_json(message="Expected a JSON object"):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ApiError(message, 400)
    return data


def parse_id(value, field):
    if type(value) is not int or not 1 <= value <= MYSQL_INT_MAX:
        raise ApiError(f"{field} must be a positive MySQL INT", 400)
    return value


def query_id(field, *, optional=False):
    """A single positive ID from the query string."""
    values = request.args.getlist(field)
    if optional and not values:
        return None
    if len(values) != 1 or re.fullmatch(r"[0-9]{1,10}", values[0]) is None:
        raise ApiError(f"{field} must be a positive MySQL INT", 400)
    return parse_id(int(values[0]), field)


def parse_timestamp(value, field="start_at"):
    """An ISO 8601 time with a time zone, as naive UTC to the second like MySQL DATETIME."""
    timestamp = TIMESTAMP.fullmatch(value) if isinstance(value, str) else None
    if timestamp is not None:
        date_time, offset = timestamp.groups()
        try:
            date_time = datetime.fromisoformat(date_time + offset.replace("Z", "+00:00"))
            return date_time.astimezone(timezone.utc).replace(tzinfo=None)
        except (ValueError, OverflowError):
            pass
    raise ApiError(f"{field} must be an ISO 8601 timestamp with a timezone", 400)


def parse_uuid(value, field):
    if not isinstance(value, str) or UUID4.fullmatch(value) is None:
        raise ApiError(f"{field} must be a version 4 UUID", 400)
    return value.lower()


def parse_amount(value, field):
    if not isinstance(value, str) or AMOUNT.fullmatch(value) is None:
        raise ApiError(f"{field} must be a nonnegative decimal string with at most two places", 400)
    return Decimal(value)


def parse_points(value, field):
    if type(value) is not int or not 0 <= value <= 1_000_000:
        raise ApiError(f"{field} must be a nonnegative integer", 400)
    return value
