-- Existing type-wide entries have no unambiguous requested date.
ALTER TABLE waitlist_entry
  ADD COLUMN machine_id INT NULL,
  ADD COLUMN requested_date DATE NULL,
  ADD CONSTRAINT fk_waitlist_target FOREIGN KEY (machine_id)
    REFERENCES machine(machine_id) ON DELETE CASCADE,
  ADD INDEX idx_waitlist_day (machine_id, requested_date, status, joined_at, waitlist_id),
  ADD INDEX idx_waitlist_resident (tenant_id, status);
