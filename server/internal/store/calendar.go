package store

import (
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"time"
)

type CalendarOccurrence struct {
	ID           int64  `json:"id"`
	InstanceDate string `json:"instance_date"`
	Status       string `json:"status"`
}

type CalendarSeries struct {
	RootID            int64                `json:"root_id"`
	Recurrence        string               `json:"recurrence"`
	RecurrenceAnchor  *string              `json:"recurrence_anchor"`
	RecurrenceEndDate *string              `json:"recurrence_end_date"`
	SeriesStoppedAt   *string              `json:"series_stopped_at"`
	RootTask          Task                 `json:"root_task"`
	Latest            *Task                `json:"latest"`
	Occurrences       []CalendarOccurrence `json:"occurrences"`
}

type CalendarActivity struct {
	ID        int64  `json:"id"`
	TaskID    int64  `json:"task_id"`
	Event     string `json:"event"`
	Note      string `json:"note"`
	CreatedAt string `json:"created_at"`
	Task      Task   `json:"task"`
}

type CalendarRange struct {
	From     string             `json:"from"`
	To       string             `json:"to"`
	Timezone string             `json:"timezone"`
	Tasks    []Task             `json:"tasks"`
	Series   []CalendarSeries   `json:"series"`
	Activity []CalendarActivity `json:"activity"`
}

func parseStrictDate(v string, loc *time.Location) (time.Time, error) {
	if v == "" {
		return time.Time{}, fmt.Errorf("%w: invalid date", ErrBadRequest)
	}
	t, err := time.ParseInLocation("2006-01-02", v, loc)
	if err != nil || t.Format("2006-01-02") != v {
		return time.Time{}, fmt.Errorf("%w: invalid date", ErrBadRequest)
	}
	return t, nil
}

func validStrictDate(v string, loc *time.Location) bool {
	_, err := parseStrictDate(v, loc)
	return err == nil
}

func occurrenceDate(t Task) string {
	if t.InstanceDate != nil && *t.InstanceDate != "" {
		return *t.InstanceDate
	}
	if t.DueAt != nil {
		return *t.DueAt
	}
	return ""
}

func occurrenceAfter(a, b Task) bool {
	da, db := occurrenceDate(a), occurrenceDate(b)
	if da != db {
		return da > db
	}
	return a.ID > b.ID
}

func qualifiedTaskColumns(alias string) string {
	parts := strings.Split(taskColumns, ",")
	for i, part := range parts {
		parts[i] = alias + "." + part
	}
	return strings.Join(parts, ",")
}

func scanTaskRows(rows *sql.Rows) ([]Task, error) {
	defer rows.Close()
	out := []Task{}
	for rows.Next() {
		t, err := scanTask(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *Store) queryTasks(query string, args ...any) ([]Task, error) {
	rows, err := s.DB.Query(query, args...)
	if err != nil {
		return nil, err
	}
	return scanTaskRows(rows)
}

type prefixedActivityRow struct {
	rows      *sql.Rows
	id        int64
	taskID    int64
	event     string
	note      string
	createdAt string
}

func (p *prefixedActivityRow) Scan(dest ...any) error {
	all := make([]any, 0, len(dest)+5)
	all = append(all, &p.id, &p.taskID, &p.event, &p.note, &p.createdAt)
	all = append(all, dest...)
	return p.rows.Scan(all...)
}

// Calendar returns the calendar slice for [from, to] in the user's account
// timezone. It issues a fixed number of range queries (tasks, series roots,
// series children, activity) so caller-side rendering never triggers N+1 work.
func (s *Store) Calendar(userID int64, from, to string) (CalendarRange, error) {
	loc := s.LocationForUser(userID)
	fromDate, err := parseStrictDate(from, loc)
	if err != nil {
		return CalendarRange{}, err
	}
	toDate, err := parseStrictDate(to, loc)
	if err != nil {
		return CalendarRange{}, err
	}
	fromUTC := time.Date(fromDate.Year(), fromDate.Month(), fromDate.Day(), 0, 0, 0, 0, time.UTC)
	toUTC := time.Date(toDate.Year(), toDate.Month(), toDate.Day(), 0, 0, 0, 0, time.UTC)
	if fromUTC.After(toUTC) {
		return CalendarRange{}, fmt.Errorf("%w: invalid range", ErrBadRequest)
	}
	if int(toUTC.Sub(fromUTC)/(24*time.Hour)) > 731 {
		return CalendarRange{}, fmt.Errorf("%w: range too wide", ErrBadRequest)
	}
	out := CalendarRange{
		From:     from,
		To:       to,
		Timezone: loc.String(),
		Tasks:    []Task{},
		Series:   []CalendarSeries{},
		Activity: []CalendarActivity{},
	}

	const scheduleExpr = `CASE WHEN status='deferred' AND deferred_until IS NOT NULL AND deferred_until <> '' THEN deferred_until ELSE due_at END`
	tasks, err := s.queryTasks(`SELECT `+taskColumns+` FROM tasks WHERE user_id=? AND `+scheduleExpr+` BETWEEN ? AND ? ORDER BY `+scheduleExpr+` ASC, id ASC`, userID, from, to)
	if err != nil {
		return CalendarRange{}, err
	}
	out.Tasks = tasks

	roots, err := s.queryTasks(`SELECT `+taskColumns+` FROM tasks WHERE user_id=? AND instance_of_id IS NULL AND recurrence <> 'none' ORDER BY id ASC`, userID)
	if err != nil {
		return CalendarRange{}, err
	}
	children, err := s.queryTasks(`SELECT `+taskColumns+` FROM tasks WHERE user_id=? AND instance_of_id IS NOT NULL ORDER BY id ASC`, userID)
	if err != nil {
		return CalendarRange{}, err
	}

	rootByID := make(map[int64]Task, len(roots))
	for _, root := range roots {
		rootByID[root.ID] = root
	}
	childrenByRoot := make(map[int64][]Task)
	for _, child := range children {
		if child.InstanceOfID != nil {
			childrenByRoot[*child.InstanceOfID] = append(childrenByRoot[*child.InstanceOfID], child)
		}
	}
	var missing []int64
	for rootID := range childrenByRoot {
		if _, ok := rootByID[rootID]; !ok {
			missing = append(missing, rootID)
		}
	}
	if len(missing) > 0 {
		placeholders := make([]string, len(missing))
		args := make([]any, 0, len(missing)+1)
		args = append(args, userID)
		for i, id := range missing {
			placeholders[i] = "?"
			args = append(args, id)
		}
		extra, err := s.queryTasks(`SELECT `+taskColumns+` FROM tasks WHERE user_id=? AND instance_of_id IS NULL AND id IN (`+strings.Join(placeholders, ",")+`)`, args...)
		if err != nil {
			return CalendarRange{}, err
		}
		for _, root := range extra {
			rootByID[root.ID] = root
		}
	}

	rootIDs := make([]int64, 0, len(rootByID))
	for id := range rootByID {
		rootIDs = append(rootIDs, id)
	}
	sort.Slice(rootIDs, func(i, j int) bool { return rootIDs[i] < rootIDs[j] })
	for _, rootID := range rootIDs {
		root := rootByID[rootID]
		members := make([]Task, 0, 1+len(childrenByRoot[rootID]))
		members = append(members, root)
		members = append(members, childrenByRoot[rootID]...)
		var latest *Task
		for i := range members {
			m := members[i]
			if m.Status != "open" && m.Status != "deferred" {
				continue
			}
			if latest == nil || occurrenceAfter(m, *latest) {
				cp := m
				latest = &cp
			}
		}
		if latest == nil {
			continue
		}
		// Only instances inside the requested range travel to the client: it
		// needs them to suppress a forecast for a date that is already saved,
		// and for nothing else. `latest` and root metadata still come from the
		// whole series, so a root outside the range stays resolvable.
		occurrences := make([]CalendarOccurrence, 0, len(members))
		for _, m := range members {
			d := occurrenceDate(m)
			if d == "" || d < from || d > to {
				continue
			}
			occurrences = append(occurrences, CalendarOccurrence{ID: m.ID, InstanceDate: d, Status: m.Status})
		}
		sort.SliceStable(occurrences, func(i, j int) bool {
			if occurrences[i].InstanceDate != occurrences[j].InstanceDate {
				return occurrences[i].InstanceDate < occurrences[j].InstanceDate
			}
			return occurrences[i].ID < occurrences[j].ID
		})
		out.Series = append(out.Series, CalendarSeries{
			RootID:            root.ID,
			Recurrence:        root.Recurrence,
			RecurrenceAnchor:  root.RecurrenceAnchor,
			RecurrenceEndDate: root.RecurrenceEndDate,
			SeriesStoppedAt:   root.SeriesStoppedAt,
			RootTask:          root,
			Latest:            latest,
			Occurrences:       occurrences,
		})
	}

	startLocal := time.Date(fromDate.Year(), fromDate.Month(), fromDate.Day(), 0, 0, 0, 0, loc)
	endLocal := time.Date(toDate.Year(), toDate.Month(), toDate.Day(), 0, 0, 0, 0, loc).AddDate(0, 0, 1)
	rows, err := s.DB.Query(`SELECT a.id,a.task_id,a.event,a.note,a.created_at,`+qualifiedTaskColumns("t")+` FROM activity_log a JOIN tasks t ON t.id=a.task_id AND t.user_id=? WHERE a.created_at >= ? AND a.created_at < ? ORDER BY a.created_at ASC, a.id ASC`,
		userID, fmtTime(startLocal), fmtTime(endLocal))
	if err != nil {
		return CalendarRange{}, err
	}
	defer rows.Close()
	for rows.Next() {
		p := &prefixedActivityRow{rows: rows}
		task, err := scanTask(p)
		if err != nil {
			return CalendarRange{}, err
		}
		out.Activity = append(out.Activity, CalendarActivity{
			ID:        p.id,
			TaskID:    p.taskID,
			Event:     p.event,
			Note:      p.note,
			CreatedAt: p.createdAt,
			Task:      task,
		})
	}
	if err := rows.Err(); err != nil {
		return CalendarRange{}, err
	}
	return out, nil
}
