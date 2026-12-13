-- Apply once to an existing Tumble database before enabling checkout.
-- Existing bookings keep a NULL checkout_id.
ALTER TABLE booking
  ADD COLUMN checkout_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD UNIQUE KEY uk_booking_checkout_machine (tenant_id, checkout_id, machine_id, start_at);
