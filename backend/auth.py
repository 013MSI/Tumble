import re

from flask import Blueprint, g, request, session
from mysql.connector import IntegrityError
from werkzeug.security import check_password_hash, generate_password_hash

from .db import get_db
from .web import MYSQL_INT_MAX, ApiError

auth = Blueprint("auth", __name__, url_prefix="/api/auth")

# Residents and managers. Developers (people who run Tumble) have no building and use
# current_developer() instead, so a developer session never passes current_account().
ROLES = ("tenant", "manager")
DEVELOPER = "developer"
MIN_PASSWORD_LENGTH = 8
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# Table and id column per role. Only these fixed names are ever put into SQL text.
ACCOUNT_TABLES = {"tenant": ("tenant", "tenant_id"), "manager": ("manager", "manager_id")}

ACCOUNT_COLUMNS = (
    "'{role}' AS role, a.{id_col} AS id, a.name, a.email, a.building_id,"
    " b.name AS building_name, a.password_hash"
    " FROM {table} a JOIN building b ON b.building_id = a.building_id"
)


# Same columns as ACCOUNT_COLUMNS so the login query can UNION them.
DEVELOPER_SELECT = (
    "SELECT 'developer' AS role, a.developer_id AS id, a.name, a.email,"
    " NULL AS building_id, NULL AS building_name, a.password_hash FROM developer a"
)


def _account_select(role):
    table, id_col = ACCOUNT_TABLES[role]
    return "SELECT " + ACCOUNT_COLUMNS.format(role=role, table=table, id_col=id_col)


def _public(account):
    """The account fields that are safe to send to the browser."""
    return {key: value for key, value in account.items() if key != "password_hash"}


def _text(data, key, max_length):
    """Return a trimmed string field, or None if it is missing, blank, or too long."""
    value = data.get(key)
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or len(value) > max_length:
        return None
    return value


def _valid_email(data):
    email = _text(data, "email", 255)
    if email is None or not EMAIL_PATTERN.match(email):
        return None
    return email.lower()


def _email_taken(cursor, email):
    # Emails are unique per table in the schema; checking every table here keeps
    # them unique across account types, so login can find the account by email alone.
    cursor.execute(
        "SELECT 1 FROM tenant WHERE email = %s UNION SELECT 1 FROM manager WHERE email = %s"
        " UNION SELECT 1 FROM developer WHERE email = %s",
        (email, email, email),
    )
    return cursor.fetchone() is not None


def _start_session(role, account_id):
    session.clear()
    session["user"] = {"role": role, "id": account_id}


def current_account():
    """Load the logged-in account (including password_hash), or None if nobody is logged in."""
    identity = session.get("user")
    if not isinstance(identity, dict) or identity.get("role") not in ROLES:
        return None

    with get_db().cursor(dictionary=True) as cursor:
        role = identity["role"]
        cursor.execute(
            _account_select(role) + f" WHERE a.{ACCOUNT_TABLES[role][1]} = %s",
            (identity.get("id"),),
        )
        account = cursor.fetchone()

    if account is None:
        session.clear()
    return account


def current_developer():
    """Load the logged-in developer (including password_hash), or None."""
    identity = session.get("user")
    if not isinstance(identity, dict) or identity.get("role") != DEVELOPER:
        return None

    with get_db().cursor(dictionary=True) as cursor:
        cursor.execute(DEVELOPER_SELECT + " WHERE a.developer_id = %s", (identity.get("id"),))
        account = cursor.fetchone()

    if account is None:
        session.clear()
    return account


def require_resident_id(*, expected_id=None):
    """The signed-in resident's tenant_id, from the session alone.

    expected_id is the resident ID the page was loaded for. A mismatch means another
    account signed in from a different tab, so the request must not be applied.
    """
    identity = session.get("user")
    tenant_id = identity.get("id") if isinstance(identity, dict) else None
    if type(tenant_id) is not int or not 1 <= tenant_id <= MYSQL_INT_MAX:
        raise ApiError("Login required", 401)
    if expected_id is not None and (identity.get("role") != "tenant" or str(tenant_id) != expected_id):
        raise ApiError(
            "Your account changed. Review the booking again with your current account.",
            409,
            code="checkout_account_changed",
        )
    if identity.get("role") != "tenant":
        raise ApiError("Resident access required", 403)
    return tenant_id


def load_resident():
    """before_request hook for resident-only blueprints. Sets g.resident_id."""
    g.resident_id = require_resident_id()


def require_manager():
    account = current_account()
    if not account:
        raise ApiError("Login required", 401)
    if account["role"] != "manager":
        raise ApiError("Manager access required", 403)
    return account


def require_developer():
    account = current_developer()
    if account is not None:
        return account
    if current_account() is not None:
        raise ApiError("Developer access required", 403)
    raise ApiError("Login required", 401)


@auth.post("/signup")
def signup():
    data = request.get_json(silent=True) or {}

    role = data.get("role")
    if role not in ROLES:
        return {"error": "role must be tenant or manager"}, 400

    name = _text(data, "name", 100)
    email = _valid_email(data)
    password = data.get("password")

    if name is None:
        return {"error": "name is required (max 100 characters)"}, 400
    if email is None:
        return {"error": "a valid email is required"}, 400
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        return {"error": f"password must be at least {MIN_PASSWORD_LENGTH} characters"}, 400

    if role == "tenant":
        building_id = data.get("building_id")
        if isinstance(building_id, bool) or not isinstance(building_id, int) or building_id < 1:
            return {"error": "building_id is required for tenants"}, 400
    else:
        building = data.get("building") if isinstance(data.get("building"), dict) else {}
        building_name = _text(building, "name", 100)
        building_address = _text(building, "address", 255)
        if building_name is None or building_address is None:
            return {"error": "building name and address are required for managers"}, 400

    password_hash = generate_password_hash(password)
    connection = get_db()

    try:
        with connection.cursor(dictionary=True) as cursor:
            if _email_taken(cursor, email):
                return {"error": "an account with this email already exists"}, 409

            if role == "tenant":
                cursor.execute(
                    "SELECT name FROM building WHERE building_id = %s",
                    (building_id,),
                )
                building_row = cursor.fetchone()
                if building_row is None:
                    return {"error": "building not found"}, 404

                building_name = building_row["name"]
                cursor.execute(
                    "INSERT INTO tenant (building_id, name, email, password_hash) VALUES (%s, %s, %s, %s)",
                    (building_id, name, email, password_hash),
                )
            else:
                # A manager must belong to a building, so create both in one transaction.
                cursor.execute(
                    "INSERT INTO building (name, address) VALUES (%s, %s)",
                    (building_name, building_address),
                )
                building_id = cursor.lastrowid

                cursor.execute(
                    "INSERT INTO manager (building_id, name, email, password_hash) VALUES (%s, %s, %s, %s)",
                    (building_id, name, email, password_hash),
                )

            user_id = cursor.lastrowid

            if role == "manager":
                cursor.execute(
                    "INSERT INTO manager_building (manager_id, building_id) VALUES (%s, %s)",
                    (user_id, building_id),
                )

        connection.commit()

    except IntegrityError:
        connection.rollback()
        return {"error": "an account with this email already exists"}, 409
    except Exception:
        connection.rollback()
        raise

    _start_session(role, user_id)
    user = {
        "role": role,
        "id": user_id,
        "name": name,
        "email": email,
        "building_id": building_id,
        "building_name": building_name,
    }
    return {"user": user}, 201


@auth.post("/login")
def login():
    data = request.get_json(silent=True) or {}

    email = _text(data, "email", 255)
    password = data.get("password")

    if email is None or not isinstance(password, str) or not password:
        return {"error": "email and password are required"}, 400

    email = email.lower()

    with get_db().cursor(dictionary=True) as cursor:
        cursor.execute(
            _account_select("tenant") + " WHERE a.email = %s"
            " UNION ALL "
            + _account_select("manager") + " WHERE a.email = %s"
            " UNION ALL "
            + DEVELOPER_SELECT + " WHERE a.email = %s",
            (email, email, email),
        )
        account = cursor.fetchone()

    if account is None or not check_password_hash(account["password_hash"], password):
        return {"error": "incorrect email or password"}, 401

    _start_session(account["role"], account["id"])
    return {"user": _public(account)}


@auth.post("/logout")
def logout():
    session.clear()
    return {"ok": True}


@auth.get("/me")
def me():
    account = current_account() or current_developer()
    if account is None:
        return {"error": "not logged in"}, 401

    return {"user": _public(account)}


@auth.patch("/me")
def update_me():
    """Update the logged-in account's name, email, and/or password."""
    account = current_account()
    if account is None:
        return {"error": "not logged in"}, 401

    data = request.get_json(silent=True) or {}
    changes = {}

    if "name" in data:
        name = _text(data, "name", 100)
        if name is None:
            return {"error": "name is required (max 100 characters)"}, 400
        if name != account["name"]:
            changes["name"] = name

    if "email" in data:
        email = _valid_email(data)
        if email is None:
            return {"error": "a valid email is required"}, 400
        if email != account["email"]:
            changes["email"] = email

    new_password = data.get("new_password")
    if new_password not in (None, ""):
        if not isinstance(new_password, str) or len(new_password) < MIN_PASSWORD_LENGTH:
            return {"error": f"new password must be at least {MIN_PASSWORD_LENGTH} characters"}, 400

        changes["password_hash"] = generate_password_hash(new_password)

    if not changes:
        return {"user": _public(account)}

    # Changing the login details requires proving you know the current password.
    if "email" in changes or "password_hash" in changes:
        current_password = data.get("current_password")
        if not isinstance(current_password, str) or not check_password_hash(
            account["password_hash"], current_password
        ):
            return {"error": "current password is incorrect"}, 403

    table, id_col = ACCOUNT_TABLES[account["role"]]
    connection = get_db()

    try:
        with connection.cursor(dictionary=True) as cursor:
            if "email" in changes and _email_taken(cursor, changes["email"]):
                return {"error": "an account with this email already exists"}, 409

            assignments = ", ".join(f"{column} = %s" for column in changes)
            cursor.execute(
                f"UPDATE {table} SET {assignments} WHERE {id_col} = %s",
                (*changes.values(), account["id"]),
            )

        connection.commit()

    except IntegrityError:
        connection.rollback()
        return {"error": "an account with this email already exists"}, 409
    except Exception:
        connection.rollback()
        raise

    updated = {
        **_public(account),
        **{k: v for k, v in changes.items() if k != "password_hash"},
    }
    return {"user": updated}
