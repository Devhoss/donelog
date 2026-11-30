package store

import (
	"fmt"
	"strings"
	"time"
)

type ExportResult struct {
	Tasks      []Task         `json:"tasks"`
	Activity   []Activity     `json:"activity"`
	Categories []Category     `json:"categories"`
	Settings   PublicSettings `json:"settings"`
	ExportedAt string         `json:"exported_at"`
}

func (s *Store) ExportJSON(userID int64) (ExportResult, error) {
	now := s.now()
	tasks, err := s.ListTasks(userID, "all")
	if err != nil {
		return ExportResult{}, err
	}
	cats, err := s.ListCategories(userID)
	if err != nil {
		return ExportResult{}, err
	}
	st, err := s.GetSettings(userID)
	if err != nil {
		return ExportResult{}, err
	}
	rows, err := s.DB.Query(`SELECT activity_log.id,activity_log.task_id,activity_log.event,activity_log.note,activity_log.seq,activity_log.created_at FROM activity_log JOIN tasks ON tasks.id=activity_log.task_id WHERE tasks.user_id=? ORDER BY activity_log.seq ASC, activity_log.id ASC`, userID)
	if err != nil {
		return ExportResult{}, err
	}
	defer rows.Close()
	activity := []Activity{}
	for rows.Next() {
		var a Activity
		if err := rows.Scan(&a.ID, &a.TaskID, &a.Event, &a.Note, &a.Seq, &a.CreatedAt); err != nil {
			return ExportResult{}, err
		}
		activity = append(activity, a)
	}
	if err := rows.Err(); err != nil {
		return ExportResult{}, err
	}
	return ExportResult{
		Tasks: tasks, Activity: activity, Categories: cats, Settings: st.Public(),
		ExportedAt: now.UTC().Format(time.RFC3339),
	}, nil
}

func (s *Store) fmtDateTime(rfc string, loc *time.Location) string {
	t, err := time.Parse(time.RFC3339, rfc)
	if err != nil {
		return rfc
	}
	return t.In(loc).Format("2006-01-02 15:04")
}

type mdTask struct {
	id        int64
	title     string
	cat       string
	notes     string
	ts        string
	reason    string
	dueAt     string
	flag      string
	location  string
	locationU string
}

func writeMDLocation(b *strings.Builder, t mdTask) {
	if strings.TrimSpace(t.location) == "" {
		return
	}
	if t.locationU != "" {
		fmt.Fprintf(b, "  📍 [%s](%s)\n", t.location, t.locationU)
	} else {
		fmt.Fprintf(b, "  📍 %s\n", t.location)
	}
}

func (s *Store) ExportMarkdown(userID int64, monthStr string) (string, error) {
	loc := s.LocationForUser(userID)
	nowCairo := s.nowForUser(userID)
	monthStart := time.Time{}
	titleMonth := ""
	if strings.TrimSpace(monthStr) == "" {
		monthStart = time.Date(nowCairo.Year(), nowCairo.Month(), 1, 0, 0, 0, 0, loc)
	} else {
		parsed, err := time.ParseInLocation("2006-01", monthStr, loc)
		if err != nil {
			return "", fmt.Errorf("%w: invalid month", ErrBadRequest)
		}
		monthStart = time.Date(parsed.Year(), parsed.Month(), 1, 0, 0, 0, 0, loc)
	}
	titleMonth = monthStart.Format("January 2006")
	monthEnd := monthStart.AddDate(0, 1, 0)
	startStr := fmtTime(monthStart.UTC())
	endStr := fmtTime(monthEnd.UTC())

	query := func(where string, args ...any) ([]mdTask, error) {
		args = append([]any{userID, userID}, args...)
		rows, err := s.DB.Query(`SELECT tasks.id,tasks.title,COALESCE(categories.name,''),tasks.notes,COALESCE(tasks.completed_at,''),COALESCE(tasks.abandoned_reason,''),COALESCE(tasks.abandoned_at,''),COALESCE(tasks.due_at,''),tasks.updated_at,COALESCE(tasks.location,''),COALESCE(tasks.location_url,'') FROM tasks LEFT JOIN categories ON categories.id=tasks.category_id AND categories.user_id=? WHERE tasks.user_id=? AND `+where+` ORDER BY tasks.id ASC`, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []mdTask
		for rows.Next() {
			var m mdTask
			var updated string
			var completedAt, abandonedAt string
			if err := rows.Scan(&m.id, &m.title, &m.cat, &m.notes, &completedAt, &m.reason, &abandonedAt, &m.dueAt, &updated, &m.location, &m.locationU); err != nil {
				return nil, err
			}
			switch {
			case completedAt != "":
				m.ts = s.fmtDateTime(completedAt, loc)
			case abandonedAt != "":
				m.ts = s.fmtDateTime(abandonedAt, loc)
			default:
				m.ts = s.fmtDateTime(updated, loc)
			}
			out = append(out, m)
		}
		return out, rows.Err()
	}
	done, err := query(`tasks.status='done' AND tasks.completed_at >= ? AND tasks.completed_at < ?`, startStr, endStr)
	if err != nil {
		return "", err
	}
	abandoned, err := query(`tasks.status='abandoned' AND tasks.abandoned_at >= ? AND tasks.abandoned_at < ?`, startStr, endStr)
	if err != nil {
		return "", err
	}
	skipped, err := query(`tasks.status='skipped' AND tasks.updated_at >= ? AND tasks.updated_at < ?`, startStr, endStr)
	if err != nil {
		return "", err
	}
	open, err := query(`tasks.status IN ('open','deferred')`)
	if err != nil {
		return "", err
	}
	denom := len(done) + len(abandoned)
	pct := 0
	if denom > 0 {
		pct = len(done) * 100 / denom
	}
	var b strings.Builder
	fmt.Fprintf(&b, "# DoneLog — %s\n\n", titleMonth)
	fmt.Fprintf(&b, "> %d done · %d abandoned · %d skipped · completion %d%%\n\n", len(done), len(abandoned), len(skipped), pct)
	b.WriteString("## Done\n\n")
	for _, t := range done {
		fmt.Fprintf(&b, "- [x] **%s** — %s · %s\n", t.title, t.cat, t.ts)
		if strings.TrimSpace(t.notes) != "" {
			fmt.Fprintf(&b, "  > %s\n", strings.TrimSpace(t.notes))
		}
		writeMDLocation(&b, t)
		if len(done) > 0 {
			b.WriteString("\n")
		}
	}
	b.WriteString("## Abandoned\n\n")
	for _, t := range abandoned {
		fmt.Fprintf(&b, "- [ ] **%s** — %s · %s\n", t.title, t.cat, t.ts)
		if strings.TrimSpace(t.reason) != "" {
			fmt.Fprintf(&b, "  > %s\n", strings.TrimSpace(t.reason))
		} else if strings.TrimSpace(t.notes) != "" {
			fmt.Fprintf(&b, "  > %s\n", strings.TrimSpace(t.notes))
		}
		writeMDLocation(&b, t)
		b.WriteString("\n")
	}
	b.WriteString("## Skipped occurrences\n\n")
	for _, t := range skipped {
		fmt.Fprintf(&b, "- [ ] **%s** — %s · %s\n", t.title, t.cat, t.ts)
		if strings.TrimSpace(t.notes) != "" {
			fmt.Fprintf(&b, "  > %s\n", strings.TrimSpace(t.notes))
		}
		writeMDLocation(&b, t)
		b.WriteString("\n")
	}
	b.WriteString("## Still open at export\n\n")
	for _, t := range open {
		if t.dueAt != "" {
			fmt.Fprintf(&b, "- [ ] **%s** — %s · due %s\n", t.title, t.cat, t.dueAt)
		} else {
			fmt.Fprintf(&b, "- [ ] **%s** — %s\n", t.title, t.cat)
		}
		if strings.TrimSpace(t.notes) != "" {
			fmt.Fprintf(&b, "  > %s\n", strings.TrimSpace(t.notes))
		}
		writeMDLocation(&b, t)
		b.WriteString("\n")
	}
	return b.String(), nil
}
