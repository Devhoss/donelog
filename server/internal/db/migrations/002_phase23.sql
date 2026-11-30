ALTER TABLE categories ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_categories_archived ON categories(archived);

CREATE TABLE IF NOT EXISTS sent_reminders (
  dedupe_key TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings_new (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  theme TEXT NOT NULL DEFAULT 'near-black',
  accent TEXT NOT NULL DEFAULT 'white',
  digest_on INTEGER NOT NULL DEFAULT 1,
  digest_time TEXT NOT NULL DEFAULT '08:30',
  remind_default INTEGER NOT NULL DEFAULT 1,
  week_start INTEGER NOT NULL DEFAULT 6,
  default_category_id INTEGER REFERENCES categories(id),
  tg_bot TEXT NOT NULL DEFAULT '',
  tg_chat TEXT NOT NULL DEFAULT '',
  tg_connected INTEGER NOT NULL DEFAULT 0,
  tg_token TEXT,
  seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT ''
);
INSERT INTO settings_new(id, theme, accent, week_start, default_category_id, seq, updated_at)
SELECT id, theme, accent,
  CASE week_start WHEN 'saturday' THEN 6 WHEN 'sunday' THEN 0 WHEN 'monday' THEN 1 ELSE CAST(week_start AS INTEGER) END,
  default_category_id, seq, updated_at
FROM settings;
DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;
