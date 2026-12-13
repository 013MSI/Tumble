-- Keep existing alerts and read receipts. Legacy offers have no specific offer link.
ALTER TABLE notification
  ADD COLUMN offer_id INT NULL AFTER booking_id,
  DROP CHECK chk_notification_kind,
  ADD CONSTRAINT chk_notification_kind
    CHECK (kind IN ('booking_soon', 'checkin_closing', 'cycle_done', 'waitlist_offer', 'machine_cancelled'));
