package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"donelog/internal/store"
)

func getCalendarRaw(t *testing.T, env *testEnv, from, to, cookie string) (*http.Response, []byte) {
	t.Helper()
	resp, err := env.do("GET", "/api/calendar?from="+url.QueryEscape(from)+"&to="+url.QueryEscape(to), nil, cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp, body
}

func TestCalendarEndpointAuthValidationAndEmptyShape(t *testing.T) {
	env := setup(t)

	resp, err := env.do("GET", "/api/calendar?from=2026-12-01&to=2026-12-31", nil, "bogus-cookie")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated calendar status=%d want 401", resp.StatusCode)
	}

	badRanges := []struct {
		from, to string
		wantBody string
	}{
		{from: "2026-02-30", to: "2026-03-01"},
		{from: "2026-12-1", to: "2026-12-02"},
		{from: "2026-12-31", to: "2026-12-01"},
		{from: "2024-01-01", to: "2026-01-02", wantBody: "range too wide"},
	}
	for _, tc := range badRanges {
		resp, body := getCalendarRaw(t, env, tc.from, tc.to, "")
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("calendar %s..%s status=%d body=%s want 400", tc.from, tc.to, resp.StatusCode, body)
		}
		if tc.wantBody != "" && !strings.Contains(string(body), tc.wantBody) {
			t.Fatalf("calendar %s..%s body=%s want %q", tc.from, tc.to, body, tc.wantBody)
		}
	}

	resp, body := getCalendarRaw(t, env, "2026-12-01", "2026-12-31", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("calendar valid status=%d body=%s", resp.StatusCode, body)
	}
	var raw map[string]any
	if err := json.Unmarshal(body, &raw); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"tasks", "series", "activity"} {
		arr, ok := raw[key].([]any)
		if !ok || arr == nil {
			t.Fatalf("%s=%v want non-nil empty array", key, raw[key])
		}
		if len(arr) != 0 {
			t.Fatalf("%s len=%d want 0", key, len(arr))
		}
	}
	if raw["from"] != "2026-12-01" || raw["to"] != "2026-12-31" || raw["timezone"] != "UTC" {
		t.Fatalf("unexpected envelope: %+v", raw)
	}

	resp, body = getCalendarRaw(t, env, "2024-01-01", "2026-01-01", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("731-day range status=%d body=%s want 200", resp.StatusCode, body)
	}
}

func TestCalendarEndpointTimezoneSeriesAndIsolation(t *testing.T) {
	env := setup(t)
	resp, err := env.do("PUT", "/api/me/timezone", map[string]string{"timezone": "Africa/Cairo"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update timezone status=%d", resp.StatusCode)
	}

	inRange := env.create("In range", map[string]any{"due_at": "2026-12-05"})
	deferredTask := env.create("Deferred into range", map[string]any{"due_at": "2026-12-01"})
	resp, err = env.do("POST", fmt.Sprintf("/api/tasks/%d/defer", deferredTask.Task.ID), map[string]any{"deferred_until": "2026-12-12"}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("defer status=%d", resp.StatusCode)
	}
	outside := env.create("Outside range", map[string]any{"due_at": "2026-12-20"})
	daily := env.create("Daily series", map[string]any{"due_at": "2026-11-28", "recurrence": "daily"})
	resp, err = env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", daily.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("complete daily status=%d", resp.StatusCode)
	}

	insertActivity := func(created string) int64 {
		t.Helper()
		res, err := env.store.DB.Exec(`INSERT INTO activity_log(task_id,event,note,seq,created_at) VALUES(?,?,?,?,?)`, inRange.Task.ID, "completed", "", 0, created)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	excludedEarly := insertActivity("2026-11-30T21:59:59Z")
	includedFirst := insertActivity("2026-11-30T22:30:00Z")
	includedLast := insertActivity("2026-12-15T21:59:59Z")
	excludedLate := insertActivity("2026-12-15T22:00:00Z")

	resp, body := getCalendarRaw(t, env, "2026-12-01", "2026-12-15", "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("calendar status=%d body=%s", resp.StatusCode, body)
	}
	var cal store.CalendarRange
	if err := json.Unmarshal(body, &cal); err != nil {
		t.Fatalf("decode calendar: %v body=%s", err, body)
	}
	if cal.Timezone != "Africa/Cairo" {
		t.Fatalf("timezone=%q want Africa/Cairo", cal.Timezone)
	}
	taskSeen := map[int64]bool{}
	for _, task := range cal.Tasks {
		taskSeen[task.ID] = true
	}
	if len(cal.Tasks) != 2 || !taskSeen[inRange.Task.ID] || !taskSeen[deferredTask.Task.ID] {
		t.Fatalf("tasks=%+v want in-range and deferred tasks only", cal.Tasks)
	}
	if taskSeen[outside.Task.ID] || taskSeen[daily.Task.ID] {
		t.Fatalf("unexpected tasks in range: %+v", cal.Tasks)
	}
	if len(cal.Series) != 1 {
		t.Fatalf("series len=%d want 1: %+v", len(cal.Series), cal.Series)
	}
	series := cal.Series[0]
	if series.RootID != daily.Task.ID || series.Recurrence != "daily" {
		t.Fatalf("series root=%d recurrence=%q want %d daily", series.RootID, series.Recurrence, daily.Task.ID)
	}
	if series.RootTask.ID != daily.Task.ID || series.Latest == nil || series.Latest.InstanceDate == nil || *series.Latest.InstanceDate != "2026-11-29" {
		t.Fatalf("series root/latest unexpected: %+v latest=%+v", series.RootTask, series.Latest)
	}
	if len(series.Occurrences) != 0 {
		t.Fatalf("series occurrences in 12-01..12-15=%+v want none: both persisted occurrences are outside the range", series.Occurrences)
	}
	narrowResp, narrowBody := getCalendarRaw(t, env, "2026-11-28", "2026-11-29", "")
	if narrowResp.StatusCode != http.StatusOK {
		t.Fatalf("narrow calendar status=%d body=%s", narrowResp.StatusCode, narrowBody)
	}
	var narrow store.CalendarRange
	if err := json.Unmarshal(narrowBody, &narrow); err != nil {
		t.Fatalf("decode narrow calendar: %v body=%s", err, narrowBody)
	}
	if len(narrow.Series) != 1 || len(narrow.Series[0].Occurrences) != 2 || narrow.Series[0].Occurrences[0].InstanceDate != "2026-11-28" || narrow.Series[0].Occurrences[1].InstanceDate != "2026-11-29" {
		t.Fatalf("narrow series occurrences=%+v want 2026-11-28 then 2026-11-29", narrow.Series)
	}
	if narrow.Series[0].RootID != daily.Task.ID || narrow.Series[0].Latest == nil || narrow.Series[0].Latest.InstanceDate == nil || *narrow.Series[0].Latest.InstanceDate != "2026-11-29" {
		t.Fatalf("narrow series root/latest unexpected: %+v", narrow.Series[0])
	}
	if len(cal.Activity) != 2 {
		t.Fatalf("activity len=%d want 2: %+v", len(cal.Activity), cal.Activity)
	}
	if cal.Activity[0].ID != includedFirst || cal.Activity[1].ID != includedLast {
		t.Fatalf("activity order ids=%d,%d want %d,%d", cal.Activity[0].ID, cal.Activity[1].ID, includedFirst, includedLast)
	}
	for _, act := range cal.Activity {
		if act.TaskID != inRange.Task.ID || act.Task.ID != inRange.Task.ID {
			t.Fatalf("activity missing associated task: %+v", act)
		}
		if act.ID == excludedEarly || act.ID == excludedLate {
			t.Fatalf("activity outside Cairo range returned: %+v", act)
		}
	}

	otherCookie := signupAs(t, env, "calother@example.com", "calother", "password123")
	resp2, body2 := getCalendarRaw(t, env, "2026-12-01", "2026-12-15", otherCookie)
	if resp2.StatusCode != http.StatusOK {
		t.Fatalf("second account calendar status=%d body=%s", resp2.StatusCode, body2)
	}
	var otherCal store.CalendarRange
	if err := json.Unmarshal(body2, &otherCal); err != nil {
		t.Fatalf("decode second calendar: %v", err)
	}
	if len(otherCal.Tasks) != 0 || len(otherCal.Series) != 0 || len(otherCal.Activity) != 0 {
		t.Fatalf("second account leaked data: %+v", otherCal)
	}
}

func TestTaskRecurrenceEndDateAPI(t *testing.T) {
	env := setup(t)

	postTask := func(body map[string]any) (int, taskResp) {
		t.Helper()
		body["title"] = "End date task"
		resp, err := env.do("POST", "/api/tasks", body, "")
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out taskResp
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatalf("decode task: %v", err)
		}
		return resp.StatusCode, out
	}
	if status, _ := postTask(map[string]any{"due_at": "2026-12-01", "recurrence": "daily", "recurrence_end_date": "2026-02-30"}); status != http.StatusBadRequest {
		t.Fatalf("invalid end date create status=%d want 400", status)
	}
	if status, _ := postTask(map[string]any{"due_at": "2026-12-01", "recurrence": "daily", "recurrence_end_date": "2026-11-30"}); status != http.StatusBadRequest {
		t.Fatalf("end date before initial create status=%d want 400", status)
	}
	status, created := postTask(map[string]any{"due_at": "2026-12-01", "recurrence": "daily", "recurrence_end_date": "2026-12-03"})
	if status != http.StatusCreated {
		t.Fatalf("valid end date create status=%d want 201", status)
	}
	if created.Task.RecurrenceEndDate == nil || *created.Task.RecurrenceEndDate != "2026-12-03" {
		t.Fatalf("created recurrence_end_date=%v want 2026-12-03", created.Task.RecurrenceEndDate)
	}

	patchTask := func(id int64, body map[string]any) (int, taskResp) {
		t.Helper()
		resp, err := env.do("PATCH", fmt.Sprintf("/api/tasks/%d", id), body, "")
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out taskResp
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatalf("decode patched task: %v", err)
		}
		return resp.StatusCode, out
	}
	if status, _ := patchTask(created.Task.ID, map[string]any{"recurrence_end_date": "2026-13-01"}); status != http.StatusBadRequest {
		t.Fatalf("invalid end date update status=%d want 400", status)
	}
	status, patched := patchTask(created.Task.ID, map[string]any{"recurrence_end_date": "2026-12-10"})
	if status != http.StatusOK || patched.Task.RecurrenceEndDate == nil || *patched.Task.RecurrenceEndDate != "2026-12-10" {
		t.Fatalf("valid end date update status=%d task=%+v", status, patched.Task)
	}
	status, cleared := patchTask(created.Task.ID, map[string]any{"recurrence_end_date": ""})
	if status != http.StatusOK || cleared.Task.RecurrenceEndDate != nil {
		t.Fatalf("clear end date update status=%d end=%v want nil", status, cleared.Task.RecurrenceEndDate)
	}
	status, repatched := patchTask(created.Task.ID, map[string]any{"recurrence_end_date": "2026-12-10"})
	if status != http.StatusOK || repatched.Task.RecurrenceEndDate == nil {
		t.Fatalf("re-set end date update status=%d task=%+v", status, repatched.Task)
	}
	status, nullCleared := patchTask(created.Task.ID, map[string]any{"recurrence_end_date": nil})
	if status != http.StatusOK || nullCleared.Task.RecurrenceEndDate != nil {
		t.Fatalf("null end date update status=%d end=%v want nil", status, nullCleared.Task.RecurrenceEndDate)
	}

	endTask := env.create("Inclusive series", map[string]any{"due_at": "2026-12-01", "recurrence": "daily", "recurrence_end_date": "2026-12-03"})
	complete := func(id int64) {
		t.Helper()
		resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", id), map[string]any{}, "")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("complete %d status=%d", id, resp.StatusCode)
		}
	}
	complete(endTask.Task.ID)
	children := seriesChildren(t, env, endTask.Task.ID)
	if childID, ok := children["2026-12-02"]; !ok || childID == 0 {
		t.Fatalf("expected spawned 2026-12-02, got %v", children)
	}
	complete(children["2026-12-02"])
	children = seriesChildren(t, env, endTask.Task.ID)
	if childID, ok := children["2026-12-03"]; !ok || childID == 0 {
		t.Fatalf("end date not inclusive, expected spawned 2026-12-03, got %v", children)
	}
	complete(children["2026-12-03"])
	children = seriesChildren(t, env, endTask.Task.ID)
	if len(children) != 2 {
		t.Fatalf("children after inclusive end=%v want exactly 12-02 and 12-03", children)
	}
}

func seriesChildren(t *testing.T, env *testEnv, rootID int64) map[string]int64 {
	t.Helper()
	rows, err := env.store.DB.Query(`SELECT instance_date,id FROM tasks WHERE instance_of_id=?`, rootID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var date string
		var id int64
		if err := rows.Scan(&date, &id); err != nil {
			t.Fatal(err)
		}
		out[date] = id
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestCompleteReopenDoesNotDuplicateSuccessorAPI(t *testing.T) {
	env := setup(t)
	post := func(id int64, action string) {
		t.Helper()
		resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/%s", id, action), map[string]any{}, "")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("%s %d status=%d", action, id, resp.StatusCode)
		}
	}

	fixed := env.create("Fixed duplicate", map[string]any{"due_at": "2026-12-01", "recurrence": "daily"})
	post(fixed.Task.ID, "complete")
	post(fixed.Task.ID, "reopen")
	post(fixed.Task.ID, "complete")
	children := seriesChildren(t, env, fixed.Task.ID)
	if len(children) != 1 || children["2026-12-02"] == 0 {
		t.Fatalf("fixed reopen+complete children=%v want exactly 2026-12-02", children)
	}
	var completedRows int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM activity_log WHERE task_id=? AND event='completed'`, fixed.Task.ID).Scan(&completedRows); err != nil {
		t.Fatal(err)
	}
	if completedRows != 2 {
		t.Fatalf("completed activity rows=%d want 2 (history kept)", completedRows)
	}
	post(children["2026-12-02"], "complete")
	children = seriesChildren(t, env, fixed.Task.ID)
	if len(children) != 2 || children["2026-12-03"] == 0 {
		t.Fatalf("completing successor children=%v want 12-02 and 12-03", children)
	}

	completion := env.create("Completion duplicate", map[string]any{"due_at": "2026-12-01", "recurrence": "daily", "recurrence_anchor": "completion"})
	post(completion.Task.ID, "complete")
	post(completion.Task.ID, "reopen")
	post(completion.Task.ID, "complete")
	completionChildren := seriesChildren(t, env, completion.Task.ID)
	if len(completionChildren) != 1 {
		t.Fatalf("completion-anchor reopen+complete children=%v want exactly 1", completionChildren)
	}
}

func TestCompletionAnchorReopenRecompleteOnLaterDateAPI(t *testing.T) {
	env := setup(t)
	post := func(id int64, action string) {
		t.Helper()
		resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/%s", id, action), map[string]any{}, "")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("%s %d status=%d", action, id, resp.StatusCode)
		}
	}

	env.store.Now = func() time.Time { return time.Date(2027, 1, 1, 10, 0, 0, 0, time.UTC) }
	root := env.create("Daily check-in", map[string]any{"due_at": "2027-01-01", "recurrence": "daily", "recurrence_anchor": "completion"})
	post(root.Task.ID, "complete")
	children := seriesChildren(t, env, root.Task.ID)
	jan2, ok := children["2027-01-02"]
	if !ok || len(children) != 1 {
		t.Fatalf("children after completing 2027-01-01=%v want exactly 2027-01-02", children)
	}

	post(root.Task.ID, "reopen")
	env.store.Now = func() time.Time { return time.Date(2027, 1, 5, 10, 0, 0, 0, time.UTC) }
	post(root.Task.ID, "complete")

	children = seriesChildren(t, env, root.Task.ID)
	if len(children) != 1 || children["2027-01-02"] != jan2 {
		t.Fatalf("children after re-completing the 2027-01-01 occurrence on 2027-01-05=%v want the unchanged 2027-01-02 successor", children)
	}
	var status, dueAt string
	if err := env.store.DB.QueryRow(`SELECT status, COALESCE(due_at,'') FROM tasks WHERE id=?`, jan2).Scan(&status, &dueAt); err != nil {
		t.Fatal(err)
	}
	if status != "open" || dueAt != "2027-01-02" {
		t.Fatalf("persisted successor changed: status=%s due_at=%s want open 2027-01-02", status, dueAt)
	}

	post(jan2, "complete")
	children = seriesChildren(t, env, root.Task.ID)
	if len(children) != 2 || children["2027-01-06"] == 0 {
		t.Fatalf("completing the actual 2027-01-02 occurrence on 2027-01-05 produced children=%v want 2027-01-02 and 2027-01-06", children)
	}
}
