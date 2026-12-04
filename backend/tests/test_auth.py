from unittest.mock import MagicMock, patch

import pytest
from mysql.connector import IntegrityError
from werkzeug.security import check_password_hash, generate_password_hash

from backend.app import app


@pytest.fixture
def db():
    """A fake MySQL connection whose cursor results each test can set."""
    connection = MagicMock()
    cursor = connection.cursor.return_value.__enter__.return_value
    with patch("backend.auth.get_db", return_value=connection):
        yield connection, cursor


def post(path, body):
    return app.test_client().post(path, json=body)


TENANT = {
    "role": "tenant",
    "name": "Alex Morgan",
    "email": "Alex@Email.com",
    "password": "password123",
    "building_id": 1,
}

MANAGER = {
    "role": "manager",
    "name": "Maria Lopez",
    "email": "maria@email.com",
    "password": "password123",
    "building": {"name": "Maple House", "address": "24 Maple St, Portland, OR"},
}


# ---- signup ----

def test_tenant_signup_joins_existing_building(db):
    connection, cursor = db
    cursor.fetchone.side_effect = [None, (1,)]  # email free, building exists
    cursor.lastrowid = 7

    response = post("/api/auth/signup", TENANT)

    assert response.status_code == 201
    assert response.get_json() == {"user": {
        "role": "tenant", "id": 7, "name": "Alex Morgan",
        "email": "alex@email.com", "building_id": 1,
    }}
    insert_sql, params = cursor.execute.call_args.args
    assert insert_sql.startswith("INSERT INTO tenant")
    assert params[:3] == (1, "Alex Morgan", "alex@email.com")
    assert check_password_hash(params[3], "password123")
    connection.commit.assert_called_once()


def test_manager_signup_creates_building_and_manager_together(db):
    connection, cursor = db
    cursor.fetchone.return_value = None  # email free
    lastrowids = iter([3, 9])  # new building_id, then new manager_id
    type(cursor).lastrowid = property(lambda self: next(lastrowids))

    response = post("/api/auth/signup", MANAGER)

    assert response.status_code == 201
    assert response.get_json()["user"] == {
        "role": "manager", "id": 9, "name": "Maria Lopez",
        "email": "maria@email.com", "building_id": 3,
    }
    statements = [c.args[0] for c in cursor.execute.call_args_list]
    assert statements[1].startswith("INSERT INTO building")
    assert statements[2].startswith("INSERT INTO manager")
    assert cursor.execute.call_args_list[2].args[1][0] == 3
    connection.commit.assert_called_once()


@pytest.mark.parametrize("change, message", [
    ({"role": "admin"}, "role"),
    ({"name": "  "}, "name"),
    ({"email": "not-an-email"}, "email"),
    ({"password": "short"}, "password"),
    ({"building_id": None}, "building_id"),
    ({"building_id": True}, "building_id"),
])
def test_tenant_signup_rejects_bad_input(db, change, message):
    response = post("/api/auth/signup", {**TENANT, **change})

    assert response.status_code == 400
    assert message in response.get_json()["error"]
    db[1].execute.assert_not_called()


def test_manager_signup_requires_building_details(db):
    response = post("/api/auth/signup", {**MANAGER, "building": {"name": "Maple House"}})

    assert response.status_code == 400
    assert "building" in response.get_json()["error"]


def test_signup_rejects_email_used_by_any_account_type(db):
    connection, cursor = db
    cursor.fetchone.return_value = (1,)

    response = post("/api/auth/signup", TENANT)

    assert response.status_code == 409
    assert "UNION" in cursor.execute.call_args.args[0]  # checks tenant and manager
    connection.commit.assert_not_called()


def test_tenant_signup_unknown_building(db):
    cursor = db[1]
    cursor.fetchone.side_effect = [None, None]

    response = post("/api/auth/signup", {**TENANT, "building_id": 99})

    assert response.status_code == 404


def test_signup_race_on_unique_email_rolls_back(db):
    connection, cursor = db
    cursor.fetchone.return_value = None
    cursor.execute.side_effect = [None, IntegrityError("duplicate")]

    response = post("/api/auth/signup", MANAGER)

    assert response.status_code == 409
    connection.rollback.assert_called_once()
    connection.commit.assert_not_called()


# ---- login ----

def account(role="tenant", password="password123"):
    return {
        "role": role, "id": 2, "name": "James Chen", "email": "james@tumble.test",
        "building_id": 1, "password_hash": generate_password_hash(password),
    }


@pytest.mark.parametrize("role", ["tenant", "manager"])
def test_login_returns_user_with_role(db, role):
    db[1].fetchone.return_value = account(role)

    response = post("/api/auth/login", {"email": "JAMES@tumble.test", "password": "password123"})

    assert response.status_code == 200
    user = response.get_json()["user"]
    assert user["role"] == role
    assert "password_hash" not in user
    assert db[1].execute.call_args.args[1] == ("james@tumble.test", "james@tumble.test")


def test_login_wrong_password(db):
    db[1].fetchone.return_value = account()

    response = post("/api/auth/login", {"email": "james@tumble.test", "password": "wrong-pass"})

    assert response.status_code == 401


def test_login_unknown_email_gives_same_error(db):
    db[1].fetchone.return_value = None

    response = post("/api/auth/login", {"email": "nobody@tumble.test", "password": "password123"})

    assert response.status_code == 401
    assert response.get_json()["error"] == "incorrect email or password"


def test_login_requires_fields(db):
    response = post("/api/auth/login", {"email": "james@tumble.test"})

    assert response.status_code == 400
