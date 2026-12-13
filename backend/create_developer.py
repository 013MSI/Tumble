"""Create a developer account for the Tumble developer dashboard.

There is no sign-up page for developers. Run this once per person:

    docker compose run --rm migrate python -m backend.create_developer

It asks for a name, email and password. The password is never printed or echoed.
"""

import sys
from getpass import getpass

from dotenv import load_dotenv
from mysql.connector import Error as MySQLError
from werkzeug.security import generate_password_hash

from .auth import EMAIL_PATTERN, MIN_PASSWORD_LENGTH
from .db import connect_db
from .migrate_db import SQL_DIR


def ask(prompt, *, read=input):
    try:
        return read(prompt).strip()
    except EOFError:
        raise SystemExit("\nCancelled.") from None


def read_details():
    name = ask("Name: ")
    if not name or len(name) > 100:
        raise SystemExit("A name of 1 to 100 characters is required.")
    email = ask("Email: ").lower()
    if len(email) > 255 or not EMAIL_PATTERN.match(email):
        raise SystemExit("A valid email is required.")
    password = ask("Password: ", read=getpass)
    if len(password) < MIN_PASSWORD_LENGTH:
        raise SystemExit(f"The password must be at least {MIN_PASSWORD_LENGTH} characters.")
    if ask("Repeat password: ", read=getpass) != password:
        raise SystemExit("The passwords don't match.")
    return name, email, password


def create_developer(name, email, password):
    """Insert the account and return its ID. Emails stay unique across every account type."""
    with connect_db() as connection, connection.cursor() as cursor:
        cursor.execute(
            "SELECT 1 FROM tenant WHERE email = %s UNION SELECT 1 FROM manager WHERE email = %s"
            " UNION SELECT 1 FROM developer WHERE email = %s",
            (email, email, email),
        )
        if cursor.fetchone() is not None:
            raise ValueError("An account with this email already exists.")
        cursor.execute(
            "INSERT INTO developer (name, email, password_hash) VALUES (%s, %s, %s)",
            (name, email, generate_password_hash(password)),
        )
        connection.commit()
        return cursor.lastrowid


def main():
    load_dotenv(SQL_DIR.parent / ".env")
    name, email, password = read_details()
    try:
        developer_id = create_developer(name, email, password)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    except MySQLError as error:
        print(f"Could not create the developer account. {error}", file=sys.stderr)
        return 1
    print(f"Created developer account #{developer_id} for {email}. Log in at /login.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
