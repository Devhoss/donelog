package db

import (
	"database/sql"
	"testing"
)

func TestMigrateRollsBackMigrationWhenBookkeepingFails(t *testing.T) {
	sdb, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	sdb.SetMaxOpenConns(1)
	_, err = sdb.Exec(`
		CREATE TABLE schema_migrations(name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT '');
		CREATE TRIGGER reject_first_migration BEFORE INSERT ON schema_migrations
		WHEN NEW.name='001_init.sql'
		BEGIN SELECT RAISE(ABORT, 'bookkeeping rejected'); END;
	`)
	if err != nil {
		t.Fatal(err)
	}

	if err := migrate(sdb); err == nil {
		t.Fatal("migration succeeded despite rejected bookkeeping")
	}
	var tables int
	if err := sdb.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='meta'`).Scan(&tables); err != nil {
		t.Fatal(err)
	}
	if tables != 0 {
		t.Fatalf("migration tables=%d want 0 after bookkeeping failure", tables)
	}
	var applied int
	if err := sdb.QueryRow(`SELECT COUNT(*) FROM schema_migrations WHERE name='001_init.sql'`).Scan(&applied); err != nil {
		t.Fatal(err)
	}
	if applied != 0 {
		t.Fatalf("applied migrations=%d want 0", applied)
	}
}
