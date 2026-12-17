"""Resident History: past bookings and payments, cancellation quotes and cancellations.

A cancellation covers the booking's whole checkout ("checkout" scope) or just the one
machine ("booking" scope). The first start time in that scope sets the refund percentage.
The resident confirms a quote first, and the cancellation is refused if it has changed.
"""

from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import NamedTuple

from flask import request

from .auth import require_resident_id
from .booking_rules import (
    OUT_OF_SERVICE_MESSAGES, booking_response, booking_transaction, database_now, get_booking_tenant,
    lock_machines, settle_bookings, update_lines,
)
from .cart import MAX_MACHINES
from .db import get_db
from .timeutil import utc_iso
from .web import MYSQL_INT_MAX, ApiError, api_blueprint, parse_amount, parse_id, parse_points, read_json

history = api_blueprint("history", __name__, "/api/resident", database_errors=True)


class RefundQuote(NamedTuple):
    percent: int
    paid: Decimal
    refund: Decimal
    cash: dict  # booking_id -> cash refund
    points_paid: int
    points_refund: int
    points: dict  # booking_id -> points returned


def refund_percentage(start_at, now):
    time_remaining = start_at - now

    if time_remaining >= timedelta(hours=3):
        return 100

    if time_remaining >= timedelta(hours=1):
        return 50

    return 0


def calculate_refund(amount, start_at, now):
    percentage = refund_percentage(start_at, now)

    return (
        Decimal(str(amount))
        * Decimal(percentage)
        / Decimal("100")
    ).quantize(
        Decimal("0.01"),
        rounding=ROUND_HALF_UP,
    )


def checkout_refunds(rows, first_start, now):
    # Allocate the rounded group total in booking order. Each new line gets
    # the difference so two half-cent remainders become exactly one cent.
    paid = refunded = Decimal("0.00")
    allocations = {}
    for row in rows:
        refund = Decimal("0.00")
        if row["status"] == "booked" and row["payment_status"] == "paid" and row["amount"] is not None:
            # Refund only cash actually collected; redeemed points are returned
            # separately by the cancellation ledger transaction.
            paid += row["amount"] - Decimal(row.get("points_redeemed") or 0) / 100
            total = calculate_refund(paid, first_start, now)
            refund = total - refunded
            refunded = total
        allocations[row["booking_id"]] = refund
    return paid, refunded, allocations


def checkout_points_refunds(rows, refund_percent):
    """Half-up points restitution, rounded once across a paired checkout.

    A 25-point item refunded at 50% returns 13 points. Two such items
    return 25 points in all (13 + 12), not 26.
    """
    redeemed = restored = 0
    allocations = {}
    for row in rows:
        points = 0
        if row["status"] == "booked" and row["payment_status"] == "paid":
            redeemed += int(row.get("points_redeemed") or 0)
            rounded = int(
                (Decimal(redeemed) * Decimal(refund_percent) / Decimal(100))
                .quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            )
            points = rounded - restored
            restored = rounded
        allocations[row["booking_id"]] = points
    return redeemed, restored, allocations


BOOKING_HISTORY_QUERY = """
    SELECT b.booking_id, b.machine_id, m.type AS machine_type,
           b.start_at, b.end_at, b.status, b.checkout_id,
           p.payment_id, p.amount, p.points_redeemed, p.payment_status, p.paid_at,
           c.cancelled_at, c.refund_percent, c.refund_amount, c.reason,
           -- A subquery, so FOR UPDATE on the outer query does not lock the ledger.
           (SELECT l.points_delta FROM tenant_points_ledger AS l
            WHERE l.booking_id = b.booking_id AND l.event = 'returned') AS points_returned
    FROM booking AS b
    JOIN machine AS m ON m.machine_id = b.machine_id
    LEFT JOIN payment AS p ON p.booking_id = b.booking_id
    LEFT JOIN booking_cancellation AS c
        ON c.booking_id = b.booking_id
"""


def history_entry(booking):
    payment_id = booking.pop("payment_id")
    amount = booking.pop("amount")
    payment_status = booking.pop("payment_status")
    points_redeemed = booking.pop("points_redeemed") or 0
    paid_at = booking.pop("paid_at")

    cancelled_at = booking.pop("cancelled_at")
    refund_percent = booking.pop("refund_percent")
    refund_amount = booking.pop("refund_amount")
    reason = booking.pop("reason")
    points_returned = booking.pop("points_returned") or 0

    payment = None

    if payment_id is not None:
        payment = {
            "payment_id": payment_id,
            "amount": format(amount, ".2f"),
            "cash_amount": format(amount - Decimal(points_redeemed) / 100, ".2f"),
            "points_redeemed": points_redeemed,
            "status": payment_status,
            "paid_at": utc_iso(paid_at) if paid_at is not None else None,
        }

    result = booking_response({
        **booking,
        "payment": payment,
    })

    if cancelled_at is not None:
        result["cancellation"] = {
            "cancelled_at": utc_iso(cancelled_at),
            "refund_percent": refund_percent,
            "refund_amount": format(refund_amount, ".2f"),
            "points_returned": points_returned,
        }
        if reason is not None:
            result["cancellation"]["reason"] = reason

    return result


def resident_cancellation_rows(rows, booking_id):
    """Outages have their own refunds and don't set the remaining checkout's cutoff."""
    if not rows:
        raise ApiError("Booking not found", 404)
    remaining = [row for row in rows if row["reason"] not in OUT_OF_SERVICE_MESSAGES]
    if not any(row["booking_id"] == booking_id for row in remaining):
        # A stale button for the failed machine must never cancel its siblings.
        raise ApiError(
            "This machine went out of service. Review your updated bookings.",
            409, code="booking_not_cancellable",
        )
    return remaining


CANCELLATION_SCOPES = ("checkout", "booking")


def cancellation_scope(value):
    """'checkout' cancels every remaining machine; 'booking' just the one selected."""
    if value is None:
        return "checkout"
    if value not in CANCELLATION_SCOPES:
        raise ApiError("scope must be 'checkout' or 'booking'", 400)
    return value


def scoped_cancellation_rows(rows, booking_id, scope):
    # A single booking is cancelled on its own terms: its own start time sets
    # the cutoff and the refund, and the rest of its checkout stays booked.
    rows = resident_cancellation_rows(rows, booking_id)
    if scope == "booking":
        return [row for row in rows if row["booking_id"] == booking_id]
    # "Cancel all" covers the machines still booked. Machines the resident
    # already cancelled one at a time keep their own refund and cutoff. When
    # everything is cancelled, the full list makes a repeated request a no-op.
    return [row for row in rows if row["status"] != "cancelled"] or rows


def not_cancellable():
    return ApiError("Only booked reservations can be cancelled", 409, code="booking_not_cancellable")


def quote_refunds(rows, now):
    first_start = rows[0]["start_at"]
    if first_start <= now:
        raise ApiError("This booking has already started", 409, code="booking_started")
    percent = refund_percentage(first_start, now)
    paid, refund, cash = checkout_refunds(rows, first_start, now)
    points_paid, points_refund, points = checkout_points_refunds(rows, percent)
    return RefundQuote(percent, paid, refund, cash, points_paid, points_refund, points)


def checkout_filter(cursor, tenant_id, booking_id):
    """A WHERE clause and its values for the booking's checkout, or the booking alone if it has none."""
    cursor.execute(
        "SELECT checkout_id FROM booking WHERE tenant_id = %s AND booking_id = %s",
        (tenant_id, booking_id),
    )
    selected = cursor.fetchone()
    if selected is None:
        raise ApiError("Booking not found", 404)
    if selected["checkout_id"] is None:
        return "b.tenant_id = %s AND b.booking_id = %s", (tenant_id, booking_id)
    return "b.tenant_id = %s AND b.checkout_id = %s", (tenant_id, selected["checkout_id"])


def checkout_rows(cursor, checkout, *, lock=False):
    where, params = checkout
    cursor.execute(
        BOOKING_HISTORY_QUERY + f"WHERE {where} ORDER BY b.start_at, b.booking_id" + (" FOR UPDATE" if lock else ""),
        params,
    )
    return cursor.fetchall()


def lock_checkout_machines(cursor, checkout):
    # Machines are locked before their bookings, the same order checkout uses.
    where, params = checkout
    cursor.execute(f"SELECT b.machine_id FROM booking AS b WHERE {where} ORDER BY b.machine_id", params)
    return lock_machines(cursor, cursor.fetchall())


def read_expected_quote(data):
    """The quote the resident confirmed. Older clients may leave out any part of it."""
    refund = data.get("expected_refund_total")
    points = data.get("expected_points_refund_total")
    booking_ids = data.get("expected_booking_ids")
    if points is not None:
        parse_points(points, "expected_points_refund_total")
    if booking_ids is not None and (
        not isinstance(booking_ids, list) or not 1 <= len(booking_ids) <= MAX_MACHINES
        or any(type(value) is not int or not 1 <= value <= MYSQL_INT_MAX for value in booking_ids)
        or len(set(booking_ids)) != len(booking_ids)
    ):
        raise ApiError("expected_booking_ids must contain distinct booking IDs", 400)
    if refund is not None:
        refund = parse_amount(refund, "expected_refund_total")
    return refund, points, booking_ids


def check_confirmed_quote(rows, quote, expected_refund, expected_points):
    # Cash-only clients may cancel without a quote. A checkout paid partly with
    # points must confirm both cash and points, even when one of them is zero.
    points_assisted = any(
        row["status"] == "booked" and row["payment_status"] == "paid" and int(row.get("points_redeemed") or 0) > 0
        for row in rows
    )
    if (points_assisted and (expected_refund is None or expected_points is None)) or (
        expected_points is not None and expected_refund is None
    ):
        raise ApiError("Both cash and points refund quotes are required.", 400)
    if (expected_refund is not None and expected_refund != quote.refund) or (
        expected_points is not None and expected_points != quote.points_refund
    ):
        raise ApiError("Cash or points refund changed. Review the latest quote.", 409, code="refund_quote_changed")


def record_cancellation(cursor, tenant_id, booking_id, now, quote):
    refund_amount = quote.cash[booking_id]
    points = quote.points[booking_id]
    if points:
        cursor.execute(
            "INSERT INTO tenant_points_ledger (tenant_id, booking_id, event, points_delta, created_at) "
            "VALUES (%s, %s, 'returned', %s, %s)",
            (tenant_id, booking_id, points, now),
        )
    # Recorded even when nothing is refunded.
    cursor.execute(
        "INSERT INTO booking_cancellation (booking_id, cancelled_at, refund_percent, refund_amount) "
        "VALUES (%s, %s, %s, %s)",
        (booking_id, now, quote.percent, refund_amount),
    )
    cursor.execute("UPDATE booking SET status = 'cancelled' WHERE booking_id = %s", (booking_id,))
    # A cancellation with nothing to give back keeps its paid status.
    if refund_amount > 0 or points:
        cursor.execute(
            "UPDATE payment SET payment_status = 'refunded' WHERE booking_id = %s AND payment_status = 'paid'",
            (booking_id,),
        )


@history.get("/bookings/<int:booking_id>/cancellation-quote")
def quote_resident_cancellation(booking_id):
    tenant_id = require_resident_id()
    parse_id(booking_id, "booking_id")
    scope = cancellation_scope(request.args.get("scope"))

    with get_db().cursor(dictionary=True) as cursor:
        get_booking_tenant(cursor, tenant_id, missing_status=401)
        checkout = checkout_filter(cursor, tenant_id, booking_id)
        rows = scoped_cancellation_rows(checkout_rows(cursor, checkout), booking_id, scope)
        if any(row["status"] != "booked" for row in rows):
            raise not_cancellable()
        now = database_now(cursor)
        quote = quote_refunds(rows, now)

    return {
        "refund_percent": quote.percent,
        "paid_total": format(quote.paid, ".2f"),
        "refund_total": format(quote.refund, ".2f"),
        "points_paid_total": quote.points_paid,
        "points_refund_total": quote.points_refund,
        "quoted_at": utc_iso(now),
        "bookings": [
            {
                "booking_id": booking_id,
                "refund_amount": format(amount, ".2f"),
                "points_refund": quote.points[booking_id],
            }
            for booking_id, amount in quote.cash.items()
        ],
    }


@history.post("/bookings/<int:booking_id>/cancel")
def cancel_resident_booking(booking_id):
    tenant_id = require_resident_id()
    parse_id(booking_id, "booking_id")
    data = read_json()
    scope = cancellation_scope(data.get("scope"))
    expected_refund, expected_points, expected_ids = read_expected_quote(data)

    with booking_transaction() as cursor:
        get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        checkout = checkout_filter(cursor, tenant_id, booking_id)
        machines = lock_checkout_machines(cursor, checkout)
        rows = scoped_cancellation_rows(checkout_rows(cursor, checkout, lock=True), booking_id, scope)
        # Even a $0 quote can go stale if the bookings in the checkout changed.
        if expected_ids is not None and set(expected_ids) != {row["booking_id"] for row in rows}:
            raise ApiError("Your bookings changed. Review the latest quote.", 409, code="refund_quote_changed")
        # A repeated request returns the same result without a second refund.
        if all(row["status"] == "cancelled" for row in rows):
            return {"bookings": [history_entry(row) for row in rows]}
        if any(row["status"] not in ("booked", "cancelled") for row in rows):
            raise not_cancellable()
        if any(row["payment_status"] not in ("paid", "pending", None) for row in rows if row["status"] == "booked"):
            raise ApiError("The payment cannot be cancelled in its current state", 409)

        # Database time, so the client's clock can't change the refund.
        now = database_now(cursor)
        quote = quote_refunds(rows, now)
        check_confirmed_quote(rows, quote, expected_refund, expected_points)
        for row in rows:
            if row["status"] != "cancelled":
                record_cancellation(cursor, tenant_id, row["booking_id"], now, quote)
        update_lines(cursor, machines)

        covered = {row["booking_id"] for row in rows}
        updated = [
            row for row in resident_cancellation_rows(checkout_rows(cursor, checkout, lock=True), booking_id)
            if row["booking_id"] in covered
        ]
    return {"bookings": [history_entry(row) for row in updated]}


@history.get("/history")
def resident_history():
    tenant_id = require_resident_id()
    with booking_transaction() as cursor:
        get_booking_tenant(cursor, tenant_id, missing_status=401)
        settle_bookings(cursor, database_now(cursor), tenant_id=tenant_id)
        cursor.execute(
            BOOKING_HISTORY_QUERY + "WHERE b.tenant_id = %s ORDER BY b.start_at DESC, b.booking_id DESC",
            (tenant_id,),
        )
        rows = cursor.fetchall()
    return {"bookings": [history_entry(booking) for booking in rows]}
