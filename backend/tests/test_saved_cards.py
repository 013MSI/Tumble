"""Resident payment simulation. All persistence tests use disposable MySQL schemas."""

import pytest

from backend.app import app
from backend.migrate_db import migrate_database
from backend.tests.test_bookings import database, signed_in_client, test_database  # noqa: F401
from backend.tests.test_db_integration import CHECK_VIOLATED, assert_rejected, upgrade_db  # noqa: F401


CARDS = "/api/resident/cards"
VISA = {"brand": "visa", "last_four": "0042"}
AMEX = {"brand": "amex", "last_four": "0123", "nickname": "Laundry"}


@pytest.fixture
def no_database(monkeypatch):
    monkeypatch.setattr("backend.db.connect_db", lambda: pytest.fail("Unexpected database access"))


@pytest.fixture
def resident(database):
    yield signed_in_client()
    database.execute("DELETE FROM saved_card")


@pytest.mark.parametrize(("method", "path"), [
    ("GET", CARDS), ("POST", CARDS), ("PUT", CARDS + "/1"), ("DELETE", CARDS + "/1"),
])
def test_cards_require_the_current_resident(no_database, method, path):
    kwargs = {"method": method, "json": VISA if method in {"POST", "PUT"} else None}
    assert app.test_client().open(path, **kwargs).status_code == 401
    assert signed_in_client("manager").open(path, **kwargs).status_code == 403
    stale = signed_in_client().open(path, headers={"X-Resident-ID": "3"}, **kwargs)
    assert stale.status_code == 409
    assert stale.cache_control.no_store


@pytest.mark.parametrize("body", [
    [], {}, {"brand": "visa"}, {"last_four": "0000"},
    {**VISA, "brand": "unknown"}, {**VISA, "brand": []},
    {**VISA, "last_four": 1234}, {**VISA, "last_four": "123"}, {**VISA, "last_four": "１２３４"},
    {**VISA, "last_four": "12345"}, {**VISA, "last_four": "12ab"},
    {**VISA, "nickname": None}, {**VISA, "nickname": "x" * 31}, {**VISA, "nickname": "12 34-5"},
    {**VISA, "nickname": "First\nSecond"},
    {**VISA, "tenant_id": 3}, {**VISA, "number": "4242424242424242"}, {**VISA, "cvc": "123"},
])
def test_rejects_invalid_or_unnecessary_card_data(no_database, body):
    result = signed_in_client().post(CARDS, json=body)
    assert result.status_code == 400
    assert result.json["error"]


@pytest.mark.parametrize("card_id", [0, 2147483648])
def test_rejects_card_ids_outside_mysql_int_range(no_database, card_id):
    client = signed_in_client()
    path = f"{CARDS}/{card_id}"
    assert client.put(path, json=VISA).status_code == 400
    assert client.delete(path).status_code == 400


def test_resident_can_save_edit_and_remove_simulated_cards(resident):
    assert resident.get(CARDS).json == {"cards": []}
    created = resident.post(CARDS, json=VISA, headers={"X-Resident-ID": "2"})
    assert created.status_code == 201 and created.cache_control.no_store
    card_id = created.json["card"]["card_id"]
    path = f"{CARDS}/{card_id}"
    assert created.json == {"card": {**VISA, "card_id": card_id, "nickname": ""}}
    second = resident.post(CARDS, json={"brand": "mastercard", "last_four": "4444"}).json["card"]
    assert resident.post(CARDS, json={**VISA, "nickname": "Copy"}).status_code == 409
    assert resident.put(path, json={"brand": "mastercard", "last_four": "4444"}).status_code == 409
    assert resident.put(path, json={**AMEX, "number": "1234"}).status_code == 400
    assert resident.get(CARDS).json["cards"] == [second, created.json["card"]]

    updated = resident.put(path, json={**AMEX, "nickname": " Laundry "})
    assert updated.status_code == 200
    assert updated.json == {"card": {**AMEX, "card_id": card_id}}
    assert resident.put(path, json=AMEX).status_code == 200
    reloaded = signed_in_client().get(CARDS)
    assert reloaded.status_code == 200 and reloaded.cache_control.no_store
    assert reloaded.json == {"cards": [second, updated.json["card"]]}
    removed = resident.delete(path)
    assert removed.status_code == 200 and removed.json == {"deleted": True}
    assert resident.get(CARDS).json == {"cards": [second]}
    assert resident.put(path, json=AMEX).status_code == 404
    assert resident.delete(path).status_code == 404


def test_cards_are_private_even_in_the_same_building(resident):
    card = resident.post(CARDS, json=AMEX).json["card"]
    other = signed_in_client(account_id=3)
    assert other.get(CARDS).json == {"cards": []}
    assert other.post(CARDS, json=AMEX).status_code == 201
    path = f"{CARDS}/{card['card_id']}"
    assert other.put(path, json=VISA).status_code == 404
    assert other.delete(path).status_code == 404
    assert resident.get(CARDS).json == {"cards": [card]}


def test_saved_card_upgrade_runs_once_and_preserves_cards(upgrade_db):
    upgrade_db.execute("DROP TABLE saved_card")
    assert migrate_database() == ["migrate_saved_cards.sql"]
    insert = "INSERT INTO saved_card (tenant_id, brand, last_four, nickname) VALUES (2, %s, %s, %s)"
    for invalid in [("other", "1234", ""), ("visa", "123x", ""), ("amex", "1234", "12 34-5")]:
        assert_rejected(upgrade_db, CHECK_VIOLATED, insert, invalid)
    client = signed_in_client()
    saved = client.post(CARDS, json=VISA)
    assert saved.status_code == 201
    assert migrate_database() == []
    assert client.get(CARDS).json == {"cards": [saved.json["card"]]}
