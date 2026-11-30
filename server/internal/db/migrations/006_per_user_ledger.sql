ALTER TABLE tasks ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE tasks SET user_id=1 WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);

PRAGMA foreign_keys=OFF;
CREATE TABLE categories_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#0A84FF',
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, name)
);
INSERT INTO categories_new(id,user_id,name,color,sort_order,archived,seq,created_at,updated_at)
SELECT id, 1, name, color, sort_order, archived, seq, created_at, updated_at FROM categories;
DROP TABLE categories;
ALTER TABLE categories_new RENAME TO categories;
PRAGMA foreign_keys=ON;
CREATE INDEX IF NOT EXISTS idx_categories_user ON categories(user_id);
CREATE INDEX IF NOT EXISTS idx_categories_archived ON categories(archived);
