-- Residents report a broken machine, and each of the building's managers gets a bell alert.
CREATE TABLE IF NOT EXISTS problem_report (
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

CREATE TABLE IF NOT EXISTS manager_notification (
  manager_id  INT NOT NULL,
  report_id   INT NOT NULL,
  read_at     DATETIME(6) NULL,
  PRIMARY KEY (manager_id, report_id),
  CONSTRAINT fk_manager_notification_manager
    FOREIGN KEY (manager_id) REFERENCES manager(manager_id) ON DELETE CASCADE,
  CONSTRAINT fk_manager_notification_report
    FOREIGN KEY (report_id) REFERENCES problem_report(report_id) ON DELETE CASCADE
);
