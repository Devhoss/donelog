package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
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
	env := &testEnv{t: t, server: srv, client: srv.Client(), store: st, api: a}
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
	if s["time_format"] != "24h" {
		t.Fatalf("default time_format=%v want 24h", s["time_format"])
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
	if _, err := env.do("PUT", "/api/settings", map[string]any{"time_format": "12h"}, ""); err != nil {
		t.Fatal(err)
	}
	s3, _ := getSettings(t, env)
	if s3["time_format"] != "12h" {
		t.Fatalf("time_format round trip=%v want 12h", s3["time_format"])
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
	month := time.Now().In(time.UTC).Format("2006-01")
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

type telegramMessage struct {
	ChatID string `json:"chat_id"`
	Text   string `json:"text"`
}

func fakeTelegramCapture(t *testing.T) (string, func(), <-chan telegramMessage) {
	t.Helper()
	messages := make(chan telegramMessage, 16)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			_, _ = io.WriteString(w, `{"ok":true,"result":[]}`)
		case strings.HasSuffix(r.URL.Path, "/getMe"):
			_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"testbot"}}`)
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			var msg telegramMessage
			if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
				t.Errorf("decode Telegram message: %v", err)
				http.Error(w, "bad message", http.StatusBadRequest)
				return
			}
			messages <- msg
			_, _ = io.WriteString(w, `{"ok":true,"result":{"message_id":1}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	return srv.URL, srv.Close, messages
}

func nextTelegramMessage(t *testing.T, messages <-chan telegramMessage) telegramMessage {
	t.Helper()
	select {
	case msg := <-messages:
		return msg
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for Telegram message")
		return telegramMessage{}
	}
}

func waitForLog(t *testing.T, logs *bytes.Buffer, want string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !strings.Contains(logs.String(), want) {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for log %q; logs=%q", want, logs.String())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func connectTelegramCapture(t *testing.T, env *testEnv, base string, messages <-chan telegramMessage) {
	t.Helper()
	resp, err := env.do("POST", "/api/settings/telegram/connect", map[string]string{"token": "test-token-123-secret", "chat_id": "42"}, "")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("connect status %d body=%s", resp.StatusCode, body)
	}
	if msg := nextTelegramMessage(t, messages); msg.ChatID != "42" {
		t.Fatalf("connect chat_id=%q want 42", msg.ChatID)
	}
}

func resetCodeFromMessage(t *testing.T, msg telegramMessage) string {
	t.Helper()
	match := regexp.MustCompile(`[0-9a-f]{64}`).FindString(msg.Text)
	if match == "" {
		t.Fatalf("reset code missing from Telegram message %q", msg.Text)
	}
	raw, err := hex.DecodeString(match)
	if err != nil || len(raw) < 16 {
		t.Fatalf("reset code is not at least 128 random bits: %q", match)
	}
	return match
}

func requestPasswordReset(t *testing.T, env *testEnv, identifier, ip string) (int, string) {
	t.Helper()
	resp, err := env.doHeaders("POST", "/api/reset/request", map[string]string{"identifier": identifier}, "", map[string]string{"X-Forwarded-For": ip})
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	return resp.StatusCode, string(body)
}

func confirmPasswordReset(t *testing.T, env *testEnv, code, password, ip string) (int, string) {
	t.Helper()
	resp, err := env.doHeaders("POST", "/api/reset/confirm", map[string]string{"token": code, "password": password}, "", map[string]string{"X-Forwarded-For": ip})
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	return resp.StatusCode, string(body)
}

func requireNoTelegramMessage(t *testing.T, messages <-chan telegramMessage) {
	t.Helper()
	select {
	case msg := <-messages:
		t.Fatalf("unexpected Telegram message: %+v", msg)
	case <-time.After(150 * time.Millisecond):
	}
}

func passwordResetFailedAttempts(t *testing.T, env *testEnv, code string) int {
	t.Helper()
	var attempts int
	if err := env.store.DB.QueryRow(`SELECT failed_attempts FROM password_resets WHERE token_hash=?`, hashToken(code)).Scan(&attempts); err != nil {
		t.Fatal(err)
	}
	return attempts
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

func TestPasswordResetRequestResponsesAreGeneric(t *testing.T) {
	unpaired := setup(t)
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	paired := setupTG(t, base)
	connectTelegramCapture(t, paired, base, messages)

	cases := []struct {
		name string
		env  *testEnv
		id   string
	}{
		{name: "nonexistent", env: paired, id: "missing@example.com"},
		{name: "unpaired", env: unpaired, id: "test@example.com"},
		{name: "paired", env: paired, id: "test@example.com"},
	}
	var wantStatus int
	var wantBody string
	for _, tc := range cases {
		resp, err := tc.env.do("POST", "/api/reset/request", map[string]string{"identifier": tc.id}, "")
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if wantStatus == 0 {
			wantStatus = resp.StatusCode
			wantBody = string(body)
		}
		if resp.StatusCode != wantStatus || string(body) != wantBody {
			t.Fatalf("%s response status=%d body=%q, want status=%d body=%q", tc.name, resp.StatusCode, body, wantStatus, wantBody)
		}
		if resp.StatusCode != http.StatusOK || string(body) != "{\"ok\":true}\n" {
			t.Fatalf("%s response status=%d body=%q, want generic 200 response", tc.name, resp.StatusCode, body)
		}
	}
	if msg := nextTelegramMessage(t, messages); msg.ChatID != "42" {
		t.Fatalf("reset chat_id=%q want bound chat 42", msg.ChatID)
	}
}

func TestPasswordResetRequestRandomFailureIsGeneric(t *testing.T) {
	env := setup(t)
	previous := resetRandomRead
	resetRandomRead = func([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }
	defer func() { resetRandomRead = previous }()

	status, body := requestPasswordReset(t, env, "test@example.com", "203.0.113.10")
	if status != http.StatusOK || body != "{\"ok\":true}\n" {
		t.Fatalf("random failure response status=%d body=%q, want generic 200 response", status, body)
	}
}

func TestPasswordResetRequestStorageFailureIsGeneric(t *testing.T) {
	env := setup(t)
	if _, err := env.store.DB.Exec(`DROP TABLE password_resets`); err != nil {
		t.Fatal(err)
	}

	status, body := requestPasswordReset(t, env, "test@example.com", "203.0.113.11")
	if status != http.StatusOK || body != "{\"ok\":true}\n" {
		t.Fatalf("storage failure response status=%d body=%q, want generic 200 response", status, body)
	}
}

func TestPasswordResetRequestTimingIsEquivalentAcrossAccountStates(t *testing.T) {
	unpaired := setup(t)
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	paired := setupTG(t, base)
	connectTelegramCapture(t, paired, base, messages)

	cases := []struct {
		name string
		env  *testEnv
		id   string
	}{
		{name: "nonexistent", env: paired, id: "missing@example.com"},
		{name: "unpaired", env: unpaired, id: "test@example.com"},
		{name: "paired", env: paired, id: "test@example.com"},
	}
	var durations []time.Duration
	for _, tc := range cases {
		for range 2 {
			start := time.Now()
			resp, err := tc.env.do("POST", "/api/reset/request", map[string]string{"identifier": tc.id}, "")
			if err != nil {
				t.Fatal(err)
			}
			body, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			durations = append(durations, time.Since(start))
			if resp.StatusCode != 200 || string(body) != "{\"ok\":true}\n" {
				t.Fatalf("%s response status=%d body=%q", tc.name, resp.StatusCode, body)
			}
		}
	}
	for range 2 {
		nextTelegramMessage(t, messages)
	}
	minDuration, maxDuration := durations[0], durations[0]
	for _, duration := range durations[1:] {
		if duration < minDuration {
			minDuration = duration
		}
		if duration > maxDuration {
			maxDuration = duration
		}
	}
	if spread := maxDuration - minDuration; spread > 150*time.Millisecond {
		t.Fatalf("reset request timing spread=%s (min=%s max=%s)", spread, minDuration, maxDuration)
	}
}

func TestPasswordResetClientIPTrustsOnlyConfiguredProxies(t *testing.T) {
	t.Setenv("DONELOG_TRUSTED_PROXIES", "127.0.0.1,203.0.113.0/24")
	env := setup(t)
	cases := []struct {
		name      string
		remote    string
		forwarded string
		want      string
	}{
		{name: "trusted exact proxy", remote: "127.0.0.1:1234", forwarded: "203.0.113.9", want: "203.0.113.9"},
		{name: "trusted CIDR proxy", remote: "203.0.113.10:1234", forwarded: "198.51.100.9, 203.0.113.11", want: "198.51.100.9"},
		{name: "untrusted peer", remote: "192.0.2.1:1234", forwarded: "203.0.113.9", want: "192.0.2.1"},
		{name: "malformed forwarding chain", remote: "127.0.0.1:1234", forwarded: "not-an-ip", want: "127.0.0.1"},
		{name: "all trusted hops", remote: "127.0.0.1:1234", forwarded: "203.0.113.11,127.0.0.1", want: "203.0.113.11"},
		{name: "no forwarding header", remote: "127.0.0.1:1234", want: "127.0.0.1"},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodPost, "/api/reset/request", nil)
		req.RemoteAddr = tc.remote
		if tc.forwarded != "" {
			req.Header.Set("X-Forwarded-For", tc.forwarded)
		}
		if got := env.api.clientIP(req); got != tc.want {
			t.Errorf("%s: clientIP=%q want %q", tc.name, got, tc.want)
		}
	}
}

func TestPasswordResetRejectsInvalidTrustedProxyConfig(t *testing.T) {
	t.Setenv("DONELOG_TRUSTED_PROXIES", "not-an-ip")
	if _, err := New(&store.Store{}); err == nil {
		t.Fatal("invalid trusted proxy configuration was accepted")
	}
}

func TestPasswordResetRateLimiterWindowResets(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	limiter := newRateLimiter(2, 15*time.Minute, func() time.Time { return now })
	if !limiter.Allow("client") || !limiter.Allow("client") {
		t.Fatal("requests within the limit were rejected")
	}
	if limiter.Allow("client") {
		t.Fatal("request above the limit was accepted")
	}
	now = now.Add(15 * time.Minute)
	if !limiter.Allow("client") {
		t.Fatal("request remained blocked after the window elapsed")
	}
}

func TestPasswordResetRateLimiterServesExistingKeysAtCapacity(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	limiter := newRateLimiter(2, 15*time.Minute, func() time.Time { return now })
	for i := range maxRateLimiterEntries {
		if !limiter.Allow(fmt.Sprintf("client-%d", i)) {
			t.Fatalf("request for new client %d was rejected before capacity", i)
		}
	}
	if !limiter.Allow("client-0") {
		t.Fatal("existing client was rejected because the limiter was at capacity")
	}
	if limiter.Allow("client-0") {
		t.Fatal("existing client exceeded its own window limit at capacity")
	}
	if limiter.Allow("new-client") {
		t.Fatal("new client was admitted beyond the limiter capacity")
	}
}

func TestPasswordResetRequestThrottleUsesProxyAndIdentifier(t *testing.T) {
	t.Setenv("DONELOG_TRUSTED_PROXIES", "127.0.0.1")
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	env := setupTG(t, base)
	connectTelegramCapture(t, env, base, messages)
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	env.api.resetRequests.now = func() time.Time { return now }

	for i := range 4 {
		identifier := "test@example.com"
		if i%2 == 1 {
			identifier = "TEST@example.com"
		}
		status, body := requestPasswordReset(t, env, identifier, "203.0.113.10")
		if status != 200 || body != "{\"ok\":true}\n" {
			t.Fatalf("allowed request status=%d body=%q", status, body)
		}
		nextTelegramMessage(t, messages)
	}

	status, body := requestPasswordReset(t, env, "test@example.com", "203.0.113.12")
	if status != 200 || body != "{\"ok\":true}\n" {
		t.Fatalf("different IP status=%d body=%q", status, body)
	}
	nextTelegramMessage(t, messages)

	status, body = requestPasswordReset(t, env, "Test@Example.com", "203.0.113.11")
	if status != 200 || body != "{\"ok\":true}\n" {
		t.Fatalf("throttled request status=%d body=%q", status, body)
	}
	requireNoTelegramMessage(t, messages)

	hash, err := HashPassword("second-password")
	if err != nil {
		t.Fatal(err)
	}
	second, err := env.store.CreateUser("second@example.com", "second", hash)
	if err != nil {
		t.Fatal(err)
	}
	status, body = requestPasswordReset(t, env, "second@example.com", "203.0.113.11")
	if status != 200 || body != "{\"ok\":true}\n" {
		t.Fatalf("different identifier status=%d body=%q", status, body)
	}
	var count int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM password_resets WHERE user_id=?`, second.ID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("different identifier reset rows=%d want 1", count)
	}

	now = now.Add(16 * time.Minute)
	status, body = requestPasswordReset(t, env, "test@example.com", "203.0.113.11")
	if status != 200 || body != "{\"ok\":true}\n" {
		t.Fatalf("request after window status=%d body=%q", status, body)
	}
	nextTelegramMessage(t, messages)
}

func TestPasswordResetConfirmThrottlePerIP(t *testing.T) {
	t.Setenv("DONELOG_TRUSTED_PROXIES", "127.0.0.1")
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	env := setupTG(t, base)
	connectTelegramCapture(t, env, base, messages)
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	env.api.resetConfirmIP.limit = 2
	env.api.resetConfirmIP.now = func() time.Time { return now }
	env.api.resetConfirmCode.limit = 100
	requestPasswordReset(t, env, "test@example.com", "203.0.113.20")
	code := resetCodeFromMessage(t, nextTelegramMessage(t, messages))

	for range 2 {
		status, body := confirmPasswordReset(t, env, code, "short", "203.0.113.20")
		if status != 400 || body != "{\"error\":\"password too short\"}\n" {
			t.Fatalf("allowed confirmation status=%d body=%q", status, body)
		}
	}
	status, body := confirmPasswordReset(t, env, code, "short", "203.0.113.20")
	if status != 400 || body != "{\"error\":\"invalid or expired reset code\"}\n" {
		t.Fatalf("throttled confirmation status=%d body=%q", status, body)
	}
	if attempts := passwordResetFailedAttempts(t, env, code); attempts != 2 {
		t.Fatalf("failed attempts=%d want 2", attempts)
	}

	now = now.Add(16 * time.Minute)
	status, body = confirmPasswordReset(t, env, code, "short", "203.0.113.20")
	if status != 400 || body != "{\"error\":\"password too short\"}\n" {
		t.Fatalf("confirmation after window status=%d body=%q", status, body)
	}
	if attempts := passwordResetFailedAttempts(t, env, code); attempts != 3 {
		t.Fatalf("failed attempts after window=%d want 3", attempts)
	}
}

func TestPasswordResetConfirmThrottlePerCodeAcrossIPs(t *testing.T) {
	t.Setenv("DONELOG_TRUSTED_PROXIES", "127.0.0.1")
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	env := setupTG(t, base)
	connectTelegramCapture(t, env, base, messages)
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	env.api.resetConfirmIP.limit = 100
	env.api.resetConfirmCode.limit = 2
	env.api.resetConfirmCode.now = func() time.Time { return now }
	requestPasswordReset(t, env, "test@example.com", "203.0.113.30")
	code := resetCodeFromMessage(t, nextTelegramMessage(t, messages))

	for _, ip := range []string{"203.0.113.30", "203.0.113.31"} {
		status, body := confirmPasswordReset(t, env, code, "short", ip)
		if status != 400 || body != "{\"error\":\"password too short\"}\n" {
			t.Fatalf("allowed confirmation from %s status=%d body=%q", ip, status, body)
		}
	}
	status, body := confirmPasswordReset(t, env, code, "short", "203.0.113.32")
	if status != 400 || body != "{\"error\":\"invalid or expired reset code\"}\n" {
		t.Fatalf("code-throttled confirmation status=%d body=%q", status, body)
	}
	if attempts := passwordResetFailedAttempts(t, env, code); attempts != 2 {
		t.Fatalf("failed attempts=%d want 2", attempts)
	}

	now = now.Add(16 * time.Minute)
	status, body = confirmPasswordReset(t, env, code, "short", "203.0.113.33")
	if status != 400 || body != "{\"error\":\"password too short\"}\n" {
		t.Fatalf("confirmation after window status=%d body=%q", status, body)
	}
	if attempts := passwordResetFailedAttempts(t, env, code); attempts != 3 {
		t.Fatalf("failed attempts after window=%d want 3", attempts)
	}
}

func TestPasswordResetConfirmThrottlePerAccountAcrossCodesAndIPs(t *testing.T) {
	t.Setenv("DONELOG_TRUSTED_PROXIES", "127.0.0.1")
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	env := setupTG(t, base)
	connectTelegramCapture(t, env, base, messages)
	env.api.resetConfirmIP.limit = 100
	env.api.resetConfirmCode.limit = 100
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	env.api.resetConfirmUser.now = func() time.Time { return now }

	for i := range 2 {
		requestPasswordReset(t, env, "test@example.com", fmt.Sprintf("203.0.113.%d", 40+i))
		code := resetCodeFromMessage(t, nextTelegramMessage(t, messages))
		for j := range 5 {
			ip := fmt.Sprintf("203.0.113.%d", 50+i*5+j)
			status, body := confirmPasswordReset(t, env, code, "short", ip)
			if status != 400 || body != "{\"error\":\"password too short\"}\n" {
				t.Fatalf("allowed confirmation status=%d body=%q", status, body)
			}
		}
	}

	requestPasswordReset(t, env, "TEST@EXAMPLE.COM", "203.0.113.70")
	code := resetCodeFromMessage(t, nextTelegramMessage(t, messages))
	status, body := confirmPasswordReset(t, env, code, "short", "203.0.113.71")
	if status != 400 || body != "{\"error\":\"invalid or expired reset code\"}\n" {
		t.Fatalf("account-throttled confirmation status=%d body=%q", status, body)
	}
	if attempts := passwordResetFailedAttempts(t, env, code); attempts != 0 {
		t.Fatalf("throttled confirmation recorded %d attempts", attempts)
	}

	now = now.Add(16 * time.Minute)
	status, body = confirmPasswordReset(t, env, code, "short", "203.0.113.72")
	if status != 400 || body != "{\"error\":\"password too short\"}\n" {
		t.Fatalf("confirmation after account window status=%d body=%q", status, body)
	}
}

func TestPasswordResetRequestDoesNotWaitForTelegram(t *testing.T) {
	var block atomic.Bool
	started := make(chan struct{}, 1)
	release := make(chan struct{})
	var once sync.Once
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			_, _ = io.WriteString(w, `{"ok":true,"result":[]}`)
		case strings.HasSuffix(r.URL.Path, "/getMe"):
			_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"testbot"}}`)
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			if block.Load() {
				once.Do(func() { close(started) })
				<-release
			}
			_, _ = io.WriteString(w, `{"ok":true,"result":{"message_id":1}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	defer close(release)
	env := setupTG(t, srv.URL)
	resp, err := env.do("POST", "/api/settings/telegram/connect", map[string]string{"token": "test-token-123-secret", "chat_id": "42"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("connect status=%d", resp.StatusCode)
	}
	block.Store(true)
	env.client.Timeout = time.Second

	start := time.Now()
	req, err := env.do("POST", "/api/reset/request", map[string]string{"identifier": "test@example.com"}, "")
	if err != nil {
		t.Fatalf("reset request waited for Telegram: %v", err)
	}
	body, _ := io.ReadAll(req.Body)
	req.Body.Close()
	if elapsed := time.Since(start); elapsed > 800*time.Millisecond {
		t.Fatalf("reset request took %s with Telegram blocked", elapsed)
	}
	if req.StatusCode != 200 || string(body) != "{\"ok\":true}\n" {
		t.Fatalf("reset request status=%d body=%q", req.StatusCode, body)
	}
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("Telegram delivery was not attempted asynchronously")
	}
}

func TestPasswordResetConcurrentRequestsPreserveIssuanceOrder(t *testing.T) {
	messages := make(chan telegramMessage, 8)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			_, _ = io.WriteString(w, `{"ok":true,"result":[]}`)
		case strings.HasSuffix(r.URL.Path, "/getMe"):
			_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"testbot"}}`)
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			var msg telegramMessage
			if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
				http.Error(w, "bad message", http.StatusBadRequest)
				return
			}
			messages <- msg
			_, _ = io.WriteString(w, `{"ok":true,"result":{"message_id":1}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	env := setupTG(t, srv.URL)
	connectTelegramCapture(t, env, srv.URL, messages)

	firstEnqueue := make(chan struct{})
	secondEnqueue := make(chan struct{})
	releaseFirst := make(chan struct{})
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseFirst) }) }
	defer release()
	var calls atomic.Int32
	previous := resetTelegramEnqueue
	resetTelegramEnqueue = func(a *API, userID int64, operation, text string) {
		switch calls.Add(1) {
		case 1:
			close(firstEnqueue)
			<-releaseFirst
		case 2:
			close(secondEnqueue)
		}
		a.sendUserTelegram(userID, operation, text)
	}
	defer func() { resetTelegramEnqueue = previous }()

	request := func() <-chan error {
		done := make(chan error, 1)
		go func() {
			resp, err := env.do("POST", "/api/reset/request", map[string]string{"identifier": "test@example.com"}, "")
			if err != nil {
				done <- err
				return
			}
			body, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			if resp.StatusCode != http.StatusOK || string(body) != "{\"ok\":true}\n" {
				done <- fmt.Errorf("reset status=%d body=%s", resp.StatusCode, body)
				return
			}
			done <- nil
		}()
		return done
	}
	firstDone := request()
	select {
	case <-firstEnqueue:
	case <-time.After(time.Second):
		t.Fatal("first reset did not reach Telegram enqueue")
	}
	secondDone := request()
	select {
	case <-secondEnqueue:
		t.Fatal("second reset committed and enqueued before the first reset")
	case <-time.After(150 * time.Millisecond):
	}
	release()
	for _, done := range []<-chan error{firstDone, secondDone} {
		select {
		case err := <-done:
			if err != nil {
				t.Fatal(err)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("reset request did not finish")
		}
	}

	firstCode := resetCodeFromMessage(t, nextTelegramMessage(t, messages))
	secondCode := resetCodeFromMessage(t, nextTelegramMessage(t, messages))
	var firstID, secondID int64
	if err := env.store.DB.QueryRow(`SELECT id FROM password_resets WHERE token_hash=?`, hashToken(firstCode)).Scan(&firstID); err != nil {
		t.Fatal(err)
	}
	if err := env.store.DB.QueryRow(`SELECT id FROM password_resets WHERE token_hash=?`, hashToken(secondCode)).Scan(&secondID); err != nil {
		t.Fatal(err)
	}
	if firstID >= secondID {
		t.Fatalf("Telegram issuance order ids=%d,%d want ascending", firstID, secondID)
	}
	if _, err := env.store.PasswordResetUserID(hashToken(firstCode)); err == nil {
		t.Fatal("older reset code remained valid after the newer code was issued")
	}
	if _, err := env.store.PasswordResetUserID(hashToken(secondCode)); err != nil {
		t.Fatalf("newer reset code was invalid: %v", err)
	}
}

func TestPasswordResetTelegramDeliveryPreservesRequestOrder(t *testing.T) {
	messages := make(chan telegramMessage, 8)
	firstStarted := make(chan struct{})
	secondStarted := make(chan struct{})
	release := make(chan struct{})
	var releaseOnce sync.Once
	releaseFirst := func() { releaseOnce.Do(func() { close(release) }) }
	var firstDelivery atomic.Bool

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			_, _ = io.WriteString(w, `{"ok":true,"result":[]}`)
		case strings.HasSuffix(r.URL.Path, "/getMe"):
			_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"testbot"}}`)
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			var msg telegramMessage
			if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
				http.Error(w, "bad message", http.StatusBadRequest)
				return
			}
			messages <- msg
			if strings.Contains(msg.Text, "password reset code") {
				if firstDelivery.CompareAndSwap(false, true) {
					close(firstStarted)
					<-release
				} else {
					close(secondStarted)
				}
			}
			_, _ = io.WriteString(w, `{"ok":true,"result":{"message_id":1}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer func() {
		releaseFirst()
		srv.Close()
	}()
	env := setupTG(t, srv.URL)
	connectTelegramCapture(t, env, srv.URL, messages)

	if status, body := requestPasswordReset(t, env, "test@example.com", "203.0.113.20"); status != http.StatusOK {
		t.Fatalf("first reset status=%d body=%s", status, body)
	}
	select {
	case <-firstStarted:
	case <-time.After(time.Second):
		t.Fatal("first Telegram delivery did not start")
	}
	if status, body := requestPasswordReset(t, env, "test@example.com", "203.0.113.20"); status != http.StatusOK {
		t.Fatalf("second reset status=%d body=%s", status, body)
	}
	select {
	case <-secondStarted:
		t.Fatal("second Telegram delivery overtook the blocked first delivery")
	case <-time.After(150 * time.Millisecond):
	}

	releaseFirst()
	select {
	case <-secondStarted:
	case <-time.After(time.Second):
		t.Fatal("second Telegram delivery did not start after the first finished")
	}
	first := nextTelegramMessage(t, messages)
	second := nextTelegramMessage(t, messages)
	if first.Text == second.Text {
		t.Fatal("reset deliveries did not contain distinct issued codes")
	}
}

func TestPasswordResetTelegramFailureDoesNotLogSecrets(t *testing.T) {
	var logs bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(previous)

	messages := make(chan telegramMessage, 4)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			_, _ = io.WriteString(w, `{"ok":true,"result":[]}`)
		case strings.HasSuffix(r.URL.Path, "/getMe"):
			_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"testbot"}}`)
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			var msg telegramMessage
			if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
				http.Error(w, "bad message", http.StatusBadRequest)
				return
			}
			messages <- msg
			if strings.Contains(msg.Text, "reset code") {
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = io.WriteString(w, `{"ok":false,"description":"test-token-123-secret"}`)
				return
			}
			_, _ = io.WriteString(w, `{"ok":true,"result":{"message_id":1}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	env := setupTG(t, srv.URL)
	connectTelegramCapture(t, env, srv.URL, messages)

	resp, err := env.do("POST", "/api/reset/request", map[string]string{"identifier": "test@example.com"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	code := resetCodeFromMessage(t, nextTelegramMessage(t, messages))
	waitForLog(t, &logs, "reset delivery failed")
	if strings.Contains(logs.String(), code) || strings.Contains(logs.String(), "test-token-123-secret") {
		t.Fatalf("Telegram failure leaked a secret: %q", logs.String())
	}
	if !strings.Contains(logs.String(), "status=500") {
		t.Fatalf("sanitized failure status missing: %q", logs.String())
	}
}

func TestPasswordResetTelegramFlowHashesCodeAndRevokesSessions(t *testing.T) {
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	env := setupTG(t, base)
	connectTelegramCapture(t, env, base, messages)

	req, err := env.do("POST", "/api/reset/request", map[string]string{"identifier": "test@example.com"}, "")
	if err != nil {
		t.Fatal(err)
	}
	reqBody, _ := io.ReadAll(req.Body)
	req.Body.Close()
	if req.StatusCode != 200 || string(reqBody) != "{\"ok\":true}\n" {
		t.Fatalf("reset request status=%d body=%q", req.StatusCode, reqBody)
	}
	resetMsg := nextTelegramMessage(t, messages)
	code := resetCodeFromMessage(t, resetMsg)
	if resetMsg.ChatID != "42" {
		t.Fatalf("reset chat_id=%q want bound chat 42", resetMsg.ChatID)
	}

	var userID int64
	if err := env.store.DB.QueryRow(`SELECT id FROM users WHERE email=?`, "test@example.com").Scan(&userID); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte(code))
	wantHash := hex.EncodeToString(sum[:])
	var storedHash string
	if err := env.store.DB.QueryRow(`SELECT token_hash FROM password_resets WHERE user_id=? ORDER BY id DESC LIMIT 1`, userID).Scan(&storedHash); err != nil {
		t.Fatal(err)
	}
	if storedHash != wantHash {
		t.Fatalf("stored token hash=%q want SHA-256 %q", storedHash, wantHash)
	}

	bad, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": strings.Repeat("0", 64), "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	badBody, _ := io.ReadAll(bad.Body)
	bad.Body.Close()
	if bad.StatusCode != 400 || string(badBody) != "{\"error\":\"invalid or expired reset code\"}\n" {
		t.Fatalf("invalid code status=%d body=%q", bad.StatusCode, badBody)
	}

	good, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": code, "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	goodBody, _ := io.ReadAll(good.Body)
	good.Body.Close()
	if good.StatusCode != 200 {
		t.Fatalf("reset status=%d body=%s", good.StatusCode, goodBody)
	}

	oldSession, err := env.do("GET", "/api/me", nil, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	oldSession.Body.Close()
	if oldSession.StatusCode != 401 {
		t.Fatalf("old session status=%d, want 401", oldSession.StatusCode)
	}
	oldLogin, err := env.do("POST", "/api/login", map[string]string{"identifier": "test@example.com", "password": "test-password"}, "")
	if err != nil {
		t.Fatal(err)
	}
	oldLogin.Body.Close()
	if oldLogin.StatusCode != 401 {
		t.Fatalf("old password status=%d, want 401", oldLogin.StatusCode)
	}
	newLogin, err := env.do("POST", "/api/login", map[string]string{"identifier": "test@example.com", "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	newLogin.Body.Close()
	if newLogin.StatusCode != 200 {
		t.Fatalf("new password status=%d, want 200", newLogin.StatusCode)
	}

	reuse, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": code, "password": "another-pass-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	reuseBody, _ := io.ReadAll(reuse.Body)
	reuse.Body.Close()
	if reuse.StatusCode != 400 || string(reuseBody) != "{\"error\":\"invalid or expired reset code\"}\n" {
		t.Fatalf("reused code status=%d body=%q", reuse.StatusCode, reuseBody)
	}

	notice := nextTelegramMessage(t, messages)
	if notice.ChatID != "42" || !strings.Contains(notice.Text, "password was changed") || !strings.Contains(notice.Text, "all sessions were revoked") {
		t.Fatalf("unexpected reset notification: %+v", notice)
	}
}

func TestPasswordResetExpiredCodeUsesGenericError(t *testing.T) {
	env := setup(t)
	code := strings.Repeat("a", 64)
	if err := env.store.RequestPasswordReset(1, hashToken(code)); err != nil {
		t.Fatal(err)
	}
	if _, err := env.store.DB.Exec(`UPDATE password_resets SET expires_at=? WHERE token_hash=?`, "2000-01-01T00:00:00Z", hashToken(code)); err != nil {
		t.Fatal(err)
	}
	resp, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": code, "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 400 || string(body) != "{\"error\":\"invalid or expired reset code\"}\n" {
		t.Fatalf("expired code status=%d body=%q", resp.StatusCode, body)
	}
}

func TestPasswordResetNewRequestInvalidatesPreviousCode(t *testing.T) {
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	env := setupTG(t, base)
	connectTelegramCapture(t, env, base, messages)

	codes := make([]string, 0, 2)
	for range 2 {
		resp, err := env.do("POST", "/api/reset/request", map[string]string{"identifier": "test@example.com"}, "")
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != 200 || string(body) != "{\"ok\":true}\n" {
			t.Fatalf("reset request status=%d body=%q", resp.StatusCode, body)
		}
		codes = append(codes, resetCodeFromMessage(t, nextTelegramMessage(t, messages)))
	}

	old, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": codes[0], "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	oldBody, _ := io.ReadAll(old.Body)
	old.Body.Close()
	if old.StatusCode != 400 || string(oldBody) != "{\"error\":\"invalid or expired reset code\"}\n" {
		t.Fatalf("invalidated code status=%d body=%q", old.StatusCode, oldBody)
	}

	current, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": codes[1], "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	current.Body.Close()
	if current.StatusCode != 200 {
		t.Fatalf("current code status=%d, want 200", current.StatusCode)
	}
	nextTelegramMessage(t, messages)
}

func TestPasswordResetFiveFailedAttemptsInvalidateCode(t *testing.T) {
	base, closeFn, messages := fakeTelegramCapture(t)
	defer closeFn()
	env := setupTG(t, base)
	connectTelegramCapture(t, env, base, messages)

	req, err := env.do("POST", "/api/reset/request", map[string]string{"identifier": "test@example.com"}, "")
	if err != nil {
		t.Fatal(err)
	}
	req.Body.Close()
	code := resetCodeFromMessage(t, nextTelegramMessage(t, messages))

	for range 5 {
		resp, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": code, "password": "short"}, "")
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != 400 || string(body) != "{\"error\":\"password too short\"}\n" {
			t.Fatalf("short password status=%d body=%q", resp.StatusCode, body)
		}
	}

	blocked, err := env.do("POST", "/api/reset/confirm", map[string]string{"token": code, "password": "new-password-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	blockedBody, _ := io.ReadAll(blocked.Body)
	blocked.Body.Close()
	if blocked.StatusCode != 400 || string(blockedBody) != "{\"error\":\"invalid or expired reset code\"}\n" {
		t.Fatalf("attempt-capped code status=%d body=%q", blocked.StatusCode, blockedBody)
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
