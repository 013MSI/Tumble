-- Signed, append-only point transactions. Earn/spend/restore are unique per booking.
CREATE TABLE tenant_points_ledger (
  entry_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL,
  booking_id INT NOT NULL,
  event VARCHAR(16) NOT NULL,
  points_delta INT NOT NULL,
  created_at DATETIME NOT NULL,
  CONSTRAINT fk_points_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_points_booking FOREIGN KEY (booking_id)
    REFERENCES booking(booking_id) ON DELETE CASCADE,
  CONSTRAINT uk_points_booking_event UNIQUE (booking_id, event),
  INDEX idx_points_tenant_activity (tenant_id, created_at),
  CONSTRAINT chk_points_event CHECK (event IN ('earned', 'redeemed', 'returned')),
  CONSTRAINT chk_points_direction CHECK (
    (event IN ('earned', 'returned') AND points_delta > 0)
    OR (event = 'redeemed' AND points_delta < 0)
  )
);
