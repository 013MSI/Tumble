-- Tumble: reset script
-- WARNING: deletes the Tumble tables and their data.
-- Run only when you intend to discard the data, then load schema.sql again.

USE tumble;

-- Drop in reverse dependency order.
DROP TABLE IF EXISTS manager_notification;
DROP TABLE IF EXISTS problem_report;
DROP TABLE IF EXISTS developer;
DROP TABLE IF EXISTS announcement;
DROP TABLE IF EXISTS maintenance_window;
DROP TABLE IF EXISTS waitlist_entry;
DROP TABLE IF EXISTS notification;
DROP TABLE IF EXISTS tenant_points_ledger;
DROP TABLE IF EXISTS booking_cancellation;
DROP TABLE IF EXISTS payment;
DROP TABLE IF EXISTS booking;
DROP TABLE IF EXISTS booking_hold;
DROP TABLE IF EXISTS machine;
DROP TABLE IF EXISTS tenant;
DROP TABLE IF EXISTS manager_building;
DROP TABLE IF EXISTS manager;
DROP TABLE IF EXISTS `user`;
DROP TABLE IF EXISTS building;
