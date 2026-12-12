-- Resident waitlist (issue #64).
-- One line per building + machine type. The person at the front is "offered" a freed
-- machine + time for a limited window (offered_* / offer_expires_at); if it lapses they
-- are re-queued and the next person is offered it.
CREATE TABLE waitlist_entry (
  waitlist_id        INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id          INT NOT NULL,
  building_id        INT NOT NULL,
  machine_type       VARCHAR(16) NOT NULL,
  status             VARCHAR(16) NOT NULL DEFAULT 'waiting',
  joined_at          DATETIME(6) NOT NULL,

  offered_machine_id INT NULL,
  offered_start_at   DATETIME NULL,
  offered_end_at     DATETIME NULL,
  offer_expires_at   DATETIME(6) NULL,

  CONSTRAINT fk_waitlist_tenant
    FOREIGN KEY (tenant_id) REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_waitlist_building
    FOREIGN KEY (building_id) REFERENCES building(building_id) ON DELETE CASCADE,
  CONSTRAINT fk_waitlist_machine
    FOREIGN KEY (offered_machine_id) REFERENCES machine(machine_id) ON DELETE SET NULL,

  CONSTRAINT chk_waitlist_type
    CHECK (machine_type IN ('washer', 'dryer')),
  CONSTRAINT chk_waitlist_status
    CHECK (status IN ('waiting', 'offered', 'claimed', 'left', 'expired')),
  -- An offered row must carry a full, valid offer; any other status carries none.
  -- offered_machine_id is intentionally left out of this CHECK: MySQL (error 3823)
  -- forbids a column used in a foreign key with ON DELETE SET NULL from also
  -- appearing in a CHECK. The app always sets/clears it with the other offer fields.
  CONSTRAINT chk_waitlist_offer CHECK (
    (status = 'offered'
      AND offered_start_at IS NOT NULL
      AND offered_end_at IS NOT NULL AND offer_expires_at IS NOT NULL
      AND offered_end_at > offered_start_at)
    OR
    (status <> 'offered'
      AND offered_start_at IS NULL
      AND offered_end_at IS NULL AND offer_expires_at IS NULL)
  ),

  INDEX idx_waitlist_line (building_id, machine_type, status, joined_at)
);
