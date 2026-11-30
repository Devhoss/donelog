package store

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"donelog/internal/db"
)

type reminderTestSender struct {
	texts map[string][]string
}

func (s *reminderTestSender) SendMessage(token, chatID, text string) error {
	if s.texts == nil {
		s.texts = map[string][]string{}
	}
	s.texts[chatID] = append(s.texts[chatID], text)
	return nil
}

func (s *reminderTestSender) count(chatID string) int {
	return len(s.texts[chatID])
}

func newReminderTestStore(t *testing.T) *Store {
	t.Helper()
	sdb, err := db.Open(filepath.Join(t.TempDir(), "reminders.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sdb.Close() })
	return &Store{DB: sdb, Now: func() time.Time {
		return time.Date(2026, 11, 24, 9, 0, 0, 0, time.UTC)
	}}
}

func pairReminderTestUser(t *testing.T, st *Store, email, username, token, chatID string) int64 {
	t.Helper()
	u, err := st.CreateUser(email, username, "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpdateUserTimezone(u.ID, "UTC"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE user_settings SET tg_token=?,tg_chat=?,tg_connected=1,digest_time='00:00' WHERE user_id=?`, token, chatID, u.ID); err != nil {
		t.Fatal(err)
	}
	return u.ID
}

func createReminderTestTask(t *testing.T, st *Store, userID int64, title, remindAt string, dueAt *string) Task {
	t.Helper()
	enabled := true
	task, _, err := st.CreateTask(CreateInput{
		UserID: userID, Title: title, RemindAt: &remindAt,
		ReminderEnabled: &enabled, DueAt: dueAt,
	})
	if err != nil {
		t.Fatal(err)
	}
	return task
}

func insertReminderTestAck(t *testing.T, st *Store, userID, taskID int64, remindAt string) {
	t.Helper()
	if _, err := st.DB.Exec(`INSERT INTO reminder_acks(user_id,task_id,remind_at,acked_at) VALUES(?,?,?,?)`,
		userID, taskID, remindAt, "2026-11-24T09:00:00Z"); err != nil {
		t.Fatal(err)
	}
}

func TestAckReminderDisabledLeavesOperationReusable(t *testing.T) {
	st := newReminderTestStore(t)
	uid := pairReminderTestUser(t, st, "ackoff@example.com", "ackoff_user", "token", "chat")
	task := createReminderTestTask(t, st, uid, "Ack while disabled", "2026-11-24T10:00:00Z", nil)
	disabled := false
	if _, err := st.UpdateSettings(uid, SettingsPatch{PhoneReminders: &disabled}); err != nil {
		t.Fatal(err)
	}

	assertCounts := func(want int) {
		t.Helper()
		var acks, processed int
		if err := st.DB.QueryRow(`SELECT
			(SELECT COUNT(*) FROM reminder_acks),
			(SELECT COUNT(*) FROM processed_ops)`).Scan(&acks, &processed); err != nil {
			t.Fatal(err)
		}
		if acks != want || processed != want {
			t.Fatalf("acks=%d processed_ops=%d want %d each", acks, processed, want)
		}
	}

	const opID = "ack-while-disabled"
	if _, err := st.AckReminder(uid, task.ID, "2026-11-24T12:00:00+02:00", opID); err != nil {
		t.Fatal(err)
	}
	assertCounts(0)

	enabled := true
	if _, err := st.UpdateSettings(uid, SettingsPatch{PhoneReminders: &enabled}); err != nil {
		t.Fatal(err)
	}
	replayed, err := st.AckReminder(uid, task.ID, "2026-11-24T12:00:00+02:00", opID)
	if err != nil {
		t.Fatal(err)
	}
	if replayed {
		t.Fatal("same operation ID was consumed while phone reminders were disabled")
	}
	assertCounts(1)
}

func TestSchedulerLegacyRawDedupeKeySuppressesReminder(t *testing.T) {
	st := newReminderTestStore(t)
	uid := pairReminderTestUser(t, st, "legacy@example.com", "legacy_user", "token", "chat")
	const rawRemindAt = "2026-11-24T12:00:00+02:00"
	task := createReminderTestTask(t, st, uid, "Already sent before upgrade", rawRemindAt, nil)
	legacyKey := fmt.Sprintf("task:%d:%s:user:%d", task.ID, rawRemindAt, uid)
	if _, err := st.DB.Exec(`INSERT INTO sent_reminders(dedupe_key,sent_at) VALUES(?,?)`, legacyKey, "2026-11-24T10:00:00Z"); err != nil {
		t.Fatal(err)
	}

	sender := &reminderTestSender{}
	now := time.Date(2026, 11, 24, 10, 1, 0, 0, time.UTC)
	sent, err := st.RunDueReminders(sender, now)
	if err != nil {
		t.Fatal(err)
	}
	if sent != 0 || sender.count("chat") != 0 {
		t.Fatalf("legacy sent reminder: sent=%d messages=%d want 0", sent, sender.count("chat"))
	}
	if _, err := st.RunDueReminders(sender, now); err != nil {
		t.Fatal(err)
	}
	if sender.count("chat") != 0 {
		t.Fatalf("second tick sent %d messages, want 0", sender.count("chat"))
	}
}

func TestSchedulerAckMatchesParsedInstant(t *testing.T) {
	cases := []struct {
		name     string
		taskTime string
		ackTime  string
		wantSent int
	}{
		{
			name:     "same UTC instant",
			taskTime: "2026-11-24T10:00:00Z",
			ackTime:  "2026-11-24T10:00:00Z",
			wantSent: 0,
		},
		{
			name:     "equivalent positive UTC offset",
			taskTime: "2026-11-24T12:00:00+02:00",
			ackTime:  "2026-11-24T10:00:00Z",
			wantSent: 0,
		},
		{
			name:     "equivalent negative UTC offset",
			taskTime: "2026-11-24T05:00:00-05:00",
			ackTime:  "2026-11-24T10:00:00Z",
			wantSent: 0,
		},
		{
			name:     "equivalent fractional instant",
			taskTime: "2026-11-24T10:00:00.123456789Z",
			ackTime:  "2026-11-24T12:00:00.123456789+02:00",
			wantSent: 0,
		},
		{
			name:     "different instant",
			taskTime: "2026-11-24T10:00:00Z",
			ackTime:  "2026-11-24T10:00:01Z",
			wantSent: 1,
		},
		{
			name:     "same wall clock with different offset",
			taskTime: "2026-11-24T10:00:00Z",
			ackTime:  "2026-11-24T10:00:00+02:00",
			wantSent: 1,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			st := newReminderTestStore(t)
			uid := pairReminderTestUser(t, st, "reminder@example.com", "reminder_user", "token", "chat")
			task := createReminderTestTask(t, st, uid, "Timed task", tc.taskTime, nil)
			insertReminderTestAck(t, st, uid, task.ID, tc.ackTime)
			sender := &reminderTestSender{}
			now := time.Date(2026, 11, 24, 10, 1, 0, 0, time.UTC)

			sent, err := st.RunDueReminders(sender, now)
			if err != nil {
				t.Fatal(err)
			}
			if sent != tc.wantSent || sender.count("chat") != tc.wantSent {
				t.Fatalf("sent=%d messages=%d want %d", sent, sender.count("chat"), tc.wantSent)
			}
			if _, err := st.RunDueReminders(sender, now); err != nil {
				t.Fatal(err)
			}
			if sender.count("chat") != tc.wantSent {
				t.Fatalf("second tick changed messages to %d, want %d", sender.count("chat"), tc.wantSent)
			}
		})
	}
}

func TestSchedulerEditedRemindAtInvalidatesAck(t *testing.T) {
	st := newReminderTestStore(t)
	uid := pairReminderTestUser(t, st, "edited@example.com", "edited_user", "token", "chat")
	task := createReminderTestTask(t, st, uid, "Edited reminder", "2026-11-24T10:00:00Z", nil)
	insertReminderTestAck(t, st, uid, task.ID, "2026-11-24T10:00:00Z")

	edited := "2026-11-24T11:00:00Z"
	if _, err := st.UpdateTask(task.ID, UpdateInput{UserID: uid, RemindAt: &edited}); err != nil {
		t.Fatal(err)
	}
	sender := &reminderTestSender{}
	sent, err := st.RunDueReminders(sender, time.Date(2026, 11, 24, 11, 1, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if sent != 1 || sender.count("chat") != 1 {
		t.Fatalf("edited reminder sent=%d messages=%d want 1", sent, sender.count("chat"))
	}
}

func TestSchedulerCurrentAckSuppressesAfterStaleAck(t *testing.T) {
	st := newReminderTestStore(t)
	uid := pairReminderTestUser(t, st, "staleack@example.com", "staleack_user", "token", "chat")
	task := createReminderTestTask(t, st, uid, "Current ack survives stale ack", "2026-11-24T11:00:00Z", nil)
	if replayed, err := st.AckReminder(uid, task.ID, "2026-11-24T13:00:00+02:00", "ack-current"); err != nil || replayed {
		t.Fatalf("current ack: replayed=%v err=%v", replayed, err)
	}
	if replayed, err := st.AckReminder(uid, task.ID, "2026-11-24T10:00:00Z", "ack-stale"); err != nil || replayed {
		t.Fatalf("stale ack: replayed=%v err=%v", replayed, err)
	}

	sender := &reminderTestSender{}
	sent, err := st.RunDueReminders(sender, time.Date(2026, 11, 24, 11, 1, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if sent != 0 || sender.count("chat") != 0 {
		t.Fatalf("current ack after stale ack sent=%d messages=%d want 0", sent, sender.count("chat"))
	}
}

func TestSchedulerAckIsScopedToTask(t *testing.T) {
	st := newReminderTestStore(t)
	uid := pairReminderTestUser(t, st, "scoped@example.com", "scoped_user", "token", "chat")
	acked := createReminderTestTask(t, st, uid, "Acked task", "2026-11-24T10:00:00Z", nil)
	createReminderTestTask(t, st, uid, "Unacked task", "2026-11-24T10:00:00Z", nil)
	insertReminderTestAck(t, st, uid, acked.ID, "2026-11-24T10:00:00Z")

	sender := &reminderTestSender{}
	sent, err := st.RunDueReminders(sender, time.Date(2026, 11, 24, 10, 1, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if sent != 1 || sender.count("chat") != 1 {
		t.Fatalf("sent=%d messages=%d want 1", sent, sender.count("chat"))
	}
	if texts := sender.texts["chat"]; len(texts) != 1 || !strings.Contains(texts[0], "Unacked task") || strings.Contains(texts[0], "Acked task") {
		t.Fatalf("unexpected messages: %q", texts)
	}
}

func TestSchedulerPhoneRemindersOffIgnoresAck(t *testing.T) {
	st := newReminderTestStore(t)
	uid := pairReminderTestUser(t, st, "off@example.com", "off_user", "token", "chat")
	task := createReminderTestTask(t, st, uid, "Force send", "2026-11-24T10:00:00Z", nil)
	insertReminderTestAck(t, st, uid, task.ID, "2026-11-24T10:00:00Z")
	if _, err := st.DB.Exec(`UPDATE user_settings SET phone_reminders=0 WHERE user_id=?`, uid); err != nil {
		t.Fatal(err)
	}

	sender := &reminderTestSender{}
	sent, err := st.RunDueReminders(sender, time.Date(2026, 11, 24, 10, 1, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if sent != 1 || sender.count("chat") != 1 {
		t.Fatalf("phone reminders off sent=%d messages=%d want 1", sent, sender.count("chat"))
	}
}

func TestSchedulerDueReminderUsesParsedInstant(t *testing.T) {
	st := newReminderTestStore(t)
	uid := pairReminderTestUser(t, st, "offset@example.com", "offset_user", "token", "chat")
	createReminderTestTask(t, st, uid, "Offset due", "2026-11-24T12:00:00+02:00", nil)

	sender := &reminderTestSender{}
	sent, err := st.RunDueReminders(sender, time.Date(2026, 11, 24, 10, 1, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if sent != 1 || sender.count("chat") != 1 {
		t.Fatalf("offset due sent=%d messages=%d want 1", sent, sender.count("chat"))
	}
}

func TestDigestIncludesAckedTask(t *testing.T) {
	st := newReminderTestStore(t)
	uid := pairReminderTestUser(t, st, "digestack@example.com", "digest_ack", "token", "chat")
	today := "2026-11-24"
	task := createReminderTestTask(t, st, uid, "Acked but still due", "2026-11-24T08:00:00Z", &today)
	insertReminderTestAck(t, st, uid, task.ID, "2026-11-24T08:00:00Z")

	sender := &reminderTestSender{}
	sent, err := st.RunDigest(sender, time.Date(2026, 11, 24, 1, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	texts := sender.texts["chat"]
	if !sent || len(texts) != 1 || !strings.Contains(texts[0], "Acked but still due") {
		t.Fatalf("digest sent=%v texts=%q", sent, fmt.Sprintf("%q", texts))
	}
}
