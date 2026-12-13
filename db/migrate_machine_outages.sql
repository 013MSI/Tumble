-- NULL preserves existing cancellations and identifies resident-initiated ones.
ALTER TABLE booking_cancellation
    ADD COLUMN reason VARCHAR(16) NULL AFTER cancelled_at,
    ADD CONSTRAINT chk_cancellation_reason
        CHECK (reason IS NULL OR reason IN ('maintenance', 'out_of_order'));
