-- Tumble: Building Laundry Application
-- CSC33600 Final Project, MySQL schema
-- Docker Compose loads this file when it initializes an empty MySQL volume.

CREATE DATABASE IF NOT EXISTS tumble;
USE tumble;

CREATE TABLE building (
  building_id   INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  address       VARCHAR(255) NOT NULL
);

CREATE TABLE tenant (
  tenant_id         INT AUTO_INCREMENT PRIMARY KEY,
  building_id       INT NOT NULL,
  name              VARCHAR(100) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  password_hash     VARCHAR(255) NOT NULL,
  booking_capacity  INT NOT NULL DEFAULT 2,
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
  CONSTRAINT uk_manager_email UNIQUE (email),
  CONSTRAINT fk_manager_building FOREIGN KEY (building_id)
    REFERENCES building(building_id) ON DELETE CASCADE
);

CREATE TABLE machine (
  machine_id    INT AUTO_INCREMENT PRIMARY KEY,
  building_id   INT NOT NULL,
  type          VARCHAR(16) NOT NULL,
  cost          DECIMAL(6,2) NOT NULL,
  duration_min  INT NOT NULL,
  status        VARCHAR(16) NOT NULL DEFAULT 'available',
  CONSTRAINT fk_machine_building FOREIGN KEY (building_id)
    REFERENCES building(building_id) ON DELETE CASCADE,
  CONSTRAINT chk_machine_cost CHECK (cost >= 0),
  CONSTRAINT chk_machine_duration CHECK (duration_min > 0),
  CONSTRAINT chk_machine_type CHECK (type IN ('washer', 'dryer')),
  CONSTRAINT chk_machine_status CHECK (status IN ('available', 'in_use', 'out_of_order'))
);

-- Store the reserved interval so changing a machine's duration preserves existing bookings.
CREATE TABLE booking (
  booking_id    INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id     INT NOT NULL,
  machine_id    INT NOT NULL,
  start_at      DATETIME NOT NULL,
  end_at        DATETIME NOT NULL,
  status        VARCHAR(16) NOT NULL DEFAULT 'booked',
  CONSTRAINT fk_booking_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT fk_booking_machine FOREIGN KEY (machine_id)
    REFERENCES machine(machine_id) ON DELETE CASCADE,
  CONSTRAINT chk_booking_interval CHECK (end_at > start_at),
  CONSTRAINT chk_booking_status CHECK (status IN ('booked', 'completed', 'cancelled')),
  INDEX idx_booking_machine_start (machine_id, start_at)
);

-- The unique booking_id allows at most one payment per booking.
-- Create each booking and its pending payment in the same transaction.
-- The building receives amount minus dev_revenue.
CREATE TABLE payment (
  payment_id      INT AUTO_INCREMENT PRIMARY KEY,
  booking_id      INT NOT NULL,
  amount          DECIMAL(6,2) NOT NULL,
  dev_revenue     DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  payment_status  VARCHAR(16) NOT NULL DEFAULT 'pending',
  paid_at         DATETIME NULL,
  CONSTRAINT uk_payment_booking UNIQUE (booking_id),
  CONSTRAINT fk_payment_booking FOREIGN KEY (booking_id)
    REFERENCES booking(booking_id) ON DELETE CASCADE,
  CONSTRAINT chk_payment_amount CHECK (amount >= 0),
  CONSTRAINT chk_payment_dev_revenue CHECK (dev_revenue >= 0 AND dev_revenue <= amount),
  CONSTRAINT chk_payment_status CHECK (payment_status IN ('pending', 'paid', 'refunded'))
);

-- Sample data for a fresh database.
-- Every sample tenant and manager logs in with the demo password: password123
SET @demo_hash = 'scrypt:32768:8:1$tPGdcyhUQDZjbDh0$7abf1a5b35d3d0e0f260a018d3c4d5bafd5f2dcb731fc0a552c7fd06e58d02cd247e55a4ce32a7d352adb7d0f7cbf9a8a0616379a4ac4860259e40857ddae130';

START TRANSACTION;

INSERT INTO building (building_id, name, address) VALUES
  (1, 'Harlem Heights',  '160 Convent Ave, New York, NY'),
  (2, 'Riverside Lofts', '500 Riverside Dr, New York, NY');

INSERT INTO tenant (tenant_id, building_id, name, email, password_hash, booking_capacity) VALUES
  (2, 1, 'James Chen', 'james@tumble.test', @demo_hash, 2),
  (3, 1, 'Aisha Khan', 'aisha@tumble.test', @demo_hash, 3),
  (5, 2, 'Nina Patel', 'nina@tumble.test',  @demo_hash, 2);

INSERT INTO manager (manager_id, building_id, name, email, password_hash) VALUES
  (1, 1, 'Maria Lopez', 'manager1@tumble.test', @demo_hash),
  (4, 2, 'Tom Rivera',  'manager2@tumble.test', @demo_hash);

INSERT INTO machine (machine_id, building_id, type, cost, duration_min, status) VALUES
  (1, 1, 'washer', 2.50, 35, 'available'),
  (2, 1, 'washer', 2.50, 35, 'available'),
  (3, 1, 'dryer',  2.00, 45, 'available'),
  (4, 1, 'dryer',  2.00, 45, 'out_of_order'),
  (5, 2, 'washer', 3.00, 30, 'available'),
  (6, 2, 'dryer',  2.25, 50, 'available');

INSERT INTO booking (booking_id, tenant_id, machine_id, start_at, end_at, status) VALUES
  (1, 2, 1, '2026-11-10 09:00:00', '2026-11-10 09:35:00', 'completed'),
  (2, 2, 3, '2026-11-10 09:40:00', '2026-11-10 10:25:00', 'completed'),
  (3, 3, 2, '2026-11-12 18:00:00', '2026-11-12 18:35:00', 'completed'),
  (4, 5, 5, '2026-11-13 08:00:00', '2026-11-13 08:30:00', 'completed'),
  (5, 3, 1, '2026-11-20 10:00:00', '2026-11-20 10:35:00', 'booked');

INSERT INTO payment (booking_id, amount, dev_revenue, payment_status, paid_at) VALUES
  (1, 2.50, 0.25, 'paid',    '2026-11-10 08:55:00'),
  (2, 2.00, 0.20, 'paid',    '2026-11-10 09:38:00'),
  (3, 2.50, 0.25, 'paid',    '2026-11-12 17:58:00'),
  (4, 3.00, 0.30, 'paid',    '2026-11-13 07:59:00'),
  (5, 2.50, 0.25, 'pending', NULL);

COMMIT;

-- Example queries for the backend
--
-- Available machines in a building:
-- SELECT * FROM machine WHERE building_id = ? AND status = 'available';
--
-- Does a requested slot overlap an existing booking? Zero means no conflict.
-- SELECT COUNT(*) FROM booking
--  WHERE machine_id = ? AND status = 'booked'
--    AND start_at < ? /* requested end */
--    AND end_at > ? /* requested start */;
--
-- Has the tenant hit their booking capacity?
-- SELECT t.booking_capacity, COUNT(b.booking_id) AS active
--   FROM tenant t LEFT JOIN booking b
--     ON b.tenant_id = t.tenant_id AND b.status = 'booked' AND b.end_at > CURRENT_TIMESTAMP
--  WHERE t.tenant_id = ? GROUP BY t.tenant_id, t.booking_capacity;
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
