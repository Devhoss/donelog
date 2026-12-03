-- Per-user clock: '24h' (default) or '12h' with AM/PM.
-- Additive: existing rows keep 24-hour times.
ALTER TABLE user_settings ADD COLUMN time_format TEXT NOT NULL DEFAULT '24h';
