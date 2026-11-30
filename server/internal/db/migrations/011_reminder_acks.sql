ALTER TABLE user_settings ADD COLUMN phone_reminders INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS reminder_acks (
  user_id INTEGER NOT NULL REFERENCES users(id),
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  remind_at TEXT NOT NULL,
  acked_at TEXT NOT NULL,
  PRIMARY KEY (user_id, task_id)
);
