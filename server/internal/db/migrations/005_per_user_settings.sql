CREATE TABLE IF NOT EXISTS user_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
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
INSERT OR IGNORE INTO user_settings(user_id,theme,accent,digest_on,digest_time,remind_default,week_start,default_category_id,tg_bot,tg_chat,tg_connected,tg_token,seq,updated_at)
SELECT user_id, theme, accent, digest_on, digest_time, remind_default, week_start, default_category_id, tg_bot, tg_chat, tg_connected, tg_token, seq, updated_at
FROM settings WHERE user_id IS NOT NULL;
