"""Apply pending Tumble migrations to an initialized MySQL schema."""

import sys
from datetime import timedelta
from hashlib import sha256
from pathlib import Path

from dotenv import load_dotenv
from mysql.connector import Error as MySQLError

from .db import connect_db
from .bookings import database_now
from .notifications import deliver_cancellations
from .outages import cancel_machine_bookings


SQL_DIR = Path(__file__).resolve().parents[1] / "db"
BASE_TABLES = {"building", "tenant", "manager", "machine", "booking", "payment"}
CHECKOUT_INDEX = "uk_booking_checkout_machine"


def checkout_upgrade_needed(cursor):
    cursor.execute(
        """
        SELECT COLUMN_TYPE, IS_NULLABLE, COLLATION_NAME, COLUMN_DEFAULT, EXTRA
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'booking' AND COLUMN_NAME = 'checkout_id'
        """
    )
    column = cursor.fetchone()
    cursor.execute(
        """
        SELECT COLUMN_NAME, NON_UNIQUE, SUB_PART
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'booking' AND INDEX_NAME = %s
        ORDER BY SEQ_IN_INDEX
        """,
        (CHECKOUT_INDEX,),
    )
    index = cursor.fetchall()
    if column is None and not index:
        return True
    if column is None:
        raise RuntimeError(f"booking.checkout_id is missing while booking.{CHECKOUT_INDEX} exists.")
    if column != ("char(36)", "YES", "ascii_bin", None, ""):
        raise RuntimeError("booking.checkout_id must be a nullable CHAR(36) with ascii_bin collation and a NULL default.")
    if not index:
        raise RuntimeError(f"booking.checkout_id exists while booking.{CHECKOUT_INDEX} is missing.")
    columns = ("tenant_id", "checkout_id", "machine_id")
    # migrate_machine_slots.sql later adds start_at to the same index.
    if index not in ([(name, 0, None) for name in columns], [(name, 0, None) for name in (*columns, "start_at")]):
        raise RuntimeError(
            f"booking.{CHECKOUT_INDEX} must be a unique index on (tenant_id, checkout_id, machine_id[, start_at])."
        )
    return False


def current_bookings_upgrade_needed(cursor):
    cursor.execute(
        """
        SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'booking'
        AND COLUMN_NAME IN ('checked_in_at', 'cycle_ends_at')
        """
    )
    found = {name.lower() for (name,) in cursor.fetchall()}
    if not found:
        return True
    if found != {"checked_in_at", "cycle_ends_at"}:
        raise RuntimeError("booking must have both checked_in_at and cycle_ends_at, or neither.")
    return False


def machine_status_upgrade_needed(cursor):
    cursor.execute(
        """
        SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'chk_machine_status'
        """
    )
    row = cursor.fetchone()
    if row is None:
        raise RuntimeError("machine.chk_machine_status is missing.")
    return "maintenance" not in row[0]


def machine_hours_upgrade_needed(cursor):
    cursor.execute(
        """
        SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'machine'
        AND COLUMN_NAME IN ('open_hour', 'close_hour')
        """
    )
    found = {name.lower() for (name,) in cursor.fetchall()}
    if not found:
        return True
    if found != {"open_hour", "close_hour"}:
        raise RuntimeError("machine must have both open_hour and close_hour, or neither.")
    return False


def machine_slots_upgrade_needed(cursor):
    # Older carts and checkouts allowed each machine once. Several times need start_at
    # in both keys. A missing key is created with start_at by its own migration.
    cursor.execute(
        """
        SELECT TABLE_NAME, MAX(COLUMN_NAME = 'start_at') AS has_start
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND (
            (TABLE_NAME = 'booking_hold' AND INDEX_NAME = 'PRIMARY')
            OR (TABLE_NAME = 'booking' AND INDEX_NAME = %s)
        )
        GROUP BY TABLE_NAME
        """,
        (CHECKOUT_INDEX,),
    )
    return any(not has_start for _, has_start in cursor.fetchall())


def developer_dashboard_upgrade_needed(cursor, tables):
    cursor.execute(
        """
        SELECT TABLE_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'created_at'
        AND TABLE_NAME IN ('building', 'tenant', 'manager')
        """
    )
    dated = {name.lower() for (name,) in cursor.fetchall()}
    if "developer" not in tables and not dated:
        return True
    if "developer" in tables and tables["developer"] != "BASE TABLE":
        raise RuntimeError("developer must be a base table.")
    if "developer" not in tables or dated != {"building", "tenant", "manager"}:
        raise RuntimeError("The developer table and building, tenant and manager created_at columns must all exist.")
    return False


def manager_links_missing(cursor):
    cursor.execute(
        """
        SELECT 1 FROM manager AS m
        WHERE NOT EXISTS (
            SELECT 1 FROM manager_building AS mb
            WHERE mb.manager_id = m.manager_id AND mb.building_id = m.building_id
        )
        LIMIT 1
        """
    )
    return cursor.fetchone() is not None


def pending_migrations(cursor):
    cursor.execute("SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()")
    tables = dict(cursor.fetchall())
    missing = sorted(name for name in BASE_TABLES if tables.get(name) != "BASE TABLE")
    if missing:
        raise RuntimeError("Initialize the Tumble schema first. Missing base tables " + ", ".join(missing) + ".")
    if "manager_building" in tables and tables["manager_building"] != "BASE TABLE":
        raise RuntimeError("manager_building exists and must be a base table.")

    migrations = []
    if "manager_building" not in tables or manager_links_missing(cursor):
        migrations.append("migrate_manager_buildings.sql")
    if checkout_upgrade_needed(cursor):
        migrations.append("migrate_booking_checkout.sql")
    if "booking_cancellation" not in tables:
        migrations.append("migrate_booking_cancellation.sql")
    elif tables["booking_cancellation"] != "BASE TABLE":
        raise RuntimeError("booking_cancellation must be a base table.")
    else:
        cursor.execute(
            """SELECT 1 FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'booking_cancellation'
              AND COLUMN_NAME = 'notification_body'"""
        )
        if cursor.fetchone() is None:
            migrations.append("migrate_cancellation_notices.sql")
    cursor.execute(
        """
        SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'booking_cancellation' AND COLUMN_NAME = 'reason'
        """
    )
    if cursor.fetchone() is None:
        migrations.append("migrate_machine_outages.sql")
    if current_bookings_upgrade_needed(cursor):
        migrations.append("migrate_current_bookings.sql")
    if machine_status_upgrade_needed(cursor):
        migrations.append("migrate_machine_maintenance.sql")
    if machine_hours_upgrade_needed(cursor):
        migrations.append("migrate_machine_hours.sql")
    if "booking_hold" not in tables:
        migrations.append("migrate_booking_cart.sql")
    elif tables["booking_hold"] != "BASE TABLE":
        raise RuntimeError("booking_hold must be a base table.")
    if not {"maintenance_window", "announcement"}.issubset(tables):
        migrations.append("migrate_scheduled_maintenance.sql")
    if "notification" not in tables:
        migrations.append("migrate_notifications.sql")
        migrations.append("migrate_building_announcements.sql")
        migrations.append("migrate_problem_resolved_notices.sql")
    elif tables["notification"] != "BASE TABLE":
        raise RuntimeError("notification must be a base table.")
    else:
        cursor.execute(
            """SELECT 1 FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification' AND COLUMN_NAME = 'offer_id'"""
        )
        needs_events = cursor.fetchone() is None
        if needs_events:
            migrations.append("migrate_notification_events.sql")
        # The events migration reinstalls the old check even when body is already wide enough.
        cursor.execute(
            """SELECT c.CHARACTER_MAXIMUM_LENGTH, k.CHECK_CLAUSE
            FROM information_schema.COLUMNS c
            JOIN information_schema.CHECK_CONSTRAINTS k ON k.CONSTRAINT_SCHEMA = c.TABLE_SCHEMA
            WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'notification' AND c.COLUMN_NAME = 'body'
              AND k.CONSTRAINT_NAME = 'chk_notification_kind'"""
        )
        spec = cursor.fetchone()
        if spec is None:
            raise RuntimeError("The notification body and chk_notification_kind must both exist.")
        if needs_events or spec[0] < 500 or "building_announcement" not in spec[1]:
            migrations.append("migrate_building_announcements.sql")
        # That migration reinstalls the check without problem_resolved, so this one follows it.
        if migrations[-1:] == ["migrate_building_announcements.sql"] or "problem_resolved" not in spec[1]:
            migrations.append("migrate_problem_resolved_notices.sql")
    if "waitlist_entry" not in tables:
        migrations.append("migrate_waitlist.sql")
    elif tables["waitlist_entry"] != "BASE TABLE":
        raise RuntimeError("waitlist_entry must be a base table.")
    cursor.execute(
        """SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'waitlist_entry' AND COLUMN_NAME = 'requested_date'"""
    )
    if cursor.fetchone() is None:
        migrations.append("migrate_waitlist_days.sql")
    if "waitlist_offer" not in tables:
        migrations.append("migrate_waitlist_offers.sql")
    elif tables["waitlist_offer"] != "BASE TABLE":
        raise RuntimeError("waitlist_offer must be a base table.")
    cursor.execute(
        """SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment'
        AND COLUMN_NAME = 'points_redeemed'"""
    )
    if cursor.fetchone() is None:
        migrations.append('migrate_tumble_points_payment.sql')
    if 'tenant_points_ledger' not in tables:
        migrations.append('migrate_tumble_points_ledger.sql')
    elif tables['tenant_points_ledger'] != 'BASE TABLE':
        raise RuntimeError('tenant_points_ledger must be a base table.')
    if developer_dashboard_upgrade_needed(cursor, tables):
        migrations.append("migrate_developer_dashboard.sql")
    if not {"problem_report", "manager_notification"}.issubset(tables):
        migrations.append("migrate_problem_reports.sql")
    # Runs last: it needs booking_hold and the checkout index from the migrations above.
    if machine_slots_upgrade_needed(cursor):
        migrations.append("migrate_machine_slots.sql")
    return migrations


def migrate_database():
    with connect_db() as connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT DATABASE()")
            (schema,) = cursor.fetchone()
            # Closing this connection releases the schema's upgrade lock.
            digest = sha256(schema.encode("utf-8")).hexdigest()[:48]
            cursor.execute("SELECT GET_LOCK(%s, 30)", ("tumble:migrate:" + digest,))
            if cursor.fetchone() != (1,):
                raise RuntimeError(f"Could not acquire the database upgrade lock for {schema!r}.")

            migrations = pending_migrations(cursor)
            for name in migrations:
                cursor.execute((SQL_DIR / name).read_text(encoding="utf-8"))
                while cursor.nextset():
                    pass
        connection.commit()

        # DDL commits independently in MySQL. Retry reconciliation even if the
        # schema was upgraded on a previous attempt that stopped before refunds.
        connection.start_transaction(isolation_level="READ COMMITTED")
        with connection.cursor(dictionary=True) as cursor:
            # Allow an extra day for older banners crossing the 24-hour cutoff
            # during deployment. Copy only the recorded event, never pay it again.
            cutoff = database_now(cursor) - timedelta(days=2)
            cursor.execute(
                """SELECT DISTINCT b.tenant_id FROM booking_cancellation c
                   JOIN booking b USING (booking_id)
                   WHERE c.notification_body IS NULL AND c.reason IS NOT NULL
                     AND c.cancelled_at > %s ORDER BY b.tenant_id""", (cutoff,),
            )
            for resident in cursor.fetchall():
                deliver_cancellations(cursor, resident["tenant_id"], cutoff)
            cursor.execute(
                """
                SELECT machine_id, type, status FROM machine
                WHERE status IN ('maintenance', 'out_of_order')
                ORDER BY machine_id FOR UPDATE
                """
            )
            for machine in cursor.fetchall():
                cancel_machine_bookings(cursor, machine, machine["status"])
        connection.commit()
    return migrations


def main():
    load_dotenv(SQL_DIR.parent / ".env")
    try:
        migrations = migrate_database()
    except (OSError, RuntimeError, MySQLError) as error:
        print(f"Database upgrade failed. {error}", file=sys.stderr)
        return 1
    print("Applied database migrations " + ", ".join(migrations) + "." if migrations else "Database schema is current.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
