package api

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"donelog/internal/db"
	"donelog/internal/store"
)

// Regression: digestList used to run GetCategory against s.DB while its own
// result set was still open. With the single-connection pool
// (SetMaxOpenConns(1) in internal/db) the nested query waited forever for the
// one connection the open rows was pinning — the scheduler goroutine
// deadlocked, and every HTTP request then queued behind the same exhausted
// pool, so the whole server wedged ("Loading...", "Could not load tasks") any
// time a digest ran while a categorized task existed.
// The fix buffers all rows and closes them before doing the per-row category
// lookups; this test must complete (not trip the suite timeout) and the
// digest must include the category name.
func TestDigestWithCategorizedTask(t *testing.T) {
	path := filepath.Join(t.TempDir(), "digest-cat.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	uid := pairUser(t, st, "digestcat@example.com", "digest_cat", "tok-cat", "chat-cat")
	cat, err := st.CreateCategory(uid, "Training", "#4ade80")
	if err != nil {
		t.Fatal(err)
	}
	today := time.Now().In(store.Cairo).Format("2006-01-02")
	if _, _, err := st.CreateTask(store.CreateInput{UserID: uid, Title: "Jog", CategoryID: &cat.ID, Priority: "flag", DueAt: &today}); err != nil {
		t.Fatal(err)
	}
	fake := &chatTextSender{}
	if _, err := st.RunDigest(fake, time.Now()); err != nil {
		t.Fatal(err)
	}
	texts := fake.texts["chat-cat"]
	if len(texts) != 1 {
		t.Fatalf("digest texts: %+v", fake.texts)
	}
	if !strings.Contains(texts[0], "Training") {
		t.Fatalf("digest missing category name: %q", texts[0])
	}
}
