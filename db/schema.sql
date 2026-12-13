-- Tumble: Building Laundry Application
-- CSC33600 Final Project, MySQL schema
-- Docker Compose loads this file when it initializes an empty MySQL volume.

CREATE DATABASE IF NOT EXISTS tumble;
USE tumble;

CREATE TABLE building (
  building_id   INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  address       VARCHAR(255) NOT NULL,
  -- When the account was created (UTC). NULL for rows from before this was tracked.
  created_at    DATETIME NULL DEFAULT (UTC_TIMESTAMP())
);

CREATE TABLE tenant (
  tenant_id         INT AUTO_INCREMENT PRIMARY KEY,
  building_id       INT NOT NULL,
  name              VARCHAR(100) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  password_hash     VARCHAR(255) NOT NULL,
  booking_capacity  INT NOT NULL DEFAULT 5,
  created_at        DATETIME NULL DEFAULT (UTC_TIMESTAMP()),
  CONSTRAINT uk_tenant_email UNIQUE (email),
  CONSTRAINT fk_tenant_building FOREIGN KEY (building_id)
    REFERENCES building(building_id) ON DELETE CASCADE,
  CONSTRAINT chk_tenant_capacity CHECK (booking_capacity >= 0)
);

CREATE TABLE manager (
  manager_id        INT AUTO_INCREMENT PRIMARY KEY,
  building_id       INT NOT NULL,
  name              VARCHAR(100) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  password_hash     VARCHAR(255) NOT NULL,
  created_at        DATETIME NULL DEFAULT (UTC_TIMESTAMP()),
  CONSTRAINT uk_manager_email UNIQUE (email),
  CONSTRAINT fk_manager_building FOREIGN KEY (building_id)
    REFERENCES building(building_id) ON DELETE CASCADE
);
-- The people who run Tumble itself. Created with backend/create_developer.py; there is no sign-up.
CREATE TABLE developer (
  developer_id      INT AUTO_INCREMENT PRIMARY KEY,
  name              VARCHAR(100) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  password_hash     VARCHAR(255) NOT NULL,
  created_at        DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  CONSTRAINT uk_developer_email UNIQUE (email)
);

CREATE TABLE manager_building (
  manager_id INT NOT NULL,
  building_id INT NOT NULL,
  PRIMARY KEY (manager_id, building_id),
  FOREIGN KEY (manager_id)
    REFERENCES manager(manager_id) ON DELETE CASCADE,
  FOREIGN KEY (building_id)
    REFERENCES building(building_id) ON DELETE CASCADE
);
CREATE TABLE machine (
  machine_id    INT AUTO_INCREMENT PRIMARY KEY,
  building_id   INT NOT NULL,
  type          VARCHAR(16) NOT NULL,
  cost          DECIMAL(6,2) NOT NULL,
  duration_min  INT NOT NULL,
  status        VARCHAR(16) NOT NULL DEFAULT 'available',
  -- Booking hours in the building's local time. A cycle starts at or after
  -- open_hour and finishes by close_hour.
  open_hour     TINYINT NOT NULL DEFAULT 7,
  close_hour    TINYINT NOT NULL DEFAULT 22,
  CONSTRAINT fk_machine_building FOREIGN KEY (building_id)
    REFERENCES building(building_id) ON DELETE CASCADE,
  CONSTRAINT chk_machine_cost CHECK (cost >= 0),
  CONSTRAINT chk_machine_duration CHECK (duration_min > 0),
  CONSTRAINT chk_machine_type CHECK (type IN ('washer', 'dryer')),
  -- Set by the manager. "In use" is worked out from bookings, not stored.
  CONSTRAINT chk_machine_status CHECK (status IN ('available', 'maintenance', 'out_of_order')),
  CONSTRAINT chk_machine_hours CHECK (open_hour >= 0 AND open_hour < close_hour AND close_hour <= 24)
);

CREATE TABLE IF NOT EXISTS maintenance_window (
  window_id INT AUTO_INCREMENT PRIMARY KEY,
  machine_id INT NOT NULL,
  start_at DATETIME NOT NULL,
  end_at DATETIME NOT NULL,
  FOREIGN KEY (machine_id) REFERENCES machine(machine_id) ON DELETE CASCADE,
  CHECK (end_at > start_at),
  INDEX (machine_id, start_at, end_at)
);
CREATE TABLE IF NOT EXISTS announcement (
  announcement_id INT AUTO_INCREMENT PRIMARY KEY,
  building_id INT NOT NULL,
  message VARCHAR(500) NOT NULL,
  created_at DATETIME NOT NULL,
  FOREIGN KEY (building_id) REFERENCES building(building_id) ON DELETE CASCADE
);

-- Temporary cart reservations only block their machines until they expire.
CREATE TABLE booking_hold (
  tenant_id  INT NOT NULL,
  cart_id    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  machine_id INT NOT NULL,
  start_at   DATETIME NOT NULL,
  end_at     DATETIME NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  PRIMARY KEY (tenant_id, cart_id, machine_id, start_at),
  CONSTRAINT fk_hold_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_hold_machine FOREIGN KEY (machine_id)
    REFERENCES machine(machine_id) ON DELETE CASCADE,
  CONSTRAINT chk_hold_interval CHECK (end_at > start_at),
  INDEX idx_hold_tenant_expiry (tenant_id, expires_at),
  INDEX idx_hold_machine_start (machine_id, start_at, end_at, expires_at)
);

-- Store the reserved interval so changing a machine's duration preserves existing bookings.
CREATE TABLE booking (
  booking_id    INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id     INT NOT NULL,
  machine_id    INT NOT NULL,
  start_at      DATETIME NOT NULL,
  end_at        DATETIME NOT NULL,
  status        VARCHAR(16) NOT NULL DEFAULT 'booked',
  checked_in_at DATETIME NULL,
  cycle_ends_at DATETIME NULL,
  checkout_id   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  CONSTRAINT fk_booking_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_booking_machine FOREIGN KEY (machine_id)
    REFERENCES machine(machine_id) ON DELETE CASCADE,
  CONSTRAINT chk_booking_interval CHECK (end_at > start_at),
  CONSTRAINT chk_booking_status CHECK (status IN ('booked', 'completed', 'cancelled', 'forfeited')),
  CONSTRAINT chk_booking_cycle CHECK (
      (checked_in_at IS NULL AND cycle_ends_at IS NULL)
      OR (checked_in_at IS NOT NULL AND cycle_ends_at IS NOT NULL AND cycle_ends_at > checked_in_at)
  ),
  UNIQUE KEY uk_booking_checkout_machine (tenant_id, checkout_id, machine_id, start_at),
  INDEX idx_booking_machine_start (machine_id, start_at),
  INDEX idx_booking_tenant_status (tenant_id, status)
);

-- The unique booking_id allows at most one payment per booking.
-- A booking and its payment are created in one transaction.
-- The building receives amount minus dev_revenue.
CREATE TABLE payment (
  payment_id      INT AUTO_INCREMENT PRIMARY KEY,
  booking_id      INT NOT NULL,
  amount          DECIMAL(6,2) NOT NULL,
  dev_revenue     DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  points_redeemed INT NOT NULL DEFAULT 0,
  payment_status  VARCHAR(16) NOT NULL DEFAULT 'pending',
  paid_at         DATETIME NULL,
  CONSTRAINT uk_payment_booking UNIQUE (booking_id),
  CONSTRAINT fk_payment_booking FOREIGN KEY (booking_id)
    REFERENCES booking(booking_id) ON DELETE CASCADE,
  CONSTRAINT chk_payment_amount CHECK (amount >= 0),
  CONSTRAINT chk_payment_dev_revenue CHECK (dev_revenue >= 0 AND dev_revenue <= amount),
  CONSTRAINT chk_payment_status CHECK (payment_status IN ('pending', 'paid', 'refunded')),
  CONSTRAINT chk_payment_points_redeemed CHECK (
    points_redeemed >= 0 AND points_redeemed <= amount * 100
  )
);

-- Track booking cancellations and simulated refunds.
CREATE TABLE booking_cancellation (
  booking_id INT PRIMARY KEY,
  cancelled_at DATETIME NOT NULL,
  reason VARCHAR(16) NULL,
  refund_percent TINYINT UNSIGNED NOT NULL,
  refund_amount DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  notification_body VARCHAR(255) NULL,

  CONSTRAINT fk_cancellation_booking
    FOREIGN KEY (booking_id)
    REFERENCES booking(booking_id) ON DELETE CASCADE,

  CONSTRAINT chk_cancellation_reason
    CHECK (reason IS NULL OR reason IN ('maintenance', 'out_of_order')),

  CONSTRAINT chk_cancellation_percent
    CHECK (refund_percent IN (0, 50, 100)),

  CONSTRAINT chk_cancellation_amount
    CHECK (refund_amount >= 0)
);

-- Signed, append-only point transactions. Earn/spend/restore are unique per booking.
CREATE TABLE tenant_points_ledger (
  entry_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL,
  booking_id INT NOT NULL,
  event VARCHAR(16) NOT NULL,
  points_delta INT NOT NULL,
  created_at DATETIME NOT NULL,
  CONSTRAINT fk_points_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_points_booking FOREIGN KEY (booking_id)
    REFERENCES booking(booking_id) ON DELETE CASCADE,
  CONSTRAINT uk_points_booking_event UNIQUE (booking_id, event),
  INDEX idx_points_tenant_activity (tenant_id, created_at),
  CONSTRAINT chk_points_event CHECK (event IN ('earned', 'redeemed', 'returned')),
  CONSTRAINT chk_points_direction CHECK (
    (event IN ('earned', 'returned') AND points_delta > 0)
    OR (event = 'redeemed' AND points_delta < 0)
  )
);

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
  body            VARCHAR(500) NOT NULL,
  created_at      DATETIME(6) NOT NULL,
  read_at         DATETIME(6) NULL,

  CONSTRAINT fk_notification_tenant
    FOREIGN KEY (tenant_id) REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_notification_booking
    FOREIGN KEY (booking_id) REFERENCES booking(booking_id) ON DELETE CASCADE,
  CONSTRAINT chk_notification_kind
    CHECK (kind IN ('booking_soon', 'checkin_closing', 'cycle_done', 'waitlist_offer', 'machine_cancelled', 'building_announcement',
                   'problem_resolved')),

  -- One row per booking event. MySQL treats NULL booking_id values as distinct, so
  -- waitlist_offer notifications (booking_id IS NULL) are never collapsed together.
  CONSTRAINT uk_notification_event UNIQUE (tenant_id, kind, booking_id),
  INDEX idx_notification_tenant_unread (tenant_id, read_at)
);

-- FIFO lines for each machine and building-local day. Older type-only entries have no target.
CREATE TABLE waitlist_entry (
  waitlist_id        INT AUTO_INCREMENT PRIMARY KEY,
  machine_id         INT NULL,
  requested_date     DATE NULL,
  tenant_id          INT NOT NULL,
  building_id        INT NOT NULL,
  machine_type       VARCHAR(16) NOT NULL,
  status             VARCHAR(16) NOT NULL DEFAULT 'waiting',
  joined_at          DATETIME(6) NOT NULL,

  offered_machine_id INT NULL,
  offered_start_at   DATETIME NULL,
  offered_end_at     DATETIME NULL,
  offer_expires_at   DATETIME(6) NULL,

  CONSTRAINT fk_waitlist_tenant
    FOREIGN KEY (tenant_id) REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_waitlist_building
    FOREIGN KEY (building_id) REFERENCES building(building_id) ON DELETE CASCADE,
  CONSTRAINT fk_waitlist_machine
    FOREIGN KEY (offered_machine_id) REFERENCES machine(machine_id) ON DELETE SET NULL,

  CONSTRAINT chk_waitlist_type
    CHECK (machine_type IN ('washer', 'dryer')),
  CONSTRAINT chk_waitlist_status
    CHECK (status IN ('waiting', 'offered', 'claimed', 'left', 'expired')),
  -- An offered row must carry a full, valid offer; any other status carries none.
  -- offered_machine_id is intentionally left out of this CHECK: MySQL (error 3823)
  -- forbids a column used in a foreign key with ON DELETE SET NULL from also
  -- appearing in a CHECK. The app always sets/clears it with the other offer fields.
  CONSTRAINT chk_waitlist_offer CHECK (
    (status = 'offered'
      AND offered_start_at IS NOT NULL
      AND offered_end_at IS NOT NULL AND offer_expires_at IS NOT NULL
      AND offered_end_at > offered_start_at)
    OR
    (status <> 'offered'
      AND offered_start_at IS NULL
      AND offered_end_at IS NULL AND offer_expires_at IS NULL)
  ),

  CONSTRAINT fk_waitlist_target FOREIGN KEY (machine_id) REFERENCES machine(machine_id) ON DELETE CASCADE,
  INDEX idx_waitlist_day (machine_id, requested_date, status, joined_at, waitlist_id),
  INDEX idx_waitlist_resident (tenant_id, status),
  INDEX idx_waitlist_line (building_id, machine_type, status, joined_at)
);

-- Offer history survives expiry. Its one-item, nonrenewable cart uses booking_hold,
-- so ordinary availability and every checkout already respect the reservation.
CREATE TABLE waitlist_offer (
  offer_id INT AUTO_INCREMENT PRIMARY KEY,
  waitlist_id INT NOT NULL,
  tenant_id INT NOT NULL,
  cart_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  start_at DATETIME NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  CONSTRAINT fk_offer_entry FOREIGN KEY (waitlist_id) REFERENCES waitlist_entry(waitlist_id) ON DELETE CASCADE,
  CONSTRAINT chk_offer_state CHECK (status IN ('active', 'skipped', 'expired', 'claimed', 'released')),
  UNIQUE KEY uk_offer_time (waitlist_id, start_at),
  INDEX idx_offer_active (status, expires_at)
);

-- Residents report a broken machine, and each of the building's managers gets a bell alert.
CREATE TABLE problem_report (
  report_id    INT AUTO_INCREMENT PRIMARY KEY,
  machine_id   INT NOT NULL,
  tenant_id    INT NOT NULL,
  category     VARCHAR(24) NOT NULL,
  description  VARCHAR(500) NOT NULL DEFAULT '',
  created_at   DATETIME(6) NOT NULL,
  resolved_at  DATETIME(6) NULL,

  CONSTRAINT fk_report_machine
    FOREIGN KEY (machine_id) REFERENCES machine(machine_id) ON DELETE CASCADE,
  CONSTRAINT fk_report_tenant
    FOREIGN KEY (tenant_id) REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT chk_report_category
    CHECK (category IN ('wont_start', 'stopped', 'leaking', 'poor_results', 'noise_smell', 'broken_part', 'other')),
  INDEX idx_report_machine_open (machine_id, resolved_at)
);

CREATE TABLE manager_notification (
  manager_id  INT NOT NULL,
  report_id   INT NOT NULL,
  read_at     DATETIME(6) NULL,
  PRIMARY KEY (manager_id, report_id),
  CONSTRAINT fk_manager_notification_manager
    FOREIGN KEY (manager_id) REFERENCES manager(manager_id) ON DELETE CASCADE,
  CONSTRAINT fk_manager_notification_report
    FOREIGN KEY (report_id) REFERENCES problem_report(report_id) ON DELETE CASCADE
);

-- Sample data for a fresh database.
--
-- Demo logins (every account uses the password: password123)
--   Managers:  manager1@tumble.test  (Harlem Heights)
--              manager2@tumble.test  (Riverside Lofts)
--              manager3@tumble.test  (Hamilton Terrace)
--   Residents: james@tumble.test, aisha@tumble.test  (Harlem Heights)
--              nina@tumble.test                      (Riverside Lofts)
--              sofia@tumble.test                     (Hamilton Terrace)
--
-- Booking dates are relative to the day the database is created, so there is
-- always two weeks of history plus a few upcoming bookings.
SET @demo_hash = 'scrypt:32768:8:1$tPGdcyhUQDZjbDh0$7abf1a5b35d3d0e0f260a018d3c4d5bafd5f2dcb731fc0a552c7fd06e58d02cd247e55a4ce32a7d352adb7d0f7cbf9a8a0616379a4ac4860259e40857ddae130';

START TRANSACTION;

INSERT INTO building (building_id, name, address) VALUES
  (1, 'Harlem Heights',   '160 Convent Ave, New York, NY'),
  (2, 'Riverside Lofts',  '500 Riverside Dr, New York, NY'),
  (3, 'Hamilton Terrace', '72 Hamilton Ter, New York, NY');

INSERT INTO manager (manager_id, building_id, name, email, password_hash) VALUES
  (1, 1, 'Maria Lopez',  'manager1@tumble.test', @demo_hash),
  (2, 2, 'Tom Rivera',   'manager2@tumble.test', @demo_hash),
  (3, 3, 'Grace Okafor', 'manager3@tumble.test', @demo_hash);
INSERT INTO manager_building (manager_id, building_id)
SELECT manager_id, building_id FROM manager;

INSERT INTO tenant (tenant_id, building_id, name, email, password_hash) VALUES
  (1,  1, 'James Chen',     'james@tumble.test',  @demo_hash),
  (2,  1, 'Aisha Khan',     'aisha@tumble.test',  @demo_hash),
  (3,  1, 'Marcus Johnson', 'marcus@tumble.test', @demo_hash),
  (4,  1, 'Elena Petrova',  'elena@tumble.test',  @demo_hash),
  (5,  1, 'David Kim',      'david@tumble.test',  @demo_hash),
  (6,  2, 'Nina Patel',     'nina@tumble.test',   @demo_hash),
  (7,  2, 'Omar Haddad',    'omar@tumble.test',   @demo_hash),
  (8,  2, 'Chloe Martin',   'chloe@tumble.test',  @demo_hash),
  (9,  3, 'Sofia Reyes',    'sofia@tumble.test',  @demo_hash),
  (10, 3, 'Kwame Mensah',   'kwame@tumble.test',  @demo_hash);

INSERT INTO machine (machine_id, building_id, type, cost, duration_min, status) VALUES
  (1,  1, 'washer', 2.50, 35, 'available'),
  (2,  1, 'washer', 2.50, 35, 'available'),
  (3,  1, 'washer', 2.75, 35, 'available'),
  (4,  1, 'dryer',  2.00, 45, 'available'),
  (5,  1, 'dryer',  2.00, 45, 'available'),
  (6,  1, 'dryer',  2.00, 45, 'out_of_order'),
  (7,  2, 'washer', 3.00, 30, 'available'),
  (8,  2, 'washer', 3.00, 30, 'maintenance'),
  (9,  2, 'dryer',  2.25, 50, 'available'),
  (10, 2, 'dryer',  2.25, 50, 'available'),
  (11, 3, 'washer', 2.00, 40, 'available'),
  (12, 3, 'washer', 2.00, 40, 'available'),
  (13, 3, 'dryer',  1.75, 55, 'available');

-- Generated rows: no two bookings on a machine overlap, and no resident has more
-- upcoming bookings than their booking_capacity.
INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status) VALUES
  (3, 4, TIMESTAMP(CURDATE() - INTERVAL 14 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 14 DAY, '07:30') + INTERVAL 45 MINUTE, 'completed'),
  (9, 11, TIMESTAMP(CURDATE() - INTERVAL 14 DAY, '11:00'), TIMESTAMP(CURDATE() - INTERVAL 14 DAY, '11:00') + INTERVAL 40 MINUTE, 'completed'),
  (6, 7, TIMESTAMP(CURDATE() - INTERVAL 14 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 14 DAY, '19:30') + INTERVAL 30 MINUTE, 'completed'),
  (4, 4, TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '07:30') + INTERVAL 45 MINUTE, 'completed'),
  (10, 13, TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '09:00') + INTERVAL 55 MINUTE, 'completed'),
  (10, 12, TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '11:00'), TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '11:00') + INTERVAL 40 MINUTE, 'completed'),
  (6, 9, TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '13:30') + INTERVAL 50 MINUTE, 'completed'),
  (8, 8, TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '18:00'), TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '18:00') + INTERVAL 30 MINUTE, 'cancelled'),
  (7, 7, TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 13 DAY, '21:00') + INTERVAL 30 MINUTE, 'completed'),
  (8, 10, TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '09:00') + INTERVAL 50 MINUTE, 'completed'),
  (7, 9, TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '11:00'), TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '11:00') + INTERVAL 50 MINUTE, 'completed'),
  (7, 10, TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '13:30') + INTERVAL 50 MINUTE, 'completed'),
  (8, 10, TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '18:00'), TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '18:00') + INTERVAL 50 MINUTE, 'completed'),
  (6, 9, TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '19:30') + INTERVAL 50 MINUTE, 'completed'),
  (8, 8, TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 12 DAY, '21:00') + INTERVAL 30 MINUTE, 'completed'),
  (1, 1, TIMESTAMP(CURDATE() - INTERVAL 11 DAY, '18:00'), TIMESTAMP(CURDATE() - INTERVAL 11 DAY, '18:00') + INTERVAL 35 MINUTE, 'completed'),
  (1, 2, TIMESTAMP(CURDATE() - INTERVAL 11 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 11 DAY, '21:00') + INTERVAL 35 MINUTE, 'completed'),
  (7, 9, TIMESTAMP(CURDATE() - INTERVAL 11 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 11 DAY, '21:00') + INTERVAL 50 MINUTE, 'completed'),
  (10, 12, TIMESTAMP(CURDATE() - INTERVAL 11 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 11 DAY, '21:00') + INTERVAL 40 MINUTE, 'completed'),
  (4, 4, TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '16:00'), TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '16:00') + INTERVAL 45 MINUTE, 'completed'),
  (6, 7, TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '18:00'), TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '18:00') + INTERVAL 30 MINUTE, 'completed'),
  (8, 7, TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '19:30') + INTERVAL 30 MINUTE, 'completed'),
  (1, 3, TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '21:00') + INTERVAL 35 MINUTE, 'completed'),
  (5, 5, TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 10 DAY, '21:00') + INTERVAL 45 MINUTE, 'completed'),
  (5, 4, TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '13:30') + INTERVAL 45 MINUTE, 'completed'),
  (6, 9, TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '13:30') + INTERVAL 50 MINUTE, 'completed'),
  (7, 8, TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '16:00'), TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '16:00') + INTERVAL 30 MINUTE, 'completed'),
  (10, 11, TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 9 DAY, '21:00') + INTERVAL 40 MINUTE, 'completed'),
  (5, 1, TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '09:00') + INTERVAL 35 MINUTE, 'completed'),
  (7, 10, TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '09:00') + INTERVAL 50 MINUTE, 'completed'),
  (8, 9, TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '11:00'), TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '11:00') + INTERVAL 50 MINUTE, 'completed'),
  (5, 1, TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '13:30') + INTERVAL 35 MINUTE, 'completed'),
  (5, 5, TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '18:00'), TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '18:00') + INTERVAL 45 MINUTE, 'completed'),
  (7, 8, TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 8 DAY, '19:30') + INTERVAL 30 MINUTE, 'completed'),
  (7, 7, TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '09:00') + INTERVAL 30 MINUTE, 'completed'),
  (10, 12, TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '09:00') + INTERVAL 40 MINUTE, 'completed'),
  (2, 2, TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '16:00'), TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '16:00') + INTERVAL 35 MINUTE, 'completed'),
  (3, 1, TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '16:00'), TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '16:00') + INTERVAL 35 MINUTE, 'cancelled'),
  (5, 5, TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '16:00'), TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '16:00') + INTERVAL 45 MINUTE, 'completed'),
  (8, 9, TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 7 DAY, '19:30') + INTERVAL 50 MINUTE, 'completed'),
  (10, 12, TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '09:00') + INTERVAL 40 MINUTE, 'completed'),
  (1, 4, TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '11:00'), TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '11:00') + INTERVAL 45 MINUTE, 'cancelled'),
  (2, 2, TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '19:30') + INTERVAL 35 MINUTE, 'cancelled'),
  (6, 8, TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 6 DAY, '19:30') + INTERVAL 30 MINUTE, 'completed'),
  (2, 5, TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '07:30') + INTERVAL 45 MINUTE, 'completed'),
  (5, 2, TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '09:00') + INTERVAL 35 MINUTE, 'completed'),
  (1, 1, TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '13:30') + INTERVAL 35 MINUTE, 'cancelled'),
  (5, 5, TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '18:00'), TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '18:00') + INTERVAL 45 MINUTE, 'completed'),
  (6, 9, TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 5 DAY, '21:00') + INTERVAL 50 MINUTE, 'completed'),
  (9, 11, TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '07:30') + INTERVAL 40 MINUTE, 'completed'),
  (10, 13, TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '13:30') + INTERVAL 55 MINUTE, 'completed'),
  (2, 1, TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '19:30') + INTERVAL 35 MINUTE, 'completed'),
  (5, 4, TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '19:30') + INTERVAL 45 MINUTE, 'completed'),
  (9, 11, TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '19:30') + INTERVAL 40 MINUTE, 'completed'),
  (10, 11, TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 4 DAY, '21:00') + INTERVAL 40 MINUTE, 'completed'),
  (3, 1, TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '07:30') + INTERVAL 35 MINUTE, 'cancelled'),
  (5, 2, TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '09:00') + INTERVAL 35 MINUTE, 'completed'),
  (4, 1, TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '11:00'), TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '11:00') + INTERVAL 35 MINUTE, 'completed'),
  (4, 1, TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 3 DAY, '13:30') + INTERVAL 35 MINUTE, 'completed'),
  (1, 1, TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '07:30') + INTERVAL 35 MINUTE, 'completed'),
  (9, 13, TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '07:30') + INTERVAL 55 MINUTE, 'cancelled'),
  (10, 12, TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '07:30') + INTERVAL 40 MINUTE, 'completed'),
  (3, 5, TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '09:00'), TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '09:00') + INTERVAL 45 MINUTE, 'completed'),
  (2, 1, TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '11:00'), TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '11:00') + INTERVAL 35 MINUTE, 'completed'),
  (9, 11, TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '13:30'), TIMESTAMP(CURDATE() - INTERVAL 2 DAY, '13:30') + INTERVAL 40 MINUTE, 'completed'),
  (5, 3, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '07:30'), TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '07:30') + INTERVAL 35 MINUTE, 'completed'),
  (5, 1, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '18:00'), TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '18:00') + INTERVAL 35 MINUTE, 'completed'),
  (2, 3, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '19:30') + INTERVAL 35 MINUTE, 'completed'),
  (3, 5, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '19:30'), TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '19:30') + INTERVAL 45 MINUTE, 'completed'),
  (10, 11, TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '21:00'), TIMESTAMP(CURDATE() - INTERVAL 1 DAY, '21:00') + INTERVAL 40 MINUTE, 'completed'),
  (9, 13, TIMESTAMP(CURDATE() + INTERVAL 1 DAY, '09:00'), TIMESTAMP(CURDATE() + INTERVAL 1 DAY, '09:00') + INTERVAL 55 MINUTE, 'booked'),
  (6, 9, TIMESTAMP(CURDATE() + INTERVAL 1 DAY, '13:30'), TIMESTAMP(CURDATE() + INTERVAL 1 DAY, '13:30') + INTERVAL 50 MINUTE, 'booked'),
  (5, 1, TIMESTAMP(CURDATE() + INTERVAL 1 DAY, '21:00'), TIMESTAMP(CURDATE() + INTERVAL 1 DAY, '21:00') + INTERVAL 35 MINUTE, 'booked'),
  (6, 7, TIMESTAMP(CURDATE() + INTERVAL 2 DAY, '16:00'), TIMESTAMP(CURDATE() + INTERVAL 2 DAY, '16:00') + INTERVAL 30 MINUTE, 'booked'),
  (2, 1, TIMESTAMP(CURDATE() + INTERVAL 2 DAY, '18:00'), TIMESTAMP(CURDATE() + INTERVAL 2 DAY, '18:00') + INTERVAL 35 MINUTE, 'booked'),
  (2, 1, TIMESTAMP(CURDATE() + INTERVAL 2 DAY, '19:30'), TIMESTAMP(CURDATE() + INTERVAL 2 DAY, '19:30') + INTERVAL 35 MINUTE, 'booked'),
  (8, 7, TIMESTAMP(CURDATE() + INTERVAL 3 DAY, '07:30'), TIMESTAMP(CURDATE() + INTERVAL 3 DAY, '07:30') + INTERVAL 30 MINUTE, 'booked'),
  (8, 9, TIMESTAMP(CURDATE() + INTERVAL 3 DAY, '07:30'), TIMESTAMP(CURDATE() + INTERVAL 3 DAY, '07:30') + INTERVAL 50 MINUTE, 'booked'),
  (3, 3, TIMESTAMP(CURDATE() + INTERVAL 3 DAY, '11:00'), TIMESTAMP(CURDATE() + INTERVAL 3 DAY, '11:00') + INTERVAL 35 MINUTE, 'booked');

-- One payment per booking, priced from the machine. Tumble keeps 20% as dev_revenue.
-- Completed bookings were paid just before the cycle, cancelled ones were refunded,
-- and every fourth upcoming booking is still waiting on payment.
INSERT INTO payment (booking_id, amount, dev_revenue, payment_status, paid_at)
SELECT
  b.booking_id,
  m.cost,
  ROUND(m.cost * 0.20, 2),
  CASE
    WHEN b.status = 'cancelled' THEN 'refunded'
    WHEN b.status = 'booked' AND b.booking_id % 4 = 0 THEN 'pending'
    ELSE 'paid'
  END,
  CASE
    WHEN b.status = 'booked' AND b.booking_id % 4 = 0 THEN NULL
    WHEN b.status = 'booked' THEN NOW() - INTERVAL 1 HOUR
    ELSE b.start_at - INTERVAL 5 MINUTE
  END
FROM booking b
JOIN machine m ON m.machine_id = b.machine_id
ORDER BY b.booking_id;

COMMIT;

-- Example queries for the backend
--
-- Available machines in a building:
-- SELECT * FROM machine WHERE building_id = ? AND status = 'available';
-- (A machine is "in use" while a booked reservation covers the current time.)
--
-- Does a requested slot overlap a booking or an unexpired hold?
-- SELECT 1 FROM booking
--  WHERE machine_id = ? AND status = 'booked' AND start_at < ? AND end_at > ?
-- UNION ALL
-- SELECT 1 FROM booking_hold
--  WHERE machine_id = ? AND expires_at > UTC_TIMESTAMP(6) AND start_at < ? AND end_at > ?
-- LIMIT 1;
--
-- Has the tenant hit their booking capacity?
-- SELECT t.booking_capacity,
--        (SELECT COUNT(*) FROM booking WHERE tenant_id = t.tenant_id
--          AND status = 'booked' AND end_at > UTC_TIMESTAMP(6))
--      + (SELECT COUNT(*) FROM booking_hold WHERE tenant_id = t.tenant_id
--          AND expires_at > UTC_TIMESTAMP(6)) AS active
-- FROM tenant t WHERE t.tenant_id = ?;
--
-- Revenue report per machine for a building:
-- SELECT m.machine_id, m.type, COUNT(p.payment_id) AS paid_cycles,
--        SUM(p.amount) AS revenue, SUM(p.dev_revenue) AS dev_revenue,
--        SUM(p.amount - p.dev_revenue) AS building_revenue
--   FROM machine m
--   LEFT JOIN booking b ON b.machine_id = m.machine_id
--   LEFT JOIN payment p ON p.booking_id = b.booking_id AND p.payment_status = 'paid'
--  WHERE m.building_id = ?
--  GROUP BY m.machine_id, m.type;
