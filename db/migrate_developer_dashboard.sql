-- Developer accounts and sign-up dates for the developer dashboard.
-- Existing buildings and accounts keep a NULL created_at: their real sign-up date is unknown.
CREATE TABLE IF NOT EXISTS developer (
  developer_id      INT AUTO_INCREMENT PRIMARY KEY,
  name              VARCHAR(100) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  password_hash     VARCHAR(255) NOT NULL,
  created_at        DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  CONSTRAINT uk_developer_email UNIQUE (email)
);
-- Add each column as NULL first so old rows stay NULL, then default new rows to now.
ALTER TABLE building ADD COLUMN created_at DATETIME NULL;
ALTER TABLE building MODIFY COLUMN created_at DATETIME NULL DEFAULT (UTC_TIMESTAMP());
ALTER TABLE tenant ADD COLUMN created_at DATETIME NULL;
ALTER TABLE tenant MODIFY COLUMN created_at DATETIME NULL DEFAULT (UTC_TIMESTAMP());
ALTER TABLE manager ADD COLUMN created_at DATETIME NULL;
ALTER TABLE manager MODIFY COLUMN created_at DATETIME NULL DEFAULT (UTC_TIMESTAMP());
