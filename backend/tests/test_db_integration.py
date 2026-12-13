"""MySQL integration tests for the Tumble schema (issue #20).

These run db/schema.sql against a real, disposable MySQL database and check:
  * schema constraints (UNIQUE, CHECK, NOT NULL)
  * foreign keys and ON DELETE CASCADE
  * booking overlap (the seed data and the overlap query the backend relies on)
  * the seed data itself

They are skipped unless a MySQL server is available, the same way as the
integration tests in test_bookings.py. With Docker Compose running:

    TUMBLE_TEST_MYSQL_PORT=3307 TUMBLE_TEST_MYSQL_PASSWORD=<MYSQL_ROOT_PASSWORD> \
        python -m pytest backend/tests/test_db_integration.py -v

The test databases are dropped at the end. Tests that change the schema
use their own database, since MySQL commits schema changes immediately.
"""

import os
from contextlib import contextmanager
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from uuid import uuid4

import mysql.connector
import pytest
from werkzeug.security import check_password_hash

from backend.migrate_db import migrate_database, pending_migrations
from backend.outages import cancel_machine_bookings

SCHEMA_PATH = Path(__file__).resolve().parents[2] / "db" / "schema.sql"

# MySQL error numbers
DUPLICATE_KEY = 1062
FOREIGN_KEY_MISSING_PARENT = 1452
NOT_NULL = 1048
CHECK_VIOLATED = 3819

SEED_TABLE_COUNTS = {
    "building": 3,
    "manager": 3,
    "manager_building": 3,
    "tenant": 10,
    "machine": 13,
}
DEMO_PASSWORD = "password123"


@contextmanager
def disposable_schema():
    """Create a throwaway database, load db/schema.sql (tables + seed data) into it, drop it afterwards."""
    port = os.environ.get("TUMBLE_TEST_MYSQL_PORT")
    if not port:
        pytest.skip("Set TUMBLE_TEST_MYSQL_PORT for disposable MySQL integration tests")
    settings = {
        "host": "127.0.0.1",
        "port": int(port),
        "user": "root",
        "password": os.environ["TUMBLE_TEST_MYSQL_PASSWORD"],
        "connection_timeout": 5,
        "autocommit": True,
    }
    database = "tumble_schema_test_" + uuid4().hex
    # Load everything after "USE tumble;" so the script runs in the throwaway database instead.
    schema_and_seed = SCHEMA_PATH.read_text(encoding="utf-8").split("USE tumble;", 1)[1]

    with mysql.connector.connect(**settings) as admin, admin.cursor() as cursor:
        cursor.execute(f"CREATE DATABASE `{database}`")
        try:
            with mysql.connector.connect(**settings, database=database) as connection, connection.cursor() as setup:
                setup.execute(schema_and_seed)
                while setup.nextset():
                    pass
            yield settings, database
        finally:
            cursor.execute(f"DROP DATABASE `{database}`")


@pytest.fixture(scope="module")
def schema_database():
    with disposable_schema() as initialized:
        yield initialized


@pytest.fixture
def db(schema_database):
    """A dictionary cursor in an open transaction. Everything a test changes is rolled back."""
    settings, database = schema_database
    with mysql.connector.connect(**{**settings, "autocommit": False}, database=database) as connection:
        connection.start_transaction()
        with connection.cursor(dictionary=True) as cursor:
            try:
                yield cursor
            finally:
                connection.rollback()


def scalar(cursor, query, params=()):
    cursor.execute(query, params)
    return next(iter(cursor.fetchone().values()))


def assert_rejected(cursor, errno, query, params=()):
    with pytest.raises(mysql.connector.Error) as excinfo:
        cursor.execute(query, params)
    assert excinfo.value.errno == errno, excinfo.value


def seed_booking(cursor, status="booked"):
    cursor.execute("SELECT * FROM booking WHERE status = %s ORDER BY booking_id LIMIT 1", (status,))
    return cursor.fetchone()


# ---------------------------------------------------------------------------
# Schema constraints: UNIQUE, CHECK, NOT NULL
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(("table", "email"), [("tenant", "james@tumble.test"), ("manager", "manager1@tumble.test")])
def test_account_email_must_be_unique(db, table, email):
    assert_rejected(
        db,
        DUPLICATE_KEY,
        f"INSERT INTO {table} (building_id, name, email, password_hash) VALUES (1, 'Copy', %s, 'x')",
        (email,),
    )


def test_tenant_booking_capacity_cannot_be_negative(db):
    assert_rejected(
        db,
        CHECK_VIOLATED,
        "INSERT INTO tenant (building_id, name, email, password_hash, booking_capacity)"
        " VALUES (1, 'Negative', 'negative@tumble.test', 'x', -1)",
    )


def test_required_columns_reject_null(db):
    assert_rejected(
        db,
        NOT_NULL,
        "INSERT INTO tenant (building_id, name, email, password_hash) VALUES (1, NULL, 'noname@tumble.test', 'x')",
    )


@pytest.mark.parametrize(
    ("machine_type", "cost", "duration_min", "status"),
    [
        ("washer", "-0.01", 35, "available"),  # chk_machine_cost
        ("washer", "2.50", 0, "available"),  # chk_machine_duration
        ("oven", "2.50", 35, "available"),  # chk_machine_type
        ("washer", "2.50", 35, "broken"),  # chk_machine_status
    ],
)
def test_machine_checks(db, machine_type, cost, duration_min, status):
    assert_rejected(
        db,
        CHECK_VIOLATED,
        "INSERT INTO machine (building_id, type, cost, duration_min, status) VALUES (1, %s, %s, %s, %s)",
        (machine_type, cost, duration_min, status),
    )


@pytest.mark.parametrize(
    ("start_at", "end_at", "status"),
    [
        ("2030-01-01 10:00:00", "2030-01-01 10:00:00", "booked"),  # end must be after start
        ("2030-01-01 10:00:00", "2030-01-01 09:00:00", "booked"),
        ("2030-01-01 10:00:00", "2030-01-01 10:35:00", "pending"),  # chk_booking_status
    ],
)
def test_booking_checks(db, start_at, end_at, status):
    assert_rejected(
        db,
        CHECK_VIOLATED,
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status) VALUES (1, 1, %s, %s, %s)",
        (start_at, end_at, status),
    )


def test_checkout_id_is_unique_per_tenant_machine_and_start(db):
    insert = (
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at, checkout_id)"
        " VALUES (1, 1, %s, %s, %s)"
    )
    checkout_id = str(uuid4())
    db.execute(insert, ("2030-01-01 10:00:00", "2030-01-01 10:35:00", checkout_id))
    assert_rejected(db, DUPLICATE_KEY, insert, ("2030-01-01 10:00:00", "2030-01-01 10:35:00", checkout_id))
    # One checkout can book the same machine at another time.
    db.execute(insert, ("2030-01-01 11:00:00", "2030-01-01 11:35:00", checkout_id))

    # Bookings made without checkout (NULL checkout_id) never clash with each other.
    db.execute(insert, ("2030-01-03 10:00:00", "2030-01-03 10:35:00", None))
    db.execute(insert, ("2030-01-04 10:00:00", "2030-01-04 10:35:00", None))


@pytest.mark.parametrize(
    ("amount", "dev_revenue", "payment_status"),
    [
        ("-1.00", "0.00", "paid"),  # chk_payment_amount
        ("2.50", "-0.10", "paid"),  # chk_payment_dev_revenue (negative)
        ("2.50", "3.00", "paid"),  # chk_payment_dev_revenue (more than the amount)
        ("2.50", "0.25", "unknown"),  # chk_payment_status
    ],
)
def test_payment_checks(db, amount, dev_revenue, payment_status):
    db.execute(
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (1, 1, '2030-01-01 10:00', '2030-01-01 10:35')"
    )
    assert_rejected(
        db,
        CHECK_VIOLATED,
        "INSERT INTO payment (booking_id, amount, dev_revenue, payment_status) VALUES (%s, %s, %s, %s)",
        (db.lastrowid, amount, dev_revenue, payment_status),
    )


def test_a_booking_has_at_most_one_payment(db):
    booking = seed_booking(db)
    assert_rejected(
        db,
        DUPLICATE_KEY,
        "INSERT INTO payment (booking_id, amount) VALUES (%s, 2.50)",
        (booking["booking_id"],),
    )


def test_manager_building_link_is_unique(db):
    assert_rejected(db, DUPLICATE_KEY, "INSERT INTO manager_building (manager_id, building_id) VALUES (1, 1)")


# ---------------------------------------------------------------------------
# Foreign keys
# ---------------------------------------------------------------------------

MISSING_ID = 999999


@pytest.mark.parametrize(
    "query",
    [
        "INSERT INTO tenant (building_id, name, email, password_hash) VALUES (%s, 'Ghost', 'ghost@tumble.test', 'x')",
        "INSERT INTO manager (building_id, name, email, password_hash) VALUES (%s, 'Ghost', 'ghost@tumble.test', 'x')",
        "INSERT INTO machine (building_id, type, cost, duration_min) VALUES (%s, 'washer', 2.50, 35)",
        "INSERT INTO manager_building (manager_id, building_id) VALUES (1, %s)",
        "INSERT INTO manager_building (manager_id, building_id) VALUES (%s, 1)",
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (%s, 1, '2030-01-01 10:00', '2030-01-01 10:35')",
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (1, %s, '2030-01-01 10:00', '2030-01-01 10:35')",
        "INSERT INTO payment (booking_id, amount) VALUES (%s, 2.50)",
    ],
    ids=[
        "tenant.building",
        "manager.building",
        "machine.building",
        "manager_building.building",
        "manager_building.manager",
        "booking.tenant",
        "booking.machine",
        "payment.booking",
    ],
)
def test_foreign_keys_reject_missing_parents(db, query):
    assert_rejected(db, FOREIGN_KEY_MISSING_PARENT, query, (MISSING_ID,))


def test_deleting_a_building_cascades_to_everything_in_it(db):
    building_id = 3
    db.execute("SELECT booking_id FROM booking JOIN machine USING (machine_id) WHERE building_id = %s", (building_id,))
    booking_ids = [row["booking_id"] for row in db.fetchall()]
    assert booking_ids, "seed data should have bookings in building 3"

    db.execute("DELETE FROM building WHERE building_id = %s", (building_id,))

    for table in ("tenant", "manager", "manager_building", "machine"):
        assert scalar(db, f"SELECT COUNT(*) AS n FROM {table} WHERE building_id = %s", (building_id,)) == 0, table
    placeholders = ", ".join(["%s"] * len(booking_ids))
    assert scalar(db, f"SELECT COUNT(*) AS n FROM booking WHERE booking_id IN ({placeholders})", booking_ids) == 0
    assert scalar(db, f"SELECT COUNT(*) AS n FROM payment WHERE booking_id IN ({placeholders})", booking_ids) == 0
    # Other buildings are untouched.
    assert scalar(db, "SELECT COUNT(*) AS n FROM building") == SEED_TABLE_COUNTS["building"] - 1


def test_deleting_a_booking_deletes_its_payment(db):
    booking = seed_booking(db, "completed")
    db.execute("DELETE FROM booking WHERE booking_id = %s", (booking["booking_id"],))
    assert scalar(db, "SELECT COUNT(*) AS n FROM payment WHERE booking_id = %s", (booking["booking_id"],)) == 0


# ---------------------------------------------------------------------------
# Booking overlap
# The database stores each booking's interval; the backend refuses overlapping
# active bookings with this query (see the example at the end of schema.sql).
# ---------------------------------------------------------------------------

OVERLAP_QUERY = """
    SELECT COUNT(*) AS conflicts FROM booking
    WHERE machine_id = %s AND status = 'booked'
      AND start_at < %s
      AND end_at > %s
"""


def conflicts(cursor, machine_id, start_at, end_at):
    return scalar(cursor, OVERLAP_QUERY, (machine_id, end_at, start_at))


def test_seed_bookings_never_overlap_on_a_machine(db):
    overlapping = scalar(
        db,
        """
        SELECT COUNT(*) AS n FROM booking a
        JOIN booking b
          ON a.machine_id = b.machine_id AND a.booking_id < b.booking_id
         AND a.start_at < b.end_at AND b.start_at < a.end_at
        WHERE a.status <> 'cancelled' AND b.status <> 'cancelled'
        """,
    )
    assert overlapping == 0


def test_overlap_query_detects_conflicts_and_allows_back_to_back(db):
    db.execute("SELECT duration_min FROM machine WHERE machine_id = 2")
    duration = timedelta(minutes=db.fetchone()["duration_min"])
    db.execute("SELECT TIMESTAMP(DATE(MAX(end_at)) + INTERVAL 30 DAY, '10:00:00') AS slot FROM booking")
    start = db.fetchone()["slot"]  # a free day after all seed bookings
    end = start + duration
    db.execute(
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES (1, 2, %s, %s)",
        (start, end),
    )

    assert conflicts(db, 2, start, end) == 1  # exact same slot
    assert conflicts(db, 2, start + timedelta(minutes=10), end + timedelta(minutes=10)) == 1  # starts inside
    assert conflicts(db, 2, start - timedelta(minutes=10), end - timedelta(minutes=10)) == 1  # ends inside
    assert conflicts(db, 2, end, end + duration) == 0  # starts right when it ends
    assert conflicts(db, 2, start - duration, start) == 0  # ends right when it starts
    assert conflicts(db, 1, start, end) == 0  # a different machine


def test_cancelled_bookings_do_not_block_the_slot(db):
    db.execute("SELECT TIMESTAMP(DATE(MAX(end_at)) + INTERVAL 31 DAY, '10:00:00') AS slot FROM booking")
    start = db.fetchone()["slot"]
    end = start + timedelta(minutes=35)
    db.execute(
        "INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status) VALUES (1, 2, %s, %s, 'cancelled')",
        (start, end),
    )
    assert conflicts(db, 2, start, end) == 0


# ---------------------------------------------------------------------------
# Seed data
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(("table", "expected"), SEED_TABLE_COUNTS.items())
def test_seed_row_counts(db, table, expected):
    assert scalar(db, f"SELECT COUNT(*) AS n FROM {table}") == expected


def test_every_seed_booking_has_exactly_one_payment(db):
    bookings = scalar(db, "SELECT COUNT(*) AS n FROM booking")
    assert bookings > 0
    assert scalar(db, "SELECT COUNT(*) AS n FROM payment") == bookings
    missing = scalar(
        db,
        "SELECT COUNT(*) AS n FROM booking b LEFT JOIN payment p USING (booking_id) WHERE p.payment_id IS NULL",
    )
    assert missing == 0


def test_seed_bookings_use_machine_duration_and_own_building(db):
    wrong_length = scalar(
        db,
        """
        SELECT COUNT(*) AS n FROM booking b JOIN machine m USING (machine_id)
        WHERE TIMESTAMPDIFF(MINUTE, b.start_at, b.end_at) <> m.duration_min
        """,
    )
    other_building = scalar(
        db,
        """
        SELECT COUNT(*) AS n FROM booking b
        JOIN tenant t USING (tenant_id)
        JOIN machine m USING (machine_id)
        WHERE t.building_id <> m.building_id
        """,
    )
    assert wrong_length == 0
    assert other_building == 0


def test_seed_payments_match_machine_price_and_booking_status(db):
    db.execute(
        """
        SELECT b.status, p.amount, p.dev_revenue, p.payment_status, p.paid_at, m.cost
        FROM payment p
        JOIN booking b USING (booking_id)
        JOIN machine m USING (machine_id)
        """
    )
    for row in db.fetchall():
        assert row["amount"] == row["cost"]
        assert row["dev_revenue"] == (row["cost"] * Decimal("0.20")).quantize(Decimal("0.01"), ROUND_HALF_UP)
        if row["status"] == "cancelled":
            assert row["payment_status"] == "refunded"
        elif row["status"] == "completed":
            assert row["payment_status"] == "paid"
        else:
            assert row["payment_status"] in ("paid", "pending")
        assert (row["paid_at"] is None) == (row["payment_status"] == "pending")


def test_seed_residents_are_within_booking_capacity(db):
    assert scalar(db, "SELECT COUNT(*) FROM tenant WHERE booking_capacity <> 5") == 0
    over_capacity = scalar(
        db,
        """
        SELECT COUNT(*) AS n FROM (
            SELECT t.tenant_id FROM tenant t
            JOIN booking b ON b.tenant_id = t.tenant_id AND b.status = 'booked' AND b.end_at > NOW()
            GROUP BY t.tenant_id, t.booking_capacity
            HAVING COUNT(*) > t.booking_capacity
        ) AS over_limit
        """,
    )
    assert over_capacity == 0


def test_seed_managers_are_linked_to_their_buildings(db):
    unlinked = scalar(
        db,
        """
        SELECT COUNT(*) AS n FROM manager m
        LEFT JOIN manager_building mb ON mb.manager_id = m.manager_id AND mb.building_id = m.building_id
        WHERE mb.manager_id IS NULL
        """,
    )
    assert unlinked == 0


@pytest.mark.parametrize("table", ["tenant", "manager"])
def test_seed_demo_accounts_use_the_documented_password(db, table):
    db.execute(f"SELECT email, password_hash FROM {table}")
    for account in db.fetchall():
        assert check_password_hash(account["password_hash"], DEMO_PASSWORD), account["email"]


def test_fresh_schema_needs_no_migrations(schema_database):
    # db/schema.sql should already include every change in the migration scripts.
    settings, database = schema_database
    with mysql.connector.connect(**settings, database=database) as connection, connection.cursor() as cursor:
        assert pending_migrations(cursor) == []


@pytest.fixture
def upgrade_db(monkeypatch):
    with disposable_schema() as (settings, name):
        monkeypatch.setenv("MYSQL_DATABASE", name)
        for option in ("host", "port", "user", "password"):
            monkeypatch.setenv("MYSQL_" + option.upper(), str(settings[option]))
        with mysql.connector.connect(**settings, database=name) as connection, connection.cursor() as cursor:
            yield cursor


def test_outage_migration_can_create_a_missing_cancellation_table(upgrade_db):
    upgrade_db.execute("DROP TABLE booking_cancellation")
    assert migrate_database() == ["migrate_booking_cancellation.sql", "migrate_machine_outages.sql"]
    assert migrate_database() == []
    assert_rejected(
        upgrade_db,
        CHECK_VIOLATED,
        """
        INSERT INTO booking_cancellation (booking_id, cancelled_at, reason, refund_percent)
        SELECT booking_id, UTC_TIMESTAMP(), 'available', 0 FROM booking LIMIT 1
        """,
    )


def test_outage_migration_reconciles_once_even_after_interrupted_upgrade(upgrade_db, monkeypatch):
    cursor = upgrade_db
    cursor.execute("ALTER TABLE booking_cancellation DROP CHECK chk_cancellation_reason, DROP COLUMN reason")
    cursor.execute(
        """
        INSERT INTO booking_cancellation (booking_id, cancelled_at, refund_percent, refund_amount)
        SELECT booking_id, UTC_TIMESTAMP() - INTERVAL 2 DAY, 50, 1.25 FROM booking WHERE status = 'cancelled' LIMIT 1
        """
    )
    # The seed has an out-of-order dryer (6) and a washer under maintenance (8).
    cursor.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at) VALUES
          (1, 6, UTC_TIMESTAMP() + INTERVAL 2 HOUR, UTC_TIMESTAMP() + INTERVAL 3 HOUR),
          (6, 8, UTC_TIMESTAMP() + INTERVAL 2 HOUR, UTC_TIMESTAMP() + INTERVAL 3 HOUR),
          (6, 8, UTC_TIMESTAMP() - INTERVAL 8 MINUTE, UTC_TIMESTAMP() + INTERVAL 20 MINUTE),
          (1, 2, UTC_TIMESTAMP() + INTERVAL 2 HOUR, UTC_TIMESTAMP() + INTERVAL 3 HOUR)
        """
    )
    first = cursor.lastrowid
    cursor.execute(
        """
        INSERT INTO payment (booking_id, amount, payment_status, paid_at)
        SELECT booking_id, 2.51, 'paid', UTC_TIMESTAMP() FROM booking WHERE booking_id >= %s
        """,
        (first,),
    )
    cursor.execute(
        """
        INSERT INTO booking_hold (tenant_id, cart_id, machine_id, start_at, end_at, expires_at)
        SELECT 2, %s, machine_id, UTC_TIMESTAMP() + INTERVAL 4 HOUR, UTC_TIMESTAMP() + INTERVAL 5 HOUR,
               UTC_TIMESTAMP(6) + INTERVAL 5 MINUTE FROM machine WHERE machine_id IN (2, 6)
        """,
        (str(uuid4()),),
    )
    assert pending_migrations(cursor) == ["migrate_machine_outages.sql"]

    def interrupt(*args):
        cancel_machine_bookings(*args)
        raise RuntimeError("interrupted after first machine")

    with monkeypatch.context() as patch:
        patch.setattr("backend.migrate_db.cancel_machine_bookings", interrupt)
        with pytest.raises(RuntimeError, match="interrupted"):
            migrate_database()
    assert pending_migrations(cursor) == []
    cursor.execute("SELECT COUNT(*) FROM booking_cancellation WHERE reason IS NOT NULL")
    assert cursor.fetchone() == (0,)
    cursor.execute("SELECT COUNT(*) FROM booking_hold")
    assert cursor.fetchone() == (2,)

    for _ in range(2):
        assert migrate_database() == []
        cursor.execute(
            """
            SELECT b.status, p.payment_status, c.reason, c.refund_percent, c.refund_amount
            FROM booking b JOIN payment p USING (booking_id) LEFT JOIN booking_cancellation c USING (booking_id)
            WHERE b.booking_id >= %s ORDER BY b.booking_id
            """,
            (first,),
        )
        assert cursor.fetchall() == [
            ("cancelled", "refunded", "out_of_order", 100, Decimal("2.51")),
            ("cancelled", "refunded", "maintenance", 100, Decimal("2.51")),
            ("forfeited", "paid", None, None, None),
            ("booked", "paid", None, None, None),
        ]
        cursor.execute("SELECT refund_percent, refund_amount FROM booking_cancellation WHERE reason IS NULL")
        assert cursor.fetchall() == [(50, Decimal("1.25"))]
        cursor.execute("SELECT machine_id FROM booking_hold")
        assert cursor.fetchall() == [(2,)]


def test_cart_migration_upgrades_old_limits_once(monkeypatch):
    with disposable_schema() as (settings, name):
        monkeypatch.setenv("MYSQL_DATABASE", name)
        for option in ("host", "port", "user", "password"):
            monkeypatch.setenv("MYSQL_" + option.upper(), str(settings[option]))

        with mysql.connector.connect(**settings, database=name) as connection, connection.cursor() as cursor:
            cursor.execute("DROP TABLE booking_hold")
            cursor.execute("ALTER TABLE tenant ALTER COLUMN booking_capacity SET DEFAULT 2")
            cursor.execute("UPDATE tenant SET booking_capacity = 1 + MOD(tenant_id, 3)")
            cursor.execute("SELECT COUNT(*) FROM booking JOIN payment USING (booking_id)")
            before = cursor.fetchone()

            assert migrate_database() == ["migrate_booking_cart.sql"]
            assert migrate_database() == []
            cursor.execute("SELECT COUNT(*) FROM booking JOIN payment USING (booking_id)")
            assert cursor.fetchone() == before
            cursor.execute("SELECT COUNT(*) FROM booking_hold")
            assert cursor.fetchone() == (0,)
            cursor.execute(
                "INSERT INTO tenant (building_id, name, email, password_hash)"
                " VALUES (1, 'New tenant', 'new@tumble.test', 'unused')"
            )
            cursor.execute("SELECT DISTINCT booking_capacity FROM tenant")
            assert cursor.fetchall() == [(5,)]


def test_machine_slots_migration_lets_one_machine_repeat_at_other_times(monkeypatch):
    with disposable_schema() as (settings, name):
        monkeypatch.setenv("MYSQL_DATABASE", name)
        for option in ("host", "port", "user", "password"):
            monkeypatch.setenv("MYSQL_" + option.upper(), str(settings[option]))

        with mysql.connector.connect(**settings, database=name) as connection, connection.cursor() as cursor:
            # The keys before a machine could appear more than once per cart or checkout.
            cursor.execute("ALTER TABLE booking_hold DROP PRIMARY KEY, ADD PRIMARY KEY (tenant_id, cart_id, machine_id)")
            cursor.execute(
                "ALTER TABLE booking DROP INDEX uk_booking_checkout_machine,"
                " ADD UNIQUE KEY uk_booking_checkout_machine (tenant_id, checkout_id, machine_id)"
            )

            assert migrate_database() == ["migrate_machine_slots.sql"]
            assert migrate_database() == []
            cart_id, checkout_id = str(uuid4()), str(uuid4())
            for hour in (10, 11):
                cursor.execute(
                    "INSERT INTO booking_hold (tenant_id, cart_id, machine_id, start_at, end_at, expires_at)"
                    " VALUES (1, %s, 1, %s, %s, UTC_TIMESTAMP(6))",
                    (cart_id, f"2030-01-01 {hour}:00:00", f"2030-01-01 {hour}:35:00"),
                )
                cursor.execute(
                    "INSERT INTO booking (tenant_id, machine_id, start_at, end_at, checkout_id)"
                    " VALUES (1, 1, %s, %s, %s)",
                    (f"2030-01-01 {hour}:00:00", f"2030-01-01 {hour}:35:00", checkout_id),
                )
            cursor.execute("SELECT COUNT(*) FROM booking_hold WHERE cart_id = %s", (cart_id,))
            assert cursor.fetchone() == (2,)


def test_developer_dashboard_migration_leaves_old_sign_up_dates_unknown(upgrade_db):
    cursor = upgrade_db
    cursor.execute("DROP TABLE developer")
    for table in ("building", "tenant", "manager"):
        cursor.execute(f"ALTER TABLE {table} DROP COLUMN created_at")
    cursor.execute("SELECT COUNT(*) FROM tenant")
    (tenants,) = cursor.fetchone()

    assert migrate_database() == ["migrate_developer_dashboard.sql"]
    assert migrate_database() == []
    for table in ("building", "tenant", "manager"):
        cursor.execute(f"SELECT COUNT(*) FROM {table} WHERE created_at IS NOT NULL")
        assert cursor.fetchone() == (0,), table
    cursor.execute(
        "INSERT INTO tenant (building_id, name, email, password_hash)"
        " VALUES (1, 'New tenant', 'new-dev-migration@tumble.test', 'unused')"
    )
    cursor.execute("SELECT COUNT(*) FROM tenant WHERE created_at >= UTC_TIMESTAMP() - INTERVAL 1 MINUTE")
    assert cursor.fetchone() == (1,)
    cursor.execute("SELECT COUNT(*) FROM tenant WHERE created_at IS NULL")
    assert cursor.fetchone() == (tenants,)
    cursor.execute("INSERT INTO developer (name, email, password_hash) VALUES ('Dev', 'dev@tumble.test', 'unused')")
    assert_rejected(
        cursor, DUPLICATE_KEY,
        "INSERT INTO developer (name, email, password_hash) VALUES ('Dev 2', 'dev@tumble.test', 'unused')",
    )


def test_partial_developer_dashboard_upgrade_is_reported(upgrade_db):
    upgrade_db.execute("ALTER TABLE manager DROP COLUMN created_at")
    with pytest.raises(RuntimeError):
        migrate_database()
