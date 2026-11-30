package store

import (
	"database/sql"
	"errors"
	"fmt"
	"html"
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

func (s *Store) recordSent(dedupeKey string, at time.Time) error {
	_, err := s.DB.Exec(`INSERT OR IGNORE INTO sent_reminders(dedupe_key,sent_at) VALUES(?,?)`, dedupeKey, fmtTime(at.UTC()))
	return err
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
	nowStr := truncateToSecond(now.UTC()).Format(time.RFC3339)
	rows, err := s.DB.Query(`SELECT id,title,due_at,due_time,remind_at,category_id,user_id,notes,priority,location,location_url FROM tasks WHERE reminder_enabled=1 AND remind_at IS NOT NULL AND remind_at <= ? AND status IN ('open','deferred') ORDER BY remind_at ASC`, nowStr)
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
		remindStr := d.remind.String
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
		if err := sendWithRetry(sender, *st.TgToken, st.TgChat, text); err != nil {
			if Is4xx(err) {
				_ = s.recordSent(key, now)
			}
			continue
		}
		if err := s.recordSent(key, now); err != nil {
			return sent, err
		}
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
		b.WriteString("\n→ donelog.home.lab")
		text := b.String()
		if err := sendWithRetry(sender, *st.TgToken, st.TgChat, text); err != nil {
			if Is4xx(err) {
				_ = s.recordSent(key, now)
			}
			continue
		}
		if err := s.recordSent(key, now); err != nil {
			return sentAny, err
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
