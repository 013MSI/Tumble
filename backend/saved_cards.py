"""Resident-owned display details for Tumble's simulated payments."""

import re

from flask import Blueprint, g, request
from mysql.connector import Error as MySQLError

if __package__:
    from .bookings import (
        MYSQL_INT_MAX, BookingError, booking_database_error, booking_error, booking_input,
        booking_transaction, get_booking_tenant, prevent_resident_response_caching, require_resident_id,
    )
else:
    from bookings import (
        MYSQL_INT_MAX, BookingError, booking_database_error, booking_error, booking_input,
        booking_transaction, get_booking_tenant, prevent_resident_response_caching, require_resident_id,
    )

saved_cards = Blueprint("saved_cards", __name__, url_prefix="/api/resident/cards")
saved_cards.register_error_handler(BookingError, booking_error)
saved_cards.after_request(prevent_resident_response_caching)


@saved_cards.errorhandler(MySQLError)
def card_database_error(error):
    if error.errno == 1062:  # Duplicate brand and last four for this resident.
        return {"error": "You already saved this card."}, 409
    return booking_database_error(error)


@saved_cards.before_request
def identify_resident():
    if request.method == "OPTIONS":
        return
    g.resident_id = require_resident_id()
    expected_id = request.headers.get("X-Resident-ID")
    if expected_id is not None and str(g.resident_id) != expected_id:
        raise BookingError("Your account changed. Refresh to see your saved cards.", 409, "account_changed")
    card_id = request.view_args.get("card_id")
    if card_id is not None and not 1 <= card_id <= MYSQL_INT_MAX:
        raise BookingError("Invalid card ID.", 400)


def card_details():
    data = booking_input()
    if data.keys() - {"brand", "last_four", "nickname"}:
        raise BookingError("Only the brand, last four digits and nickname can be saved.", 400)
    brand = data.get("brand")
    last_four = data.get("last_four")
    nickname = data.get("nickname", "")
    if brand not in ("visa", "mastercard", "amex"):
        raise BookingError("Choose Visa, Mastercard or American Express.", 400)
    if not isinstance(last_four, str) or not re.fullmatch("[0-9]{4}", last_four):
        raise BookingError("Enter exactly four digits.", 400)
    if not isinstance(nickname, str) or len(nickname.strip()) > 30 or not nickname.strip().isprintable():
        raise BookingError("Use up to 30 characters for the nickname.", 400)
    if sum(char.isdigit() for char in nickname) > 4:
        raise BookingError("Use at most four digits in the nickname.", 400)
    return brand, last_four, nickname.strip()


@saved_cards.get("")
def list_cards():
    with booking_transaction() as cursor:
        get_booking_tenant(cursor, g.resident_id, missing_status=401)
        cursor.execute(
            "SELECT card_id, brand, last_four, nickname FROM saved_card WHERE tenant_id = %s ORDER BY card_id DESC",
            (g.resident_id,),
        )
        return {"cards": cursor.fetchall()}


@saved_cards.post("")
@saved_cards.put("/<int:card_id>")
def save_card(card_id=None):
    brand, last_four, nickname = card_details()
    creating = card_id is None
    with booking_transaction() as cursor:
        get_booking_tenant(cursor, g.resident_id, lock=True, missing_status=401)
        if creating:
            cursor.execute(
                "INSERT INTO saved_card (tenant_id, brand, last_four, nickname) VALUES (%s, %s, %s, %s)",
                (g.resident_id, brand, last_four, nickname),
            )
            card_id = cursor.lastrowid
        else:
            # A no-op update also returns zero affected rows, so check ownership explicitly.
            cursor.execute(
                "SELECT 1 FROM saved_card WHERE tenant_id = %s AND card_id = %s",
                (g.resident_id, card_id),
            )
            if cursor.fetchone() is None:
                raise BookingError("Saved card not found.", 404)
            cursor.execute(
                "UPDATE saved_card SET brand = %s, last_four = %s, nickname = %s WHERE tenant_id = %s AND card_id = %s",
                (brand, last_four, nickname, g.resident_id, card_id),
            )
    card = {"card_id": card_id, "brand": brand, "last_four": last_four, "nickname": nickname}
    return {"card": card}, 201 if creating else 200


@saved_cards.delete("/<int:card_id>")
def delete_card(card_id):
    with booking_transaction() as cursor:
        get_booking_tenant(cursor, g.resident_id, lock=True, missing_status=401)
        cursor.execute(
            "DELETE FROM saved_card WHERE tenant_id = %s AND card_id = %s",
            (g.resident_id, card_id),
        )
        if not cursor.rowcount:
            raise BookingError("Saved card not found.", 404)
    return {"deleted": True}
