-- Tumble: reset script
-- WARNING: deletes ALL tables and data in the tumble database.
-- Only run this on purpose (e.g. to start fresh locally), then run schema.sql again.

USE tumble;

-- Drop in reverse dependency order
DROP TABLE IF EXISTS payment;
DROP TABLE IF EXISTS booking;
DROP TABLE IF EXISTS machine;
DROP TABLE IF EXISTS `user`;
DROP TABLE IF EXISTS building;
