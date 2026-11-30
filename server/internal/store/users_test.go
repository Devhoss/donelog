package store

import (
	"errors"
	"strings"
	"testing"
	"time"

	"donelog/internal/db"
)

func TestPasswordResetTokenHashComparison(t *testing.T) {
	if !passwordResetTokenEqual("same-hash", "same-hash") {
		t.Fatal("equal token hashes were rejected")
	}
	if passwordResetTokenEqual("same-hash", "different-hash") {
		t.Fatal("different token hashes were accepted")
	}
	if passwordResetTokenEqual("short", "longer") {
		t.Fatal("different-length token hashes were accepted")
	}
}

func TestConditionalSessionCreationRejectsStalePasswordHash(t *testing.T) {
	path := t.TempDir() + "/donelog.db"
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &Store{DB: sdb}
	user, err := st.CreateUser("alice@example.com", "alice", "old-hash")
	if err != nil {
		t.Fatal(err)
	}
	creator, ok := any(st).(interface {
		CreateSessionWithKindIfPasswordHashMatches(tokenHash string, userID int64, passwordHash string, expires time.Time, kind, deviceLabel string) (bool, error)
	})
	if !ok {
		t.Fatal("store cannot conditionally create a session from a verified password hash")
	}
	expires := time.Now().Add(time.Hour)
	created, err := creator.CreateSessionWithKindIfPasswordHashMatches("current-session", user.ID, "old-hash", expires, SessionKindNative, "phone")
	if err != nil || !created {
		t.Fatalf("current-hash session created=%v err=%v", created, err)
	}
	if err := st.ResetPassword(user.ID, "new-hash"); err != nil {
		t.Fatal(err)
	}
	created, err = creator.CreateSessionWithKindIfPasswordHashMatches("stale-session", user.ID, "old-hash", expires, SessionKindNative, "phone")
	if err != nil {
		t.Fatal(err)
	}
	if created {
		t.Fatal("stale verified password hash created a session after reset")
	}
	var sessions int
	if err := sdb.QueryRow(`SELECT COUNT(*) FROM sessions WHERE user_id=?`, user.ID).Scan(&sessions); err != nil {
		t.Fatal(err)
	}
	if sessions != 0 {
		t.Fatalf("sessions=%d want 0 after reset and stale login", sessions)
	}
	created, err = creator.CreateSessionWithKindIfPasswordHashMatches("new-session", user.ID, "new-hash", expires, SessionKindNative, "phone")
	if err != nil || !created {
		t.Fatalf("new-hash session created=%v err=%v", created, err)
	}
}

func TestPasswordResetMalformedExpiryFailsClosed(t *testing.T) {
	path := t.TempDir() + "/donelog.db"
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &Store{DB: sdb}
	user, err := st.CreateUser("alice@example.com", "alice", "old-hash")
	if err != nil {
		t.Fatal(err)
	}
	tokenHash := strings.Repeat("b", 64)
	if err := st.RequestPasswordReset(user.ID, tokenHash); err != nil {
		t.Fatal(err)
	}
	if _, err := sdb.Exec(`UPDATE password_resets SET expires_at='not-a-time' WHERE token_hash=?`, tokenHash); err != nil {
		t.Fatal(err)
	}
	if _, err := st.PasswordResetUserID(tokenHash); !errors.Is(err, ErrBadRequest) {
		t.Fatalf("lookup error=%v want invalid reset", err)
	}
	if err := st.RecordFailedPasswordReset(tokenHash); !errors.Is(err, ErrBadRequest) {
		t.Fatalf("failure recording error=%v want invalid reset", err)
	}
	if _, err := st.ConfirmPasswordReset(tokenHash, "new-hash"); !errors.Is(err, ErrBadRequest) {
		t.Fatalf("confirmation error=%v want invalid reset", err)
	}
}

func TestPasswordResetClaimRejectsCodeExpiredWhileWaitingForWriter(t *testing.T) {
	path := t.TempDir() + "/donelog.db"
	primaryDB, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer primaryDB.Close()
	primary := &Store{DB: primaryDB}
	user, err := primary.CreateUser("alice@example.com", "alice", "old-hash")
	if err != nil {
		t.Fatal(err)
	}
	tokenHash := strings.Repeat("c", 64)
	if err := primary.RequestPasswordReset(user.ID, tokenHash); err != nil {
		t.Fatal(err)
	}
	expires := time.Now().Add(750 * time.Millisecond)
	if _, err := primaryDB.Exec(`UPDATE password_resets SET expires_at=? WHERE token_hash=?`, expires.UTC().Format(time.RFC3339Nano), tokenHash); err != nil {
		t.Fatal(err)
	}

	secondaryDB, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer secondaryDB.Close()
	secondary := &Store{DB: secondaryDB}
	tx, err := primaryDB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE meta SET value=value WHERE key='change_seq'`); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := secondary.ConfirmPasswordReset(tokenHash, "new-hash")
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("confirmation did not wait for active writer: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	<-time.After(time.Until(expires) + 50*time.Millisecond)
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if !errors.Is(err, ErrBadRequest) {
			t.Fatalf("confirmation error=%v want invalid expired reset", err)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("confirmation did not finish after writer committed")
	}
	_, hash, err := primary.GetUserByIdentifier("alice")
	if err != nil {
		t.Fatal(err)
	}
	if hash != "old-hash" {
		t.Fatalf("password_hash=%q want old-hash", hash)
	}
}

func TestResetPasswordWaitsForConcurrentWriter(t *testing.T) {
	path := t.TempDir() + "/donelog.db"
	primaryDB, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer primaryDB.Close()
	primary := &Store{DB: primaryDB}
	user, err := primary.CreateUser("alice@example.com", "alice", "old-hash")
	if err != nil {
		t.Fatal(err)
	}
	if err := primary.CreateSession("active-session", user.ID, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := primary.RequestPasswordReset(user.ID, strings.Repeat("a", 64)); err != nil {
		t.Fatal(err)
	}

	secondaryDB, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer secondaryDB.Close()
	secondary := &Store{DB: secondaryDB}
	var journalMode string
	if err := secondaryDB.QueryRow(`PRAGMA journal_mode`).Scan(&journalMode); err != nil {
		t.Fatal(err)
	}
	if journalMode != "wal" {
		t.Fatalf("journal_mode=%q want wal", journalMode)
	}
	var busyTimeout int
	if err := secondaryDB.QueryRow(`PRAGMA busy_timeout`).Scan(&busyTimeout); err != nil {
		t.Fatal(err)
	}
	if busyTimeout != 5000 {
		t.Fatalf("busy_timeout=%d want 5000", busyTimeout)
	}

	tx, err := primaryDB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE users SET password_hash='locked' WHERE id=?`, user.ID); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		done <- secondary.ResetPassword(user.ID, "new-hash")
	}()
	select {
	case err := <-done:
		t.Fatalf("reset did not wait for the active writer: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("reset after writer committed: %v", err)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("reset did not finish within the busy timeout")
	}

	_, hash, err := primary.GetUserByIdentifier("alice")
	if err != nil {
		t.Fatal(err)
	}
	if hash != "new-hash" {
		t.Fatalf("password_hash=%q want new-hash", hash)
	}
	var sessions int
	if err := primaryDB.QueryRow(`SELECT COUNT(*) FROM sessions WHERE user_id=?`, user.ID).Scan(&sessions); err != nil {
		t.Fatal(err)
	}
	if sessions != 0 {
		t.Fatalf("sessions=%d want 0", sessions)
	}
	var unusedResets int
	if err := primaryDB.QueryRow(`SELECT COUNT(*) FROM password_resets WHERE user_id=? AND used_at IS NULL`, user.ID).Scan(&unusedResets); err != nil {
		t.Fatal(err)
	}
	if unusedResets != 0 {
		t.Fatalf("unused reset codes=%d want 0", unusedResets)
	}
}
