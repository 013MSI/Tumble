import re

from flask import Blueprint, request
from mysql.connector import IntegrityError
from werkzeug.security import check_password_hash, generate_password_hash

if __package__:
    from .db import get_db
else:
    from db import get_db

auth = Blueprint("auth", __name__, url_prefix="/api/auth")

ROLES = ("tenant", "manager")
MIN_PASSWORD_LENGTH = 8
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _text(data, key, max_length):
    """Return a trimmed string field, or None if it is missing, blank, or too long."""
    value = data.get(key)
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or len(value) > max_length:
        return None
    return value


def _email_taken(cursor, email):
    # Emails are unique per table in the schema; checking both tables here keeps
    # them unique across account types, so login can find the account by email alone.
    cursor.execute(
        "SELECT 1 FROM tenant WHERE email = %s UNION SELECT 1 FROM manager WHERE email = %s",
        (email, email),
    )
    return cursor.fetchone() is not None


@auth.post("/signup")
def signup():
    data = request.get_json(silent=True) or {}

    role = data.get("role")
    if role not in ROLES:
        return {"error": "role must be tenant or manager"}, 400

    name = _text(data, "name", 100)
    email = _text(data, "email", 255)
    password = data.get("password")
    if name is None:
        return {"error": "name is required (max 100 characters)"}, 400
    if email is None or not EMAIL_PATTERN.match(email):
        return {"error": "a valid email is required"}, 400
    email = email.lower()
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
                cursor.execute("SELECT 1 FROM building WHERE building_id = %s", (building_id,))
                if cursor.fetchone() is None:
                    return {"error": "building not found"}, 404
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
        connection.commit()
    except IntegrityError:
        connection.rollback()
        return {"error": "an account with this email already exists"}, 409
    except Exception:
        connection.rollback()
        raise

    user = {"role": role, "id": user_id, "name": name, "email": email, "building_id": building_id}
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
            "SELECT 'tenant' AS role, tenant_id AS id, name, email, building_id, password_hash"
            " FROM tenant WHERE email = %s"
            " UNION ALL"
            " SELECT 'manager' AS role, manager_id AS id, name, email, building_id, password_hash"
            " FROM manager WHERE email = %s",
            (email, email),
        )
        account = cursor.fetchone()

    if account is None or not check_password_hash(account.pop("password_hash"), password):
        return {"error": "incorrect email or password"}, 401

    return {"user": account}
