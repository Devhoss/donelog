package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"donelog/internal/db"
	"donelog/internal/store"
)

func setupTG(t *testing.T, tgBase string) *testEnv {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sdb.Close() })
	st := &store.Store{DB: sdb}
	a, err := New(st)
	if err != nil {
		t.Fatal(err)
	}
	if tgBase != "" {
		a.TG = &store.TelegramClient{HTTP: http.DefaultClient, BaseURL: tgBase}
	}
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	env := &testEnv{t: t, server: srv, client: srv.Client(), store: st}
	resp, err := env.do("POST", "/api/signup", map[string]string{"email": "test@example.com", "username": "testuser", "password": "test-password"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("signup status %d", resp.StatusCode)
	}
	for _, c := range resp.Cookies() {
		if c.Name == "donelog_session" {
			env.cookie = c.Value
		}
	}
	if env.cookie == "" {
		t.Fatal("no session cookie")
	}
	return env
}

func getSettings(t *testing.T, env *testEnv) (map[string]any, string) {
	t.Helper()
	resp, err := env.do("GET", "/api/settings", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body := readAll(t, resp)
	var out struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatalf("decode settings: %v body=%s", err, string(body))
	}
	return out.Settings, string(body)
}

func readAll(t *testing.T, resp *http.Response) []byte {
	t.Helper()
	defer func() {}()
	var buf strings.Builder
	_ = buf
	// reuse io read
	return mustReadBody(t, resp)
}

func mustReadBody(t *testing.T, resp *http.Response) []byte {
	t.Helper()
	b := make([]byte, 0, 4096)
	tmp := make([]byte, 1024)
	for {
		n, err := resp.Body.Read(tmp)
		if n > 0 {
			b = append(b, tmp[:n]...)
		}
		if err != nil {
			break
		}
	}
	_ = b
	return b
}

func TestSettingsRoundTripAndInvalidEnum(t *testing.T) {
	env := setup(t)
	s, _ := getSettings(t, env)
	if s["theme"] != "near-black" {
		t.Fatalf("default theme=%v want near-black", s["theme"])
	}
	if s["accent"] != "white" {
		t.Fatalf("default accent=%v want white", s["accent"])
	}
	if s["digest_time"] != "08:30" {
		t.Fatalf("default digest_time=%v want 08:30", s["digest_time"])
	}
	if s["digest_on"] != true {
		t.Fatalf("default digest_on=%v want true", s["digest_on"])
	}
	if s["remind_default"] != true {
		t.Fatalf("default remind_default=%v want true", s["remind_default"])
	}
	if s["week_start"] != float64(6) {
		t.Fatalf("default week_start=%v want 6", s["week_start"])
	}
	resp, err := env.do("PUT", "/api/settings", map[string]any{"theme": "charcoal", "accent": "green", "week_start": 0}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("put settings status %d", resp.StatusCode)
	}
	s2, _ := getSettings(t, env)
	if s2["theme"] != "charcoal" || s2["accent"] != "green" {
		t.Fatalf("round trip failed %+v", s2)
	}
	if s2["week_start"] != float64(0) {
		t.Fatalf("week_start round trip=%v want 0", s2["week_start"])
	}
	badTheme, err := env.do("PUT", "/api/settings", map[string]any{"theme": "invalid-theme"}, "")
	if err != nil {
		t.Fatal(err)
	}
	badTheme.Body.Close()
	if badTheme.StatusCode != 400 {
		t.Fatalf("invalid theme status %d want 400", badTheme.StatusCode)
	}
	badAccent, err := env.do("PUT", "/api/settings", map[string]any{"accent": "chartreuse"}, "")
	if err != nil {
		t.Fatal(err)
	}
	badAccent.Body.Close()
	if badAccent.StatusCode != 400 {
		t.Fatalf("invalid accent status %d want 400", badAccent.StatusCode)
	}
}

func TestCategoryArchiveKeepsHistorical(t *testing.T) {
	env := setup(t)
	resp, err := env.do("POST", "/api/categories", map[string]string{"name": "ArchiveTest", "color": "#112233"}, "")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("create category status %d", resp.StatusCode)
	}
	var created struct {
		Category store.Category `json:"category"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}
	catID := created.Category.ID
	// hex + unique validation
	badColor, err := env.do("POST", "/api/categories", map[string]string{"name": "BadColor", "color": "red"}, "")
	if err != nil {
		t.Fatal(err)
	}
	badColor.Body.Close()
	if badColor.StatusCode != 400 {
		t.Fatalf("bad color status %d want 400", badColor.StatusCode)
	}
	dup, err := env.do("POST", "/api/categories", map[string]string{"name": "ArchiveTest", "color": "#445566"}, "")
	if err != nil {
		t.Fatal(err)
	}
	dup.Body.Close()
	if dup.StatusCode != 400 {
		t.Fatalf("duplicate name status %d want 400", dup.StatusCode)
	}
	tr := env.create("Historical task", map[string]any{"category_id": catID, "notes": "keep me"})
	if tr.Task.ID == 0 {
		t.Fatalf("create task failed %+v", tr)
	}
	archResp, err := env.do("POST", fmt.Sprintf("/api/categories/%d/archive", catID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	archResp.Body.Close()
	if archResp.StatusCode != 200 {
		t.Fatalf("archive status %d", archResp.StatusCode)
	}
	listResp, err := env.do("GET", "/api/categories", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer listResp.Body.Close()
	var listOut struct {
		Categories []store.Category `json:"categories"`
	}
	if err := json.NewDecoder(listResp.Body).Decode(&listOut); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, c := range listOut.Categories {
		if c.ID == catID {
			found = true
			if !c.Archived {
				t.Fatalf("category not archived in list %+v", c)
			}
		}
	}
	if !found {
		t.Fatal("archived category missing from list")
	}
	name, color, err := env.store.CategoryNameColor(1, &catID)
	if err != nil {
		t.Fatal(err)
	}
	if name != "ArchiveTest" || color != "#112233" {
		t.Fatalf("historical resolve got %q %q", name, color)
	}
	getResp, err := env.do("GET", fmt.Sprintf("/api/tasks/%d", tr.Task.ID), nil, "")
	if err != nil {
		t.Fatal(err)
	}
	got := decodeTask(t, getResp)
	if got.Task.CategoryID == nil || *got.Task.CategoryID != catID {
		t.Fatalf("task category changed after archive %+v", got.Task)
	}
}

func TestReviewCountsMatchSQL(t *testing.T) {
	env := setup(t)
	a1 := env.create("Done one", map[string]any{})
	a2 := env.create("Done two", map[string]any{})
	a3 := env.create("Abandon one", map[string]any{})
	a4 := env.create("Open one", map[string]any{})
	_ = a4
	complete := func(id int64) {
		resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", id), map[string]any{}, "")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 200 {
			t.Fatalf("complete %d status %d", id, resp.StatusCode)
		}
	}
	complete(a1.Task.ID)
	complete(a2.Task.ID)
	respA, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/abandon", a3.Task.ID), map[string]any{"reason": "no longer needed"}, "")
	if err != nil {
		t.Fatal(err)
	}
	respA.Body.Close()
	if respA.StatusCode != 200 {
		t.Fatalf("abandon status %d", respA.StatusCode)
	}
	resp, err := env.do("GET", "/api/review?range=all", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var rev struct {
		Range     string `json:"range"`
		Done      int    `json:"done"`
		Abandoned int    `json:"abandoned"`
		Skipped   int    `json:"skipped"`
		StillOpen int    `json:"still_open"`
		Overdue   int    `json:"overdue"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rev); err != nil {
		t.Fatal(err)
	}
	var wantDone, wantAband, wantOpen int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE status='done'`).Scan(&wantDone); err != nil {
		t.Fatal(err)
	}
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE status='abandoned'`).Scan(&wantAband); err != nil {
		t.Fatal(err)
	}
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE status IN ('open','deferred')`).Scan(&wantOpen); err != nil {
		t.Fatal(err)
	}
	if rev.Done != wantDone || rev.Abandoned != wantAband || rev.StillOpen != wantOpen {
		t.Fatalf("review %+v want done=%d abandoned=%d open=%d", rev, wantDone, wantAband, wantOpen)
	}
}

func TestMarkdownExportNotesAndReasons(t *testing.T) {
	env := setup(t)
	notesTask := env.create("Notes task", map[string]any{"notes": "remember-the-note-token xyz"})
	resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", notesTask.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	abandTask := env.create("Abandon me", map[string]any{})
	resp2, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/abandon", abandTask.Task.ID), map[string]any{"reason": "abandon-reason-token abc"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	month := time.Now().In(store.Cairo).Format("2006-01")
	resp3, err := env.do("GET", "/api/export/markdown?month="+month, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer resp3.Body.Close()
	if resp3.StatusCode != 200 {
		t.Fatalf("markdown status %d", resp3.StatusCode)
	}
	if ct := resp3.Header.Get("Content-Type"); !strings.Contains(ct, "text/markdown") {
		t.Fatalf("content type %q want text/markdown", ct)
	}
	var sb strings.Builder
	buf := make([]byte, 4096)
	for {
		n, err := resp3.Body.Read(buf)
		sb.Write(buf[:n])
		if err != nil {
			break
		}
	}
	body := sb.String()
	if !strings.Contains(body, "# DoneLog —") {
		t.Fatalf("missing title in %q", body[:min(200, len(body))])
	}
	if !strings.Contains(body, "## Done") || !strings.Contains(body, "## Abandoned") {
		t.Fatalf("missing sections in %q", body[:min(500, len(body))])
	}
	if !strings.Contains(body, "remember-the-note-token xyz") {
		t.Fatalf("notes missing in markdown:\n%s", body)
	}
	if !strings.Contains(body, "abandon-reason-token abc") {
		t.Fatalf("reason missing in markdown:\n%s", body)
	}
	if !strings.Contains(body, "## Still open at export") || !strings.Contains(body, "## Skipped occurrences") {
		t.Fatalf("missing open/skipped sections:\n%s", body)
	}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func fakeTelegram(getMeStatus int) (base string, closeFn func()) {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/getUpdates") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"result":[{"message":{"chat":{"id":9172946342},"text":"/start"}}]}`))
			return
		}
		if strings.Contains(r.URL.Path, "/getMe") {
			if getMeStatus != 200 {
				w.WriteHeader(getMeStatus)
				_, _ = w.Write([]byte(`{"ok":false,"description":"unauthorized"}`))
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"result":{"username":"testbot"}}`))
			return
		}
		if strings.Contains(r.URL.Path, "/sendMessage") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":1}}`))
			return
		}
		w.WriteHeader(404)
	})
	srv := httptest.NewServer(mux)
	return srv.URL, srv.Close
}

func TestTelegramConnectSuccess(t *testing.T) {
	base, closeFn := fakeTelegram(200)
	defer closeFn()
	env := setupTG(t, base)
	token := "test-token-123-secret"
	resp, err := env.do("POST", "/api/settings/telegram/connect", map[string]string{"token": token, "chat_id": "42"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("connect status %d", resp.StatusCode)
	}
	s, raw := getSettings(t, env)
	if s["tg_bot"] != "@testbot" {
		t.Fatalf("tg_bot=%v want @testbot", s["tg_bot"])
	}
	if s["tg_chat"] != "42" {
		t.Fatalf("tg_chat=%v want 42", s["tg_chat"])
	}
	if s["tg_connected"] != true {
		t.Fatalf("tg_connected=%v want true", s["tg_connected"])
	}
	if strings.Contains(raw, token) {
		t.Fatalf("GET settings leaked token: %s", raw)
	}
	st, err := env.store.GetSettings(1)
	if err != nil {
		t.Fatal(err)
	}
	if st.TgToken == nil || *st.TgToken != token {
		t.Fatalf("token not stored internally")
	}
}

func TestPasswordResetFlow(t *testing.T) {
	env := setup(t)
	// signup a user
	resp, err := env.do("POST", "/api/signup", map[string]string{"email": "reset@example.com", "username": "resetter", "password": "old-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	rresp, err := env.do("POST", "/api/reset/request", map[string]string{"identifier": "reset@example.com"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var rr struct {
		ResetToken string `json:"reset_token"`
	}
	if err := json.NewDecoder(rresp.Body).Decode(&rr); err != nil {
		t.Fatal(err)
	}
	rresp.Body.Close()
	if rr.ResetToken == "" {
		t.Fatal("expected reset_token in response")
	}
	// wrong token is rejected
	bad, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": "deadbeef", "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	bad.Body.Close()
	if bad.StatusCode != 400 {
		t.Fatalf("bad token status %d, want 400", bad.StatusCode)
	}
	// correct token resets; old password stops working, new one works
	good, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": rr.ResetToken, "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	good.Body.Close()
	if good.StatusCode != 200 {
		t.Fatalf("reset status %d", good.StatusCode)
	}
	oldLogin, err := env.do("POST", "/api/login", map[string]string{"identifier": "reset@example.com", "password": "old-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	oldLogin.Body.Close()
	if oldLogin.StatusCode != 401 {
		t.Fatalf("old password status %d, want 401", oldLogin.StatusCode)
	}
	newLogin, err := env.do("POST", "/api/login", map[string]string{"identifier": "reset@example.com", "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	newLogin.Body.Close()
	if newLogin.StatusCode != 200 {
		t.Fatalf("new password status %d, want 200", newLogin.StatusCode)
	}
	// token is single-use
	reuse, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": rr.ResetToken, "password": "another-pass-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	reuse.Body.Close()
	if reuse.StatusCode != 400 {
		t.Fatalf("reused token status %d, want 400", reuse.StatusCode)
	}
}

func TestTelegramConnectAutoDetectsChat(t *testing.T) {
	base, closeFn := fakeTelegram(200)
	defer closeFn()
	env := setupTG(t, base)
	resp, err := env.do("POST", "/api/settings/telegram/connect", map[string]string{"token": "test-token-123-secret"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("auto-detect connect status %d", resp.StatusCode)
	}
	s, _ := getSettings(t, env)
	if s["tg_chat"] != "9172946342" {
		t.Fatalf("auto-detected tg_chat=%v want 9172946342", s["tg_chat"])
	}
}

func TestTelegramFailureStoresNothing(t *testing.T) {
	base, closeFn := fakeTelegram(401)
	defer closeFn()
	env := setupTG(t, base)
	token := "bad-token-xyz"
	resp, err := env.do("POST", "/api/settings/telegram/connect", map[string]string{"token": token, "chat_id": "99"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var buf strings.Builder
	b := make([]byte, 1024)
	for {
		n, err := resp.Body.Read(b)
		buf.Write(b[:n])
		if err != nil {
			break
		}
	}
	resp.Body.Close()
	if resp.StatusCode != 502 {
		t.Fatalf("failure status %d want 502 body=%s", resp.StatusCode, buf.String())
	}
	if strings.Contains(buf.String(), token) {
		t.Fatalf("error response leaked token: %s", buf.String())
	}
	s, _ := getSettings(t, env)
	if s["tg_connected"] != false {
		t.Fatalf("after failure tg_connected=%v want false", s["tg_connected"])
	}
	st, err := env.store.GetSettings(1)
	if err != nil {
		t.Fatal(err)
	}
	if st.TgToken != nil && *st.TgToken == token {
		t.Fatalf("failed pairing stored token")
	}
}

type fakeSender struct {
	count int
	texts []string
}

func (f *fakeSender) SendMessage(token, chatID, text string) error {
	f.count++
	f.texts = append(f.texts, text)
	return nil
}

func connectForScheduler(t *testing.T, st *store.Store) int64 {
	t.Helper()
	u, err := st.CreateUser("sched@example.com", "scheduser", "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE user_settings SET tg_token='tok',tg_chat='123',tg_connected=1 WHERE user_id=?`, u.ID); err != nil {
		t.Fatal(err)
	}
	return u.ID
}

func TestSchedulerReminderExactlyOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sched.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	schedID := connectForScheduler(t, st)
	oldSleep := store.Sleep
	store.Sleep = func(d time.Duration) {}
	defer func() { store.Sleep = oldSleep }()
	tr, _, err := st.CreateTask(store.CreateInput{UserID: schedID, Title: "Due reminder"})
	if err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-1 * time.Hour).UTC().Format(time.RFC3339)
	en := true
	if _, err := st.UpdateTask(tr.ID, store.UpdateInput{UserID: schedID, RemindAt: &past, ReminderEnabled: &en}); err != nil {
		t.Fatal(err)
	}
	fake := &fakeSender{}
	now := time.Now()
	if _, err := st.RunDueReminders(fake, now); err != nil {
		t.Fatal(err)
	}
	if fake.count != 1 {
		t.Fatalf("first tick sends=%d want 1", fake.count)
	}
	if _, err := st.RunDueReminders(fake, now); err != nil {
		t.Fatal(err)
	}
	if fake.count != 1 {
		t.Fatalf("second tick total=%d want 1 (exactly once)", fake.count)
	}
}

func TestDigestNotSentWhenOff(t *testing.T) {
	path := filepath.Join(t.TempDir(), "digest.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	connectForScheduler(t, st)
	var schedID int64
	if err := st.DB.QueryRow(`SELECT id FROM users WHERE username='scheduser'`).Scan(&schedID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE user_settings SET digest_on=0,digest_time='00:00' WHERE user_id=?`, schedID); err != nil {
		t.Fatal(err)
	}
	oldSleep := store.Sleep
	store.Sleep = func(d time.Duration) {}
	defer func() { store.Sleep = oldSleep }()
	fake := &fakeSender{}
	now := time.Now()
	sent, err := st.RunDigest(fake, now)
	if err != nil {
		t.Fatal(err)
	}
	if sent {
		t.Fatalf("digest sent despite digest_on=false")
	}
	if fake.count != 0 {
		t.Fatalf("fake calls=%d want 0", fake.count)
	}
}

func TestStopResumeSeries(t *testing.T) {
	env := setup(t)
	due := "2026-11-07"
	tr := env.create("Recurring rent", map[string]any{"due_at": due, "recurrence": "monthly"})
	if tr.Task.ID == 0 {
		t.Fatalf("create failed %+v", tr)
	}
	before := countTasks(t, env)
	stopResp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/stop-series", tr.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	stopped := decodeTask(t, stopResp)
	if stopped.Task.SeriesStoppedAt == nil {
		t.Fatalf("stop did not set series_stopped_at %+v", stopped.Task)
	}
	compResp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", tr.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	compResp.Body.Close()
	if compResp.StatusCode != 200 {
		t.Fatalf("complete status %d", compResp.StatusCode)
	}
	afterComplete := countTasks(t, env)
	if afterComplete != before {
		t.Fatalf("stop-series spawned: before=%d after=%d", before, afterComplete)
	}
	resumeResp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/resume-series", tr.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	resumed := decodeTask(t, resumeResp)
	if resumed.Task.SeriesStoppedAt != nil {
		t.Fatalf("resume did not clear stopped %+v", resumed.Task)
	}
	reopenResp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/reopen", tr.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	reopenResp.Body.Close()
	comp2Resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", tr.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	comp2Resp.Body.Close()
	afterResumeComplete := countTasks(t, env)
	if afterResumeComplete != before+1 {
		t.Fatalf("resume should re-enable spawning: before=%d after=%d want %d", before, afterResumeComplete, before+1)
	}
}

func countTasks(t *testing.T, env *testEnv) int {
	t.Helper()
	resp, err := env.do("GET", "/api/tasks?view=all", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out struct {
		Tasks []store.Task `json:"tasks"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return len(out.Tasks)
}
