-- Per-user task row style (design: Wash | Ring).
-- Additive: existing rows keep the design default, 'wash'.
ALTER TABLE user_settings ADD COLUMN row_style TEXT NOT NULL DEFAULT 'wash';
