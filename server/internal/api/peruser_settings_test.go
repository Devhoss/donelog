package api

import (
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"donelog/internal/db"
	"donelog/internal/store"
)

func signupAs(t *testing.T, env *testEnv, email, username, password string) string {
	t.Helper()
	resp, err := env.do("POST", "/api/signup", map[string]string{"email": email, "username": username, "password": password}, "no-cookie")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("signup %s status %d", username, resp.StatusCode)
	}
	ck := cookieOf(resp)
	if ck == "" {
		t.Fatal("no session cookie for " + username)
	}
	return ck
}

func getSettingsAs(t *testing.T, env *testEnv, cookie string) map[string]any {
	t.Helper()
	resp, err := env.do("GET", "/api/settings", nil, cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body := mustReadBody(t, resp)
	var out struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatalf("decode settings: %v body=%s", err, string(body))
	}
	return out.Settings
}

func TestPerUserSettingsIsolation(t *testing.T) {
	env := setup(t)
	ck1 := env.cookie
	ck2 := signupAs(t, env, "second@example.com", "seconduser", "password123")

	resp, err := env.do("PUT", "/api/settings", map[string]any{"theme": "charcoal", "accent": "green"}, ck1)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("user1 put settings status %d", resp.StatusCode)
	}
	s2b := getSettingsAs(t, env, ck2)
	if s2b["theme"] != "near-black" || s2b["accent"] != "white" {
		t.Fatalf("user2 should get defaults, got %+v", s2b)
	}
	if s2b["digest_time"] != "08:30" || s2b["digest_on"] != true || s2b["remind_default"] != true || s2b["week_start"] != float64(6) {
		t.Fatalf("user2 defaults wrong: %+v", s2b)
	}
	resp2, err := env.do("PUT", "/api/settings", map[string]any{"theme": "paper", "accent": "pink"}, ck2)
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != 200 {
		t.Fatalf("user2 put settings status %d", resp2.StatusCode)
	}
	s1 := getSettingsAs(t, env, ck1)
	if s1["theme"] != "charcoal" || s1["accent"] != "green" {
		t.Fatalf("user1 settings clobbered by user2 write: %+v", s1)
	}
	s2c := getSettingsAs(t, env, ck2)
	if s2c["theme"] != "paper" || s2c["accent"] != "pink" {
		t.Fatalf("user2 settings round trip failed: %+v", s2c)
	}
	st1, err := env.store.GetSettings(1)
	if err != nil {
		t.Fatal(err)
	}
	st2, err := env.store.GetSettings(2)
	if err != nil {
		t.Fatal(err)
	}
	if st1.Theme != "charcoal" {
		t.Fatalf("store user1 theme=%q want charcoal", st1.Theme)
	}
	if st2.Theme != "paper" {
		t.Fatalf("store user2 theme=%q want paper", st2.Theme)
	}
}

func TestPerUserTelegramPairing(t *testing.T) {
	base, closeFn := fakeTelegram(200)
	defer closeFn()
	env := setupTG(t, base)
	ck1 := env.cookie
	ck2 := signupAs(t, env, "tg2@example.com", "tgsecond", "password123")

	resp, err := env.do("POST", "/api/settings/telegram/connect", map[string]string{"token": "token-one-secret", "chat_id": "42"}, ck1)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("user1 connect status %d", resp.StatusCode)
	}
	resp, err = env.do("POST", "/api/settings/telegram/connect", map[string]string{"token": "token-two-secret", "chat_id": "99"}, ck2)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("user2 connect status %d", resp.StatusCode)
	}
	s1 := getSettingsAs(t, env, ck1)
	s2 := getSettingsAs(t, env, ck2)
	if s1["tg_chat"] != "42" || s1["tg_connected"] != true {
		t.Fatalf("user1 telegram %+v", s1)
	}
	if s2["tg_chat"] != "99" || s2["tg_connected"] != true {
		t.Fatalf("user2 telegram %+v", s2)
	}
	resp, err = env.do("POST", "/api/settings/telegram/disconnect", map[string]any{}, ck2)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("user2 disconnect status %d", resp.StatusCode)
	}
	s1b := getSettingsAs(t, env, ck1)
	s2b := getSettingsAs(t, env, ck2)
	if s1b["tg_connected"] != true || s1b["tg_chat"] != "42" {
		t.Fatalf("user2 disconnect affected user1: %+v", s1b)
	}
	if s2b["tg_connected"] != false {
		t.Fatalf("user2 still connected after disconnect: %+v", s2b)
	}
}

func TestGetSettingsLazyDefaults(t *testing.T) {
	path := filepath.Join(t.TempDir(), "lazy.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	res, err := sdb.Exec(`INSERT INTO users(email,username,password_hash,timezone,created_at) VALUES('lazy@example.com','lazyuser','hash','Africa/Cairo','')`)
	if err != nil {
		t.Fatal(err)
	}
	uid, _ := res.LastInsertId()
	var n int
	if err := sdb.QueryRow(`SELECT COUNT(*) FROM user_settings WHERE user_id=?`, uid).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("expected no user_settings row before first access, found %d", n)
	}
	got, err := st.GetSettings(uid)
	if err != nil {
		t.Fatal(err)
	}
	if got.Theme != "near-black" || got.Accent != "white" || !got.DigestOn || got.DigestTime != "08:30" || !got.RemindDefault || got.WeekStart != 6 {
		t.Fatalf("lazy defaults wrong: %+v", got)
	}
	if err := sdb.QueryRow(`SELECT COUNT(*) FROM user_settings WHERE user_id=?`, uid).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("lazy insert did not persist row (count=%d)", n)
	}
}

func TestLegacySettingsRowCopiedToOwner(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	u1, err := st.CreateUser("one@example.com", "userone", "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateUser("two@example.com", "usertwo", "hash"); err != nil {
		t.Fatal(err)
	}
	if _, err := sdb.Exec(`DROP TABLE user_settings`); err != nil {
		t.Fatal(err)
	}
	if _, err := sdb.Exec(`UPDATE settings SET user_id=?,theme='charcoal',accent='purple',tg_token='legacy-tok',tg_chat='777',tg_connected=1 WHERE id=1`, u1.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := sdb.Exec(`CREATE TABLE IF NOT EXISTS user_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  theme TEXT NOT NULL DEFAULT 'near-black',
  accent TEXT NOT NULL DEFAULT 'white',
  digest_on INTEGER NOT NULL DEFAULT 1,
  digest_time TEXT NOT NULL DEFAULT '08:30',
  remind_default INTEGER NOT NULL DEFAULT 1,
  phone_reminders INTEGER NOT NULL DEFAULT 1,
  week_start INTEGER NOT NULL DEFAULT 6,
  default_category_id INTEGER REFERENCES categories(id),
  tg_bot TEXT NOT NULL DEFAULT '',
  tg_chat TEXT NOT NULL DEFAULT '',
  tg_connected INTEGER NOT NULL DEFAULT 0,
  tg_token TEXT,
  row_style TEXT NOT NULL DEFAULT 'wash',
  time_format TEXT NOT NULL DEFAULT '24h',
  seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT ''
)`); err != nil {
		t.Fatal(err)
	}
	if _, err := sdb.Exec(`INSERT OR IGNORE INTO user_settings(user_id,theme,accent,digest_on,digest_time,remind_default,week_start,default_category_id,tg_bot,tg_chat,tg_connected,tg_token,seq,updated_at)
SELECT user_id, theme, accent, digest_on, digest_time, remind_default, week_start, default_category_id, tg_bot, tg_chat, tg_connected, tg_token, seq, updated_at
FROM settings WHERE user_id IS NOT NULL`); err != nil {
		t.Fatal(err)
	}
	got1, err := st.GetSettings(u1.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got1.Theme != "charcoal" || got1.Accent != "purple" || !got1.TgConnected || got1.TgChat != "777" || got1.TgToken == nil || *got1.TgToken != "legacy-tok" {
		t.Fatalf("owner copy wrong: %+v", got1)
	}
	if got1.RowStyle != "wash" {
		t.Fatalf("legacy settings rows must default to the wash row style, got %q", got1.RowStyle)
	}
	got2, err := st.GetSettings(2)
	if err != nil {
		t.Fatal(err)
	}
	if got2.Theme != "near-black" || got2.TgConnected {
		t.Fatalf("user2 should have defaults, got %+v", got2)
	}
}

type chatSender struct {
	byChat map[string]int
}

func (f *chatSender) SendMessage(token, chatID, text string) error {
	if f.byChat == nil {
		f.byChat = map[string]int{}
	}
	f.byChat[chatID]++
	return nil
}

func pairUser(t *testing.T, st *store.Store, email, username, token, chat string) int64 {
	t.Helper()
	u, err := st.CreateUser(email, username, "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE user_settings SET tg_token=?,tg_chat=?,tg_connected=1,digest_time='00:00' WHERE user_id=?`, token, chat, u.ID); err != nil {
		t.Fatal(err)
	}
	return u.ID
}

func TestSchedulerDigestPerUser(t *testing.T) {
	path := filepath.Join(t.TempDir(), "digest2.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	pairUser(t, st, "da@example.com", "digest_a", "tok-a", "chat-a")
	pairUser(t, st, "db@example.com", "digest_b", "tok-b", "chat-b")
	oldSleep := store.Sleep
	store.Sleep = func(d time.Duration) {}
	defer func() { store.Sleep = oldSleep }()
	fake := &chatSender{}
	now := time.Now()
	sent, err := st.RunDigest(fake, now)
	if err != nil {
		t.Fatal(err)
	}
	if !sent {
		t.Fatal("digest not sent")
	}
	if fake.byChat["chat-a"] != 1 || fake.byChat["chat-b"] != 1 {
		t.Fatalf("digest per chat: %+v", fake.byChat)
	}
	if _, err := st.RunDigest(fake, now); err != nil {
		t.Fatal(err)
	}
	if fake.byChat["chat-a"] != 1 || fake.byChat["chat-b"] != 1 {
		t.Fatalf("digest resent on second tick: %+v", fake.byChat)
	}
}

func TestSchedulerRemindersFanOut(t *testing.T) {
	path := filepath.Join(t.TempDir(), "remind2.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	pairUser(t, st, "ra@example.com", "remind_a", "tok-a", "chat-a")
	pairUser(t, st, "rb@example.com", "remind_b", "tok-b", "chat-b")
	oldSleep := store.Sleep
	store.Sleep = func(d time.Duration) {}
	defer func() { store.Sleep = oldSleep }()
	var ownerID int64
	if err := st.DB.QueryRow(`SELECT id FROM users WHERE username='remind_a'`).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	tr, _, err := st.CreateTask(store.CreateInput{UserID: ownerID, Title: "Shared reminder"})
	if err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-1 * time.Hour).UTC().Format(time.RFC3339)
	en := true
	if _, err := st.UpdateTask(tr.ID, store.UpdateInput{UserID: ownerID, RemindAt: &past, ReminderEnabled: &en}); err != nil {
		t.Fatal(err)
	}
	fake := &chatSender{}
	now := time.Now()
	if _, err := st.RunDueReminders(fake, now); err != nil {
		t.Fatal(err)
	}
	if fake.byChat["chat-a"] != 1 || fake.byChat["chat-b"] != 0 {
		t.Fatalf("reminder owner-only: %+v", fake.byChat)
	}
	if _, err := st.RunDueReminders(fake, now); err != nil {
		t.Fatal(err)
	}
	if fake.byChat["chat-a"] != 1 || fake.byChat["chat-b"] != 0 {
		t.Fatalf("reminder resent on second tick: %+v", fake.byChat)
	}
}
