-- Track booking cancellations and simulated refunds.
CREATE TABLE booking_cancellation (
  booking_id INT PRIMARY KEY,
  cancelled_at DATETIME NOT NULL,
  refund_percent TINYINT UNSIGNED NOT NULL,
  refund_amount DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  notification_body VARCHAR(255) NULL,

  CONSTRAINT fk_cancellation_booking
    FOREIGN KEY (booking_id)
    REFERENCES booking(booking_id) ON DELETE CASCADE,

  CONSTRAINT chk_cancellation_percent
    CHECK (refund_percent IN (0, 50, 100)),

  CONSTRAINT chk_cancellation_amount
    CHECK (refund_amount >= 0)
);
