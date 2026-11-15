-- =========================================================
-- Tumble: Building Laundry Application
-- CSC33600 Final Project, MySQL schema

-- Load it:   mysql -h 127.0.0.1 -P 3306 -u <user> -p < db/schema.sql

CREATE DATABASE IF NOT EXISTS tumble;
USE tumble;

-- Drop in reverse dependency order so the script can be re-run
DROP TABLE IF EXISTS payment;
DROP TABLE IF EXISTS booking;
DROP TABLE IF EXISTS machine;
DROP TABLE IF EXISTS `user`;
DROP TABLE IF EXISTS building;

-- ---------------------------------------------------------
-- BUILDING
-- ---------------------------------------------------------
CREATE TABLE building (
  building_id   INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  address       VARCHAR(255) NOT NULL
);

-- ---------------------------------------------------------
-- USER: residents and property managers
-- BUILDING 1 ── 0..* USER
-- (`user` is backticked because USER is a MySQL keyword)
-- ---------------------------------------------------------
CREATE TABLE `user` (
  user_id           INT AUTO_INCREMENT PRIMARY KEY,
  building_id       INT NOT NULL,
  name              VARCHAR(100) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  password_hash     VARCHAR(255) NOT NULL,          -- store a hash, never the raw password
  role              ENUM('resident', 'manager') NOT NULL DEFAULT 'resident',
  booking_capacity  INT NOT NULL DEFAULT 2,         -- max active bookings at once
  CONSTRAINT uk_user_email UNIQUE (email),
  CONSTRAINT fk_user_building FOREIGN KEY (building_id)
    REFERENCES building(building_id) ON DELETE CASCADE,
  CONSTRAINT chk_user_capacity CHECK (booking_capacity >= 0)
);

-- ---------------------------------------------------------
-- MACHINE: washers and dryers, price + cycle length set by manager
-- BUILDING 1 ── 0..* MACHINE
-- ---------------------------------------------------------
CREATE TABLE machine (
  machine_id    INT AUTO_INCREMENT PRIMARY KEY,
  building_id   INT NOT NULL,
  type          ENUM('washer', 'dryer') NOT NULL,
  cost          DECIMAL(6,2) NOT NULL,              -- price per cycle
  duration_min  INT NOT NULL,                       -- cycle length in minutes
  status        ENUM('available', 'in_use', 'out_of_order') NOT NULL DEFAULT 'available',
  CONSTRAINT fk_machine_building FOREIGN KEY (building_id)
    REFERENCES building(building_id) ON DELETE CASCADE,
  CONSTRAINT chk_machine_cost CHECK (cost >= 0),
  CONSTRAINT chk_machine_duration CHECK (duration_min > 0)
);

-- ---------------------------------------------------------
-- BOOKING: a user reserving a machine for a laundry slot
-- USER 1 ── 0..* BOOKING,  MACHINE 1 ── 0..* BOOKING
-- `time`     = when the booking was made (filled in automatically)
-- start_time = when the laundry cycle starts (the reserved slot)
-- The slot ends at start_time + machine.duration_min
-- ---------------------------------------------------------
CREATE TABLE booking (
  booking_id    INT AUTO_INCREMENT PRIMARY KEY,
  user_id       INT NOT NULL,
  machine_id    INT NOT NULL,
  `time`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  start_time    DATETIME NOT NULL,
  status        ENUM('booked', 'completed', 'cancelled') NOT NULL DEFAULT 'booked',
  CONSTRAINT fk_booking_user FOREIGN KEY (user_id)
    REFERENCES `user`(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_booking_machine FOREIGN KEY (machine_id)
    REFERENCES machine(machine_id) ON DELETE CASCADE,
  INDEX idx_booking_machine_start (machine_id, start_time)
);

-- ---------------------------------------------------------
-- PAYMENT: exactly one payment per booking
-- BOOKING 1 ── 1 PAYMENT  (booking_id is FK + UNIQUE)
-- dev_revenue = our (the app's) cut of the amount;
--               the building gets amount - dev_revenue
-- ---------------------------------------------------------
CREATE TABLE payment (
  payment_id      INT AUTO_INCREMENT PRIMARY KEY,
  booking_id      INT NOT NULL,
  amount          DECIMAL(6,2) NOT NULL,
  dev_revenue     DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  payment_status  ENUM('pending', 'paid', 'refunded') NOT NULL DEFAULT 'pending',
  paid_at         DATETIME NULL,
  CONSTRAINT uk_payment_booking UNIQUE (booking_id),
  CONSTRAINT fk_payment_booking FOREIGN KEY (booking_id)
    REFERENCES booking(booking_id) ON DELETE CASCADE,
  CONSTRAINT chk_payment_amount CHECK (amount >= 0),
  CONSTRAINT chk_payment_dev_revenue CHECK (dev_revenue >= 0 AND dev_revenue <= amount)
);

-- =========================================================
-- Sample data so the team has something to build against
-- (password_hash values are placeholders, not real hashes)
-- =========================================================
INSERT INTO building (name, address) VALUES
  ('Harlem Heights',  '160 Convent Ave, New York, NY'),
  ('Riverside Lofts', '500 Riverside Dr, New York, NY');

INSERT INTO `user` (building_id, name, email, password_hash, role, booking_capacity) VALUES
  (1, 'Maria Lopez', 'manager1@tumble.test', 'placeholder_hash', 'manager',  0),
  (1, 'James Chen',  'james@tumble.test',    'placeholder_hash', 'resident', 2),
  (1, 'Aisha Khan',  'aisha@tumble.test',    'placeholder_hash', 'resident', 3),
  (2, 'Tom Rivera',  'manager2@tumble.test', 'placeholder_hash', 'manager',  0),
  (2, 'Nina Patel',  'nina@tumble.test',     'placeholder_hash', 'resident', 2);

INSERT INTO machine (building_id, type, cost, duration_min, status) VALUES
  (1, 'washer', 2.50, 35, 'available'),
  (1, 'washer', 2.50, 35, 'available'),
  (1, 'dryer',  2.00, 45, 'available'),
  (1, 'dryer',  2.00, 45, 'out_of_order'),
  (2, 'washer', 3.00, 30, 'available'),
  (2, 'dryer',  2.25, 50, 'available');

INSERT INTO booking (user_id, machine_id, `time`, start_time, status) VALUES
  (2, 1, '2026-11-09 21:15:00', '2026-11-10 09:00:00', 'completed'),
  (2, 3, '2026-11-09 21:16:00', '2026-11-10 09:40:00', 'completed'),
  (3, 2, '2026-11-12 12:30:00', '2026-11-12 18:00:00', 'completed'),
  (5, 5, '2026-11-12 22:05:00', '2026-11-13 08:00:00', 'completed'),
  (3, 1, '2026-11-14 19:45:00', '2026-11-20 10:00:00', 'booked');

INSERT INTO payment (booking_id, amount, dev_revenue, payment_status, paid_at) VALUES
  (1, 2.50, 0.25, 'paid',    '2026-11-10 08:55:00'),
  (2, 2.00, 0.20, 'paid',    '2026-11-10 09:38:00'),
  (3, 2.50, 0.25, 'paid',    '2026-11-12 17:58:00'),
  (4, 3.00, 0.30, 'paid',    '2026-11-13 07:59:00'),
  (5, 2.50, 0.25, 'pending', NULL);

-- =========================================================
-- Example queries the backend will need (for reference)
-- =========================================================

-- Available machines in a building:
-- SELECT * FROM machine WHERE building_id = ? AND status = 'available';

-- Is a slot free? Overlap check using each machine's duration (0 = free)
-- SELECT COUNT(*) FROM booking b JOIN machine m ON m.machine_id = b.machine_id
--  WHERE b.machine_id = ? AND b.status = 'booked'
--    AND b.start_time < ? /*new_start*/ + INTERVAL m.duration_min MINUTE
--    AND ? /*new_start*/ < b.start_time + INTERVAL m.duration_min MINUTE;

-- Has the resident hit their booking capacity?
-- SELECT u.booking_capacity, COUNT(b.booking_id) AS active
--   FROM `user` u LEFT JOIN booking b
--     ON b.user_id = u.user_id AND b.status = 'booked'
--  WHERE u.user_id = ? GROUP BY u.user_id, u.booking_capacity;

-- Revenue report per machine for a building (manager view):
-- SELECT m.machine_id, m.type, COUNT(p.payment_id) AS paid_cycles,
--        SUM(p.amount) AS revenue, SUM(p.dev_revenue) AS dev_revenue
--   FROM machine m
--   LEFT JOIN booking b ON b.machine_id = m.machine_id
--   LEFT JOIN payment p ON p.booking_id = b.booking_id AND p.payment_status = 'paid'
--  WHERE m.building_id = ?
--  GROUP BY m.machine_id, m.type;
