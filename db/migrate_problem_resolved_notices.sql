-- Tell residents when a manager resolves the problem they reported. Keeps existing alerts.
ALTER TABLE notification
  DROP CHECK chk_notification_kind,
  ADD CONSTRAINT chk_notification_kind CHECK (kind IN (
    'booking_soon', 'checkin_closing', 'cycle_done', 'waitlist_offer', 'machine_cancelled', 'building_announcement',
    'problem_resolved'
  ));
