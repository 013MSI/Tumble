-- Booking hours per machine, as whole hours in the building's local time.
-- A cycle must start at or after open_hour and finish by close_hour.
ALTER TABLE machine
    ADD COLUMN open_hour TINYINT NOT NULL DEFAULT 7 AFTER status,
    ADD COLUMN close_hour TINYINT NOT NULL DEFAULT 22 AFTER open_hour,
    ADD CONSTRAINT chk_machine_hours CHECK (open_hour >= 0 AND open_hour < close_hour AND close_hour <= 24);
