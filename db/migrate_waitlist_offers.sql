-- Offer history survives expiry. Its one-item, nonrenewable cart uses booking_hold,
-- so ordinary availability and every checkout already respect the reservation.
CREATE TABLE waitlist_offer (
  offer_id INT AUTO_INCREMENT PRIMARY KEY,
  waitlist_id INT NOT NULL,
  tenant_id INT NOT NULL,
  cart_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  start_at DATETIME NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  CONSTRAINT fk_offer_entry FOREIGN KEY (waitlist_id) REFERENCES waitlist_entry(waitlist_id) ON DELETE CASCADE,
  CONSTRAINT chk_offer_state CHECK (status IN ('active', 'skipped', 'expired', 'claimed', 'released')),
  UNIQUE KEY uk_offer_time (waitlist_id, start_at),
  INDEX idx_offer_active (status, expires_at)
);
