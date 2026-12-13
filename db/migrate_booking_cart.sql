-- Create the table last. Its presence marks the capacity upgrade as complete.
ALTER TABLE tenant ALTER COLUMN booking_capacity SET DEFAULT 5;
UPDATE tenant SET booking_capacity = 5 WHERE booking_capacity <> 5;

CREATE TABLE IF NOT EXISTS booking_hold (
  tenant_id  INT NOT NULL,
  cart_id    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  machine_id INT NOT NULL,
  start_at   DATETIME NOT NULL,
  end_at     DATETIME NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  PRIMARY KEY (tenant_id, cart_id, machine_id, start_at),
  CONSTRAINT fk_hold_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_hold_machine FOREIGN KEY (machine_id)
    REFERENCES machine(machine_id) ON DELETE CASCADE,
  CONSTRAINT chk_hold_interval CHECK (end_at > start_at),
  INDEX idx_hold_tenant_expiry (tenant_id, expires_at),
  INDEX idx_hold_machine_start (machine_id, start_at, end_at, expires_at)
);
