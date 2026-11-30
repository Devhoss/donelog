package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"donelog/internal/db"
	"donelog/internal/store"
)

type testEnv struct {
	t        *testing.T
	server   *httptest.Server
	client   *http.Client
	cookie   string
	accounts map[string]int64
	store    *store.Store
	api      *API
}

func setup(t *testing.T) *testEnv {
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
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	env := &testEnv{t: t, server: srv, client: srv.Client(), accounts: make(map[string]int64), store: st, api: a}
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

func (e *testEnv) do(method, url string, body any, cookie string) (*http.Response, error) {
	return e.doHeaders(method, url, body, cookie, nil)
}

func (e *testEnv) doHeaders(method, url string, body any, cookie string, headers map[string]string) (*http.Response, error) {
	var rdr io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, e.server.URL+url, rdr)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	ck := cookie
	if cookie == "" {
		ck = e.cookie
	}
	if ck != "" {
		req.AddCookie(&http.Cookie{Name: "donelog_session", Value: ck})
		if headers == nil && req.Header.Get("X-Donelog-Account-ID") == "" {
			if id := e.accounts[ck]; id > 0 {
				req.Header.Set("X-Donelog-Account-ID", strconv.FormatInt(id, 10))
			}
		}
	}
	resp, err := e.client.Do(req)
	e.rememberSessionAccount(req, resp)
	return resp, err
}

func (e *testEnv) rememberSessionAccount(req *http.Request, resp *http.Response) {
	if resp == nil || resp.StatusCode < 200 || resp.StatusCode >= 300 || (req.Method != "POST" || (req.URL.Path != "/api/signup" && req.URL.Path != "/api/login")) {
		return
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return
	}
	resp.Body.Close()
	resp.Body = io.NopCloser(bytes.NewReader(body))
	var out struct {
		User struct {
			ID int64 `json:"id"`
		} `json:"user"`
	}
	if json.Unmarshal(body, &out) != nil || out.User.ID <= 0 {
		return
	}
	for _, cookie := range resp.Cookies() {
		if cookie.Name == "donelog_session" {
			if e.accounts == nil {
				e.accounts = make(map[string]int64)
			}
			e.accounts[cookie.Value] = out.User.ID
		}
	}
}

func (e *testEnv) addWebIdentity(req *http.Request, cookie string) {
	if id := e.accounts[cookie]; id > 0 && req.Header.Get("X-Donelog-Account-ID") == "" {
		req.Header.Set("X-Donelog-Account-ID", strconv.FormatInt(id, 10))
	}
}

type taskResp struct {
	Task    store.Task `json:"task"`
	Deduped bool       `json:"deduped"`
	Error   string     `json:"error"`
}

func decodeTask(t *testing.T, resp *http.Response) taskResp {
	t.Helper()
	defer resp.Body.Close()
	var tr taskResp
	if err := json.NewDecoder(resp.Body).Decode(&tr); err != nil {
		t.Fatalf("decode task: %v", err)
	}
	return tr
}

func (e *testEnv) create(title string, body map[string]any) taskResp {
	e.t.Helper()
	if body == nil {
		body = map[string]any{}
	}
	body["title"] = title
	resp, err := e.do("POST", "/api/tasks", body, "")
	if err != nil {
		e.t.Fatal(err)
	}
	return decodeTask(e.t, resp)
}

func TestCreateCompleteSpawnsMonthlyInstance(t *testing.T) {
	env := setup(t)
	due := "2026-11-07"
	cat := int64(2)
	tr := env.create("Pay rent", map[string]any{"category_id": cat, "due_at": due, "recurrence": "monthly"})
	if tr.Task.ID == 0 {
		t.Fatalf("create failed: %+v", tr)
	}
	orig := tr.Task
	resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", orig.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	done := decodeTask(t, resp)
	if done.Task.Status != "done" || done.Task.CompletedAt == nil {
		t.Fatalf("not done: %+v", done.Task)
	}
	changesResp, err := env.do("GET", "/changes?since=0", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer changesResp.Body.Close()
	var ch store.ChangesResult
	if err := json.NewDecoder(changesResp.Body).Decode(&ch); err != nil {
		t.Fatal(err)
	}
	var spawned *store.Task
	for i := range ch.Tasks {
		if ch.Tasks[i].InstanceOfID != nil && *ch.Tasks[i].InstanceOfID == orig.ID {
			spawned = &ch.Tasks[i]
		}
	}
	if spawned == nil {
		t.Fatalf("no spawned instance in %+v", ch.Tasks)
	}
	if spawned.InstanceDate == nil || *spawned.InstanceDate != "2026-12-07" {
		t.Fatalf("spawned instance_date = %v, want 2026-12-07", spawned.InstanceDate)
	}
	if spawned.Seq == done.Task.Seq {
		t.Fatalf("spawned seq equals completed seq %d, want own seq", spawned.Seq)
	}
	if spawned.Seq <= done.Task.Seq {
		t.Fatalf("spawned seq %d <= completed seq %d", spawned.Seq, done.Task.Seq)
	}
	foundCompleted := false
	for _, a := range ch.Activity {
		if a.TaskID == orig.ID && a.Event == "completed" {
			foundCompleted = true
		}
	}
	if !foundCompleted {
		t.Fatal("no completed activity row")
	}
}

func TestAbandonWithoutReasonIs400(t *testing.T) {
	env := setup(t)
	tr := env.create("No reason task", nil)
	resp, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/abandon", tr.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatalf("abandon without reason = %d, want 400", resp.StatusCode)
	}
	resp2, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/abandon", tr.Task.ID), map[string]any{"reason": "  "}, "")
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != 400 {
		t.Fatalf("abandon blank reason = %d, want 400", resp2.StatusCode)
	}
}

func TestCreateKeepsReminder(t *testing.T) {
	env := setup(t)
	resp, err := env.do("POST", "/api/tasks", map[string]any{
		"title": "Dentist", "reminder_enabled": true, "remind_at": "2026-11-10T15:00:00Z",
		"due_at": "2026-11-10", "due_time": "15:00", "priority": "flag",
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	tr := decodeTask(t, resp)
	if !tr.Task.ReminderEnabled || tr.Task.RemindAt == nil || *tr.Task.RemindAt != "2026-11-10T15:00:00Z" {
		t.Fatalf("reminder lost on create: %+v", tr.Task)
	}
	if tr.Task.DueTime == nil || *tr.Task.DueTime != "15:00" || tr.Task.Priority != "flag" {
		t.Fatalf("time/flag lost on create: %+v", tr.Task)
	}
}

func TestRemindOffsetDefaults(t *testing.T) {
	env := setup(t)
	off := 1
	resp, err := env.do("POST", "/api/tasks", map[string]any{
		"title": "Mom allowance", "reminder_enabled": true, "reminder_offset_days": 1,
		"due_at": "2026-11-23", "due_time": "09:00", "recurrence": "monthly",
	}, "")
	_ = off
	if err != nil {
		t.Fatal(err)
	}
	tr := decodeTask(t, resp)
	if tr.Task.RemindAt == nil {
		t.Fatal("remind_at not computed from offset")
	}
	if got := *tr.Task.RemindAt; got[:10] != "2026-11-22" {
		t.Fatalf("remind_at day = %s, want 2026-11-22", got)
	}
	cresp, err := env.do("POST", "/api/tasks/1/complete", map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	cresp.Body.Close()
	list, err := env.store.ListTasks(1, "open")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, x := range list {
		if x.Title == "Mom allowance" && x.RemindAt != nil {
			found = true
			if got := *x.RemindAt; got[:10] != "2026-12-22" {
				t.Fatalf("spawned remind_at = %s, want 2026-12-22", got)
			}
		}
	}
	if !found {
		t.Fatal("spawned instance missing offset remind_at")
	}
}

func TestCreateRemindDefaultsToDueTime(t *testing.T) {
	env := setup(t)
	resp, err := env.do("POST", "/api/tasks", map[string]any{
		"title": "Dentist", "reminder_enabled": true, "due_at": "2026-11-10", "due_time": "14:00",
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	tr := decodeTask(t, resp)
	if tr.Task.RemindAt == nil {
		t.Fatalf("remind_at not defaulted from due time: %+v", tr.Task)
	}
	resp2, err := env.do("POST", "/api/tasks", map[string]any{
		"title": "No time task", "reminder_enabled": true, "due_at": "2026-11-10",
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	tr2 := decodeTask(t, resp2)
	if tr2.Task.RemindAt == nil {
		t.Fatalf("remind_at not defaulted to 09:00: %+v", tr2.Task)
	}
}

func TestConcurrentWritesSeqNoGaps(t *testing.T) {
	env := setup(t)
	const n = 20
	ids := make([]int64, n)
	for i := 0; i < n; i++ {
		tr := env.create(fmt.Sprintf("Task %d", i), nil)
		ids[i] = tr.Task.ID
	}
	var wg sync.WaitGroup
	errs := make(chan error, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			var resp *http.Response
			var err error
			if i%2 == 0 {
				resp, err = env.do("POST", fmt.Sprintf("/api/tasks/%d/complete", ids[i]), map[string]any{}, "")
			} else {
				resp, err = env.do("PATCH", fmt.Sprintf("/api/tasks/%d", ids[i]), map[string]any{"title": fmt.Sprintf("Task %d updated", i)}, "")
			}
			if err != nil {
				errs <- err
				return
			}
			defer resp.Body.Close()
			io.Copy(io.Discard, resp.Body)
			if resp.StatusCode != 200 {
				errs <- fmt.Errorf("write %d status %d", i, resp.StatusCode)
			}
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	resp, err := env.do("GET", "/changes?since=0", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var ch store.ChangesResult
	if err := json.NewDecoder(resp.Body).Decode(&ch); err != nil {
		t.Fatal(err)
	}
	if len(ch.Tasks) != n {
		t.Fatalf("changes tasks = %d, want %d", len(ch.Tasks), n)
	}
	seen := map[int64]bool{}
	for _, task := range ch.Tasks {
		if seen[task.ID] {
			t.Fatalf("duplicate task %d in changes", task.ID)
		}
		seen[task.ID] = true
	}
	for i := 1; i < len(ch.Tasks); i++ {
		if ch.Tasks[i].Seq <= ch.Tasks[i-1].Seq {
			t.Fatalf("task seqs not strictly increasing: %d then %d", ch.Tasks[i-1].Seq, ch.Tasks[i].Seq)
		}
	}
	seqSet := map[int64]bool{}
	for _, task := range ch.Tasks {
		seqSet[task.Seq] = true
	}
	for _, a := range ch.Activity {
		seqSet[a.Seq] = true
	}
	seqs := make([]int64, 0, len(seqSet))
	for s := range seqSet {
		seqs = append(seqs, s)
	}
	sort.Slice(seqs, func(i, j int) bool { return seqs[i] < seqs[j] })
	if len(seqs) == 0 || seqs[0] != 1 {
		t.Fatalf("seqs start at %v, want 1", seqs)
	}
	for i := 1; i < len(seqs); i++ {
		if seqs[i] != seqs[i-1]+1 {
			t.Fatalf("gap in seqs: %d followed by %d (all: %v)", seqs[i-1], seqs[i], seqs)
		}
	}
}

func TestSeqStampedOnUpdates(t *testing.T) {
	env := setup(t)
	tr := env.create("Seq update", nil)
	origSeq := tr.Task.Seq
	resp, err := env.do("PATCH", fmt.Sprintf("/api/tasks/%d", tr.Task.ID), map[string]any{"title": "Seq update v2"}, "")
	if err != nil {
		t.Fatal(err)
	}
	updated := decodeTask(t, resp)
	if updated.Task.Seq <= origSeq {
		t.Fatalf("update seq %d <= create seq %d", updated.Task.Seq, origSeq)
	}
}

func TestReplayedClientOpIDIsNoOp(t *testing.T) {
	env := setup(t)
	op := "op-replay-1"
	body := map[string]any{"title": "Offline task", "client_op_id": op}
	resp1, err := env.do("POST", "/api/tasks", body, "")
	if err != nil {
		t.Fatal(err)
	}
	first := decodeTask(t, resp1)
	resp2, err := env.do("POST", "/api/tasks", body, "")
	if err != nil {
		t.Fatal(err)
	}
	second := decodeTask(t, resp2)
	if first.Task.ID != second.Task.ID {
		t.Fatalf("replay created new task %d vs %d", second.Task.ID, first.Task.ID)
	}
	if !second.Deduped {
		t.Fatal("second response not marked deduped")
	}
	var count int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM tasks`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("tasks = %d, want 1", count)
	}
	var actCount int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM activity_log WHERE event='created'`).Scan(&actCount); err != nil {
		t.Fatal(err)
	}
	if actCount != 1 {
		t.Fatalf("created activity rows = %d, want 1", actCount)
	}
}

func TestSSEEventOnWrite(t *testing.T) {
	env := setup(t)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", env.server.URL+"/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(&http.Cookie{Name: "donelog_session", Value: env.cookie})
	env.addWebIdentity(req, env.cookie)
	resp, err := env.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("events status %d", resp.StatusCode)
	}
	time.Sleep(100 * time.Millisecond)
	env.create("SSE task", nil)
	reader := bufio.NewReader(resp.Body)
	var line string
	deadline := time.Now().Add(3 * time.Second)
	found := false
	for time.Now().Before(deadline) {
		line, err = reader.ReadString('\n')
		if err != nil {
			break
		}
		if strings.Contains(line, "tasks_changed") && strings.Contains(line, `"seq"`) {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("no tasks_changed event, last line %q err %v", line, err)
	}
}

func TestUnauthenticatedRejected(t *testing.T) {
	env := setup(t)
	resp, err := env.do("GET", "/api/tasks", nil, "bogus")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 401 {
		t.Fatalf("unauth status %d, want 401", resp.StatusCode)
	}
}

func TestTodayViewAndDeferReopen(t *testing.T) {
	env := setup(t)
	today := time.Now().In(time.UTC).Format("2006-01-02")
	tr := env.create("Due today", map[string]any{"due_at": today})
	resp, err := env.do("GET", "/api/tasks?view=today", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var list struct {
		Tasks []store.Task `json:"tasks"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&list); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, task := range list.Tasks {
		if task.ID == tr.Task.ID {
			found = true
		}
	}
	if !found {
		t.Fatalf("today view missing task %d: %+v", tr.Task.ID, list.Tasks)
	}
	resp2, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/defer", tr.Task.ID), map[string]any{"deferred_until": "2026-12-01"}, "")
	if err != nil {
		t.Fatal(err)
	}
	deferred := decodeTask(t, resp2)
	if deferred.Task.Status != "deferred" || deferred.Task.DeferredUntil == nil || *deferred.Task.DeferredUntil != "2026-12-01" {
		t.Fatalf("defer failed: %+v", deferred.Task)
	}
	resp3, err := env.do("POST", fmt.Sprintf("/api/tasks/%d/reopen", tr.Task.ID), map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	reopened := decodeTask(t, resp3)
	if reopened.Task.Status != "open" {
		t.Fatalf("reopen status %s", reopened.Task.Status)
	}
}
