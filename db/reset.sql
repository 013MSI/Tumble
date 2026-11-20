-- Tumble: reset script
-- WARNING: deletes the Tumble tables and their data.
-- Run only when you intend to discard the data, then load schema.sql again.

USE tumble;

-- Drop in reverse dependency order.
DROP TABLE IF EXISTS payment;
DROP TABLE IF EXISTS booking;
DROP TABLE IF EXISTS machine;
DROP TABLE IF EXISTS tenant;
DROP TABLE IF EXISTS manager;
DROP TABLE IF EXISTS `user`; -- Legacy table from the previous schema.
DROP TABLE IF EXISTS building;
