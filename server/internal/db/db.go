package db

import (
	"database/sql"
	"embed"
	"fmt"
	"io/fs"
	"sort"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrations embed.FS

func Open(path string) (*sql.DB, error) {
	dsn := path + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"
	sdb, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	sdb.SetMaxOpenConns(1)
	if err := sdb.Ping(); err != nil {
		sdb.Close()
		return nil, err
	}
	if err := migrate(sdb); err != nil {
		sdb.Close()
		return nil, err
	}
	return sdb, nil
}

func migrate(sdb *sql.DB) error {
	if _, err := sdb.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT '')`); err != nil {
		return err
	}
	entries, err := fs.ReadDir(migrations, "migrations")
	if err != nil {
		return err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for _, name := range names {
		var n int
		if err := sdb.QueryRow(`SELECT COUNT(*) FROM schema_migrations WHERE name=?`, name).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			continue
		}
		content, err := migrations.ReadFile("migrations/" + name)
		if err != nil {
			return err
		}
		if _, err := sdb.Exec(string(content)); err != nil {
			return fmt.Errorf("migration %s: %w", name, err)
		}
		if _, err := sdb.Exec(`INSERT OR IGNORE INTO schema_migrations(name, applied_at) VALUES(?, datetime('now'))`, name); err != nil {
			return err
		}
	}
	return seedCategories(sdb)
}

func seedCategories(sdb *sql.DB) error {
	seed := []struct {
		name  string
		color string
		order int
	}{
		{"Work", "#0A84FF", 1},
		{"Money", "#30D158", 2},
		{"Personal", "#FF9F0A", 3},
		{"Admin", "#BF5AF2", 4},
		{"Health", "#FF375F", 5},
	}
	for _, c := range seed {
		if _, err := sdb.Exec(`INSERT OR IGNORE INTO categories(user_id,name,color,sort_order,seq,created_at,updated_at) SELECT (SELECT MIN(id) FROM users),?,?,?,?,datetime('now'),datetime('now') WHERE EXISTS(SELECT 1 FROM users)`, c.name, c.color, c.order, 0); err != nil {
			return err
		}
	}
	return nil
}
