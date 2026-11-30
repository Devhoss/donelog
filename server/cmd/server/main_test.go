package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"donelog/internal/api"
	"donelog/internal/db"
	"donelog/internal/store"
)

func resetCLIFixture(t *testing.T) (string, *store.Store, store.User) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "donelog.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sdb.Close() })
	st := &store.Store{DB: sdb}
	hash, err := api.HashPassword("old-password")
	if err != nil {
		t.Fatal(err)
	}
	user, err := st.CreateUser("alice@example.com", "alice", hash)
	if err != nil {
		t.Fatal(err)
	}
	return path, st, user
}

func secretReader(values ...string) func() (string, error) {
	index := 0
	return func() (string, error) {
		if index >= len(values) {
			return "", io.EOF
		}
		value := values[index]
		index++
		return value, nil
	}
}

func TestResetPasswordCommandResetsPasswordAndRevokesSessions(t *testing.T) {
	path, st, user := resetCLIFixture(t)
	t.Setenv("DONELOG_DB", path)
	if err := st.CreateSession("web-session", user.ID, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := st.CreateSessionWithKind("native-session", user.ID, time.Now().Add(time.Hour), store.SessionKindNative, "phone"); err != nil {
		t.Fatal(err)
	}
	if err := st.RequestPasswordReset(user.ID, strings.Repeat("a", 64)); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE user_settings SET tg_token=?,tg_chat=?,tg_connected=1 WHERE user_id=?`, "cli-bot-token", "77", user.ID); err != nil {
		t.Fatal(err)
	}

	messages := make(chan map[string]string, 1)
	tg := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload map[string]string
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
			http.Error(w, "bad payload", http.StatusBadRequest)
			return
		}
		messages <- payload
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"ok":true,"result":{"message_id":1}}`)
	}))
	defer tg.Close()
	t.Setenv("DONELOG_TELEGRAM_API_BASE", tg.URL)

	var stdout, stderr bytes.Buffer
	code := resetPasswordCommand([]string{"--identifier", "alice@example.com"}, secretReader("new-password", "new-password"), &stdout, &stderr)
	if code != 0 {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
	if stdout.String() != "Password reset for alice. All sessions were revoked.\n" {
		t.Fatalf("stdout=%q", stdout.String())
	}
	if stderr.String() != "New password: \nConfirm password: \n" {
		t.Fatalf("stderr=%q", stderr.String())
	}
	if strings.Contains(stdout.String(), "new-password") || strings.Contains(stderr.String(), "new-password") {
		t.Fatal("CLI output revealed the password")
	}

	_, storedHash, err := st.GetUserByIdentifier("alice")
	if err != nil {
		t.Fatal(err)
	}
	if !api.VerifyPassword("new-password", storedHash) || api.VerifyPassword("old-password", storedHash) {
		t.Fatal("password hash was not replaced")
	}
	var sessions int
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM sessions WHERE user_id=?`, user.ID).Scan(&sessions); err != nil {
		t.Fatal(err)
	}
	if sessions != 0 {
		t.Fatalf("sessions=%d want 0", sessions)
	}
	var unusedResets int
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM password_resets WHERE user_id=? AND used_at IS NULL`, user.ID).Scan(&unusedResets); err != nil {
		t.Fatal(err)
	}
	if unusedResets != 0 {
		t.Fatalf("unused reset codes=%d want 0", unusedResets)
	}

	select {
	case message := <-messages:
		if message["chat_id"] != "77" || !strings.Contains(message["text"], "password was changed") || !strings.Contains(message["text"], "all sessions were revoked") {
			t.Fatalf("unexpected Telegram notification: %+v", message)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("Telegram notification was not sent")
	}
}

func TestResetPasswordCommandRejectsMismatchedPasswords(t *testing.T) {
	path, st, _ := resetCLIFixture(t)
	t.Setenv("DONELOG_DB", path)
	_, before, err := st.GetUserByIdentifier("alice")
	if err != nil {
		t.Fatal(err)
	}
	var stdout, stderr bytes.Buffer
	code := resetPasswordCommand([]string{"--identifier", "alice"}, secretReader("new-password", "different-password"), &stdout, &stderr)
	if code != 1 || !strings.Contains(stderr.String(), "passwords do not match") {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
	_, after, err := st.GetUserByIdentifier("alice")
	if err != nil {
		t.Fatal(err)
	}
	if after != before {
		t.Fatal("password changed after mismatched confirmation")
	}
}

func TestResetPasswordCommandRejectsShortPassword(t *testing.T) {
	path, _, _ := resetCLIFixture(t)
	t.Setenv("DONELOG_DB", path)
	var stdout, stderr bytes.Buffer
	code := resetPasswordCommand([]string{"--identifier", "alice"}, secretReader("short", "short"), &stdout, &stderr)
	if code != 1 || !strings.Contains(stderr.String(), "at least 8") {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
}

func TestResetPasswordCommandReportsUnknownAccountBeforePrompting(t *testing.T) {
	path, _, _ := resetCLIFixture(t)
	t.Setenv("DONELOG_DB", path)
	calls := 0
	read := func() (string, error) {
		calls++
		return "new-password", nil
	}
	var stdout, stderr bytes.Buffer
	code := resetPasswordCommand([]string{"--identifier", "missing"}, read, &stdout, &stderr)
	if code != 1 || stderr.String() != "account not found\n" || calls != 0 {
		t.Fatalf("exit=%d calls=%d stdout=%q stderr=%q", code, calls, stdout.String(), stderr.String())
	}
}

func TestVersionCommandReportsBuildMetadata(t *testing.T) {
	oldVersion, oldCommit, oldDate := version, commit, buildDate
	t.Cleanup(func() { version, commit, buildDate = oldVersion, oldCommit, oldDate })
	version, commit, buildDate = "1.2.3", "abc123", "2026-11-26T00:00:00Z"
	var stdout bytes.Buffer

	if code := versionCommand(&stdout); code != 0 {
		t.Fatalf("exit=%d", code)
	}
	if got, want := stdout.String(), "donelog 1.2.3 abc123 2026-11-26T00:00:00Z\n"; got != want {
		t.Fatalf("stdout=%q want %q", got, want)
	}
}

func TestResetPasswordCommandRequiresIdentifier(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := resetPasswordCommand(nil, secretReader(), &stdout, &stderr)
	if code != 2 || !strings.Contains(stderr.String(), "usage: donelog reset-password --identifier") {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
}
