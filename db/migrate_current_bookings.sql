-- Current Bookings: check-in and cycle countdown (issue #43).
--
-- Applied automatically by `python -m backend.migrate_db` (which Docker Compose runs on start-up) to a database
-- created before this change. A database created from the current schema.sql already has all of this.
-- By hand: mysql -u <user> -p tumble < db/migrate_current_bookings.sql
--
-- Needs MySQL 8.0.19+ (or MariaDB 10.2.1+) for DROP CONSTRAINT on a CHECK constraint.
ALTER TABLE booking
    ADD COLUMN checked_in_at DATETIME NULL AFTER status,
    ADD COLUMN cycle_ends_at DATETIME NULL AFTER checked_in_at,
    DROP CONSTRAINT chk_booking_status,
    ADD CONSTRAINT chk_booking_status CHECK (status IN ('booked', 'completed', 'cancelled', 'forfeited')),
    ADD CONSTRAINT chk_booking_cycle CHECK (
        (checked_in_at IS NULL AND cycle_ends_at IS NULL)
        OR (checked_in_at IS NOT NULL AND cycle_ends_at IS NOT NULL AND cycle_ends_at > checked_in_at)
    ),
    ADD INDEX idx_booking_tenant_status (tenant_id, status);
