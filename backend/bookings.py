"""Resident carts, checkout and availability.

A cart holds machine times for a few minutes (booking_hold) while the resident pays.
Checkout turns the holds into paid bookings. A checkout_id makes a retried payment
return the original receipt instead of charging twice.
"""

from decimal import ROUND_HALF_UP, Decimal

from flask import request

from .auth import require_resident_id
from .booking_rules import (
    booking_end_at, booking_response, booking_transaction, check_capacity, check_machine_building,
    check_machine_hours, check_machine_operational, check_machine_pair, database_now, get_booking_machine,
    get_booking_tenant, hand_off_expired_offers, lock_machines, machine_out_of_service, machine_slot_taken,
    parse_availability_starts, remaining_capacity, settle_bookings, slot_available, update_lines,
)
from .cart import HOLD_DURATION, MAX_MACHINES, read_holds, remove_holds, replace_holds
from .rewards import allocate_redemption, award_completed_bookings, point_balance
from .timeutil import precise_utc_iso, utc_iso
from .waitlist import finish_offer
from .web import (
    ApiError, api_blueprint, parse_amount, parse_id, parse_points, parse_timestamp, parse_uuid, query_id, read_json,
)

checkout = api_blueprint("checkout", __name__, "/api/checkout", database_errors=True)
resident = api_blueprint("resident", __name__, "/api/resident", database_errors=True)


def cart_offer(cursor, tenant_id, cart_id):
    cursor.execute(
        "SELECT * FROM waitlist_offer WHERE tenant_id = %s AND cart_id = %s",
        (tenant_id, cart_id),
    )
    return cursor.fetchone()


def existing_checkout(cursor, tenant_id, checkout_id):
    cursor.execute(
        """
        SELECT b.booking_id, b.machine_id, m.type AS machine_type, b.start_at, b.end_at,
               b.status AS booking_status, p.payment_id, p.amount, p.points_redeemed, p.payment_status
        FROM booking AS b
        JOIN machine AS m ON m.machine_id = b.machine_id
        LEFT JOIN payment AS p ON p.booking_id = b.booking_id
        WHERE b.tenant_id = %s AND b.checkout_id = %s
        ORDER BY b.start_at, b.booking_id
        """,
        (tenant_id, checkout_id),
    )
    return cursor.fetchall()


def checkout_receipt(checkout_id, rows):
    return {
        "checkout_id": checkout_id,
        "total": format(sum(booking["amount"] for booking in rows), ".2f"),
        "points_redeemed": sum(int(booking.get("points_redeemed", 0)) for booking in rows),
        "cash_paid": format(
            sum((booking["amount"] - Decimal(booking.get("points_redeemed", 0)) / 100) for booking in rows),
            ".2f",
        ),
        "bookings": [
            booking_response({**booking, "amount": format(booking["amount"], ".2f")})
            for booking in rows
        ],
    }


def record_paid_booking(cursor, tenant_id, checkout_id, reservation, paid_at, points_redeemed=0):
    cursor.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, checkout_id)
        VALUES (%s, %s, %s, %s, %s)
        """,
        (tenant_id, reservation["machine_id"], reservation["start_at"], reservation["end_at"], checkout_id),
    )
    booking_id = cursor.lastrowid
    # The 20% gross commission is recorded before Tumble funds points discounts.
    dev_revenue = (reservation["amount"] * Decimal("0.20")).quantize(
        Decimal("0.01"), ROUND_HALF_UP,
    )
    cursor.execute(
        "INSERT INTO payment (booking_id, amount, dev_revenue, points_redeemed, payment_status, paid_at) "
        "VALUES (%s, %s, %s, %s, 'paid', %s)",
        (booking_id, reservation["amount"], dev_revenue, points_redeemed, paid_at),
    )
    payment_id = cursor.lastrowid
    if points_redeemed:
        cursor.execute(
            "INSERT INTO tenant_points_ledger (tenant_id, booking_id, event, points_delta, created_at) "
            "VALUES (%s, %s, 'redeemed', %s, %s)",
            (tenant_id, booking_id, -points_redeemed, paid_at),
        )
    return {
        **reservation,
        "booking_id": booking_id,
        "payment_id": payment_id,
        "points_redeemed": points_redeemed,
        "payment_status": "paid",
    }


def parse_cart_items(values, *, checkout_snapshot=False):
    if not isinstance(values, list) or not 1 <= len(values) <= MAX_MACHINES:
        raise ApiError(f"Select between 1 and {MAX_MACHINES} machines", 400)
    items = []
    slots = set()
    for value in values:
        if not isinstance(value, dict):
            raise ApiError("Each cart item must be an object", 400)
        machine_id = parse_id(value.get("machine_id"), "machine_id")
        start_at = parse_timestamp(value.get("start_at"))
        # One machine can appear several times, each at its own start time.
        if (machine_id, start_at) in slots:
            raise ApiError("Choose each machine time only once per checkout", 400)
        slots.add((machine_id, start_at))
        item = {"machine_id": machine_id, "start_at": start_at}
        if checkout_snapshot:
            if value.get("machine_type") not in ("washer", "dryer"):
                raise ApiError("machine_type must be washer or dryer", 400)
            item.update(
                machine_type=value["machine_type"],
                end_at=parse_timestamp(value.get("end_at"), "end_at"),
                amount=parse_amount(value.get("amount"), "amount"),
            )
        items.append(item)
    # New receipts and retries must agree even if the UI has reordered the cart.
    return sorted(items, key=lambda item: (item["start_at"], item["machine_id"]))


def read_checkout_selection(data):
    if "cart_id" in data or "items" in data:
        if any(field in data for field in ("machine_id", "dryer_id", "start_at")):
            raise ApiError("Use either a cart or a single-machine selection", 400)
        return parse_uuid(data.get("cart_id"), "cart_id"), parse_cart_items(data.get("items"), checkout_snapshot=True)

    # Stored single/paired requests can still be retried, including after a deployment.
    machine_id = parse_id(data.get("machine_id"), "machine_id")
    items = [{"machine_id": machine_id, "start_at": parse_timestamp(data.get("start_at"))}]
    dryer_id = data.get("dryer_id")
    if dryer_id is not None:
        items.append({"machine_id": parse_id(dryer_id, "dryer_id")})
        if dryer_id == machine_id:
            raise ApiError("dryer_id must identify a different machine", 400)
    return None, items


def check_cart_overlap(reservations):
    # Holds in the same cart don't block each other in machine_slot_taken,
    # so two times on one machine must be checked against each other here.
    for index, first in enumerate(reservations):
        for second in reservations[index + 1:]:
            if (
                first["machine_id"] == second["machine_id"]
                and first["start_at"] < second["end_at"] and second["start_at"] < first["end_at"]
            ):
                label = f"{first['machine_type'].title()} {first['machine_id']}"
                raise ApiError(
                    f"Your {label} times overlap. Pick another time.", 409, code="slot_unavailable"
                )


def validate_selection(cursor, tenant_id, tenant, machines, items, now, cart_id):
    machine_ids = list(dict.fromkeys(item["machine_id"] for item in items))
    for machine_id in machine_ids:
        machine = machines[machine_id]
        check_machine_building(tenant, machine)
        if cart_id and machine_out_of_service(machine):
            label = f"{machine['type'].title()} {machine_id}"
            raise ApiError(f"{label} is out of service. Pick another machine.", 409, code="slot_unavailable")
        check_machine_operational(machine)
    if cart_id is None:
        check_machine_pair(machine_ids, machines)
    settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=machine_ids)
    check_capacity(cursor, tenant_id, tenant["booking_capacity"], now, len(items), exclude_cart=cart_id)

    reservations = []
    for item in items:
        machine_id = item["machine_id"]
        machine = machines[machine_id]
        # Only legacy add-on dryers omit their start.
        start_at = item["start_at"] if "start_at" in item else reservations[-1]["end_at"]
        if start_at <= now:
            raise ApiError("start_at must be in the future", 400)
        end_at = booking_end_at(start_at, machine)
        check_machine_hours(machine, machine_id, start_at, end_at)
        if machine_slot_taken(cursor, machine_id, start_at, end_at, now, exclude_hold=(tenant_id, cart_id)):
            label = f"{machine['type'].title()} {machine_id}"
            raise ApiError(f"{label} is already booked or held at that time.", 409, code="slot_unavailable")
        reservations.append({
            "machine_id": machine_id,
            "machine_type": machine["type"],
            "start_at": start_at,
            "end_at": end_at,
            "amount": machine["cost"],
        })
    check_cart_overlap(reservations)
    return reservations


def cart_response(cursor, tenant_id, tenant, cart_id, now):
    rows = read_holds(cursor, tenant_id, cart_id, now)
    return {
        "cart_id": cart_id,
        "server_time": precise_utc_iso(now),
        "expires_at": precise_utc_iso(rows[0]["expires_at"]) if rows else None,
        "remaining_capacity": remaining_capacity(cursor, tenant_id, tenant["booking_capacity"], now),
        "items": [
            {
                "machine_id": row["machine_id"],
                "machine_type": row["machine_type"],
                "start_at": utc_iso(row["start_at"]),
                "end_at": utc_iso(row["end_at"]),
                "amount": format(row["amount"], ".2f"),
            }
            for row in rows
        ],
    }


def cart_expired():
    return ApiError("Your hold expired. Check availability again.", 409, code="cart_expired")


def cart_changed():
    return ApiError("Your cart changed. Review the machines and times again.", 409, code="cart_changed")


def cart_deadline(previous, expected_deadline, now):
    # One deadline covers every line. A delayed edit must never create a fresh hold.
    if not previous:
        if expected_deadline is not None:
            raise cart_expired()
        return now + HOLD_DURATION
    deadline = previous[0]["expires_at"]
    if expected_deadline != precise_utc_iso(deadline):
        raise cart_changed()
    return deadline


def check_cart_snapshot(previous, expected_items):
    # The deadline stays fixed across edits, so a second tab can still have an
    # outdated list. Compare the original selections while holding the tenant lock.
    if expected_items is None:
        return
    expected = [] if expected_items == [] else parse_cart_items(expected_items)
    current = [{"machine_id": row["machine_id"], "start_at": row["start_at"]} for row in previous]
    if expected != current:
        raise cart_changed()


@resident.route("/cart/<cart_id>", methods=["GET", "PUT", "DELETE"])
@resident.delete("/cart/<cart_id>/<int:machine_id>")
def resident_cart(cart_id, machine_id=None):
    tenant_id = require_resident_id(expected_id=request.headers.get("X-Checkout-Resident-ID"))
    cart_id = parse_uuid(cart_id, "cart_id")
    start_at = None
    if machine_id is not None:
        parse_id(machine_id, "machine_id")
        # With several times on one machine, start_at picks the one to release.
        if "start_at" in request.args:
            start_at = parse_timestamp(request.args["start_at"])
    has_body = request.method == "PUT" or (request.method == "DELETE" and bool(request.get_data()))
    data = read_json() if has_body else {}
    items = parse_cart_items(data.get("items")) if request.method == "PUT" else []

    if items:
        hand_off_expired_offers(tenant_id, items)
    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        now = database_now(cursor)
        if request.method in ("PUT", "DELETE"):
            if cart_offer(cursor, tenant_id, cart_id):
                raise ApiError("Use the waitlist to manage this offer.", 409, code="offer_cart")
            previous = read_holds(cursor, tenant_id, cart_id, now)
            machines = lock_machines(cursor, previous + items)
            # While waiting for the machines, a hold can expire or a manager
            # can release it by taking the machine out of service.
            now = database_now(cursor)
            previous = read_holds(cursor, tenant_id, cart_id, now)
            if request.method == "PUT" or data.get("expires_at") is not None:
                deadline = cart_deadline(previous, data.get("expires_at"), now)
            check_cart_snapshot(previous, data.get("expected_items"))
        if request.method == "PUT":
            update_lines(cursor, machines, competing=True)
            reservations = validate_selection(cursor, tenant_id, tenant, machines, items, now, cart_id)
            replace_holds(cursor, tenant_id, cart_id, reservations, now, deadline)
        else:
            if request.method == "DELETE":
                remove_holds(cursor, tenant_id, cart_id, machine_id, start_at)
            settle_bookings(cursor, now, tenant_id=tenant_id)
        return cart_response(cursor, tenant_id, tenant, cart_id, now)


def replay_checkout(checkout_id, existing, items, expected_total, requested_points=0):
    cancelled = sum(booking["booking_status"] == "cancelled" for booking in existing)
    if cancelled == len(existing):
        raise ApiError("This checkout was cancelled", 409, code="checkout_cancelled")
    if cancelled:
        raise ApiError(
            "Some bookings were cancelled. Check History for your remaining bookings and refunds.",
            409, code="checkout_partially_cancelled",
        )
    if any(booking["payment_id"] is None for booking in existing):
        raise ApiError("This checkout has an incomplete payment record", 409)
    # Compare every normalized field reviewed by the resident. Old requests only
    # supplied a machine ID and the first start time, so compare those fields for them.
    if (
        len(existing) != len(items)
        or any(row[key] != value for row, item in zip(existing, items) for key, value in item.items())
        or sum(booking["amount"] for booking in existing) != expected_total
        or sum(int(booking.get("points_redeemed") or 0) for booking in existing) != requested_points
    ):
        raise ApiError("This checkout ID was already used for a different selection", 409)
    for booking in existing:
        del booking["booking_status"]
    return checkout_receipt(checkout_id, existing)


@checkout.post("")
def create_checkout():
    tenant_id = require_resident_id(expected_id=request.headers.get("X-Checkout-Resident-ID"))
    data = read_json()
    checkout_id = parse_uuid(data.get("checkout_id"), "checkout_id")
    expected_total = parse_amount(data.get("expected_total"), "expected_total")
    cart_id, items = read_checkout_selection(data)
    # Points must be bound to this exact checkout attempt and its UUID.
    requested_points = parse_points(data.get("points_to_redeem", 0), "points_to_redeem")

    if not cart_id:
        hand_off_expired_offers(tenant_id, items)
    with booking_transaction() as cursor:
        # Retry before looking for holds: a successful payment already consumed them.
        tenant = get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        existing = existing_checkout(cursor, tenant_id, checkout_id)
        if existing:
            return replay_checkout(checkout_id, existing, items, expected_total, requested_points), 200

        machines = lock_machines(cursor, items)
        offer = cart_offer(cursor, tenant_id, cart_id) if cart_id else None
        if not cart_id:
            update_lines(cursor, machines, competing=True)
        now = database_now(cursor)
        if offer and (offer["status"] != "active" or offer["expires_at"] <= now or offer["start_at"] <= now):
            raise ApiError("This waitlist offer has ended.", 409, code="offer_expired")
        if cart_id:
            holds = read_holds(cursor, tenant_id, cart_id, now)
            if not holds:
                raise cart_expired()
            if len(holds) != len(items) or any(
                hold[key] != item[key]
                for hold, item in zip(holds, items)
                for key in ("machine_id", "start_at", "end_at")
            ):
                raise cart_changed()

        reservations = validate_selection(cursor, tenant_id, tenant, machines, items, now, cart_id)
        if sum(row["amount"] for row in reservations) != expected_total or (
            cart_id and any(row["amount"] != item["amount"] for row, item in zip(reservations, items))
        ):
            raise ApiError("A price changed. Review the current prices before paying.", 409, code="price_changed")
        if cart_id and reservations != items:
            raise cart_changed()

        # Lock order: resident -> machines -> booking/payment -> points ledger.
        # This and the resident wallet serialize awards and deductions under the
        # same resident lock, so concurrent checkouts cannot overspend points.
        if requested_points:
            award_completed_bookings(cursor, tenant_id, now)
            if requested_points > point_balance(cursor, tenant_id):
                raise ApiError("Your points balance changed. Review your discount.", 409,
                                   code="points_balance_changed")
            if requested_points > int(expected_total * 100):
                raise ApiError("You cannot redeem more points than your total.", 400)
            distribution = allocate_redemption([row["amount"] for row in reservations], requested_points)
        else:
            distribution = [0] * len(reservations)

        paid = [
            record_paid_booking(cursor, tenant_id, checkout_id, reservation, now, redemption)
            for reservation, redemption in zip(reservations, distribution)
        ]
        if offer:
            if offer["expires_at"] <= database_now(cursor):
                raise ApiError("This waitlist offer has ended.", 409, code="offer_expired")
            finish_offer(cursor, offer, "claimed")
        elif cart_id:
            remove_holds(cursor, tenant_id, cart_id)
    return checkout_receipt(checkout_id, paid), 201


@resident.get("/availability")
def resident_availability():
    tenant_id = require_resident_id()
    cart_id = parse_uuid(request.args["cart_id"], "cart_id") if "cart_id" in request.args else None
    machine_id = query_id("machine_id")
    dryer_id = query_id("dryer_id", optional=True)
    machine_ids = [machine_id]
    if dryer_id is not None:
        if dryer_id == machine_id:
            raise ApiError("dryer_id must identify a different machine", 400)
        machine_ids.append(dryer_id)

    starts = parse_availability_starts(request.args.getlist("start_at"))

    with booking_transaction() as cursor:
        tenant = get_booking_tenant(cursor, tenant_id, missing_status=401)
        machines = {selected_id: get_booking_machine(cursor, selected_id) for selected_id in machine_ids}
        for machine in machines.values():
            check_machine_building(tenant, machine)
        check_machine_pair(machine_ids, machines)
        now = database_now(cursor)
        settle_bookings(cursor, now, tenant_id=tenant_id, machine_ids=machine_ids)
        # Residents at their booking limit may still look at times. Holding a
        # cart and checking out enforce the limit.
        slots = [
            {
                "start_at": utc_iso(start_at),
                "available": slot_available(
                    cursor, machine_ids, machines, start_at, now, exclude_hold=(tenant_id, cart_id)
                ),
            }
            for start_at in starts
        ]
    return {"slots": slots}
