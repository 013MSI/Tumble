-- Display information for simulated cards only. Never store a full number or security code.
CREATE TABLE saved_card (
  card_id   INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL,
  brand     VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  last_four CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  nickname  VARCHAR(30) NOT NULL DEFAULT '',
  CONSTRAINT fk_saved_card_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  CONSTRAINT uk_saved_card UNIQUE (tenant_id, brand, last_four),
  CONSTRAINT chk_saved_card_brand CHECK (brand IN ('visa', 'mastercard', 'amex')),
  CONSTRAINT chk_saved_card_digits CHECK (last_four REGEXP '^[0-9]{4}$'),
  CONSTRAINT chk_saved_card_nickname CHECK (nickname NOT REGEXP '([0-9][^0-9]*){5}')
);
