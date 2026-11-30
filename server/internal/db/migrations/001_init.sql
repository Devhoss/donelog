CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT OR IGNORE INTO meta(key, value) VALUES ('change_seq', 0);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#0A84FF',
  sort_order INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_op_id TEXT UNIQUE,
  title TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','abandoned','deferred','skipped')),
  notes TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'none' CHECK (priority IN ('none','flag')),
  due_at TEXT,
  due_time TEXT,
  completed_at TEXT,
  abandoned_at TEXT,
  abandoned_reason TEXT,
  deferred_until TEXT,
  recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none','daily','weekly','monthly','yearly')),
  recurrence_anchor TEXT,
  recurrence_end_date TEXT,
  series_stopped_at TEXT,
  instance_of_id INTEGER REFERENCES tasks(id),
  instance_date TEXT,
  remind_at TEXT,
  reminder_enabled INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_seq ON tasks(seq);
CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON tasks(status, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_instance_of ON tasks(instance_of_id);

CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  event TEXT NOT NULL CHECK (event IN ('created','completed','abandoned','deferred','reopened','skipped')),
  note TEXT NOT NULL DEFAULT '',
  seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_seq ON activity_log(seq);
CREATE INDEX IF NOT EXISTS idx_activity_task ON activity_log(task_id);

CREATE TABLE IF NOT EXISTS processed_ops (
  client_op_id TEXT PRIMARY KEY,
  processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  theme TEXT NOT NULL DEFAULT 'near-black',
  accent TEXT NOT NULL DEFAULT 'white',
  week_start TEXT NOT NULL DEFAULT 'saturday',
  default_category_id INTEGER REFERENCES categories(id),
  seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO settings(id, theme, accent, week_start, updated_at) VALUES (1, 'near-black', 'white', 'saturday', '');
