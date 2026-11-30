package store

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"donelog/internal/db"
)

func newOwnerTimezoneTestStore(t *testing.T, now time.Time) *Store {
	t.Helper()
	sdb, err := db.Open(filepath.Join(t.TempDir(), "timezone.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sdb.Close() })
	return &Store{DB: sdb, Now: func() time.Time { return now }}
}

func createOwnerTimezoneTestUser(t *testing.T, st *Store, email, username, timezone string) int64 {
	t.Helper()
	user, err := st.CreateUser(email, username, "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpdateUserTimezone(user.ID, timezone); err != nil {
		t.Fatal(err)
	}
	return user.ID
}

type ownerTimezoneTaskFixture struct {
	title       string
	status      string
	dueAt       string
	completedAt string
	abandonedAt string
	createdAt   string
	updatedAt   string
}

func insertOwnerTimezoneTestTask(t *testing.T, st *Store, userID int64, fixture ownerTimezoneTaskFixture) int64 {
	t.Helper()
	if fixture.createdAt == "" {
		fixture.createdAt = "2026-01-01T00:00:00Z"
	}
	if fixture.updatedAt == "" {
		fixture.updatedAt = fixture.createdAt
	}
	res, err := st.DB.Exec(`INSERT INTO tasks(user_id,title,status,due_at,completed_at,abandoned_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
		userID, fixture.title, fixture.status, nullStr(fixture.dueAt), nullStr(fixture.completedAt), nullStr(fixture.abandonedAt), fixture.createdAt, fixture.updatedAt)
	if err != nil {
		t.Fatal(err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestReviewOverdueUsesOwnerLocalDate(t *testing.T) {
	now := time.Date(2026, 11, 24, 23, 30, 0, 0, time.UTC)
	st := newOwnerTimezoneTestStore(t, now)
	createOwnerTimezoneTestUser(t, st, "reviewutc@example.com", "review_utc", "UTC")
	userID := createOwnerTimezoneTestUser(t, st, "reviewdubai@example.com", "review_dubai", "Asia/Dubai")
	insertOwnerTimezoneTestTask(t, st, userID, ownerTimezoneTaskFixture{
		title: "Due yesterday in Dubai", status: "open", dueAt: "2026-11-24",
	})

	review, err := st.Review(userID, "week", now)
	if err != nil {
		t.Fatal(err)
	}
	if review.Overdue != 1 {
		t.Fatalf("Dubai overdue=%d want 1 at 2026-11-24T23:30:00Z", review.Overdue)
	}
}

func TestReviewWeekUsesOwnerLocalBoundary(t *testing.T) {
	now := time.Date(2026, 3, 10, 12, 0, 0, 0, time.UTC)
	st := newOwnerTimezoneTestStore(t, now)
	createOwnerTimezoneTestUser(t, st, "weekutc@example.com", "week_utc", "UTC")
	userID := createOwnerTimezoneTestUser(t, st, "weekny@example.com", "week_ny", "America/New_York")
	insertOwnerTimezoneTestTask(t, st, userID, ownerTimezoneTaskFixture{
		title: "Before New York DST week start", status: "done", completedAt: "2026-03-03T12:30:00Z",
		updatedAt: "2026-03-03T12:30:00Z",
	})

	review, err := st.Review(userID, "week", now)
	if err != nil {
		t.Fatal(err)
	}
	if review.Done != 0 {
		t.Fatalf("New York DST week done=%d want 0 for 2026-03-03T12:30:00Z", review.Done)
	}
}

func TestReviewMonthUsesOwnerLocalBoundaries(t *testing.T) {
	cases := []struct {
		name        string
		abandonedAt string
		want        int
	}{
		{name: "include local start", abandonedAt: "2026-10-31T21:00:00Z", want: 1},
		{name: "exclude local end", abandonedAt: "2026-11-30T21:00:00Z", want: 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			now := time.Date(2026, 11, 24, 23, 30, 0, 0, time.UTC)
			st := newOwnerTimezoneTestStore(t, now)
			createOwnerTimezoneTestUser(t, st, "monthutc@example.com", "month_utc", "UTC")
			userID := createOwnerTimezoneTestUser(t, st, "monthdubai@example.com", "month_dubai", "Asia/Dubai")
			insertOwnerTimezoneTestTask(t, st, userID, ownerTimezoneTaskFixture{
				title: tc.name, status: "abandoned", abandonedAt: tc.abandonedAt, updatedAt: tc.abandonedAt,
			})

			review, err := st.Review(userID, "month", now)
			if err != nil {
				t.Fatal(err)
			}
			if review.Abandoned != tc.want || len(review.AbandonedList) != tc.want {
				t.Fatalf("Dubai November abandoned=%d list=%+v want %d for %s", review.Abandoned, review.AbandonedList, tc.want, tc.abandonedAt)
			}
		})
	}
}

func TestReviewLongestOpenUsesOwnerLocalDates(t *testing.T) {
	now := time.Date(2026, 11, 25, 1, 0, 0, 0, time.UTC)
	st := newOwnerTimezoneTestStore(t, now)
	createOwnerTimezoneTestUser(t, st, "openutc@example.com", "open_utc", "UTC")
	userID := createOwnerTimezoneTestUser(t, st, "opendubai@example.com", "open_dubai", "Asia/Dubai")
	insertOwnerTimezoneTestTask(t, st, userID, ownerTimezoneTaskFixture{
		title: "Opened after Dubai midnight", status: "open", createdAt: "2026-11-24T20:00:00Z",
	})

	review, err := st.Review(userID, "week", now)
	if err != nil {
		t.Fatal(err)
	}
	if len(review.LongestOpen) != 1 || review.LongestOpen[0].DaysOpen != 0 {
		t.Fatalf("Dubai longest_open=%+v want one item open for 0 local days", review.LongestOpen)
	}
}

func TestReviewLongestOpenCountsCalendarDaysAcrossDST(t *testing.T) {
	now := time.Date(2026, 3, 10, 1, 0, 0, 0, time.UTC)
	st := newOwnerTimezoneTestStore(t, now)
	createOwnerTimezoneTestUser(t, st, "dstutc@example.com", "dst_utc", "UTC")
	userID := createOwnerTimezoneTestUser(t, st, "dstny@example.com", "dst_ny", "America/New_York")
	insertOwnerTimezoneTestTask(t, st, userID, ownerTimezoneTaskFixture{
		title: "Opened before spring forward", status: "open", createdAt: "2026-03-08T12:00:00Z",
	})

	review, err := st.Review(userID, "week", now)
	if err != nil {
		t.Fatal(err)
	}
	if len(review.LongestOpen) != 1 || review.LongestOpen[0].DaysOpen != 1 {
		t.Fatalf("New York DST longest_open=%+v want one item open for 1 calendar day", review.LongestOpen)
	}
}

func TestExportMarkdownUsesOwnerLocalMonthBoundaries(t *testing.T) {
	now := time.Date(2026, 12, 1, 0, 30, 0, 0, time.UTC)
	st := newOwnerTimezoneTestStore(t, now)
	createOwnerTimezoneTestUser(t, st, "exportutc@example.com", "export_utc", "UTC")
	userID := createOwnerTimezoneTestUser(t, st, "exportdubai@example.com", "export_dubai", "Asia/Dubai")
	insertOwnerTimezoneTestTask(t, st, userID, ownerTimezoneTaskFixture{
		title: "Owner November start", status: "done", completedAt: "2026-10-31T21:00:00Z", updatedAt: "2026-10-31T21:00:00Z",
	})
	insertOwnerTimezoneTestTask(t, st, userID, ownerTimezoneTaskFixture{
		title: "Owner November end", status: "done", completedAt: "2026-11-30T19:59:00Z", updatedAt: "2026-11-30T19:59:00Z",
	})
	insertOwnerTimezoneTestTask(t, st, userID, ownerTimezoneTaskFixture{
		title: "Owner December start", status: "done", completedAt: "2026-11-30T21:00:00Z", updatedAt: "2026-11-30T21:00:00Z",
	})

	markdown, err := st.ExportMarkdown(userID, "2026-11")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"# DoneLog — November 2026",
		"> 2 done · 0 abandoned · 0 skipped · completion 100%",
		"Owner November start",
		"Owner November end",
		"2026-11-01 01:00",
		"2026-11-30 23:59",
	} {
		if !strings.Contains(markdown, want) {
			t.Fatalf("Dubai November export missing %q: %s", want, markdown)
		}
	}
	for _, unwanted := range []string{"Owner December start", "2026-11-30 19:59"} {
		if strings.Contains(markdown, unwanted) {
			t.Fatalf("Dubai November export unexpectedly contains %q: %s", unwanted, markdown)
		}
	}
}

func TestExportMarkdownDefaultMonthUsesOwnerLocalDate(t *testing.T) {
	now := time.Date(2026, 11, 30, 20, 30, 0, 0, time.UTC)
	st := newOwnerTimezoneTestStore(t, now)
	createOwnerTimezoneTestUser(t, st, "defaultutc@example.com", "default_utc", "UTC")
	userID := createOwnerTimezoneTestUser(t, st, "defaultdubai@example.com", "default_dubai", "Asia/Dubai")

	markdown, err := st.ExportMarkdown(userID, "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(markdown, "# DoneLog — December 2026") {
		t.Fatalf("Dubai default export month is not December 2026:\n%s", markdown)
	}
}
