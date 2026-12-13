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
