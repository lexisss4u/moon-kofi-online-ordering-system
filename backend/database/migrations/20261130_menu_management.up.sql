ALTER TABLE categories
    ADD COLUMN sort_order INT NOT NULL DEFAULT 0;
ALTER TABLE menu_items
    ADD COLUMN addons_configured TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE category_size_temperatures (
    category_id INT NOT NULL,
    size_name VARCHAR(50) NOT NULL,
    temperature VARCHAR(20) NOT NULL,
    PRIMARY KEY (category_id, size_name, temperature),
    CONSTRAINT fk_category_size_temperatures_category
        FOREIGN KEY (category_id) REFERENCES categories(category_id)
        ON DELETE CASCADE
);

-- Seed the current customer ordering rules, preserving the existing menu behavior.
INSERT INTO category_size_temperatures (category_id, size_name, temperature)
SELECT c.category_id, rules.size_name, rules.temperature
FROM categories c
JOIN (
    SELECT 'Coffee' AS category_name, 'Crescent' AS size_name, 'hot' AS temperature UNION ALL
    SELECT 'Coffee', 'Half Moon', 'hot' UNION ALL
    SELECT 'Coffee', 'Half Moon', 'iced' UNION ALL
    SELECT 'Coffee', 'Full Moon', 'iced' UNION ALL
    SELECT 'Non-Coffee', 'Crescent', 'hot' UNION ALL
    SELECT 'Non-Coffee', 'Half Moon', 'hot' UNION ALL
    SELECT 'Non-Coffee', 'Half Moon', 'iced' UNION ALL
    SELECT 'Non-Coffee', 'Full Moon', 'iced' UNION ALL
    SELECT 'Frappe', 'Full Moon', 'iced' UNION ALL
    SELECT 'Sparkling', 'Full Moon', 'iced'
) rules ON rules.category_name = c.category_name;

UPDATE categories SET sort_order = category_id;
