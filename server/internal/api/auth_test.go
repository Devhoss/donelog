package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"donelog/internal/db"
	"donelog/internal/store"
)

func rawSetup(t *testing.T) *testEnv {
	t.Helper()
	path := filepath.Join(t.TempDir(), "auth.db")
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
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	return &testEnv{t: t, server: srv, client: srv.Client(), store: st}
}

func decodeUser(t *testing.T, resp *http.Response) store.User {
	t.Helper()
	defer resp.Body.Close()
	var out struct {
		User store.User `json:"user"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("decode user: %v", err)
	}
	return out.User
}

func cookieOf(resp *http.Response) string {
	for _, c := range resp.Cookies() {
		if c.Name == "donelog_session" {
			return c.Value
		}
	}
	return ""
}

func TestSignupCreatesUserSessionAndMe(t *testing.T) {
	env := rawSetup(t)
	resp, err := env.do("POST", "/api/signup", map[string]string{"email": "a@example.com", "username": "alice_1", "password": "password123"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != 201 {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("signup status %d body %s", resp.StatusCode, body)
	}
	ck := cookieOf(resp)
	if ck == "" {
		t.Fatal("no session cookie on signup")
	}
	user := decodeUser(t, resp)
	if user.ID == 0 || user.Username != "alice_1" || user.Email != "a@example.com" || user.Timezone != "Africa/Cairo" {
		t.Fatalf("bad user %+v", user)
	}
	meResp, err := env.do("GET", "/api/me", nil, ck)
	if err != nil {
		t.Fatal(err)
	}
	if meResp.StatusCode != 200 {
		t.Fatalf("me status %d", meResp.StatusCode)
	}
	me := decodeUser(t, meResp)
	if me.Username != "alice_1" {
		t.Fatalf("me username %q", me.Username)
	}
	var settingsCount int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM user_settings WHERE user_id=?`, user.ID).Scan(&settingsCount); err != nil {
		t.Fatal(err)
	}
	if settingsCount != 1 {
		t.Fatalf("user_settings row not created for user %d (count=%d)", user.ID, settingsCount)
	}
}

func TestSignupDuplicates409(t *testing.T) {
	env := setup(t)
	resp, err := env.do("POST", "/api/signup", map[string]string{"email": "test@example.com", "username": "otheruser", "password": "password123"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 409 {
		t.Fatalf("duplicate email status %d want 409", resp.StatusCode)
	}
	resp2, err := env.do("POST", "/api/signup", map[string]string{"email": "other@example.com", "username": "testuser", "password": "password123"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != 409 {
		t.Fatalf("duplicate username status %d want 409", resp2.StatusCode)
	}
	resp3, err := env.do("POST", "/api/signup", map[string]string{"email": "TEST@example.com", "username": "another1", "password": "password123"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp3.Body.Close()
	if resp3.StatusCode != 409 {
		t.Fatalf("case-insensitive duplicate email status %d want 409", resp3.StatusCode)
	}
}

func TestLoginByEmailAndUsernameAndWrongPassword(t *testing.T) {
	env := setup(t)
	for _, id := range []string{"test@example.com", "testuser", "TESTUSER"} {
		resp, err := env.do("POST", "/api/login", map[string]string{"identifier": id, "password": "test-password"}, "")
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != 200 {
			body, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			t.Fatalf("login by %q status %d body %s", id, resp.StatusCode, body)
		}
		if cookieOf(resp) == "" {
			resp.Body.Close()
			t.Fatalf("login by %q no cookie", id)
		}
		u := decodeUser(t, resp)
		if u.Username != "testuser" {
			t.Fatalf("login by %q username %q", id, u.Username)
		}
	}
	resp, err := env.do("POST", "/api/login", map[string]string{"identifier": "test@example.com", "password": "wrong-password"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 401 {
		t.Fatalf("wrong password status %d want 401", resp.StatusCode)
	}
	resp2, err := env.do("POST", "/api/login", map[string]string{"identifier": "nobody@example.com", "password": "test-password"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != 401 {
		t.Fatalf("unknown user status %d want 401", resp2.StatusCode)
	}
}

func TestSignupValidation400(t *testing.T) {
	env := rawSetup(t)
	cases := []map[string]string{
		{"email": "a@example.com", "username": "alice_1", "password": "short"},
		{"email": "not-an-email", "username": "alice_1", "password": "password123"},
		{"email": "a@example.com", "username": "ab", "password": "password123"},
		{"email": "a@example.com", "username": "bad-name!", "password": "password123"},
		{"email": "", "username": "alice_1", "password": "password123"},
	}
	for i, c := range cases {
		resp, err := env.do("POST", "/api/signup", c, "")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 400 {
			t.Fatalf("case %d status %d want 400 (%v)", i, resp.StatusCode, c)
		}
	}
}

func TestTimezoneUpdateRoundTripAndInvalid(t *testing.T) {
	env := setup(t)
	resp, err := env.do("PUT", "/api/me/timezone", map[string]string{"timezone": "Europe/London"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != 200 {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("tz update status %d body %s", resp.StatusCode, body)
	}
	u := decodeUser(t, resp)
	if u.Timezone != "Europe/London" {
		t.Fatalf("tz %q", u.Timezone)
	}
	meResp, err := env.do("GET", "/api/me", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	me := decodeUser(t, meResp)
	if me.Timezone != "Europe/London" {
		t.Fatalf("me tz %q want Europe/London", me.Timezone)
	}
	if loc := env.store.Location().String(); loc != "Europe/London" {
		t.Fatalf("store location %q want Europe/London", loc)
	}
	bad, err := env.do("PUT", "/api/me/timezone", map[string]string{"timezone": "Not/AZone"}, "")
	if err != nil {
		t.Fatal(err)
	}
	bad.Body.Close()
	if bad.StatusCode != 400 {
		t.Fatalf("invalid tz status %d want 400", bad.StatusCode)
	}
	empty, err := env.do("PUT", "/api/me/timezone", map[string]string{"timezone": ""}, "")
	if err != nil {
		t.Fatal(err)
	}
	empty.Body.Close()
	if empty.StatusCode != 400 {
		t.Fatalf("empty tz status %d want 400", empty.StatusCode)
	}
	unauth, err := env.do("GET", "/api/me", nil, "bogus")
	if err != nil {
		t.Fatal(err)
	}
	unauth.Body.Close()
	if unauth.StatusCode != 401 {
		t.Fatalf("unauth me status %d want 401", unauth.StatusCode)
	}
}

func TestNoEnvPasswordNeeded(t *testing.T) {
	t.Setenv("DONELOG_PASSWORD", "")
	path := filepath.Join(t.TempDir(), "noenv.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	if _, err := New(st); err != nil {
		t.Fatalf("New without env password: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
}
