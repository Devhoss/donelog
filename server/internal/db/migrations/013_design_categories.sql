-- Adopt the redesign's tag names and palette for the five seeded tags.
-- Each statement is guarded by the OLD name AND colour, so a tag the user
-- renamed or recoloured by hand is left untouched.
UPDATE categories SET name='Home',     color='#C25E4A', updated_at=datetime('now') WHERE name='Personal' AND color='#FF9F0A';
UPDATE categories SET name='Learning', color='#8E68A8', updated_at=datetime('now') WHERE name='Admin'    AND color='#BF5AF2';
UPDATE categories SET                 color='#5B7EA6', updated_at=datetime('now') WHERE name='Work'     AND color='#0A84FF';
UPDATE categories SET                 color='#C08A2D', updated_at=datetime('now') WHERE name='Money'    AND color='#30D158';
UPDATE categories SET                 color='#4E9E6F', updated_at=datetime('now') WHERE name='Health'   AND color='#FF375F';

-- Redesign order: Health, Money, Work, Home, Learning.
UPDATE categories SET sort_order=1, updated_at=datetime('now') WHERE name='Health'   AND color='#4E9E6F';
UPDATE categories SET sort_order=2, updated_at=datetime('now') WHERE name='Money'    AND color='#C08A2D';
UPDATE categories SET sort_order=3, updated_at=datetime('now') WHERE name='Work'     AND color='#5B7EA6';
UPDATE categories SET sort_order=4, updated_at=datetime('now') WHERE name='Home'     AND color='#C25E4A';
UPDATE categories SET sort_order=5, updated_at=datetime('now') WHERE name='Learning' AND color='#8E68A8';
