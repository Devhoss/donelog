package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"donelog/internal/store"
)

func newTask(t *testing.T, env *testEnv, cookie, title string) int64 {
	t.Helper()
	resp, err := env.do("POST", "/api/tasks", map[string]any{"title": title, "client_op_id": fmt.Sprintf("op-%s-%d", title, time.Now().UnixNano())}, cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("create task %q status %d", title, resp.StatusCode)
	}
	var out struct {
		Task struct {
			ID int64 `json:"id"`
		} `json:"task"`
	}
	if err := json.Unmarshal(mustReadBody(t, resp), &out); err != nil {
		t.Fatalf("decode create: %v", err)
	}
	return out.Task.ID
}

func completeTask(t *testing.T, env *testEnv, cookie string, id int64) {
	t.Helper()
	resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", id), map[string]any{}, cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("complete task %d status %d", id, resp.StatusCode)
	}
}

func stampCompletedAt(t *testing.T, env *testEnv, id int64, at time.Time) {
	t.Helper()
	if _, err := env.store.DB.Exec(`UPDATE tasks SET completed_at=? WHERE id=?`, at.UTC().Format(time.RFC3339), id); err != nil {
		t.Fatalf("stamp completed_at: %v", err)
	}
}

func getReviewDays(t *testing.T, env *testEnv, cookie, query string) (int, store.ReviewDaysResult) {
	t.Helper()
	resp, err := env.do("GET", "/api/review/days"+query, nil, cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return resp.StatusCode, store.ReviewDaysResult{}
	}
	var out store.ReviewDaysResult
	if err := json.Unmarshal(mustReadBody(t, resp), &out); err != nil {
		t.Fatalf("decode review days: %v", err)
	}
	return resp.StatusCode, out
}

// The heatmap's day cells must add up to the monthly bars, in every ledger
// timezone and across a DST change: both series read completed_at with the same
// local boundaries.
func TestReviewDaysReconcileWithMonthlyBars(t *testing.T) {
	for _, tz := range []string{"UTC", "America/New_York", "Europe/Berlin", "Africa/Cairo"} {
		t.Run(tz, func(t *testing.T) {
			env := setup(t)
			if resp, err := env.do("PUT", "/api/me/timezone", map[string]string{"timezone": tz}, env.cookie); err != nil {
				t.Fatal(err)
			} else {
				resp.Body.Close()
				if resp.StatusCode != 200 {
					t.Fatalf("set timezone status %d", resp.StatusCode)
				}
			}
			loc, err := time.LoadLocation(tz)
			if err != nil {
				t.Fatalf("load %s: %v", tz, err)
			}
			// Fixed "now" so the monthly window is deterministic; the DST month
			// (March 2026) is included for the zones that observe it.
			now := time.Date(2026, 4, 15, 12, 0, 0, 0, loc)
			stamps := []time.Time{
				time.Date(2026, 2, 3, 9, 15, 0, 0, loc),
				time.Date(2026, 2, 28, 23, 30, 0, 0, loc),
				time.Date(2026, 3, 1, 0, 30, 0, 0, loc),
				time.Date(2026, 3, 8, 1, 30, 0, 0, loc),  // inside the US DST gap day
				time.Date(2026, 3, 8, 23, 45, 0, 0, loc),
				time.Date(2026, 3, 29, 2, 30, 0, 0, loc), // EU DST day
				time.Date(2026, 4, 10, 8, 0, 0, 0, loc),
				time.Date(2026, 4, 10, 18, 0, 0, 0, loc),
			}
			for i, at := range stamps {
				id := newTask(t, env, env.cookie, fmt.Sprintf("reconcile-%d", i))
				completeTask(t, env, env.cookie, id)
				stampCompletedAt(t, env, id, at)
			}

			userID := env.accounts["testuser"]
			if userID == 0 {
				userID = 1
			}
			review, err := env.store.Review(userID, "month", now)
			if err != nil {
				t.Fatalf("review: %v", err)
			}
			days, err := env.store.ReviewDays(userID, "2026-02-01", "2026-04-15", 0, now)
			if err != nil {
				t.Fatalf("review days: %v", err)
			}
			perMonth := map[string]int{}
			for _, d := range days.Days {
				if len(d.Date) < 7 {
					t.Fatalf("bad date %q", d.Date)
				}
				perMonth[d.Date[:7]] += d.Done
			}
			for _, m := range review.Monthly {
				if got, want := perMonth[m.Month], m.Done; got != want {
					t.Fatalf("%s: days sum %d != monthly bar %d", m.Month, got, want)
				}
			}
			if review.Done != 2 { // the two rows stamped in April 2026 (local)
				t.Fatalf("expected 2 done this month, got %d", review.Done)
			}
			if got := perMonth["2026-04"]; got != review.Done {
				t.Fatalf("April days sum %d != month KPI %d", got, review.Done)
			}
		})
	}
}

func TestReviewDaysCountsAndItems(t *testing.T) {
	env := setup(t)
	base := time.Date(2026, 5, 4, 9, 0, 0, 0, time.UTC)
	for i, title := range []string{"first", "second", "third", "fourth"} {
		id := newTask(t, env, env.cookie, title)
		completeTask(t, env, env.cookie, id)
		stampCompletedAt(t, env, id, base.Add(time.Duration(i)*time.Hour))
	}
	abandoned := newTask(t, env, env.cookie, "given up")
	resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/abandon", abandoned), map[string]string{"reason": "not worth it"}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("abandon status %d", resp.StatusCode)
	}
	if _, err := env.store.DB.Exec(`UPDATE tasks SET abandoned_at=? WHERE id=?`, base.Format(time.RFC3339), abandoned); err != nil {
		t.Fatal(err)
	}

	status, out := getReviewDays(t, env, env.cookie, "?from=2026-05-04&to=2026-05-04")
	if status != 200 {
		t.Fatalf("status %d", status)
	}
	if out.Timezone == "" || out.From != "2026-05-04" || out.To != "2026-05-04" {
		t.Fatalf("unexpected envelope %+v", out)
	}
	if len(out.Days) != 1 {
		t.Fatalf("expected one day, got %+v", out.Days)
	}
	d := out.Days[0]
	if d.Done != 4 || d.Abandoned != 1 || d.Skipped != 0 {
		t.Fatalf("counts wrong: %+v", d)
	}
	if len(d.Items) != 3 {
		t.Fatalf("items must be capped at 3, got %d", len(d.Items))
	}
	if d.Items[0].Title != "fourth" || d.Items[1].Title != "third" || d.Items[2].Title != "second" {
		t.Fatalf("items must be newest first, got %+v", d.Items)
	}
	if d.Items[0].ID == 0 {
		t.Fatalf("items need ids: %+v", d.Items[0])
	}
}

func TestReviewDaysIsScopedPerUser(t *testing.T) {
	env := setup(t)
	ck2 := signupAs(t, env, "second@example.com", "seconduser", "password123")
	at := time.Date(2026, 6, 2, 10, 0, 0, 0, time.UTC)
	mine := newTask(t, env, env.cookie, "mine")
	completeTask(t, env, env.cookie, mine)
	stampCompletedAt(t, env, mine, at)
	theirs := newTask(t, env, ck2, "theirs")
	completeTask(t, env, ck2, theirs)
	stampCompletedAt(t, env, theirs, at)

	_, out := getReviewDays(t, env, env.cookie, "?from=2026-06-01&to=2026-06-30")
	if len(out.Days) != 1 || out.Days[0].Done != 1 {
		t.Fatalf("user1 should see exactly its own day, got %+v", out.Days)
	}
	if out.Days[0].Items[0].Title != "mine" {
		t.Fatalf("user1 sees another account's item: %+v", out.Days[0].Items)
	}
	_, out2 := getReviewDays(t, env, ck2, "?from=2026-06-01&to=2026-06-30")
	if len(out2.Days) != 1 || out2.Days[0].Items[0].Title != "theirs" {
		t.Fatalf("user2 isolation broken: %+v", out2.Days)
	}
}

func TestReviewDaysDefaultsAndValidation(t *testing.T) {
	env := setup(t)
	status, out := getReviewDays(t, env, env.cookie, "")
	if status != 200 {
		t.Fatalf("default request status %d", status)
	}
	from, err := time.Parse("2006-01-02", out.From)
	if err != nil {
		t.Fatalf("default from %q: %v", out.From, err)
	}
	to, err := time.Parse("2006-01-02", out.To)
	if err != nil {
		t.Fatalf("default to %q: %v", out.To, err)
	}
	if span := int(to.Sub(from).Hours()/24) + 1; span != 12*7 {
		t.Fatalf("default window should be 12 weeks (84 days), got %d", span)
	}

	bad := []struct {
		query string
		why   string
	}{
		{"?weeks=0", "zero weeks"},
		{"?weeks=54", "over the cap"},
		{"?weeks=abc", "non-numeric weeks"},
		{"?from=2026-01-01", "from without to"},
		{"?to=2026-01-01", "to without from"},
		{"?from=2026-13-01&to=2026-12-01", "bad from date"},
		{"?from=2026-02-01&to=2026-01-01", "reversed range"},
		{"?from=2025-01-01&to=2026-06-01", "range beyond 53 weeks"},
	}
	for _, tc := range bad {
		if status, _ := getReviewDays(t, env, env.cookie, tc.query); status != http.StatusBadRequest {
			t.Fatalf("%s: expected 400, got %d", tc.why, status)
		}
	}
	if status, _ := getReviewDays(t, env, env.cookie, "?weeks=53"); status != 200 {
		t.Fatalf("53 weeks should be allowed, got %d", status)
	}
	if status, _ := getReviewDays(t, env, env.cookie, "?weeks="+url.QueryEscape(" 12")); status != http.StatusBadRequest {
		t.Fatalf("padded weeks should be rejected, got %d", status)
	}
}

func TestReviewDaysRequiresAuth(t *testing.T) {
	env := setup(t)
	resp, err := env.do("GET", "/api/review/days", nil, "no-cookie")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", resp.StatusCode)
	}
}

func TestReviewDaysEmptyLedgerReturnsEmptyArray(t *testing.T) {
	env := setup(t)
	resp, err := env.do("GET", "/api/review/days?from=2026-01-01&to=2026-01-31", nil, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	body := strings.TrimSpace(string(mustReadBody(t, resp)))
	if !strings.Contains(body, `"days":[]`) {
		t.Fatalf("empty ledger must serialise an empty array, got %s", body)
	}
}
