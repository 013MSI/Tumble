-- A cart and a checkout can include the same machine at several start times.
-- Rebuilding a key that already includes start_at is harmless.
ALTER TABLE booking_hold
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (tenant_id, cart_id, machine_id, start_at);
ALTER TABLE booking
  DROP INDEX uk_booking_checkout_machine,
  ADD UNIQUE KEY uk_booking_checkout_machine (tenant_id, checkout_id, machine_id, start_at);
