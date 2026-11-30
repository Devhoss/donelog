package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"donelog/internal/store"
)

func reminderAckBody(taskID int64, remindAt, clientOpID string) map[string]any {
	return map[string]any{
		"task_id":      taskID,
		"remind_at":    remindAt,
		"client_op_id": clientOpID,
	}
}

func postReminderAck(t *testing.T, env *testEnv, body map[string]any, cookie string) (int, []byte) {
	t.Helper()
	resp, err := env.do("POST", "/api/reminders/ack", body, cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	return resp.StatusCode, mustReadBody(t, resp)
}

func countReminderAcks(t *testing.T, st *store.Store, userID int64) int {
	t.Helper()
	var count int
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM reminder_acks WHERE user_id=?`, userID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func TestReminderAckRequiresAuthentication(t *testing.T) {
	env := setup(t)
	status, body := postReminderAck(t, env, reminderAckBody(1, "2026-11-24T10:00:00Z", "ack-unauth"), "bogus")
	if status != 401 {
		t.Fatalf("status=%d body=%s want 401", status, body)
	}
}

func TestReminderAckValidatesInput(t *testing.T) {
	env := setup(t)
	task := env.create("Ack validation", map[string]any{
		"reminder_enabled": true,
		"remind_at":        "2026-11-24T10:00:00Z",
	}).Task
	cases := []struct {
		name   string
		mutate func(map[string]any)
	}{
		{name: "missing task id", mutate: func(body map[string]any) { delete(body, "task_id") }},
		{name: "zero task id", mutate: func(body map[string]any) { body["task_id"] = 0 }},
		{name: "negative task id", mutate: func(body map[string]any) { body["task_id"] = -1 }},
		{name: "missing timestamp", mutate: func(body map[string]any) { delete(body, "remind_at") }},
		{name: "empty timestamp", mutate: func(body map[string]any) { body["remind_at"] = "" }},
		{name: "malformed timestamp", mutate: func(body map[string]any) { body["remind_at"] = "tomorrow" }},
		{name: "timestamp without zone", mutate: func(body map[string]any) { body["remind_at"] = "2026-11-24T10:00:00" }},
		{name: "missing client op id", mutate: func(body map[string]any) { delete(body, "client_op_id") }},
		{name: "empty client op id", mutate: func(body map[string]any) { body["client_op_id"] = "" }},
		{name: "blank client op id", mutate: func(body map[string]any) { body["client_op_id"] = "   " }},
		{name: "oversized client op id", mutate: func(body map[string]any) { body["client_op_id"] = strings.Repeat("x", 129) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body := reminderAckBody(task.ID, "2026-11-24T10:00:00Z", "ack-invalid")
			tc.mutate(body)
			status, response := postReminderAck(t, env, body, "")
			if status != 400 {
				t.Fatalf("status=%d body=%s want 400", status, response)
			}
		})
	}
	if got := countReminderAcks(t, env.store, 1); got != 0 {
		t.Fatalf("invalid requests stored %d acks", got)
	}
	var processed int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM processed_ops WHERE client_op_id='ack-invalid'`).Scan(&processed); err != nil {
		t.Fatal(err)
	}
	if processed != 0 {
		t.Fatalf("invalid requests stored %d processed ops", processed)
	}
}

func TestReminderAckAcceptsBoundedClientOpIDAndOffset(t *testing.T) {
	env := setup(t)
	task := env.create("Ack boundary", map[string]any{
		"reminder_enabled": true,
		"remind_at":        "2026-11-24T10:00:00Z",
	}).Task
	opID := strings.Repeat("a", 128)
	status, body := postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T12:00:00+02:00", opID), "")
	if status != 200 {
		t.Fatalf("status=%d body=%s want 200", status, body)
	}
	if got := countReminderAcks(t, env.store, 1); got != 1 {
		t.Fatalf("acks=%d want 1", got)
	}
	var storedRemindAt, ackedAt string
	if err := env.store.DB.QueryRow(`SELECT remind_at,acked_at FROM reminder_acks WHERE user_id=1 AND task_id=?`, task.ID).Scan(&storedRemindAt, &ackedAt); err != nil {
		t.Fatal(err)
	}
	const wantRemindAt = "2026-11-24T10:00:00Z"
	if storedRemindAt != wantRemindAt {
		t.Fatalf("stored remind_at=%q want canonical %q", storedRemindAt, wantRemindAt)
	}
	if _, err := time.Parse(time.RFC3339Nano, ackedAt); err != nil {
		t.Fatalf("stored acked_at %q is invalid: %v", ackedAt, err)
	}
	if !strings.HasSuffix(ackedAt, "Z") {
		t.Fatalf("stored acked_at=%q want UTC Z timestamp", ackedAt)
	}
}

func TestReminderAckVerifiesTaskOwnership(t *testing.T) {
	env := setup(t)
	otherCookie := signupAs(t, env, "ackother@example.com", "ack_other", "password123")
	task := env.create("Private task", map[string]any{
		"reminder_enabled": true,
		"remind_at":        "2026-11-24T10:00:00Z",
	}).Task

	status, body := postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T10:00:00Z", "ack-other-user"), otherCookie)
	if status != 404 {
		t.Fatalf("other user status=%d body=%s want 404", status, body)
	}
	status, body = postReminderAck(t, env, reminderAckBody(task.ID+1000, "2026-11-24T10:00:00Z", "ack-missing-task"), "")
	if status != 404 {
		t.Fatalf("missing task status=%d body=%s want 404", status, body)
	}
	if got := countReminderAcks(t, env.store, 1); got != 0 {
		t.Fatalf("failed ownership checks stored %d acks", got)
	}
	if got := countReminderAcks(t, env.store, 2); got != 0 {
		t.Fatalf("failed ownership checks stored %d acks for other user", got)
	}
	var processed int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM processed_ops WHERE client_op_id IN ('ack-other-user','ack-missing-task')`).Scan(&processed); err != nil {
		t.Fatal(err)
	}
	if processed != 0 {
		t.Fatalf("failed ownership checks stored %d processed ops", processed)
	}

	status, body = postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T10:00:00Z", "ack-owner"), "")
	if status != 200 {
		t.Fatalf("owner status=%d body=%s want 200", status, body)
	}
}

func TestReminderAckReplayIsNoOp(t *testing.T) {
	env := setup(t)
	task := env.create("Replay ack", map[string]any{
		"reminder_enabled": true,
		"remind_at":        "2026-11-24T10:00:00Z",
	}).Task
	now := time.Date(2026, 11, 24, 9, 0, 0, 0, time.UTC)
	env.store.Now = func() time.Time { return now }
	opID := "ack-replay"
	status, body := postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T10:00:00Z", opID), "")
	if status != 200 {
		t.Fatalf("first status=%d body=%s want 200", status, body)
	}
	var firstAckedAt, firstRemindAt string
	if err := env.store.DB.QueryRow(`SELECT acked_at,remind_at FROM reminder_acks WHERE user_id=1 AND task_id=?`, task.ID).Scan(&firstAckedAt, &firstRemindAt); err != nil {
		t.Fatal(err)
	}

	now = now.Add(time.Hour)
	status, body = postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T12:00:00+02:00", opID), "")
	if status != 200 {
		t.Fatalf("replay status=%d body=%s want 200", status, body)
	}
	var secondAckedAt, secondRemindAt string
	if err := env.store.DB.QueryRow(`SELECT acked_at,remind_at FROM reminder_acks WHERE user_id=1 AND task_id=?`, task.ID).Scan(&secondAckedAt, &secondRemindAt); err != nil {
		t.Fatal(err)
	}
	if secondAckedAt != firstAckedAt || secondRemindAt != firstRemindAt {
		t.Fatalf("replay changed ack: before=(%s,%s) after=(%s,%s)", firstAckedAt, firstRemindAt, secondAckedAt, secondRemindAt)
	}
	if got := countReminderAcks(t, env.store, 1); got != 1 {
		t.Fatalf("acks=%d want 1", got)
	}
	var processed int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM processed_ops WHERE client_op_id=?`, opID).Scan(&processed); err != nil {
		t.Fatal(err)
	}
	if processed != 1 {
		t.Fatalf("processed ops=%d want 1", processed)
	}
}

func TestReminderAckDelayedOldInstantDoesNotRegressCurrentAck(t *testing.T) {
	env := setup(t)
	const currentRemindAt = "2026-11-24T11:00:00Z"
	task := env.create("Delayed ack", map[string]any{
		"reminder_enabled": true,
		"remind_at":        currentRemindAt,
	}).Task
	status, body := postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T13:00:00+02:00", "ack-current"), "")
	if status != 200 {
		t.Fatalf("current status=%d body=%s want 200", status, body)
	}
	readAck := func() (string, string) {
		t.Helper()
		var remindAt, ackedAt string
		if err := env.store.DB.QueryRow(`SELECT remind_at,acked_at FROM reminder_acks WHERE user_id=1 AND task_id=?`, task.ID).Scan(&remindAt, &ackedAt); err != nil {
			t.Fatal(err)
		}
		return remindAt, ackedAt
	}
	beforeRemindAt, beforeAckedAt := readAck()
	if beforeRemindAt != currentRemindAt {
		t.Fatalf("current remind_at=%q want %q", beforeRemindAt, currentRemindAt)
	}

	const staleOpID = "ack-delayed-old"
	status, body = postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T10:00:00Z", staleOpID), "")
	if status != 200 {
		t.Fatalf("stale status=%d body=%s want 200", status, body)
	}
	afterRemindAt, afterAckedAt := readAck()
	if afterRemindAt != beforeRemindAt || afterAckedAt != beforeAckedAt {
		t.Fatalf("stale ack changed current ack: before=(%s,%s) after=(%s,%s)", beforeRemindAt, beforeAckedAt, afterRemindAt, afterAckedAt)
	}
	if got := countReminderAcks(t, env.store, 1); got != 1 {
		t.Fatalf("acks=%d want 1", got)
	}
	var processed int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM processed_ops WHERE client_op_id=?`, staleOpID).Scan(&processed); err != nil {
		t.Fatal(err)
	}
	if processed != 1 {
		t.Fatalf("stale processed ops=%d want 1", processed)
	}
}

func TestReminderAckAfterReminderEditIgnoresOldInstant(t *testing.T) {
	env := setup(t)
	task := env.create("Edited ack", map[string]any{
		"reminder_enabled": true,
		"remind_at":        "2026-11-24T10:00:00Z",
	}).Task
	resp, err := env.do("PATCH", fmt.Sprintf("/api/tasks/%d", task.ID), map[string]any{
		"remind_at": "2026-11-24T11:00:00Z",
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	updated := decodeTask(t, resp)
	if updated.Task.RemindAt == nil || *updated.Task.RemindAt != "2026-11-24T11:00:00Z" {
		t.Fatalf("edited task=%+v want remind_at 11:00", updated.Task)
	}

	const staleOpID = "ack-stale-after-edit"
	status, body := postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T10:00:00Z", staleOpID), "")
	if status != 200 {
		t.Fatalf("stale status=%d body=%s want 200", status, body)
	}
	if got := countReminderAcks(t, env.store, 1); got != 0 {
		t.Fatalf("stale ack after edit stored %d acks, want 0", got)
	}
	var processed int
	if err := env.store.DB.QueryRow(`SELECT COUNT(*) FROM processed_ops WHERE client_op_id=?`, staleOpID).Scan(&processed); err != nil {
		t.Fatal(err)
	}
	if processed != 1 {
		t.Fatalf("stale processed ops=%d want 1", processed)
	}

	status, body = postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T11:00:00Z", "ack-after-edit"), "")
	if status != 200 {
		t.Fatalf("current status=%d body=%s want 200", status, body)
	}
	var stored string
	if err := env.store.DB.QueryRow(`SELECT remind_at FROM reminder_acks WHERE user_id=1 AND task_id=?`, task.ID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != "2026-11-24T11:00:00Z" {
		t.Fatalf("stored remind_at=%q want current 11:00", stored)
	}
}

func TestPhoneRemindersSettingsRoundTripAndChangesDelta(t *testing.T) {
	env := setup(t)
	settings := getSettingsAs(t, env, env.cookie)
	if settings["phone_reminders"] != true {
		t.Fatalf("default phone_reminders=%v want true", settings["phone_reminders"])
	}
	before, err := env.store.CurrentSeq()
	if err != nil {
		t.Fatal(err)
	}
	resp, err := env.do("PUT", "/api/settings", map[string]any{"phone_reminders": false}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	var updated struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&updated); err != nil {
		resp.Body.Close()
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 || updated.Settings["phone_reminders"] != false {
		t.Fatalf("status=%d settings=%+v want phone_reminders=false", resp.StatusCode, updated.Settings)
	}
	settings = getSettingsAs(t, env, env.cookie)
	if settings["phone_reminders"] != false {
		t.Fatalf("GET phone_reminders=%v want false", settings["phone_reminders"])
	}

	resp, err = env.do("GET", fmt.Sprintf("/api/changes?since=%d", before), nil, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var delta struct {
		Seq      int64 `json:"seq"`
		Settings *struct {
			PhoneReminders bool `json:"phone_reminders"`
		} `json:"settings"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&delta); err != nil {
		t.Fatal(err)
	}
	if delta.Seq <= before || delta.Settings == nil || delta.Settings.PhoneReminders {
		t.Fatalf("delta=%+v want changed settings with phone_reminders=false after seq %d", delta, before)
	}

	resp, err = env.do("GET", fmt.Sprintf("/api/changes?since=%d", delta.Seq), nil, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var unchanged struct {
		Settings json.RawMessage `json:"settings"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&unchanged); err != nil {
		t.Fatal(err)
	}
	if len(unchanged.Settings) != 0 && string(unchanged.Settings) != "null" {
		t.Fatalf("unchanged delta included settings: %s", unchanged.Settings)
	}
}

func TestPhoneRemindersRejectsNonBoolean(t *testing.T) {
	env := setup(t)
	for _, value := range []any{"false", 1, map[string]any{}, nil} {
		resp, err := env.do("PUT", "/api/settings", map[string]any{"phone_reminders": value}, env.cookie)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 400 {
			t.Fatalf("value=%#v status=%d want 400", value, resp.StatusCode)
		}
	}
	if settings := getSettingsAs(t, env, env.cookie); settings["phone_reminders"] != true {
		t.Fatalf("invalid updates changed phone_reminders to %v", settings["phone_reminders"])
	}
}

func TestPhoneRemindersDisableDeletesOnlyUsersAcks(t *testing.T) {
	env := setup(t)
	otherCookie := signupAs(t, env, "settingsother@example.com", "settings_other", "password123")
	otherUser, _, err := env.store.GetUserByIdentifier("settings_other")
	if err != nil {
		t.Fatal(err)
	}
	uid2 := otherUser.ID
	task1 := env.create("User one ack", map[string]any{
		"reminder_enabled": true,
		"remind_at":        "2026-11-24T10:00:00Z",
	}).Task
	enabled := true
	remindAt := "2026-11-24T10:00:00Z"
	task2, _, err := env.store.CreateTask(store.CreateInput{
		UserID: uid2, Title: "User two ack", RemindAt: &remindAt, ReminderEnabled: &enabled,
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, ack := range []struct {
		taskID int64
		cookie string
		opID   string
	}{
		{taskID: task1.ID, cookie: env.cookie, opID: "ack-user-one"},
		{taskID: task2.ID, cookie: otherCookie, opID: "ack-user-two"},
	} {
		status, body := postReminderAck(t, env, reminderAckBody(ack.taskID, remindAt, ack.opID), ack.cookie)
		if status != 200 {
			t.Fatalf("ack status=%d body=%s want 200", status, body)
		}
	}

	resp, err := env.do("PUT", "/api/settings", map[string]any{"phone_reminders": false}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("disable status=%d want 200", resp.StatusCode)
	}
	if got := countReminderAcks(t, env.store, 1); got != 0 {
		t.Fatalf("user one acks=%d want 0", got)
	}
	if got := countReminderAcks(t, env.store, uid2); got != 1 {
		t.Fatalf("user two acks=%d want 1", got)
	}
	if settings := getSettingsAs(t, env, otherCookie); settings["phone_reminders"] != true {
		t.Fatalf("user two phone_reminders=%v want true", settings["phone_reminders"])
	}
}

func TestPhoneRemindersDisableRollsBackWithAckCleanup(t *testing.T) {
	env := setup(t)
	task := env.create("Transactional ack cleanup", map[string]any{
		"reminder_enabled": true,
		"remind_at":        "2026-11-24T10:00:00Z",
	}).Task
	status, body := postReminderAck(t, env, reminderAckBody(task.ID, "2026-11-24T10:00:00Z", "ack-transaction"), "")
	if status != 200 {
		t.Fatalf("ack status=%d body=%s want 200", status, body)
	}
	if _, err := env.store.DB.Exec(`CREATE TRIGGER reject_ack_cleanup BEFORE DELETE ON reminder_acks
		WHEN OLD.user_id=1 BEGIN SELECT RAISE(ABORT, 'cleanup blocked'); END`); err != nil {
		t.Fatal(err)
	}
	before, err := env.store.CurrentSeq()
	if err != nil {
		t.Fatal(err)
	}
	resp, err := env.do("PUT", "/api/settings", map[string]any{"phone_reminders": false}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 500 {
		t.Fatalf("disable status=%d want 500", resp.StatusCode)
	}
	var enabled int
	if err := env.store.DB.QueryRow(`SELECT phone_reminders FROM user_settings WHERE user_id=1`).Scan(&enabled); err != nil {
		t.Fatal(err)
	}
	if enabled != 1 {
		t.Fatalf("phone_reminders=%d want 1 after rollback", enabled)
	}
	if got := countReminderAcks(t, env.store, 1); got != 1 {
		t.Fatalf("acks=%d want 1 after rollback", got)
	}
	after, err := env.store.CurrentSeq()
	if err != nil {
		t.Fatal(err)
	}
	if after != before {
		t.Fatalf("change seq moved from %d to %d after rollback", before, after)
	}
}

func TestPhoneRemindersToggleOffForceSendsAndToggleOnSuppresses(t *testing.T) {
	env := setup(t)
	if _, err := env.store.DB.Exec(`UPDATE user_settings SET tg_token='toggle-token',tg_chat='toggle-chat',tg_connected=1 WHERE user_id=1`); err != nil {
		t.Fatal(err)
	}
	remindAt := "2026-11-24T10:00:00Z"
	task1 := env.create("Send after toggle off", map[string]any{
		"reminder_enabled": true,
		"remind_at":        remindAt,
	}).Task
	status, body := postReminderAck(t, env, reminderAckBody(task1.ID, remindAt, "ack-before-off"), "")
	if status != 200 {
		t.Fatalf("ack status=%d body=%s want 200", status, body)
	}
	resp, err := env.do("PUT", "/api/settings", map[string]any{"phone_reminders": false}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("disable status=%d want 200", resp.StatusCode)
	}
	sender := &chatTextSender{}
	now := time.Date(2026, 11, 24, 10, 1, 0, 0, time.UTC)
	sent, err := env.store.RunDueReminders(sender, now)
	if err != nil {
		t.Fatal(err)
	}
	if sent != 1 || len(sender.texts["toggle-chat"]) != 1 {
		t.Fatalf("after toggle off sent=%d texts=%q want 1", sent, sender.texts["toggle-chat"])
	}

	resp, err = env.do("PUT", "/api/settings", map[string]any{"phone_reminders": true}, env.cookie)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("enable status=%d want 200", resp.StatusCode)
	}
	task2 := env.create("Suppress after toggle on", map[string]any{
		"reminder_enabled": true,
		"remind_at":        remindAt,
	}).Task
	status, body = postReminderAck(t, env, reminderAckBody(task2.ID, remindAt, "ack-after-on"), "")
	if status != 200 {
		t.Fatalf("second ack status=%d body=%s want 200", status, body)
	}
	sent, err = env.store.RunDueReminders(sender, now)
	if err != nil {
		t.Fatal(err)
	}
	if sent != 0 || len(sender.texts["toggle-chat"]) != 1 {
		t.Fatalf("after toggle on sent=%d texts=%q want no new message", sent, sender.texts["toggle-chat"])
	}
}
