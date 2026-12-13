-- Resident notifications (issue #65).
-- Each booking event (including a machine cancellation) fires once per booking,
-- enforced by the UNIQUE index below. waitlist_offer rows have a NULL booking_id, so the
-- index lets each offer be its own notification.
CREATE TABLE notification (
  notification_id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id       INT NOT NULL,
  kind            VARCHAR(24) NOT NULL,
  booking_id      INT NULL,
  offer_id        INT NULL,
  body            VARCHAR(255) NOT NULL,
  created_at      DATETIME(6) NOT NULL,
  read_at         DATETIME(6) NULL,

  CONSTRAINT fk_notification_tenant
    FOREIGN KEY (tenant_id) REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_notification_booking
    FOREIGN KEY (booking_id) REFERENCES booking(booking_id) ON DELETE CASCADE,
  CONSTRAINT chk_notification_kind
    CHECK (kind IN ('booking_soon', 'checkin_closing', 'cycle_done', 'waitlist_offer', 'machine_cancelled')),

  -- One row per booking event. MySQL treats NULL booking_id values as distinct, so
  -- waitlist_offer notifications (booking_id IS NULL) are never collapsed together.
  CONSTRAINT uk_notification_event UNIQUE (tenant_id, kind, booking_id),
  INDEX idx_notification_tenant_unread (tenant_id, read_at)
);
