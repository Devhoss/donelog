package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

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
	if user.ID == 0 || user.Username != "alice_1" || user.Email != "a@example.com" || user.Timezone != "UTC" {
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

func TestWebIdentityHeaderRejectsAnotherAccount(t *testing.T) {
	env := setup(t)
	meResp, err := env.do("GET", "/api/me", nil, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	user := decodeUser(t, meResp)

	resp, err := env.do("POST", "/api/signup", map[string]string{"email": "b@example.com", "username": "bob_1", "password": "password123"}, " ")
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != 201 {
		resp.Body.Close()
		t.Fatalf("second signup status %d", resp.StatusCode)
	}
	otherUser := decodeUser(t, resp)
	otherCookie := cookieOf(resp)
	if otherCookie == "" {
		t.Fatal("no second session cookie")
	}

	cases := []struct {
		name    string
		headers map[string]string
		want    int
	}{
		{name: "missing", headers: map[string]string{}, want: http.StatusUnauthorized},
		{name: "malformed", headers: map[string]string{"X-Donelog-Account-ID": "not-an-account"}, want: http.StatusUnauthorized},
		{name: "zero", headers: map[string]string{"X-Donelog-Account-ID": "0"}, want: http.StatusUnauthorized},
		{name: "negative", headers: map[string]string{"X-Donelog-Account-ID": "-1"}, want: http.StatusUnauthorized},
		{name: "mismatched", headers: map[string]string{"X-Donelog-Account-ID": strconv.FormatInt(user.ID, 10)}, want: http.StatusUnauthorized},
		{name: "matching", headers: map[string]string{"X-Donelog-Account-ID": strconv.FormatInt(otherUser.ID, 10)}, want: http.StatusOK},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, err := env.doHeaders("GET", "/api/tasks", nil, otherCookie, tc.headers)
			if err != nil {
				t.Fatal(err)
			}
			resp.Body.Close()
			if resp.StatusCode != tc.want {
				t.Fatalf("web identity status %d, want %d", resp.StatusCode, tc.want)
			}
		})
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

func TestLoginUnknownUserPerformsComparablePasswordWork(t *testing.T) {
	env := setup(t)
	attempt := func(identifier string) time.Duration {
		t.Helper()
		start := time.Now()
		resp, err := env.do("POST", "/api/login", map[string]string{"identifier": identifier, "password": "wrong-password"}, "")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("login by %q status %d want 401", identifier, resp.StatusCode)
		}
		return time.Since(start)
	}

	unknown := attempt("nobody@example.com")
	known := attempt("test@example.com")
	if unknown < known/3 {
		t.Fatalf("unknown-user login %v was much faster than known-user login %v", unknown, known)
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
