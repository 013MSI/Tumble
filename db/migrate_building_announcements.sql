-- Keep existing alerts and read receipts while accepting the full announcement text.
ALTER TABLE notification
  MODIFY COLUMN body VARCHAR(500) NOT NULL,
  DROP CHECK chk_notification_kind,
  ADD CONSTRAINT chk_notification_kind CHECK (kind IN (
    'booking_soon', 'checkin_closing', 'cycle_done', 'waitlist_offer', 'machine_cancelled', 'building_announcement'
  ));
