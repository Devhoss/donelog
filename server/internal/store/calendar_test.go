package store

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"
)

func calPtr(s string) *string { return &s }

type recurrenceVectorFile struct {
	Cases []struct {
		Name       string   `json:"name"`
		Recurrence string   `json:"recurrence"`
		Anchor     string   `json:"anchor"`
		Start      string   `json:"start"`
		EndDate    string   `json:"end_date"`
		Timezone   string   `json:"timezone"`
		Steps      int      `json:"steps"`
		Expected   []string `json:"expected"`
	} `json:"cases"`
}

func TestNextInstanceDateMatchesRecurrenceVectors(t *testing.T) {
	raw, err := os.ReadFile("testdata/recurrence_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var file recurrenceVectorFile
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	st := &Store{}
	for _, tc := range file.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			loc, err := time.LoadLocation(tc.Timezone)
			if err != nil {
				t.Fatalf("load timezone %s: %v", tc.Timezone, err)
			}
			cur := tc.Start
			for i := 0; i < tc.Steps; i++ {
				now, err := time.ParseInLocation("2006-01-02", cur, loc)
				if err != nil {
					t.Fatalf("parse current date %s: %v", cur, err)
				}
				task := Task{Recurrence: tc.Recurrence, InstanceDate: calPtr(cur)}
				if tc.Anchor != "" {
					task.RecurrenceAnchor = calPtr(tc.Anchor)
				}
				if tc.EndDate != "" {
					task.RecurrenceEndDate = calPtr(tc.EndDate)
				}
				got, ok := st.nextInstanceDate(task, now)
				if i < len(tc.Expected) {
					if !ok {
						t.Fatalf("step %d: nextInstanceDate(%s) returned no date, want %s", i+1, cur, tc.Expected[i])
					}
					if got != tc.Expected[i] {
						t.Fatalf("step %d: nextInstanceDate(%s) = %s, want %s", i+1, cur, got, tc.Expected[i])
					}
					cur = got
					continue
				}
				if ok {
					t.Fatalf("step %d: nextInstanceDate(%s) = %s, want no date (past end date)", i+1, cur, got)
				}
				break
			}
		})
	}
}

func TestCalendarValidation(t *testing.T) {
	st := newOwnerTimezoneTestStore(t, time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC))
	uid := createOwnerTimezoneTestUser(t, st, "calval@example.com", "calval", "UTC")

	invalid := [][2]string{
		{"2026-02-30", "2026-03-01"},
		{"2026-12-1", "2026-12-02"},
		{"2026-12-10", "2026-12-01"},
		{"", "2026-12-01"},
		{"2026-12-01", ""},
		{"2026-12-01T00:00:00Z", "2026-12-02"},
	}
	for _, pair := range invalid {
		if _, err := st.Calendar(uid, pair[0], pair[1]); !errors.Is(err, ErrBadRequest) {
			t.Fatalf("Calendar(%q,%q) err=%v, want ErrBadRequest", pair[0], pair[1], err)
		}
	}
	if _, err := st.Calendar(uid, "2024-01-01", "2026-01-02"); !errors.Is(err, ErrBadRequest) || !strings.Contains(err.Error(), "range too wide") {
		t.Fatalf("Calendar 732 days err=%v, want ErrBadRequest range too wide", err)
	}
	if _, err := st.Calendar(uid, "2024-01-01", "2026-01-01"); err != nil {
		t.Fatalf("Calendar 731 days err=%v, want nil", err)
	}
	if _, err := st.Calendar(uid, "2026-12-15", "2026-12-15"); err != nil {
		t.Fatalf("Calendar single day err=%v, want nil", err)
	}
}

func TestCalendarTasksScheduleAndSeries(t *testing.T) {
	st := newOwnerTimezoneTestStore(t, time.Date(2026, 12, 1, 8, 12, 0, 0, time.UTC))
	uid := createOwnerTimezoneTestUser(t, st, "calc@example.com", "calc", "Africa/Cairo")

	createTask := func(in CreateInput) Task {
		t.Helper()
		in.UserID = uid
		task, _, err := st.CreateTask(in)
		if err != nil {
			t.Fatal(err)
		}
		return task
	}

	openInRange := createTask(CreateInput{Title: "Open in range", DueAt: calPtr("2026-12-10")})
	openOutside := createTask(CreateInput{Title: "Open outside", DueAt: calPtr("2026-12-20")})
	deferred := createTask(CreateInput{Title: "Deferred into range", DueAt: calPtr("2026-12-01")})
	if _, err := st.Transition(deferred.ID, TransitionInput{UserID: uid, Action: "defer", DeferredUntil: "2026-12-12"}); err != nil {
		t.Fatal(err)
	}

	root := createTask(CreateInput{Title: "Daily series", DueAt: calPtr("2026-11-28"), Recurrence: "daily"})
	if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
		t.Fatal(err)
	}
	var childID int64
	if err := st.DB.QueryRow(`SELECT id FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, root.ID).Scan(&childID); err != nil {
		t.Fatal(err)
	}
	child, err := getTaskDB(st.DB, uid, childID)
	if err != nil {
		t.Fatal(err)
	}

	// A series with no open/deferred instance must not be returned.
	endedRoot := createTask(CreateInput{Title: "Ended series", DueAt: calPtr("2026-11-01"), Recurrence: "daily"})
	if _, err := st.Transition(endedRoot.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
		t.Fatal(err)
	}
	var endedChildID int64
	if err := st.DB.QueryRow(`SELECT id FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, endedRoot.ID).Scan(&endedChildID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Transition(endedChildID, TransitionInput{UserID: uid, Action: "abandon", Reason: "no longer needed"}); err != nil {
		t.Fatal(err)
	}

	cal, err := st.Calendar(uid, "2026-12-10", "2026-12-12")
	if err != nil {
		t.Fatal(err)
	}
	if cal.Timezone != "Africa/Cairo" {
		t.Fatalf("timezone=%q want Africa/Cairo", cal.Timezone)
	}
	taskIDs := map[int64]bool{}
	for _, task := range cal.Tasks {
		taskIDs[task.ID] = true
	}
	if !taskIDs[openInRange.ID] || !taskIDs[deferred.ID] {
		t.Fatalf("tasks=%+v want openInRange=%d deferred=%d", cal.Tasks, openInRange.ID, deferred.ID)
	}
	if taskIDs[openOutside.ID] || taskIDs[root.ID] || taskIDs[child.ID] {
		t.Fatalf("unexpected tasks in range: %+v", cal.Tasks)
	}
	if len(cal.Tasks) != 2 {
		t.Fatalf("tasks len=%d want 2: %+v", len(cal.Tasks), cal.Tasks)
	}

	// Deferring removes the task from its old due date.
	oldDay, err := st.Calendar(uid, "2026-12-01", "2026-12-01")
	if err != nil {
		t.Fatal(err)
	}
	for _, task := range oldDay.Tasks {
		if task.ID == deferred.ID {
			t.Fatalf("deferred task still scheduled on old due date: %+v", task)
		}
	}

	if len(cal.Series) != 1 {
		t.Fatalf("series len=%d want 1: %+v", len(cal.Series), cal.Series)
	}
	series := cal.Series[0]
	if series.RootID != root.ID || series.Recurrence != "daily" {
		t.Fatalf("series root=%d recurrence=%q want %d daily", series.RootID, series.Recurrence, root.ID)
	}
	if series.RootTask.ID != root.ID {
		t.Fatalf("root_task id=%d want %d", series.RootTask.ID, root.ID)
	}
	if series.Latest == nil || series.Latest.ID != child.ID {
		t.Fatalf("latest=%+v want child %d", series.Latest, child.ID)
	}
	if len(series.Occurrences) != 0 {
		t.Fatalf("occurrences in 12-10..12-12=%+v want none: both persisted occurrences fall outside the range", series.Occurrences)
	}
	// Occurrences travel only for the requested range; root metadata and the
	// latest actionable occurrence still come from the whole series.
	occurrenceDays, err := st.Calendar(uid, "2026-11-28", "2026-11-29")
	if err != nil {
		t.Fatal(err)
	}
	if len(occurrenceDays.Series) != 1 {
		t.Fatalf("series for 11-28..11-29 len=%d want 1", len(occurrenceDays.Series))
	}
	rangeSeries := occurrenceDays.Series[0]
	if rangeSeries.RootID != root.ID {
		t.Fatalf("root_id=%d want %d even though the root date is in range", rangeSeries.RootID, root.ID)
	}
	if rangeSeries.Latest == nil || rangeSeries.Latest.ID != child.ID {
		t.Fatalf("latest=%+v want child %d", rangeSeries.Latest, child.ID)
	}
	if len(rangeSeries.Occurrences) != 2 {
		t.Fatalf("occurrences=%+v want 2", rangeSeries.Occurrences)
	}
	if rangeSeries.Occurrences[0].ID != root.ID || rangeSeries.Occurrences[0].InstanceDate != "2026-11-28" || rangeSeries.Occurrences[0].Status != "done" {
		t.Fatalf("occurrence[0]=%+v want root done on 2026-11-28", rangeSeries.Occurrences[0])
	}
	if rangeSeries.Occurrences[1].ID != child.ID || rangeSeries.Occurrences[1].InstanceDate != "2026-11-29" || rangeSeries.Occurrences[1].Status != "open" {
		t.Fatalf("occurrence[1]=%+v want child open on 2026-11-29", rangeSeries.Occurrences[1])
	}
}

func TestCalendarActivityTimezoneBoundariesAndIsolation(t *testing.T) {
	st := newOwnerTimezoneTestStore(t, time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC))
	uidA := createOwnerTimezoneTestUser(t, st, "cala@example.com", "cala", "Africa/Cairo")
	uidB := createOwnerTimezoneTestUser(t, st, "calb@example.com", "calb", "UTC")

	taskA := insertOwnerTimezoneTestTask(t, st, uidA, ownerTimezoneTaskFixture{title: "Cairo task", status: "done", dueAt: "2026-12-05"})
	taskB := insertOwnerTimezoneTestTask(t, st, uidB, ownerTimezoneTaskFixture{title: "UTC task", status: "done", dueAt: "2026-12-05"})

	insertActivity := func(taskID int64, event string, created string) int64 {
		t.Helper()
		res, err := st.DB.Exec(`INSERT INTO activity_log(task_id,event,note,seq,created_at) VALUES(?,?,?,?,?)`, taskID, event, "", 0, created)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	firstIncluded := insertActivity(taskA, "completed", "2026-11-30T22:30:00Z")
	secondIncluded := insertActivity(taskA, "reopened", "2026-12-15T21:59:59Z")
	excludedLate := insertActivity(taskA, "completed", "2026-12-15T22:00:00Z")
	excludedEarly := insertActivity(taskA, "created", "2026-11-30T21:59:59Z")
	otherUser := insertActivity(taskB, "completed", "2026-12-05T10:00:00Z")

	calA, err := st.Calendar(uidA, "2026-12-01", "2026-12-15")
	if err != nil {
		t.Fatal(err)
	}
	if len(calA.Activity) != 2 {
		t.Fatalf("activity len=%d want 2: %+v", len(calA.Activity), calA.Activity)
	}
	if calA.Activity[0].ID != firstIncluded || calA.Activity[1].ID != secondIncluded {
		t.Fatalf("activity order ids=%d,%d want %d,%d", calA.Activity[0].ID, calA.Activity[1].ID, firstIncluded, secondIncluded)
	}
	for _, act := range calA.Activity {
		if act.TaskID != taskA || act.Task.ID != taskA || act.Task.Title != "Cairo task" {
			t.Fatalf("activity task not joined: %+v", act)
		}
		if act.ID == excludedLate || act.ID == excludedEarly || act.ID == otherUser {
			t.Fatalf("unexpected activity row returned: %+v", act)
		}
	}
	if len(calA.Tasks) != 1 || calA.Tasks[0].ID != taskA {
		t.Fatalf("Cairo tasks=%+v want only task %d", calA.Tasks, taskA)
	}

	calB, err := st.Calendar(uidB, "2026-12-01", "2026-12-15")
	if err != nil {
		t.Fatal(err)
	}
	if len(calB.Activity) != 1 || calB.Activity[0].ID != otherUser {
		t.Fatalf("UTC activity=%+v want only row %d", calB.Activity, otherUser)
	}
	if len(calB.Tasks) != 1 || calB.Tasks[0].ID != taskB {
		t.Fatalf("UTC tasks=%+v want only task %d", calB.Tasks, taskB)
	}
}

func TestRecurrenceEndDateCreateUpdateAndInclusivity(t *testing.T) {
	st := newOwnerTimezoneTestStore(t, time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC))
	uid := createOwnerTimezoneTestUser(t, st, "calend@example.com", "calend", "UTC")

	invalidCases := []struct {
		name string
		in   CreateInput
	}{
		{name: "impossible day", in: CreateInput{Title: "Bad day", Recurrence: "daily", DueAt: calPtr("2026-12-01"), RecurrenceEndDate: calPtr("2026-02-30")}},
		{name: "loose format", in: CreateInput{Title: "Loose", Recurrence: "daily", DueAt: calPtr("2026-12-01"), RecurrenceEndDate: calPtr("2026-12-1")}},
		{name: "invalid month", in: CreateInput{Title: "Month", Recurrence: "daily", DueAt: calPtr("2026-12-01"), RecurrenceEndDate: calPtr("2026-13-01")}},
		{name: "before initial due date", in: CreateInput{Title: "Before due", Recurrence: "daily", DueAt: calPtr("2026-12-01"), RecurrenceEndDate: calPtr("2026-11-30")}},
		{name: "before today for undated series", in: CreateInput{Title: "Before today", Recurrence: "daily", RecurrenceEndDate: calPtr("2026-11-30")}},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			tc.in.UserID = uid
			if _, _, err := st.CreateTask(tc.in); !errors.Is(err, ErrBadRequest) {
				t.Fatalf("CreateTask err=%v want ErrBadRequest", err)
			}
		})
	}

	created, _, err := st.CreateTask(CreateInput{UserID: uid, Title: "Ended series", Recurrence: "daily", DueAt: calPtr("2026-12-01"), RecurrenceEndDate: calPtr("2026-12-03")})
	if err != nil {
		t.Fatal(err)
	}
	if created.RecurrenceEndDate == nil || *created.RecurrenceEndDate != "2026-12-03" {
		t.Fatalf("recurrence_end_date=%v want 2026-12-03", created.RecurrenceEndDate)
	}

	badPatch := calPtr("2026-02-30")
	if _, err := st.UpdateTask(created.ID, UpdateInput{UserID: uid, RecurrenceEndDate: badPatch}); !errors.Is(err, ErrBadRequest) {
		t.Fatalf("UpdateTask invalid end date err=%v want ErrBadRequest", err)
	}
	goodPatch := calPtr("2026-12-10")
	updated, err := st.UpdateTask(created.ID, UpdateInput{UserID: uid, RecurrenceEndDate: goodPatch})
	if err != nil {
		t.Fatal(err)
	}
	if updated.RecurrenceEndDate == nil || *updated.RecurrenceEndDate != "2026-12-10" {
		t.Fatalf("updated recurrence_end_date=%v want 2026-12-10", updated.RecurrenceEndDate)
	}
	cleared, err := st.UpdateTask(created.ID, UpdateInput{UserID: uid, RecurrenceEndDate: calPtr("")})
	if err != nil {
		t.Fatal(err)
	}
	if cleared.RecurrenceEndDate != nil {
		t.Fatalf("cleared recurrence_end_date=%v want nil", *cleared.RecurrenceEndDate)
	}

	// Reset the end date to the inclusive boundary and walk the series.
	boundary := calPtr("2026-12-03")
	if _, err := st.UpdateTask(created.ID, UpdateInput{UserID: uid, RecurrenceEndDate: boundary}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Transition(created.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
		t.Fatal(err)
	}
	var child2Date string
	if err := st.DB.QueryRow(`SELECT instance_date FROM tasks WHERE user_id=? AND instance_of_id=? ORDER BY instance_date ASC LIMIT 1`, uid, created.ID).Scan(&child2Date); err != nil {
		t.Fatal(err)
	}
	if child2Date != "2026-12-02" {
		t.Fatalf("first spawned instance_date=%q want 2026-12-02", child2Date)
	}
	var childID int64
	if err := st.DB.QueryRow(`SELECT id FROM tasks WHERE user_id=? AND instance_of_id=? AND instance_date='2026-12-02'`, uid, created.ID).Scan(&childID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Transition(childID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
		t.Fatal(err)
	}
	var child3ID int64
	if err := st.DB.QueryRow(`SELECT id FROM tasks WHERE user_id=? AND instance_of_id=? AND instance_date='2026-12-03'`, uid, created.ID).Scan(&child3ID); err != nil {
		t.Fatalf("inclusive end date did not spawn 2026-12-03: %v", err)
	}
	if _, err := st.Transition(child3ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, created.ID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("children after end date=%d want 2 (no 2026-12-04)", count)
	}
}

func TestSpawnNextDoesNotDuplicateSuccessor(t *testing.T) {
	t.Run("fixed anchor", func(t *testing.T) {
		st := newOwnerTimezoneTestStore(t, time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC))
		uid := createOwnerTimezoneTestUser(t, st, "caldupfix@example.com", "caldupfix", "UTC")
		root, _, err := st.CreateTask(CreateInput{UserID: uid, Title: "Fixed duplicate check", Recurrence: "daily", DueAt: calPtr("2026-12-01")})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
			t.Fatal(err)
		}
		if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "reopen"}); err != nil {
			t.Fatal(err)
		}
		if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
			t.Fatal(err)
		}
		var children int
		if err := st.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, root.ID).Scan(&children); err != nil {
			t.Fatal(err)
		}
		if children != 1 {
			t.Fatalf("children after reopen+complete=%d want 1", children)
		}
		var childID int64
		if err := st.DB.QueryRow(`SELECT id FROM tasks WHERE user_id=? AND instance_of_id=? AND instance_date='2026-12-02'`, uid, root.ID).Scan(&childID); err != nil {
			t.Fatal(err)
		}
		if _, err := st.Transition(childID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
			t.Fatal(err)
		}
		if err := st.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, root.ID).Scan(&children); err != nil {
			t.Fatal(err)
		}
		if children != 2 {
			t.Fatalf("children after completing successor=%d want 2", children)
		}
		var nextDate string
		if err := st.DB.QueryRow(`SELECT instance_date FROM tasks WHERE user_id=? AND instance_of_id=? AND instance_date='2026-12-03'`, uid, root.ID).Scan(&nextDate); err != nil {
			t.Fatalf("successor completion did not spawn 2026-12-03: %v", err)
		}
	})

	t.Run("completion anchor", func(t *testing.T) {
		now := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
		st := newOwnerTimezoneTestStore(t, now)
		uid := createOwnerTimezoneTestUser(t, st, "caldupcomp@example.com", "caldupcomp", "UTC")
		root, _, err := st.CreateTask(CreateInput{UserID: uid, Title: "Completion duplicate check", Recurrence: "daily", RecurrenceAnchor: calPtr("completion"), DueAt: calPtr("2026-12-01")})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
			t.Fatal(err)
		}
		if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "reopen"}); err != nil {
			t.Fatal(err)
		}
		if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
			t.Fatal(err)
		}
		var children int
		if err := st.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, root.ID).Scan(&children); err != nil {
			t.Fatal(err)
		}
		if children != 1 {
			t.Fatalf("completion-anchor children after reopen+complete=%d want 1", children)
		}
		var childID int64
		if err := st.DB.QueryRow(`SELECT id FROM tasks WHERE user_id=? AND instance_of_id=? AND instance_date='2026-12-02'`, uid, root.ID).Scan(&childID); err != nil {
			t.Fatal(err)
		}
		st.Now = func() time.Time { return time.Date(2026, 12, 2, 8, 0, 0, 0, time.UTC) }
		if _, err := st.Transition(childID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
			t.Fatal(err)
		}
		if err := st.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, root.ID).Scan(&children); err != nil {
			t.Fatal(err)
		}
		if children != 2 {
			t.Fatalf("completion-anchor children after successor completion=%d want 2", children)
		}
		if err := st.DB.QueryRow(`SELECT id FROM tasks WHERE user_id=? AND instance_of_id=? AND instance_date='2026-12-03'`, uid, root.ID).Scan(&childID); err != nil {
			t.Fatalf("completion-anchor successor completion did not spawn 2026-12-03: %v", err)
		}
	})
}

type seriesMember struct {
	ID           int64
	InstanceDate string
	DueAt        string
	Status       string
}

func seriesMembers(t *testing.T, st *Store, uid, rootID int64) []seriesMember {
	t.Helper()
	rows, err := st.DB.Query(`SELECT id, COALESCE(instance_date,''), COALESCE(due_at,''), status FROM tasks WHERE user_id=? AND (id=? OR instance_of_id=?) ORDER BY COALESCE(instance_date,''), id`, uid, rootID, rootID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []seriesMember
	for rows.Next() {
		var m seriesMember
		if err := rows.Scan(&m.ID, &m.InstanceDate, &m.DueAt, &m.Status); err != nil {
			t.Fatal(err)
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestReopenAndRecompleteOnDifferentDateKeepsOneChain(t *testing.T) {
	for _, anchor := range []string{"completion", "fixed"} {
		t.Run(anchor+" anchor", func(t *testing.T) {
			st := newOwnerTimezoneTestStore(t, time.Date(2027, 1, 1, 9, 0, 0, 0, time.UTC))
			uid := createOwnerTimezoneTestUser(t, st, "calrecomp"+anchor+"@example.com", "calrecomp"+anchor, "UTC")
			root, _, err := st.CreateTask(CreateInput{UserID: uid, Title: "Daily check-in", Recurrence: "daily", RecurrenceAnchor: calPtr(anchor), DueAt: calPtr("2027-01-01")})
			if err != nil {
				t.Fatal(err)
			}

			st.Now = func() time.Time { return time.Date(2027, 1, 1, 10, 0, 0, 0, time.UTC) }
			if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
				t.Fatal(err)
			}
			members := seriesMembers(t, st, uid, root.ID)
			if len(members) != 2 {
				t.Fatalf("after first completion members=%v want root + 2027-01-02", members)
			}
			jan2 := members[1]
			if jan2.InstanceDate != "2027-01-02" || jan2.DueAt != "2027-01-02" || jan2.Status != "open" {
				t.Fatalf("first successor=%+v want open 2027-01-02", jan2)
			}

			if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "reopen"}); err != nil {
				t.Fatal(err)
			}
			st.Now = func() time.Time { return time.Date(2027, 1, 5, 10, 0, 0, 0, time.UTC) }
			if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
				t.Fatal(err)
			}

			members = seriesMembers(t, st, uid, root.ID)
			if len(members) != 2 {
				t.Fatalf("after reopen+re-complete on 2027-01-05 members=%v want the same two members (no new successor)", members)
			}
			if members[1].ID != jan2.ID || members[1].InstanceDate != "2027-01-02" || members[1].DueAt != "2027-01-02" || members[1].Status != "open" {
				t.Fatalf("persisted successor changed: got %+v want unchanged %+v", members[1], jan2)
			}
			for _, m := range members {
				if m.InstanceDate == "2027-01-06" {
					t.Fatalf("re-completion on 2027-01-05 branched the chain with a 2027-01-06 occurrence: %+v", members)
				}
			}

			// Completing the actual successor must still generate its legitimate next occurrence.
			if _, err := st.Transition(jan2.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
				t.Fatal(err)
			}
			members = seriesMembers(t, st, uid, root.ID)
			if len(members) != 3 {
				t.Fatalf("after completing the 2027-01-02 successor members=%v want 3", members)
			}
			last := members[2]
			wantNext := "2027-01-03"
			if anchor == "completion" {
				wantNext = "2027-01-06"
			}
			if last.InstanceDate != wantNext || last.Status != "open" {
				t.Fatalf("successor completion spawned %+v want open %s", last, wantNext)
			}
		})
	}
}

func TestCalendarSeriesOccurrencesAreRangeScoped(t *testing.T) {
	st := newOwnerTimezoneTestStore(t, time.Date(2021, 1, 1, 8, 0, 0, 0, time.UTC))
	uid := createOwnerTimezoneTestUser(t, st, "calcalsize@example.com", "calcalsize", "UTC")
	root, _, err := st.CreateTask(CreateInput{UserID: uid, Title: "Daily five years", Recurrence: "daily", DueAt: calPtr("2021-01-01")})
	if err != nil {
		t.Fatal(err)
	}
	const stamp = "2021-01-01T00:00:00Z"
	inserted := 0
	next := time.Date(2021, 1, 1, 0, 0, 0, 0, time.UTC)
	lastOpen := "2026-12-31"
	for i := 0; i < 2200; i++ {
		next = next.AddDate(0, 0, 1)
		date := next.Format("2006-01-02")
		if date > lastOpen {
			break
		}
		status := "done"
		completedAt := any(stamp)
		if date == lastOpen {
			status = "open"
			completedAt = nil
		}
		if _, err := st.DB.Exec(`INSERT INTO tasks(user_id,title,status,priority,due_at,recurrence,recurrence_anchor,instance_of_id,instance_date,completed_at,seq,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			uid, "Daily five years", status, "none", date, "daily", "fixed", root.ID, date, completedAt, i+10, stamp, stamp); err != nil {
			t.Fatal(err)
		}
		inserted++
	}

	res, err := st.Calendar(uid, "2026-12-01", "2026-12-07")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Series) != 1 {
		t.Fatalf("series=%d want 1", len(res.Series))
	}
	series := res.Series[0]
	if series.RootID != root.ID {
		t.Fatalf("root_id=%d want %d (root stays resolvable outside the range)", series.RootID, root.ID)
	}
	if series.Latest == nil || series.Latest.DueAt == nil || *series.Latest.DueAt != lastOpen {
		t.Fatalf("latest=%+v want the open %s occurrence", series.Latest, lastOpen)
	}
	payload, err := json.Marshal(res)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("persisted instances=%d, occurrences returned=%d, response bytes=%d", inserted+1, len(series.Occurrences), len(payload))
	for _, occ := range series.Occurrences {
		if occ.InstanceDate < "2026-12-01" || occ.InstanceDate > "2026-12-07" {
			t.Fatalf("occurrence %s is outside the requested range", occ.InstanceDate)
		}
	}
	if len(series.Occurrences) != 7 {
		t.Fatalf("occurrences in range=%d want 7 (%v)", len(series.Occurrences), series.Occurrences)
	}
	if len(payload) > 8*1024 {
		t.Fatalf("calendar response for a one-week range is %d bytes; expected a range-scoped payload under 8 KiB", len(payload))
	}
}

func TestStopResumeSeriesStore(t *testing.T) {
	st := newOwnerTimezoneTestStore(t, time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC))
	uid := createOwnerTimezoneTestUser(t, st, "calstop@example.com", "calstop", "UTC")
	root, _, err := st.CreateTask(CreateInput{UserID: uid, Title: "Stop resume", Recurrence: "daily", DueAt: calPtr("2026-12-01"), RecurrenceEndDate: calPtr("2026-12-05")})
	if err != nil {
		t.Fatal(err)
	}
	stopped, err := st.StopSeries(uid, root.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stopped.SeriesStoppedAt == nil {
		t.Fatal("stop-series did not set series_stopped_at")
	}
	if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
		t.Fatal(err)
	}
	var children int
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, root.ID).Scan(&children); err != nil {
		t.Fatal(err)
	}
	if children != 0 {
		t.Fatalf("stopped series spawned %d children", children)
	}
	resumed, err := st.ResumeSeries(uid, root.ID)
	if err != nil {
		t.Fatal(err)
	}
	if resumed.SeriesStoppedAt != nil {
		t.Fatal("resume-series did not clear series_stopped_at")
	}
	if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "reopen"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Transition(root.ID, TransitionInput{UserID: uid, Action: "complete"}); err != nil {
		t.Fatal(err)
	}
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND instance_of_id=?`, uid, root.ID).Scan(&children); err != nil {
		t.Fatal(err)
	}
	if children != 1 {
		t.Fatalf("resumed series spawned %d children want 1", children)
	}
}
