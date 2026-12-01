package api

import (
	"strings"
	"testing"
)

func TestRowStyleDefaultsToWashForNewAccounts(t *testing.T) {
	env := setup(t)
	ck2 := signupAs(t, env, "rowstyle@example.com", "rowstyleuser", "password123")

	for _, ck := range []string{env.cookie, ck2} {
		s := getSettingsAs(t, env, ck)
		if s["row_style"] != "wash" {
			t.Fatalf("new account should default to wash, got %v", s["row_style"])
		}
	}
}

func TestRowStyleRoundTripsAndSticksAcrossDevices(t *testing.T) {
	env := setup(t)
	resp, err := env.do("PUT", "/api/settings", map[string]any{"row_style": "ring"}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("put row_style status %d", resp.StatusCode)
	}
	// A second read is what another device sees after syncing settings.
	if got := getSettingsAs(t, env, env.cookie)["row_style"]; got != "ring" {
		t.Fatalf("row_style did not persist, got %v", got)
	}
	// Unrelated settings writes must not reset it.
	resp, err = env.do("PUT", "/api/settings", map[string]any{"digest_on": false}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if got := getSettingsAs(t, env, env.cookie)["row_style"]; got != "ring" {
		t.Fatalf("row_style lost on an unrelated patch, got %v", got)
	}
	resp, err = env.do("PUT", "/api/settings", map[string]any{"row_style": "wash"}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if got := getSettingsAs(t, env, env.cookie)["row_style"]; got != "wash" {
		t.Fatalf("row_style did not switch back, got %v", got)
	}
}

func TestRowStyleRejectsUnknownValues(t *testing.T) {
	env := setup(t)
	if _, err := env.do("PUT", "/api/settings", map[string]any{"row_style": "ring"}, env.cookie); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []any{"dot", "Wash", "", 3, true} {
		resp, err := env.do("PUT", "/api/settings", map[string]any{"row_style": bad}, env.cookie)
		if err != nil {
			t.Fatal(err)
		}
		body := string(mustReadBody(t, resp))
		resp.Body.Close()
		if resp.StatusCode != 400 {
			t.Fatalf("row_style=%v should be rejected, got %d body=%s", bad, resp.StatusCode, body)
		}
	}
	if got := getSettingsAs(t, env, env.cookie)["row_style"]; got != "ring" {
		t.Fatalf("a rejected write must not change settings, got %v", got)
	}
}

func TestRowStyleIsScopedPerAccount(t *testing.T) {
	env := setup(t)
	ck2 := signupAs(t, env, "rowstyle2@example.com", "rowstyleuser2", "password123")
	resp, err := env.do("PUT", "/api/settings", map[string]any{"row_style": "ring"}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if got := getSettingsAs(t, env, ck2)["row_style"]; got != "wash" {
		t.Fatalf("another account must keep its own row style, got %v", got)
	}
}

func TestRowStyleIsExposedWithoutTheTelegramToken(t *testing.T) {
	env := setup(t)
	resp, err := env.do("GET", "/api/settings", nil, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	body := string(mustReadBody(t, resp))
	resp.Body.Close()
	if !strings.Contains(body, `"row_style"`) {
		t.Fatalf("settings response must expose row_style: %s", body)
	}
	if strings.Contains(body, "tg_token") {
		t.Fatalf("settings response must never expose the bot token: %s", body)
	}
}
