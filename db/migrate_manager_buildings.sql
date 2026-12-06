CREATE TABLE IF NOT EXISTS manager_building (
    manager_id INT NOT NULL,
    building_id INT NOT NULL,
    PRIMARY KEY (manager_id, building_id),
    FOREIGN KEY (manager_id)
        REFERENCES manager(manager_id) ON DELETE CASCADE,
    FOREIGN KEY (building_id)
        REFERENCES building(building_id) ON DELETE CASCADE
);

INSERT IGNORE INTO manager_building (manager_id, building_id)
SELECT manager_id, building_id FROM manager;
