package api

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"donelog/internal/db"
	"donelog/internal/store"
)

func listTaskIDs(t *testing.T, env *testEnv, cookie, view string) []int64 {
	t.Helper()
	url := "/api/tasks?view=" + view
	resp, err := env.do("GET", url, nil, cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("list tasks status %d", resp.StatusCode)
	}
	var out struct {
		Tasks []store.Task `json:"tasks"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	ids := make([]int64, 0, len(out.Tasks))
	for _, tk := range out.Tasks {
		ids = append(ids, tk.ID)
	}
	return ids
}

func TestPerUserTaskIsolation(t *testing.T) {
	env := setup(t)
	ckA := env.cookie
	ckB := signupAs(t, env, "ledgerb@example.com", "ledger_b", "password123")

	tr := env.create("Alice secret task", nil)
	if tr.Task.ID == 0 {
		t.Fatalf("create failed: %+v", tr)
	}
	if tr.Task.UserID == 0 {
		t.Fatalf("task missing user_id: %+v", tr.Task)
	}
	bIDs := listTaskIDs(t, env, ckB, "all")
	if len(bIDs) != 0 {
		t.Fatalf("user B list=all sees %v, want empty", bIDs)
	}
	bOpen := listTaskIDs(t, env, ckB, "open")
	if len(bOpen) != 0 {
		t.Fatalf("user B list=open sees %v, want empty", bOpen)
	}
	resp, err := env.do("GET", fmt.Sprintf("/api/tasks/%d", tr.Task.ID), nil, ckB)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("B get A task status %d, want 404", resp.StatusCode)
	}
	resp, err = env.do("PATCH", fmt.Sprintf("/api/tasks/%d", tr.Task.ID), map[string]any{"title": "hijacked"}, ckB)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("B patch A task status %d, want 404", resp.StatusCode)
	}
	resp, err = env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", tr.Task.ID), map[string]any{}, ckB)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("B complete A task status %d, want 404", resp.StatusCode)
	}
	resp, err = env.do("POST", fmt.Sprintf("/api/tasks/%d/stop-series", tr.Task.ID), map[string]any{}, ckB)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("B stop-series A task status %d, want 404", resp.StatusCode)
	}
	gotA := listTaskIDs(t, env, ckA, "all")
	if len(gotA) != 1 || gotA[0] != tr.Task.ID {
		t.Fatalf("user A list=all = %v, want [%d]", gotA, tr.Task.ID)
	}
	getResp, err := env.do("GET", fmt.Sprintf("/api/tasks/%d", tr.Task.ID), nil, ckA)
	if err != nil {
		t.Fatal(err)
	}
	got := decodeTask(t, getResp)
	if got.Task.Title != "Alice secret task" || got.Task.Status != "open" {
		t.Fatalf("A task mutated by B: %+v", got.Task)
	}
}

func TestPerUserReviewExportIsolation(t *testing.T) {
	env := setup(t)
	ckA := env.cookie
	ckB := signupAs(t, env, "reviewb@example.com", "review_b", "password123")

	tr := env.create("Review secret", nil)
	if tr.Task.ID == 0 {
		t.Fatalf("create failed: %+v", tr)
	}
	resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", tr.Task.ID), map[string]any{}, ckA)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("complete status %d", resp.StatusCode)
	}

	getReview := func(cookie string) store.ReviewResult {
		t.Helper()
		r, err := env.do("GET", "/api/review?range=all", nil, cookie)
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		var out store.ReviewResult
		if err := json.NewDecoder(r.Body).Decode(&out); err != nil {
			t.Fatalf("decode review: %v", err)
		}
		return out
	}
	revA := getReview(ckA)
	if revA.Done != 1 {
		t.Fatalf("A review done=%d, want 1", revA.Done)
	}
	revB := getReview(ckB)
	if revB.Done != 0 || revB.StillOpen != 0 {
		t.Fatalf("B review done=%d still_open=%d, want 0/0", revB.Done, revB.StillOpen)
	}

	r, err := env.do("GET", "/api/export.json", nil, ckB)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	var expB store.ExportResult
	if err := json.NewDecoder(r.Body).Decode(&expB); err != nil {
		t.Fatalf("decode export: %v", err)
	}
	if len(expB.Tasks) != 0 || len(expB.Activity) != 0 {
		t.Fatalf("B export tasks=%d activity=%d, want 0/0", len(expB.Tasks), len(expB.Activity))
	}

	r, err = env.do("GET", "/api/export.json", nil, ckA)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	var expA store.ExportResult
	if err := json.NewDecoder(r.Body).Decode(&expA); err != nil {
		t.Fatalf("decode export A: %v", err)
	}
	if len(expA.Tasks) != 1 {
		t.Fatalf("A export tasks=%d, want 1", len(expA.Tasks))
	}

	mdResp, err := env.do("GET", "/api/export/markdown", nil, ckB)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(mdResp.Body)
	mdResp.Body.Close()
	if strings.Contains(string(b), "Review secret") {
		t.Fatalf("B markdown export leaks A task:\n%s", string(b))
	}

	mdResp, err = env.do("GET", "/api/export/markdown", nil, ckA)
	if err != nil {
		t.Fatal(err)
	}
	b, _ = io.ReadAll(mdResp.Body)
	mdResp.Body.Close()
	if !strings.Contains(string(b), "Review secret") {
		t.Fatalf("A markdown export missing own task:\n%s", string(b))
	}
}

func TestPerUserChangesIsolation(t *testing.T) {
	env := setup(t)
	ckA := env.cookie
	ckB := signupAs(t, env, "changesb@example.com", "changes_b", "password123")

	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", env.server.URL+"/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(&http.Cookie{Name: "donelog_session", Value: ckB})
	resp, err := env.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("events status %d", resp.StatusCode)
	}
	time.Sleep(100 * time.Millisecond)

	tr := env.create("Changes secret task", nil)
	if tr.Task.ID == 0 {
		t.Fatalf("create failed: %+v", tr)
	}
	_ = bufio.NewReader(resp.Body)

	chResp, err := env.do("GET", "/changes?since=0", nil, ckB)
	if err != nil {
		t.Fatal(err)
	}
	defer chResp.Body.Close()
	var ch store.ChangesResult
	if err := json.NewDecoder(chResp.Body).Decode(&ch); err != nil {
		t.Fatalf("decode changes: %v", err)
	}
	for _, tk := range ch.Tasks {
		if tk.Title == "Changes secret task" {
			t.Fatalf("B /changes leaks A task: %+v", ch.Tasks)
		}
	}
	if len(ch.Activity) != 0 {
		t.Fatalf("B /changes activity = %d, want 0", len(ch.Activity))
	}

	chResp, err = env.do("GET", "/changes?since=0", nil, ckA)
	if err != nil {
		t.Fatal(err)
	}
	defer chResp.Body.Close()
	var chA store.ChangesResult
	if err := json.NewDecoder(chResp.Body).Decode(&chA); err != nil {
		t.Fatalf("decode changes A: %v", err)
	}
	found := false
	for _, tk := range chA.Tasks {
		if tk.ID == tr.Task.ID {
			found = true
		}
	}
	if !found {
		t.Fatalf("A /changes missing own task: %+v", chA.Tasks)
	}
}

func TestMigrationBackfillsLegacyTasksToUser1(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	raw, err := sql.Open("sqlite", path+"?_pragma=journal_mode(WAL)")
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	for _, name := range []string{"001_init.sql", "002_phase23.sql", "003_users.sql", "004_password_resets.sql", "005_per_user_settings.sql"} {
		content, err := os.ReadFile(filepath.Join("..", "db", "migrations", name))
		if err != nil {
			t.Fatalf("read migration %s: %v", name, err)
		}
		if _, err := raw.Exec(string(content)); err != nil {
			t.Fatalf("apply migration %s: %v", name, err)
		}
	}
	if _, err := raw.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT '')`); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"001_init.sql", "002_phase23.sql", "003_users.sql", "004_password_resets.sql", "005_per_user_settings.sql"} {
		if _, err := raw.Exec(`INSERT OR IGNORE INTO schema_migrations(name, applied_at) VALUES(?, datetime('now'))`, name); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := raw.Exec(`INSERT INTO users(id,email,username,password_hash,timezone,created_at) VALUES(1,'hoss@example.com','hoss','hash','Africa/Cairo','2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.Exec(`INSERT INTO categories(id,name,color,sort_order,seq,created_at,updated_at) VALUES(1,'Work','#0A84FF',1,0,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.Exec(`INSERT INTO tasks(title,category_id,status,seq,created_at,updated_at) VALUES('legacy task',1,'open',1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if err := raw.Close(); err != nil {
		t.Fatal(err)
	}

	sdb, err := db.Open(path)
	if err != nil {
		t.Fatalf("db.Open legacy: %v", err)
	}
	defer sdb.Close()

	var taskUser int64
	if err := sdb.QueryRow(`SELECT user_id FROM tasks WHERE title='legacy task'`).Scan(&taskUser); err != nil {
		t.Fatal(err)
	}
	if taskUser != 1 {
		t.Fatalf("legacy task user_id=%d, want 1", taskUser)
	}
	var catUser int64
	if err := sdb.QueryRow(`SELECT user_id FROM categories WHERE name='Work'`).Scan(&catUser); err != nil {
		t.Fatal(err)
	}
	if catUser != 1 {
		t.Fatalf("legacy category user_id=%d, want 1", catUser)
	}
	st := &store.Store{DB: sdb}
	tasks, err := st.ListTasks(1, "all")
	if err != nil {
		t.Fatal(err)
	}
	if len(tasks) != 1 || tasks[0].Title != "legacy task" {
		t.Fatalf("user 1 post-migration tasks: %+v", tasks)
	}
	cats, err := st.ListCategories(1)
	if err != nil {
		t.Fatal(err)
	}
	if len(cats) != 5 {
		t.Fatalf("user 1 categories after migration = %d, want 5 seeds", len(cats))
	}
}

func TestPerUserCategoryIsolation(t *testing.T) {
	env := setup(t)
	ckA := env.cookie
	ckB := signupAs(t, env, "catb@example.com", "cat_b", "password123")

	getCats := func(cookie string) []store.Category {
		t.Helper()
		r, err := env.do("GET", "/api/categories", nil, cookie)
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		var out struct {
			Categories []store.Category `json:"categories"`
		}
		if err := json.NewDecoder(r.Body).Decode(&out); err != nil {
			t.Fatalf("decode categories: %v", err)
		}
		return out.Categories
	}
	find := func(cats []store.Category, name string) *store.Category {
		for i := range cats {
			if cats[i].Name == name {
				return &cats[i]
			}
		}
		return nil
	}
	catsA := getCats(ckA)
	workA := find(catsA, "Work")
	if workA == nil {
		t.Fatalf("A seeds missing Work: %+v", catsA)
	}
	resp, err := env.do("POST", fmt.Sprintf("/api/categories/%d/archive", workA.ID), map[string]any{}, ckA)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("archive Work status %d", resp.StatusCode)
	}
	catsB := getCats(ckB)
	workB := find(catsB, "Work")
	if workB == nil {
		t.Fatalf("B seeds missing Work: %+v", catsB)
	}
	if workB.Archived {
		t.Fatalf("B Work archived by A's archive")
	}
	if workB.ID == workA.ID {
		t.Fatalf("users share category row id=%d", workB.ID)
	}

	r, err := env.do("POST", "/api/categories", map[string]string{"name": "SharedName", "color": "#112233"}, ckB)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if r.StatusCode != 201 {
		t.Fatalf("B create SharedName status %d, want 201", r.StatusCode)
	}
	r, err = env.do("POST", "/api/categories", map[string]string{"name": "SharedName", "color": "#445566"}, ckA)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if r.StatusCode != 201 {
		t.Fatalf("A create SharedName status %d, want 201 (per-user unique)", r.StatusCode)
	}
	r, err = env.do("POST", "/api/categories", map[string]string{"name": "SharedName", "color": "#778899"}, ckA)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if r.StatusCode != 400 {
		t.Fatalf("A duplicate own SharedName status %d, want 400", r.StatusCode)
	}

	r, err = env.do("POST", fmt.Sprintf("/api/categories/%d/archive", find(getCats(ckB), "SharedName").ID), map[string]any{}, ckA)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if r.StatusCode != 404 {
		t.Fatalf("A archive B category status %d, want 404", r.StatusCode)
	}
}

type chatTextSender struct {
	texts map[string][]string
}

func (f *chatTextSender) SendMessage(token, chatID, text string) error {
	if f.texts == nil {
		f.texts = map[string][]string{}
	}
	f.texts[chatID] = append(f.texts[chatID], text)
	return nil
}

func TestSchedulerDigestPerUserContentIsolation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "digestledger.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	idA := pairUser(t, st, "digesta@example.com", "digest_la", "tok-a", "chat-ledger-a")
	_ = pairUser(t, st, "digestb@example.com", "digest_lb", "tok-b", "chat-ledger-b")
	today := time.Now().In(store.Cairo).Format("2006-01-02")
	if _, _, err := st.CreateTask(store.CreateInput{UserID: idA, Title: "Digest secret A", DueAt: &today}); err != nil {
		t.Fatal(err)
	}
	oldSleep := store.Sleep
	store.Sleep = func(d time.Duration) {}
	defer func() { store.Sleep = oldSleep }()
	fake := &chatTextSender{}
	if _, err := st.RunDigest(fake, time.Now()); err != nil {
		t.Fatal(err)
	}
	aTexts := fake.texts["chat-ledger-a"]
	if len(aTexts) != 1 || !strings.Contains(aTexts[0], "Digest secret A") {
		t.Fatalf("A digest missing own task: %+v", fake.texts)
	}
	for _, txt := range fake.texts["chat-ledger-b"] {
		if strings.Contains(txt, "Digest secret A") {
			t.Fatalf("B digest leaks A task: %q", txt)
		}
	}
}
