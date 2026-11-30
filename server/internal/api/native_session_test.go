package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"donelog/internal/store"
)

func doJSON(t *testing.T, env *testEnv, method, path string, body any, bearer string) (*http.Response, map[string]any) {
	t.Helper()
	var rdr io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		rdr = strings.NewReader(string(b))
	}
	req, err := http.NewRequest(method, env.server.URL+path, rdr)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := env.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	_ = json.Unmarshal(raw, &out)
	return resp, out
}

func sessionRow(t *testing.T, env *testEnv, token string) (kind, label, expires string, found bool) {
	t.Helper()
	err := env.store.DB.QueryRow(`SELECT kind, device_label, expires_at FROM sessions WHERE token_hash=?`, hashToken(token)).
		Scan(&kind, &label, &expires)
	if err != nil {
		return "", "", "", false
	}
	return kind, label, expires, true
}

// The native app is a different origin, so it cannot rely on the httpOnly
// cookie: login with native:true must hand back a bearer token instead.
func TestNativeLoginReturnsBearerToken(t *testing.T) {
	env := rawSetup(t)
	resp, _ := doJSON(t, env, "POST", "/api/signup", map[string]any{
		"email": "phone@example.com", "username": "phone_user", "password": "password123",
	}, "")
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("signup status %d", resp.StatusCode)
	}

	resp, body := doJSON(t, env, "POST", "/api/login", map[string]any{
		"identifier": "phone_user", "password": "password123", "native": true, "device_label": "SM-A536E",
	}, "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("native login status %d", resp.StatusCode)
	}
	if cookieOf(resp) != "" {
		t.Fatal("native login must not set a session cookie")
	}
	token, _ := body["token"].(string)
	if token == "" {
		t.Fatal("native login returned no token")
	}
	if exp, _ := body["expires_at"].(string); exp == "" {
		t.Fatal("native login returned no expires_at")
	}
	kind, label, _, found := sessionRow(t, env, token)
	if !found || kind != store.SessionKindNative || label != "SM-A536E" {
		t.Fatalf("session row = kind %q label %q found %v", kind, label, found)
	}

	resp, body = doJSON(t, env, "GET", "/api/me", nil, token)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bearer /api/me status %d", resp.StatusCode)
	}
	user, _ := body["user"].(map[string]any)
	if user["username"] != "phone_user" {
		t.Fatalf("/api/me user = %v", body["user"])
	}
}

func TestSessionIssuanceRejectsStaleVerifiedPasswordHash(t *testing.T) {
	env := rawSetup(t)
	resp, _ := doJSON(t, env, "POST", "/api/signup", map[string]any{
		"email": "race@example.com", "username": "race_user", "password": "password123",
	}, "")
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("signup status %d", resp.StatusCode)
	}
	user, oldHash, err := env.store.GetUserByIdentifier("race_user")
	if err != nil {
		t.Fatal(err)
	}
	if err := env.store.ResetPassword(user.ID, "new-hash"); err != nil {
		t.Fatal(err)
	}
	recorder := httptest.NewRecorder()
	(&API{Store: env.store}).issueSessionKind(recorder, user, oldHash, http.StatusOK, store.SessionKindNative, "phone")
	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("stale-hash session status=%d body=%q", recorder.Code, recorder.Body.String())
	}
	if cookieOf(recorder.Result()) != "" {
		t.Fatal("stale-hash session set a cookie")
	}
	var sessions int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM sessions WHERE user_id=?`, user.ID).Scan(&sessions); err != nil {
		t.Fatal(err)
	}
	if sessions != 0 {
		t.Fatalf("sessions=%d want 0 after stale login", sessions)
	}
}

func TestWebLoginStillUsesCookieAndNoToken(t *testing.T) {
	env := rawSetup(t)
	doJSON(t, env, "POST", "/api/signup", map[string]any{
		"email": "web@example.com", "username": "web_user", "password": "password123",
	}, "")
	resp, body := doJSON(t, env, "POST", "/api/login", map[string]any{
		"identifier": "web_user", "password": "password123",
	}, "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("web login status %d", resp.StatusCode)
	}
	if body["token"] != nil {
		t.Fatal("web login must not expose a bearer token")
	}
	cookie := cookieOf(resp)
	if cookie == "" {
		t.Fatal("web login must set the session cookie")
	}
	if kind, _, _, found := sessionRow(t, env, cookie); !found || kind != store.SessionKindWeb {
		t.Fatalf("web session row = %q found %v", kind, found)
	}
}

func TestLogoutRevokesBearerToken(t *testing.T) {
	env := rawSetup(t)
	doJSON(t, env, "POST", "/api/signup", map[string]any{
		"email": "out@example.com", "username": "out_user", "password": "password123",
	}, "")
	_, body := doJSON(t, env, "POST", "/api/login", map[string]any{
		"identifier": "out_user", "password": "password123", "native": true,
	}, "")
	token, _ := body["token"].(string)
	if token == "" {
		t.Fatal("no token")
	}
	resp, _ := doJSON(t, env, "POST", "/api/logout", map[string]any{}, token)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("logout status %d", resp.StatusCode)
	}
	resp, _ = doJSON(t, env, "GET", "/api/me", nil, token)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked token /api/me status %d, want 401", resp.StatusCode)
	}
}

// A phone that stays idle for weeks must keep working: native sessions slide
// forward on use, while web sessions keep their fixed expiry.
func TestNativeSessionSlidesButWebDoesNot(t *testing.T) {
	env := rawSetup(t)
	u, err := env.store.CreateUser("slide@example.com", "slide_user", "x")
	if err != nil {
		t.Fatal(err)
	}
	if err := env.store.CreateSessionWithKind("nativehash", u.ID, time.Now().Add(time.Hour), store.SessionKindNative, "phone"); err != nil {
		t.Fatal(err)
	}
	if _, ok := env.store.AuthenticateSession("nativehash", nativeSessionTTL); !ok {
		t.Fatal("native session did not authenticate")
	}
	var expires string
	if err := env.store.DB.QueryRow(`SELECT expires_at FROM sessions WHERE token_hash='nativehash'`).Scan(&expires); err != nil {
		t.Fatal(err)
	}
	exp, err := time.Parse(time.RFC3339, expires)
	if err != nil {
		t.Fatal(err)
	}
	if time.Until(exp) < 170*24*time.Hour {
		t.Fatalf("native expiry did not slide: %v", exp)
	}

	if err := env.store.CreateSession("webhash", u.ID, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, ok := env.store.SessionUser("webhash"); !ok {
		t.Fatal("web session did not authenticate")
	}
	if err := env.store.DB.QueryRow(`SELECT expires_at FROM sessions WHERE token_hash='webhash'`).Scan(&expires); err != nil {
		t.Fatal(err)
	}
	exp, err = time.Parse(time.RFC3339, expires)
	if err != nil {
		t.Fatal(err)
	}
	if time.Until(exp) > 2*time.Hour {
		t.Fatalf("web session expiry was extended to %v", exp)
	}
}

func TestPurgeRemovesExpiredOnly(t *testing.T) {
	env := rawSetup(t)
	u, err := env.store.CreateUser("purge@example.com", "purge_user", "x")
	if err != nil {
		t.Fatal(err)
	}
	if err := env.store.CreateSessionWithKind("expiredhash", u.ID, time.Now().Add(-time.Minute), store.SessionKindNative, "old phone"); err != nil {
		t.Fatal(err)
	}
	if err := env.store.CreateSessionWithKind("validhash", u.ID, time.Now().Add(nativeSessionTTL), store.SessionKindNative, "current phone"); err != nil {
		t.Fatal(err)
	}
	if err := env.store.PurgeExpiredSessions(); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM sessions WHERE token_hash='expiredhash'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatal("expired session survived the purge")
	}
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM sessions WHERE token_hash='validhash'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatal("valid native session was purged")
	}
}

func TestCORSAllowsOnlyConfiguredOrigins(t *testing.T) {
	env := rawSetup(t)
	// A configured allowlist is honoured verbatim; the LAN/HTTPS routes the
	// phone actually uses arrive through DONELOG_CORS_ORIGINS.
	t.Setenv("DONELOG_CORS_ORIGINS", "https://donelog.example,http://192.0.2.10:2022")
	env = rawSetup(t)
	preflight := func(origin string) *http.Response {
		req, err := http.NewRequest("OPTIONS", env.server.URL+"/api/login", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", origin)
		req.Header.Set("Access-Control-Request-Method", "POST")
		resp, err := env.client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp
	}

	resp := preflight("https://donelog.example")
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("configured origin preflight status %d", resp.StatusCode)
	}
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "https://donelog.example" {
		t.Fatalf("allow-origin = %q", got)
	}
	if !strings.Contains(resp.Header.Get("Access-Control-Allow-Headers"), "Authorization") {
		t.Fatal("allow-headers must permit Authorization")
	}
	if resp.Header.Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatal("configured origin must be allowed to send credentials")
	}

	resp = preflight("https://evil.example")
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("foreign preflight status %d, want 403", resp.StatusCode)
	}
	if resp.Header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("foreign origin got an allow-origin header")
	}
	if resp.Header.Get("Access-Control-Allow-Credentials") != "" {
		t.Fatal("foreign origin got a credentials header")
	}

	resp = preflight("http://192.0.2.10:2022")
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("LAN origin preflight status %d", resp.StatusCode)
	}

	for _, tc := range []struct {
		origin  string
		allowed bool
	}{
		{origin: "https://donelog.example", allowed: true},
		{origin: "https://evil.example", allowed: false},
	} {
		req, err := http.NewRequest("GET", env.server.URL+"/api/healthz", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", tc.origin)
		actual, err := env.client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		actual.Body.Close()
		if actual.StatusCode != http.StatusOK {
			t.Fatalf("health status %d", actual.StatusCode)
		}
		if tc.allowed {
			if got := actual.Header.Get("Access-Control-Allow-Origin"); got != tc.origin {
				t.Fatalf("actual allow-origin = %q", got)
			}
			if got := actual.Header.Get("Access-Control-Allow-Credentials"); got != "true" {
				t.Fatalf("actual allow-credentials = %q", got)
			}
		} else if actual.Header.Get("Access-Control-Allow-Origin") != "" || actual.Header.Get("Access-Control-Allow-Credentials") != "" {
			t.Fatal("foreign actual response got CORS permission headers")
		}
	}

	// Without the override the Capacitor WebView origin is still allowed.
	t.Setenv("DONELOG_CORS_ORIGINS", "")
	fallback := rawSetup(t)
	req, err := http.NewRequest("OPTIONS", fallback.server.URL+"/api/login", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Origin", "https://localhost")
	req.Header.Set("Access-Control-Request-Method", "POST")
	respB, err := fallback.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	respB.Body.Close()
	if respB.StatusCode != http.StatusNoContent {
		t.Fatalf("default capacitor preflight status %d", respB.StatusCode)
	}
}
