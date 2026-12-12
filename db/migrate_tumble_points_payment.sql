-- Preserve the original list price in payment.amount; track points separately.
ALTER TABLE payment
  ADD COLUMN points_redeemed INT NOT NULL DEFAULT 0,
  ADD CONSTRAINT chk_payment_points_redeemed CHECK (
    points_redeemed >= 0 AND points_redeemed <= amount * 100
  );
