package store

	import (
		"database/sql"
		"errors"
		"fmt"
		"html"
		"log"
		"strings"
		"time"
	)

func esc(s string) string { return html.EscapeString(s) }

func locationHTML(location, locationURL string) string {
	if strings.TrimSpace(location) == "" {
		return ""
	}
	if strings.TrimSpace(locationURL) != "" {
		return "📍 <a href=\"" + esc(locationURL) + "\">" + esc(location) + "</a>"
	}
	return "📍 " + esc(location)
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		return strings.TrimSpace(s[:i])
	}
	return s
}

var Sleep func(time.Duration) = time.Sleep

func sendWithRetry(sender Sender, token, chatID, text string) error {
	var last error
	delays := []time.Duration{100 * time.Millisecond, 200 * time.Millisecond, 400 * time.Millisecond}
	for i := 0; i < 3; i++ {
		err := sender.SendMessage(token, chatID, text)
		if err == nil {
			return nil
		}
		last = err
		if Is4xx(err) {
			return err
		}
		if !IsRetryable(err) && !strings.Contains(err.Error(), "telegram") {
			return err
		}
		var te *TelegramError
		if errors.As(err, &te) && te.StatusCode < 500 {
			return err
		}
		if i < len(delays) {
			Sleep(delays[i])
		}
	}
	return last
}

func (s *Store) isSent(dedupeKey string) bool {
	var n int
	err := s.DB.QueryRow(`SELECT COUNT(*) FROM sent_reminders WHERE dedupe_key=?`, dedupeKey).Scan(&n)
	return err == nil && n > 0
}

// claimSent takes the dedupe key before the message goes out, so a second
// server process (or a second tick overlapping a slow send) finds the key
// already taken and stays quiet. The old check-then-send-then-record order let
// two instances both pass the check and both deliver.
func (s *Store) claimSent(dedupeKey string, at time.Time) (bool, error) {
	res, err := s.DB.Exec(`INSERT OR IGNORE INTO sent_reminders(dedupe_key,sent_at) VALUES(?,?)`, dedupeKey, fmtTime(at.UTC()))
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// releaseSent gives a key back after a delivery that may still succeed later
// (a network or Telegram 5xx failure), so the next tick retries it.
func (s *Store) releaseSent(dedupeKey string) {
	_, _ = s.DB.Exec(`DELETE FROM sent_reminders WHERE dedupe_key=?`, dedupeKey)
}

const maxReminderClientOpID = 128

func parseReminderTime(value string) (time.Time, error) {
	return time.Parse(time.RFC3339Nano, strings.TrimSpace(value))
}

// AckReminder records an idempotent per-task acknowledgement for one reminder instant.
func (s *Store) AckReminder(userID, taskID int64, remindAt, clientOpID string) (bool, error) {
	if taskID <= 0 {
		return false, fmt.Errorf("%w: invalid task_id", ErrBadRequest)
	}
	remindTime, err := parseReminderTime(remindAt)
	if err != nil {
		return false, fmt.Errorf("%w: invalid remind_at", ErrBadRequest)
	}
	clientOpID = strings.TrimSpace(clientOpID)
	if clientOpID == "" || len(clientOpID) > maxReminderClientOpID {
		return false, fmt.Errorf("%w: invalid client_op_id", ErrBadRequest)
	}
	nowStr := fmtTime(s.now())
	tx, err := s.DB.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	task, err := getTaskTx(tx, userID, taskID)
	if err != nil {
		return false, err
	}
	var phoneReminders int
	if err := tx.QueryRow(`SELECT phone_reminders FROM user_settings WHERE user_id=?`, userID).Scan(&phoneReminders); err != nil {
		return false, err
	}
	if phoneReminders == 0 {
		return false, tx.Commit()
	}
	res, err := tx.Exec(`INSERT OR IGNORE INTO processed_ops(client_op_id,processed_at) VALUES(?,?)`, clientOpID, nowStr)
	if err != nil {
		return false, err
	}
	inserted, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	if inserted == 0 {
		return true, tx.Commit()
	}
	if task.RemindAt == nil {
		return false, tx.Commit()
	}
	currentRemindTime, err := parseReminderTime(*task.RemindAt)
	if err != nil || !remindTime.Equal(currentRemindTime) {
		return false, tx.Commit()
	}
	canonicalRemindAt := remindTime.UTC().Format(time.RFC3339Nano)
	if _, err := tx.Exec(`INSERT INTO reminder_acks(user_id,task_id,remind_at,acked_at) VALUES(?,?,?,?)
		ON CONFLICT(user_id,task_id) DO UPDATE SET remind_at=excluded.remind_at,acked_at=excluded.acked_at`,
		userID, taskID, canonicalRemindAt, nowStr); err != nil {
		return false, err
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	return false, nil
}

func (s *Store) reminderAcked(userID, taskID int64, remindAt string) (bool, error) {
	var ackedAt string
	err := s.DB.QueryRow(`SELECT remind_at FROM reminder_acks WHERE user_id=? AND task_id=?`, userID, taskID).Scan(&ackedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	remindTime, remindErr := parseReminderTime(remindAt)
	ackedTime, ackErr := parseReminderTime(ackedAt)
	if remindErr != nil || ackErr != nil {
		return false, nil
	}
	return remindTime.Equal(ackedTime), nil
}

func truncateToSecond(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), 0, t.Location())
}

func (s *Store) pairedSettings() ([]Settings, error) {
	rows, err := s.DB.Query(`SELECT ` + userSettingsColumns + ` FROM user_settings WHERE tg_connected=1 AND tg_token IS NOT NULL AND tg_token <> '' AND tg_chat <> ''`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Settings
	for rows.Next() {
		st, err := scanSettings(rows)
		if err != nil {
			return nil, err
		}
		if st.UserID != nil {
			out = append(out, st)
		}
	}
	return out, rows.Err()
}

func (s *Store) RunDueReminders(sender Sender, now time.Time) (int, error) {
	paired, err := s.pairedSettings()
	if err != nil {
		return 0, err
	}
	byUser := make(map[int64]Settings, len(paired))
	for _, st := range paired {
		if st.UserID != nil {
			byUser[*st.UserID] = st
		}
	}
	rows, err := s.DB.Query(`SELECT id,title,due_at,due_time,remind_at,category_id,user_id,notes,priority,location,location_url FROM tasks WHERE reminder_enabled=1 AND remind_at IS NOT NULL AND status IN ('open','deferred') AND julianday(remind_at) <= julianday(?) ORDER BY julianday(remind_at) ASC`, fmtTime(now.UTC()))
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	var due []struct {
		id          int64
		title       string
		dueAt       sql.NullString
		dueTm       sql.NullString
		remind      sql.NullString
		cat         sql.NullInt64
		owner       int64
		notes       string
		priority    string
		location    sql.NullString
		locationURL sql.NullString
	}
	for rows.Next() {
		var d struct {
			id          int64
			title       string
			dueAt       sql.NullString
			dueTm       sql.NullString
			remind      sql.NullString
			cat         sql.NullInt64
			owner       int64
			notes       string
			priority    string
			location    sql.NullString
			locationURL sql.NullString
		}
		if err := rows.Scan(&d.id, &d.title, &d.dueAt, &d.dueTm, &d.remind, &d.cat, &d.owner, &d.notes, &d.priority, &d.location, &d.locationURL); err != nil {
			return 0, err
		}
		remindTime, err := parseReminderTime(d.remind.String)
		if err != nil || remindTime.After(now) {
			continue
		}
		due = append(due, d)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	sent := 0
	for _, d := range due {
		st, ok := byUser[d.owner]
		if !ok || st.TgToken == nil {
			continue
		}
		remindTime, err := parseReminderTime(d.remind.String)
		if err != nil {
			continue
		}
		remindStr := remindTime.UTC().Format(time.RFC3339Nano)
		if st.PhoneReminders {
			acked, err := s.reminderAcked(d.owner, d.id, remindStr)
			if err != nil {
				return sent, err
			}
			if acked {
				continue
			}
		}
		catName := ""
		if d.cat.Valid {
			if name, _, err := s.CategoryNameColor(d.owner, &d.cat.Int64); err == nil {
				catName = name
			}
		}
		text := "DoneLog · Reminder\n\n<b>" + esc(d.title) + "</b>"
		if d.priority == "flag" {
			text += " ⚑"
		}
		if catName != "" {
			text += "\n" + esc(catName)
		}
		if d.dueAt.Valid && d.dueAt.String != "" {
			text += "\nDue: " + esc(d.dueAt.String)
			if d.dueTm.Valid && d.dueTm.String != "" {
				text += " " + esc(d.dueTm.String)
			}
		}
		if locHTML := locationHTML(d.location.String, d.locationURL.String); locHTML != "" {
			text += "\n" + locHTML
		}
		if noteLine := firstLine(d.notes); noteLine != "" {
			text += "\n" + esc(noteLine)
		}
		key := fmt.Sprintf("task:%d:%s:user:%d", d.id, remindStr, d.owner)
		if s.isSent(key) {
			continue
		}
		if d.remind.String != remindStr {
			legacyKey := fmt.Sprintf("task:%d:%s:user:%d", d.id, d.remind.String, d.owner)
			if s.isSent(legacyKey) {
				continue
			}
		}
		claimed, err := s.claimSent(key, now)
		if err != nil {
			return sent, err
		}
		if !claimed {
			continue
		}
		if err := sendWithRetry(sender, *st.TgToken, st.TgChat, text); err != nil {
			// A 4xx (bad token, blocked chat) will never succeed, so the claim
			// stands. Anything else stays retryable on the next tick.
			if !Is4xx(err) {
				s.releaseSent(key)
			}
			continue
		}
		// One line per delivery, so a duplicate in Telegram can be traced back to
		// the instance that sent it.
		log.Printf("scheduler: reminder sent task=%d user=%d at=%s", d.id, d.owner, remindStr)
		sent++
	}
	return sent, nil
}

func (s *Store) RunDigest(sender Sender, now time.Time) (bool, error) {
	userIDs, err := s.AllUserIDs()
	if err != nil {
		return false, err
	}
	sentAny := false
	for _, userID := range userIDs {
		st, err := s.GetSettings(userID)
		if err != nil {
			return sentAny, err
		}
		if !st.DigestOn || !st.TgConnected || st.TgToken == nil || *st.TgToken == "" || st.TgChat == "" {
			continue
		}
		loc := s.LocationForUser(userID)
		nowLocal := now.In(loc)
		hhmm := st.DigestTime
		if !validDigestTime(hhmm) {
			continue
		}
		var hh int
		var mm int
		fmt.Sscanf(hhmm, "%d:%d", &hh, &mm)
		digestAt := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), hh, mm, 0, 0, loc)
		if nowLocal.Before(digestAt) {
			continue
		}
		todayStr := nowLocal.Format("2006-01-02")
		key := fmt.Sprintf("digest:%s:user:%d", todayStr, userID)
		if s.isSent(key) {
			continue
		}
		dueToday, err := s.digestList(userID, `due_at = ? AND status IN ('open','deferred') ORDER BY due_at ASC`, todayStr)
		if err != nil {
			return sentAny, err
		}
		overdue, err := s.digestList(userID, `due_at < ? AND due_at IS NOT NULL AND status IN ('open','deferred') ORDER BY due_at ASC`, todayStr)
		if err != nil {
			return sentAny, err
		}
		flagged, err := s.digestList(userID, `priority='flag' AND status IN ('open','deferred') AND due_at IS NOT NULL AND due_at <= ? ORDER BY due_at ASC`, todayStr)
		if err != nil {
			return sentAny, err
		}
		var b strings.Builder
		b.WriteString("<b>DoneLog · " + esc(nowLocal.Format("Monday, 2 Jan 2006")) + "</b>\n\n")
		b.WriteString("Due today (" + fmt.Sprint(len(dueToday)) + ")\n")
		for _, t := range dueToday {
			b.WriteString(t + "\n")
		}
		b.WriteString("\nOverdue (" + fmt.Sprint(len(overdue)) + ")\n")
		for _, t := range overdue {
			b.WriteString(t + "\n")
		}
		b.WriteString("\nFlagged (" + fmt.Sprint(len(flagged)) + ")\n")
		for _, t := range flagged {
			b.WriteString(t + "\n")
		}
		text := b.String()
		claimed, err := s.claimSent(key, now)
		if err != nil {
			return sentAny, err
		}
		if !claimed {
			continue
		}
		if err := sendWithRetry(sender, *st.TgToken, st.TgChat, text); err != nil {
			if !Is4xx(err) {
				s.releaseSent(key)
			}
			continue
		}
		sentAny = true
	}
	return sentAny, nil
}

func (s *Store) digestList(userID int64, where string, arg any) ([]string, error) {
	rows, err := s.DB.Query(`SELECT title,category_id,due_time,location,location_url FROM tasks WHERE user_id=? AND `+where, append([]any{userID}, arg)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type drow struct {
		title       string
		catID       sql.NullInt64
		tm          sql.NullString
		location    sql.NullString
		locationURL sql.NullString
	}
	var buf []drow
	for rows.Next() {
		var r drow
		if err := rows.Scan(&r.title, &r.catID, &r.tm, &r.location, &r.locationURL); err != nil {
			return nil, err
		}
		buf = append(buf, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Release the single pooled connection before the per-row category
	// lookups below. Querying while `rows` was still open deadlocked the
	// 1-connection pool (see MaxOpenConns in internal/db) and wedged the
	// whole server — scheduler included — on every boot with a categorized
	// task.
	rows.Close()

	var out []string
	for _, r := range buf {
		line := "• <b>" + esc(r.title) + "</b>"
		if r.catID.Valid {
			if name, _, err := s.CategoryNameColor(userID, &r.catID.Int64); err == nil && name != "" {
				line += " · " + esc(name)
			}
		}
		if r.tm.Valid && r.tm.String != "" {
			line += " · " + esc(r.tm.String)
		}
		if locHTML := locationHTML(r.location.String, r.locationURL.String); locHTML != "" {
			line += " · " + locHTML
		}
		out = append(out, line)
	}
	return out, nil
}

func (s *Store) SchedulerTick(sender Sender, now time.Time) error {
	if _, err := s.RunDueReminders(sender, now); err != nil {
		return err
	}
	if _, err := s.RunDigest(sender, now); err != nil {
		return err
	}
	return nil
}
