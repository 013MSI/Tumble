-- Machine statuses a manager can set (issues #40 and #44).
--
-- Applied automatically by `python -m backend.migrate_db` (which Docker Compose runs on start-up) to a database
-- created before this change. A database created from the current schema.sql already has all of this.
-- By hand: mysql -u <user> -p tumble < db/migrate_machine_maintenance.sql
--
-- "In use" now comes from bookings, so a stored in_use status becomes available.
-- Needs MySQL 8.0.19+ (or MariaDB 10.2.1+) for DROP CONSTRAINT on a CHECK constraint.
ALTER TABLE machine DROP CONSTRAINT chk_machine_status;
UPDATE machine SET status = 'available' WHERE status = 'in_use';
ALTER TABLE machine
    ADD CONSTRAINT chk_machine_status CHECK (status IN ('available', 'maintenance', 'out_of_order'));
