"""Waitlist migrations run only in the disposable schema provided by upgrade_db."""

from uuid import uuid4

import pytest

from backend.migrate_db import SQL_DIR, migrate_database, pending_migrations
from backend.tests.test_db_integration import DUPLICATE_KEY, assert_rejected, upgrade_db  # noqa: F401


def test_type_only_waitlist_upgrade_preserves_existing_entries(upgrade_db):
    cursor = upgrade_db
    cursor.execute("DROP TABLE waitlist_offer")
    cursor.execute("DROP TABLE waitlist_entry")
    cursor.execute((SQL_DIR / "migrate_waitlist.sql").read_text(encoding="utf-8"))
    cursor.execute(
        """
        INSERT INTO waitlist_entry (tenant_id, building_id, machine_type, status, joined_at,
                                    offered_machine_id, offered_start_at, offered_end_at, offer_expires_at)
        VALUES (1, 1, 'washer', 'waiting', '2030-01-01 09:00:00.123456', NULL, NULL, NULL, NULL),
               (2, 1, 'dryer', 'offered', '2030-01-01 09:01:00.123456',
                4, '2030-01-02 16:00:00', '2030-01-02 16:45:00', '2030-01-01 09:11:00.123456')
        """
    )
    original_columns = """
        SELECT waitlist_id, tenant_id, building_id, machine_type, status, joined_at,
               offered_machine_id, offered_start_at, offered_end_at, offer_expires_at
        FROM waitlist_entry ORDER BY waitlist_id
    """
    cursor.execute(original_columns)
    before = cursor.fetchall()

    assert migrate_database() == ["migrate_waitlist_days.sql", "migrate_waitlist_offers.sql"]
    assert migrate_database() == []

    cursor.execute(original_columns)
    assert cursor.fetchall() == before
    # An old offer did not mean the resident requested this particular machine or day.
    cursor.execute("SELECT machine_id, requested_date FROM waitlist_entry")
    assert cursor.fetchall() == [(None, None), (None, None)]
    cursor.execute("SELECT COUNT(*) FROM waitlist_offer")
    assert cursor.fetchone() == (0,)


@pytest.mark.parametrize(
    ("starting_schema", "expected"),
    [
        ("fresh", []),
        ("before_waitlists", ["migrate_waitlist.sql", "migrate_waitlist_days.sql", "migrate_waitlist_offers.sql"]),
        ("after_days", ["migrate_waitlist_offers.sql"]),
    ],
)
def test_waitlist_schema_supports_dated_entries_and_unique_offers(upgrade_db, starting_schema, expected):
    cursor = upgrade_db
    if starting_schema != "fresh":
        cursor.execute("DROP TABLE waitlist_offer")
    if starting_schema == "before_waitlists":
        cursor.execute("DROP TABLE waitlist_entry")
    assert pending_migrations(cursor) == expected
    assert migrate_database() == expected

    cursor.execute(
        """
        INSERT INTO waitlist_entry (tenant_id, building_id, machine_type, machine_id, requested_date, joined_at)
        VALUES (1, 1, 'washer', 1, '2030-01-02', UTC_TIMESTAMP(6))
        """
    )
    entry_id, cart_id = cursor.lastrowid, str(uuid4())
    insert_offer = """
        INSERT INTO waitlist_offer (waitlist_id, tenant_id, cart_id, start_at, expires_at)
        VALUES (%s, 1, %s, %s, UTC_TIMESTAMP(6) + INTERVAL 10 MINUTE)
    """
    start = "2030-01-02 16:00:00"
    cursor.execute(insert_offer, (entry_id, cart_id, start))
    assert migrate_database() == []
    cursor.execute("SELECT waitlist_id, cart_id, status FROM waitlist_offer")
    assert cursor.fetchall() == [(entry_id, cart_id, "active")]
    assert_rejected(cursor, DUPLICATE_KEY, insert_offer, (entry_id, str(uuid4()), start))
    assert_rejected(cursor, DUPLICATE_KEY, insert_offer, (entry_id, cart_id, "2030-01-02 17:00:00"))
    cursor.execute("DELETE FROM waitlist_entry WHERE waitlist_id = %s", (entry_id,))
    cursor.execute("SELECT COUNT(*) FROM waitlist_offer")
    assert cursor.fetchone() == (0,)
