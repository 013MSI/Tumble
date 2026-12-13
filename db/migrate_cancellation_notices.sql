-- Capture a machine cancellation alert atomically with its refund, before bell delivery.
ALTER TABLE booking_cancellation ADD COLUMN notification_body VARCHAR(255) NULL;
