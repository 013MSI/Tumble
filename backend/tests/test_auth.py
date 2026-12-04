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


@pytest.fixture
def client():
    return app.test_client()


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


def account(role="tenant", password="password123", **overrides):
    return {
        "role": role, "id": 2, "name": "James Chen", "email": "james@tumble.test",
        "building_id": 1, "building_name": "Harlem Heights",
        "password_hash": generate_password_hash(password), **overrides,
    }


def log_in(client, cursor, role="tenant"):
    cursor.fetchone.return_value = account(role)
    response = client.post("/api/auth/login", json={"email": "james@tumble.test", "password": "password123"})
    assert response.status_code == 200
    cursor.reset_mock()


# ---- signup ----

def test_tenant_signup_joins_existing_building(db, client):
    connection, cursor = db
    cursor.fetchone.side_effect = [None, {"name": "Harlem Heights"}]  # email free, building exists
    cursor.lastrowid = 7

    response = client.post("/api/auth/signup", json=TENANT)

    assert response.status_code == 201
    assert response.get_json() == {"user": {
        "role": "tenant", "id": 7, "name": "Alex Morgan", "email": "alex@email.com",
        "building_id": 1, "building_name": "Harlem Heights",
    }}
    insert_sql, params = cursor.execute.call_args.args
    assert insert_sql.startswith("INSERT INTO tenant")
    assert params[:3] == (1, "Alex Morgan", "alex@email.com")
    assert check_password_hash(params[3], "password123")
    connection.commit.assert_called_once()


def test_manager_signup_creates_building_and_manager_together(db, client):
    connection, cursor = db
    cursor.fetchone.return_value = None  # email free
    lastrowids = iter([3, 9])  # new building_id, then new manager_id
    type(cursor).lastrowid = property(lambda self: next(lastrowids))

    response = client.post("/api/auth/signup", json=MANAGER)

    assert response.status_code == 201
    assert response.get_json()["user"] == {
        "role": "manager", "id": 9, "name": "Maria Lopez", "email": "maria@email.com",
        "building_id": 3, "building_name": "Maple House",
    }
    statements = [c.args[0] for c in cursor.execute.call_args_list]
    assert statements[1].startswith("INSERT INTO building")
    assert statements[2].startswith("INSERT INTO manager")
    assert cursor.execute.call_args_list[2].args[1][0] == 3
    connection.commit.assert_called_once()


def test_signup_logs_the_new_account_in(db, client):
    cursor = db[1]
    cursor.fetchone.side_effect = [None, {"name": "Harlem Heights"}]
    cursor.lastrowid = 7
    client.post("/api/auth/signup", json=TENANT)

    with client.session_transaction() as session:
        assert session["user"] == {"role": "tenant", "id": 7}


@pytest.mark.parametrize("change, message", [
    ({"role": "admin"}, "role"),
    ({"name": "  "}, "name"),
    ({"email": "not-an-email"}, "email"),
    ({"password": "short"}, "password"),
    ({"building_id": None}, "building_id"),
    ({"building_id": True}, "building_id"),
])
def test_tenant_signup_rejects_bad_input(db, client, change, message):
    response = client.post("/api/auth/signup", json={**TENANT, **change})

    assert response.status_code == 400
    assert message in response.get_json()["error"]
    db[1].execute.assert_not_called()


def test_manager_signup_requires_building_details(db, client):
    response = client.post("/api/auth/signup", json={**MANAGER, "building": {"name": "Maple House"}})

    assert response.status_code == 400
    assert "building" in response.get_json()["error"]


def test_signup_rejects_email_used_by_any_account_type(db, client):
    connection, cursor = db
    cursor.fetchone.return_value = (1,)

    response = client.post("/api/auth/signup", json=TENANT)

    assert response.status_code == 409
    assert "UNION" in cursor.execute.call_args.args[0]  # checks tenant and manager
    connection.commit.assert_not_called()


def test_tenant_signup_unknown_building(db, client):
    db[1].fetchone.side_effect = [None, None]

    response = client.post("/api/auth/signup", json={**TENANT, "building_id": 99})

    assert response.status_code == 404


def test_signup_race_on_unique_email_rolls_back(db, client):
    connection, cursor = db
    cursor.fetchone.return_value = None
    cursor.execute.side_effect = [None, IntegrityError("duplicate")]

    response = client.post("/api/auth/signup", json=MANAGER)

    assert response.status_code == 409
    connection.rollback.assert_called_once()
    connection.commit.assert_not_called()


# ---- login, session, logout ----

@pytest.mark.parametrize("role", ["tenant", "manager"])
def test_login_returns_user_and_starts_session(db, client, role):
    db[1].fetchone.return_value = account(role)

    response = client.post("/api/auth/login", json={"email": "JAMES@tumble.test", "password": "password123"})

    assert response.status_code == 200
    user = response.get_json()["user"]
    assert user["role"] == role
    assert user["building_name"] == "Harlem Heights"
    assert "password_hash" not in user
    assert db[1].execute.call_args.args[1] == ("james@tumble.test", "james@tumble.test")
    with client.session_transaction() as session:
        assert session["user"] == {"role": role, "id": 2}


def test_session_cookie_is_http_only(db, client):
    db[1].fetchone.return_value = account()

    response = client.post("/api/auth/login", json={"email": "james@tumble.test", "password": "password123"})

    cookie = response.headers["Set-Cookie"]
    assert "HttpOnly" in cookie
    assert "SameSite=Lax" in cookie


def test_login_wrong_password(db, client):
    db[1].fetchone.return_value = account()

    response = client.post("/api/auth/login", json={"email": "james@tumble.test", "password": "wrong-pass"})

    assert response.status_code == 401
    with client.session_transaction() as session:
        assert "user" not in session


def test_login_unknown_email_gives_same_error(db, client):
    db[1].fetchone.return_value = None

    response = client.post("/api/auth/login", json={"email": "nobody@tumble.test", "password": "password123"})

    assert response.status_code == 401
    assert response.get_json()["error"] == "incorrect email or password"


def test_login_requires_fields(db, client):
    response = client.post("/api/auth/login", json={"email": "james@tumble.test"})

    assert response.status_code == 400


def test_me_requires_login(db, client):
    response = client.get("/api/auth/me")

    assert response.status_code == 401
    db[1].execute.assert_not_called()


def test_me_returns_logged_in_account(db, client):
    cursor = db[1]
    log_in(client, cursor, role="manager")
    cursor.fetchone.return_value = account("manager")

    response = client.get("/api/auth/me")

    assert response.status_code == 200
    assert response.get_json()["user"]["role"] == "manager"
    sql, params = cursor.execute.call_args.args
    assert "FROM manager" in sql and "manager_id = %s" in sql
    assert params == (2,)


def test_me_clears_session_if_account_was_deleted(db, client):
    cursor = db[1]
    log_in(client, cursor)
    cursor.fetchone.return_value = None

    assert client.get("/api/auth/me").status_code == 401
    with client.session_transaction() as session:
        assert "user" not in session


def test_logout_ends_session(db, client):
    log_in(client, db[1])

    response = client.post("/api/auth/logout")

    assert response.status_code == 200
    assert client.get("/api/auth/me").status_code == 401


# ---- account settings ----

def test_update_requires_login(db, client):
    response = client.patch("/api/auth/me", json={"name": "New Name"})

    assert response.status_code == 401


def test_update_name_does_not_need_password(db, client):
    connection, cursor = db
    log_in(client, cursor)
    cursor.fetchone.return_value = account()

    response = client.patch("/api/auth/me", json={"name": "  Jimmy Chen "})

    assert response.status_code == 200
    assert response.get_json()["user"]["name"] == "Jimmy Chen"
    sql, params = cursor.execute.call_args.args
    assert sql == "UPDATE tenant SET name = %s WHERE tenant_id = %s"
    assert params == ("Jimmy Chen", 2)
    connection.commit.assert_called_once()


@pytest.mark.parametrize("body", [
    {"email": "new@tumble.test"},
    {"new_password": "brand-new-pass"},
    {"email": "new@tumble.test", "current_password": "wrong-pass"},
])
def test_changing_login_details_needs_current_password(db, client, body):
    connection, cursor = db
    log_in(client, cursor)
    cursor.fetchone.return_value = account()

    response = client.patch("/api/auth/me", json=body)

    assert response.status_code == 403
    connection.commit.assert_not_called()


def test_update_email_and_password(db, client):
    connection, cursor = db
    log_in(client, cursor, role="manager")
    cursor.fetchone.side_effect = [account("manager"), None]  # current account, then email is free

    response = client.patch("/api/auth/me", json={
        "email": "New@Tumble.test", "new_password": "brand-new-pass", "current_password": "password123",
    })

    assert response.status_code == 200
    user = response.get_json()["user"]
    assert user["email"] == "new@tumble.test"
    assert "password_hash" not in user
    sql, params = cursor.execute.call_args.args
    assert sql == "UPDATE manager SET email = %s, password_hash = %s WHERE manager_id = %s"
    assert params[0] == "new@tumble.test"
    assert check_password_hash(params[1], "brand-new-pass")
    connection.commit.assert_called_once()


def test_update_rejects_email_taken_by_another_account(db, client):
    connection, cursor = db
    log_in(client, cursor)
    cursor.fetchone.side_effect = [account(), (1,)]

    response = client.patch("/api/auth/me", json={"email": "aisha@tumble.test", "current_password": "password123"})

    assert response.status_code == 409
    connection.commit.assert_not_called()


@pytest.mark.parametrize("body", [{"name": ""}, {"email": "nope"}, {"new_password": "short"}])
def test_update_validates_fields(db, client, body):
    log_in(client, db[1])
    db[1].fetchone.return_value = account()

    response = client.patch("/api/auth/me", json={**body, "current_password": "password123"})

    assert response.status_code == 400


def test_update_with_no_changes_writes_nothing(db, client):
    connection, cursor = db
    log_in(client, cursor)
    cursor.fetchone.return_value = account()

    response = client.patch("/api/auth/me", json={"name": "James Chen", "email": "james@tumble.test"})

    assert response.status_code == 200
    connection.commit.assert_not_called()
