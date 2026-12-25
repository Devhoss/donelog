package store

import (
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	ErrNotFound   = errors.New("not found")
	ErrBadRequest = errors.New("bad request")
	ErrConflict   = errors.New("conflict")
	ErrTooLarge   = errors.New("payload too large")
)

func MapsURL(location string) string {
	return "https://www.google.com/maps/search/?api=1&query=" + url.QueryEscape(location)
}

func resolveLocation(location, locationURL *string) (*string, *string) {
	var loc *string
	if location != nil {
		if v := strings.TrimSpace(*location); v != "" {
			loc = &v
		}
	}
	var locURL *string
	if locationURL != nil {
		if v := strings.TrimSpace(*locationURL); v != "" {
			locURL = &v
		}
	}
	if loc == nil {
		return nil, locURL
	}
	if locURL == nil {
		v := MapsURL(*loc)
		locURL = &v
	}
	return loc, locURL
}

func fmtTime(t time.Time) string { return t.UTC().Format(time.RFC3339) }

type Task struct {
	ID                 int64   `json:"id"`
	UserID             int64   `json:"user_id,omitempty"`
	ClientOpID         *string `json:"client_op_id,omitempty"`
	Title              string  `json:"title"`
	CategoryID         *int64  `json:"category_id,omitempty"`
	Status             string  `json:"status"`
	Notes              string  `json:"notes,omitempty"`
	Priority           string  `json:"priority"`
	DueAt              *string `json:"due_at,omitempty"`
	DueTime            *string `json:"due_time,omitempty"`
	CompletedAt        *string `json:"completed_at,omitempty"`
	AbandonedAt        *string `json:"abandoned_at,omitempty"`
	AbandonedReason    *string `json:"abandoned_reason,omitempty"`
	DeferredUntil      *string `json:"deferred_until,omitempty"`
	Recurrence         string  `json:"recurrence"`
	RecurrenceAnchor   *string `json:"recurrence_anchor,omitempty"`
	RecurrenceEndDate  *string `json:"recurrence_end_date,omitempty"`
	SeriesStoppedAt    *string `json:"series_stopped_at,omitempty"`
	InstanceOfID       *int64  `json:"instance_of_id,omitempty"`
	InstanceDate       *string `json:"instance_date,omitempty"`
	RemindAt           *string `json:"remind_at,omitempty"`
	ReminderEnabled    bool    `json:"reminder_enabled"`
	ReminderOffsetDays int     `json:"reminder_offset_days"`
	Location           *string `json:"location,omitempty"`
	LocationURL        *string `json:"location_url,omitempty"`
	Seq                int64   `json:"seq"`
	CreatedAt          string  `json:"created_at"`
	UpdatedAt          string  `json:"updated_at"`
}

type Category struct {
	ID        int64  `json:"id"`
	UserID    int64  `json:"user_id,omitempty"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	SortOrder int    `json:"sort_order"`
	Archived  bool   `json:"archived"`
	Seq       int64  `json:"seq"`
	CreatedAt string `json:"created_at,omitempty"`
	UpdatedAt string `json:"updated_at,omitempty"`
}

type Activity struct {
	ID        int64  `json:"id"`
	TaskID    int64  `json:"task_id"`
	Event     string `json:"event"`
	Note      string `json:"note,omitempty"`
	Seq       int64  `json:"seq"`
	CreatedAt string `json:"created_at"`
}

type ChangesResult struct {
	Since      int64           `json:"since"`
	Seq        int64           `json:"seq"`
	Tasks      []Task          `json:"tasks"`
	Activity   []Activity      `json:"activity"`
	Categories []Category      `json:"categories"`
	Settings   *PublicSettings `json:"settings,omitempty"`
}

type CreateInput struct {
	UserID             int64
	ClientOpID         string
	Title              string
	CategoryID         *int64
	Notes              string
	Priority           string
	DueAt              *string
	DueTime            *string
	Recurrence         string
	RecurrenceAnchor   *string
	RecurrenceEndDate  *string
	RemindAt           *string
	ReminderEnabled    *bool
	ReminderOffsetDays *int
	Location           *string
	LocationURL        *string
}

type UpdateInput struct {
	UserID             int64
	Title              *string
	CategoryID         *int64
	Notes              *string
	Priority           *string
	DueAt              *string
	DueTime            *string
	Recurrence         *string
	RecurrenceAnchor   *string
	RecurrenceEndDate  *string
	DeferredUntil      *string
	RemindAt           *string
	ReminderEnabled    *bool
	ReminderOffsetDays *int
	Location           *string
	LocationURL        *string
}

type TransitionInput struct {
	UserID        int64
	Action        string
	Reason        string
	DeferredUntil string
	ClientOpID    string
}

type Store struct {
	DB         *sql.DB
	Now        func() time.Time
	OnWrite    func(seq int64)
	UploadsDir string
	locMu      sync.Mutex
	locCached  *time.Location
}

func (s *Store) now() time.Time {
	loc := s.Location()
	if s.Now != nil {
		return s.Now().In(loc)
	}
	return time.Now().In(loc)
}

func (s *Store) notify(seq int64) {
	if s.OnWrite != nil {
		s.OnWrite(seq)
	}
}

func nextSeq(tx *sql.Tx) (int64, error) {
	var v int64
	err := tx.QueryRow(`UPDATE meta SET value = value + 1 WHERE key='change_seq' RETURNING value`).Scan(&v)
	return v, err
}

func insertActivity(tx *sql.Tx, taskID int64, event, note string, seq int64, now time.Time) error {
	_, err := tx.Exec(`INSERT INTO activity_log(task_id,event,note,seq,created_at) VALUES(?,?,?,?,?)`, taskID, event, note, seq, fmtTime(now))
	return err
}

func scanTask(row interface {
	Scan(dest ...any) error
}) (Task, error) {
	var t Task
	var clientOpID, dueAt, dueTime, completedAt, abandonedAt, abandonedReason, deferredUntil, recAnchor, recEnd, seriesStopped, instanceDate, remindAt, location, locationURL sql.NullString
	var categoryID, instanceOfID sql.NullInt64
	var reminderEnabled int
	err := row.Scan(&t.ID, &t.UserID, &clientOpID, &t.Title, &categoryID, &t.Status, &t.Notes, &t.Priority, &dueAt, &dueTime, &completedAt, &abandonedAt, &abandonedReason, &deferredUntil, &t.Recurrence, &recAnchor, &recEnd, &seriesStopped, &instanceOfID, &instanceDate, &remindAt, &reminderEnabled, &t.ReminderOffsetDays, &t.Seq, &t.CreatedAt, &t.UpdatedAt, &location, &locationURL)
	if err != nil {
		return t, err
	}
	t.ClientOpID = nullStrPtr(clientOpID)
	t.CategoryID = nullIntPtr(categoryID)
	t.DueAt = nullStrPtr(dueAt)
	t.DueTime = nullStrPtr(dueTime)
	t.CompletedAt = nullStrPtr(completedAt)
	t.AbandonedAt = nullStrPtr(abandonedAt)
	t.AbandonedReason = nullStrPtr(abandonedReason)
	t.DeferredUntil = nullStrPtr(deferredUntil)
	t.RecurrenceAnchor = nullStrPtr(recAnchor)
	t.RecurrenceEndDate = nullStrPtr(recEnd)
	t.SeriesStoppedAt = nullStrPtr(seriesStopped)
	t.InstanceOfID = nullIntPtr(instanceOfID)
	t.InstanceDate = nullStrPtr(instanceDate)
	t.RemindAt = nullStrPtr(remindAt)
	t.ReminderEnabled = reminderEnabled == 1
	t.Location = nullStrPtr(location)
	t.LocationURL = nullStrPtr(locationURL)
	return t, nil
}

func nullStrPtr(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	v := n.String
	return &v
}

func nullIntPtr(n sql.NullInt64) *int64 {
	if !n.Valid {
		return nil
	}
	v := n.Int64
	return &v
}

const taskColumns = `id,user_id,client_op_id,title,category_id,status,notes,priority,due_at,due_time,completed_at,abandoned_at,abandoned_reason,deferred_until,recurrence,recurrence_anchor,recurrence_end_date,series_stopped_at,instance_of_id,instance_date,remind_at,reminder_enabled,reminder_offset_days,seq,created_at,updated_at,location,location_url`

func getTaskTx(tx *sql.Tx, userID, id int64) (Task, error) {
	row := tx.QueryRow(`SELECT `+taskColumns+` FROM tasks WHERE id=? AND user_id=?`, id, userID)
	t, err := scanTask(row)
	if errors.Is(err, sql.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

func getTaskDB(db *sql.DB, userID, id int64) (Task, error) {
	row := db.QueryRow(`SELECT `+taskColumns+` FROM tasks WHERE id=? AND user_id=?`, id, userID)
	t, err := scanTask(row)
	if errors.Is(err, sql.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

func (s *Store) GetTask(userID, id int64) (Task, error) { return getTaskDB(s.DB, userID, id) }

func validPriority(p string) bool { return p == "none" || p == "flag" }
func validRecurrence(r string) bool {
	switch r {
	case "none", "daily", "weekly", "monthly", "yearly":
		return true
	}
	return false
}

func validateDueTime(v string) bool {
	if v == "" {
		return true
	}
	_, err := time.Parse("15:04", v)
	return err == nil
}

func (s *Store) CreateTask(in CreateInput) (Task, bool, error) {
	title := strings.TrimSpace(in.Title)
	if title == "" {
		return Task{}, false, fmt.Errorf("%w: title required", ErrBadRequest)
	}
	priority := in.Priority
	if priority == "" {
		priority = "none"
	}
	if !validPriority(priority) {
		return Task{}, false, fmt.Errorf("%w: invalid priority", ErrBadRequest)
	}
	recurrence := in.Recurrence
	if recurrence == "" {
		recurrence = "none"
	}
	if !validRecurrence(recurrence) {
		return Task{}, false, fmt.Errorf("%w: invalid recurrence", ErrBadRequest)
	}
	recurrenceAnchor := ""
	if in.RecurrenceAnchor != nil {
		recurrenceAnchor = *in.RecurrenceAnchor
	}
	if !validAnchor(recurrenceAnchor) {
		return Task{}, false, fmt.Errorf("%w: invalid recurrence_anchor", ErrBadRequest)
	}
	if in.DueTime != nil && !validateDueTime(*in.DueTime) {
		return Task{}, false, fmt.Errorf("%w: invalid due_time", ErrBadRequest)
	}
	now := s.nowForUser(in.UserID)
	nowStr := fmtTime(now)
	userLoc := now.Location()
	var recurrenceEndDate *string
	if in.RecurrenceEndDate != nil && *in.RecurrenceEndDate != "" {
		v := *in.RecurrenceEndDate
		if !validStrictDate(v, userLoc) {
			return Task{}, false, fmt.Errorf("%w: invalid recurrence_end_date", ErrBadRequest)
		}
		initialDate := now.Format("2006-01-02")
		if in.DueAt != nil && *in.DueAt != "" && validStrictDate(*in.DueAt, userLoc) {
			initialDate = *in.DueAt
		}
		if v < initialDate {
			return Task{}, false, fmt.Errorf("%w: recurrence_end_date before initial recurrence date", ErrBadRequest)
		}
		recurrenceEndDate = &v
	}
	tx, err := s.DB.Begin()
	if err != nil {
		return Task{}, false, err
	}
	defer tx.Rollback()
	if in.ClientOpID != "" {
		var existingID int64
		err := tx.QueryRow(`SELECT id FROM tasks WHERE client_op_id=? AND user_id=?`, in.ClientOpID, in.UserID).Scan(&existingID)
		if err == nil {
			t, err := getTaskTx(tx, in.UserID, existingID)
			if err != nil {
				return Task{}, false, err
			}
			return t, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return Task{}, false, err
		}
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM processed_ops WHERE client_op_id=?`, in.ClientOpID).Scan(&n); err != nil {
			return Task{}, false, err
		}
		if n > 0 {
			return Task{}, true, fmt.Errorf("%w: client_op_id already processed", ErrConflict)
		}
	}
	if in.CategoryID != nil {
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM categories WHERE id=? AND user_id=?`, *in.CategoryID, in.UserID).Scan(&n); err != nil {
			return Task{}, false, err
		}
		if n == 0 {
			return Task{}, false, fmt.Errorf("%w: category not found", ErrBadRequest)
		}
	}
	var instanceDate *string
	if in.DueAt != nil && *in.DueAt != "" {
		v := *in.DueAt
		instanceDate = &v
	} else if recurrence != "none" {
		v := now.Format("2006-01-02")
		instanceDate = &v
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return Task{}, false, err
	}
	remindAt := in.RemindAt
	offsetDays := 0
	if in.ReminderOffsetDays != nil {
		offsetDays = *in.ReminderOffsetDays
	}
	reminderInt := 0
	if in.ReminderEnabled != nil && *in.ReminderEnabled {
		reminderInt = 1
		if remindAt == nil && in.DueAt != nil && *in.DueAt != "" {
			day, err := time.ParseInLocation("2006-01-02", *in.DueAt, userLoc)
			if err == nil {
				day = day.AddDate(0, 0, -offsetDays)
				tm := "09:00"
				if in.DueTime != nil && *in.DueTime != "" {
					tm = *in.DueTime
				}
				parts := strings.Split(tm, ":")
				if len(parts) == 2 {
					h, _ := strconv.Atoi(parts[0])
					mm, _ := strconv.Atoi(parts[1])
					v := wallTimeInLocation(day, h, mm, userLoc).UTC().Format(time.RFC3339)
					remindAt = &v
				}
			}
		}
	}
	loc, locURL := resolveLocation(in.Location, in.LocationURL)
	res, err := tx.Exec(`INSERT INTO tasks(user_id,client_op_id,title,category_id,status,notes,priority,due_at,due_time,recurrence,recurrence_anchor,recurrence_end_date,instance_date,remind_at,reminder_enabled,reminder_offset_days,seq,created_at,updated_at,location,location_url) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		in.UserID, nullStr(in.ClientOpID), title, in.CategoryID, "open", in.Notes, priority, in.DueAt, in.DueTime, recurrence, nullStr(recurrenceAnchor), recurrenceEndDate, instanceDate, remindAt, reminderInt, offsetDays, seq, nowStr, nowStr, loc, locURL)
	if err != nil {
		return Task{}, false, err
	}
	id, _ := res.LastInsertId()
	if in.ClientOpID != "" {
		if _, err := tx.Exec(`INSERT INTO processed_ops(client_op_id,processed_at) VALUES(?,?)`, in.ClientOpID, nowStr); err != nil {
			return Task{}, false, err
		}
	}
	if err := insertActivity(tx, id, "created", "", seq, now); err != nil {
		return Task{}, false, err
	}
	t, err := getTaskTx(tx, in.UserID, id)
	if err != nil {
		return Task{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Task{}, false, err
	}
	s.notify(seq)
	return t, false, nil
}

func nullStr(v string) any {
	if v == "" {
		return nil
	}
	return v
}

func maxSeq(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

func (s *Store) ListTasks(userID int64, view string) ([]Task, error) {
	var rows *sql.Rows
	var err error
	switch view {
	case "", "all":
		rows, err = s.DB.Query(`SELECT `+taskColumns+` FROM tasks WHERE user_id=? ORDER BY seq ASC, id ASC`, userID)
	case "today":
		today := s.nowForUser(userID).Format("2006-01-02")
		rows, err = s.DB.Query(`SELECT `+taskColumns+` FROM tasks WHERE user_id=? AND status IN ('open','deferred') AND due_at IS NOT NULL AND due_at <= ? ORDER BY CASE WHEN priority='flag' THEN 0 ELSE 1 END, due_at ASC, id ASC`, userID, today)
	case "done":
		rows, err = s.DB.Query(`SELECT `+taskColumns+` FROM tasks WHERE user_id=? AND status='done' ORDER BY completed_at DESC, id DESC`, userID)
	case "open":
		rows, err = s.DB.Query(`SELECT `+taskColumns+` FROM tasks WHERE user_id=? AND status='open' ORDER BY due_at ASC, id ASC`, userID)
	default:
		return nil, fmt.Errorf("%w: invalid view", ErrBadRequest)
	}
	if err != nil {
		return nil, err
	}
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

func (s *Store) ListCategories(userID int64) ([]Category, error) {
	if err := s.ensureUserCategories(userID); err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(`SELECT id,user_id,name,color,sort_order,archived,seq,created_at,updated_at FROM categories WHERE user_id=? ORDER BY sort_order ASC, id ASC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Category{}
	for rows.Next() {
		var c Category
		var archived int
		if err := rows.Scan(&c.ID, &c.UserID, &c.Name, &c.Color, &c.SortOrder, &archived, &c.Seq, &c.CreatedAt, &c.UpdatedAt); err != nil {
			return nil, err
		}
		c.Archived = archived == 1
		out = append(out, c)
	}
	return out, rows.Err()
}

func validAnchor(a string) bool { return a == "" || a == "fixed" || a == "completion" }

func (s *Store) UpdateTask(id int64, in UpdateInput) (Task, error) {
	now := s.nowForUser(in.UserID)
	nowStr := fmtTime(now)
	loc := now.Location()
	tx, err := s.DB.Begin()
	if err != nil {
		return Task{}, err
	}
	defer tx.Rollback()
	cur, err := getTaskTx(tx, in.UserID, id)
	if err != nil {
		return Task{}, err
	}
	if in.Title != nil {
		if strings.TrimSpace(*in.Title) == "" {
			return Task{}, fmt.Errorf("%w: title required", ErrBadRequest)
		}
		cur.Title = strings.TrimSpace(*in.Title)
	}
	if in.CategoryID != nil {
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM categories WHERE id=? AND user_id=?`, *in.CategoryID, in.UserID).Scan(&n); err != nil {
			return Task{}, err
		}
		if n == 0 {
			return Task{}, fmt.Errorf("%w: category not found", ErrBadRequest)
		}
		cur.CategoryID = in.CategoryID
	}
	if in.Notes != nil {
		cur.Notes = *in.Notes
	}
	if in.Priority != nil {
		if !validPriority(*in.Priority) {
			return Task{}, fmt.Errorf("%w: invalid priority", ErrBadRequest)
		}
		cur.Priority = *in.Priority
	}
	if in.DueAt != nil {
		if *in.DueAt == "" {
			cur.DueAt = nil
		} else {
			v := *in.DueAt
			cur.DueAt = &v
		}
	}
	if in.DueTime != nil {
		if *in.DueTime == "" {
			cur.DueTime = nil
		} else if !validateDueTime(*in.DueTime) {
			return Task{}, fmt.Errorf("%w: invalid due_time", ErrBadRequest)
		} else {
			v := *in.DueTime
			cur.DueTime = &v
		}
	}
	if in.Recurrence != nil {
		if !validRecurrence(*in.Recurrence) {
			return Task{}, fmt.Errorf("%w: invalid recurrence", ErrBadRequest)
		}
		cur.Recurrence = *in.Recurrence
	}
	if in.RecurrenceAnchor != nil {
		if *in.RecurrenceAnchor == "" {
			cur.RecurrenceAnchor = nil
		} else if !validAnchor(*in.RecurrenceAnchor) {
			return Task{}, fmt.Errorf("%w: invalid recurrence_anchor", ErrBadRequest)
		} else {
			v := *in.RecurrenceAnchor
			cur.RecurrenceAnchor = &v
		}
	}
	if in.RecurrenceEndDate != nil {
		if *in.RecurrenceEndDate == "" {
			cur.RecurrenceEndDate = nil
		} else if !validStrictDate(*in.RecurrenceEndDate, loc) {
			return Task{}, fmt.Errorf("%w: invalid recurrence_end_date", ErrBadRequest)
		} else {
			v := *in.RecurrenceEndDate
			cur.RecurrenceEndDate = &v
		}
	}
	if in.DeferredUntil != nil {
		if *in.DeferredUntil == "" {
			cur.DeferredUntil = nil
		} else {
			v := *in.DeferredUntil
			cur.DeferredUntil = &v
		}
	}
	if in.RemindAt != nil {
		if *in.RemindAt == "" {
			cur.RemindAt = nil
		} else {
			v := *in.RemindAt
			cur.RemindAt = &v
		}
	}
	if in.ReminderEnabled != nil {
		cur.ReminderEnabled = *in.ReminderEnabled
	}
	if in.ReminderOffsetDays != nil {
		cur.ReminderOffsetDays = *in.ReminderOffsetDays
		cur.RemindAt = nil
	}
	locationTouched := false
	if in.Location != nil {
		locationTouched = true
		if v := strings.TrimSpace(*in.Location); v == "" {
			cur.Location = nil
		} else {
			cur.Location = &v
		}
	}
	if in.LocationURL != nil {
		if v := strings.TrimSpace(*in.LocationURL); v == "" {
			cur.LocationURL = nil
		} else {
			cur.LocationURL = &v
		}
	}
	if locationTouched && in.LocationURL == nil {
		if cur.Location == nil {
			cur.LocationURL = nil
		} else {
			v := MapsURL(*cur.Location)
			cur.LocationURL = &v
		}
	}
	if cur.Location != nil && (cur.LocationURL == nil || strings.TrimSpace(*cur.LocationURL) == "") {
		v := MapsURL(*cur.Location)
		cur.LocationURL = &v
	}
	if cur.ReminderEnabled && cur.RemindAt == nil && cur.DueAt != nil && *cur.DueAt != "" {
		day, err := time.ParseInLocation("2006-01-02", *cur.DueAt, loc)
		if err == nil {
			day = day.AddDate(0, 0, -cur.ReminderOffsetDays)
			tm := "09:00"
			if cur.DueTime != nil && *cur.DueTime != "" {
				tm = *cur.DueTime
			}
			parts := strings.Split(tm, ":")
			if len(parts) == 2 {
				h, _ := strconv.Atoi(parts[0])
				mm, _ := strconv.Atoi(parts[1])
				v := wallTimeInLocation(day, h, mm, loc).UTC().Format(time.RFC3339)
				cur.RemindAt = &v
			}
		}
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return Task{}, err
	}
	reminderInt := 0
	if cur.ReminderEnabled {
		reminderInt = 1
	}
	_, err = tx.Exec(`UPDATE tasks SET title=?,category_id=?,notes=?,priority=?,due_at=?,due_time=?,recurrence=?,recurrence_anchor=?,recurrence_end_date=?,deferred_until=?,remind_at=?,reminder_enabled=?,reminder_offset_days=?,location=?,location_url=?,seq=?,updated_at=? WHERE id=? AND user_id=?`,
		cur.Title, cur.CategoryID, cur.Notes, cur.Priority, cur.DueAt, cur.DueTime, cur.Recurrence, cur.RecurrenceAnchor, cur.RecurrenceEndDate, cur.DeferredUntil, cur.RemindAt, reminderInt, cur.ReminderOffsetDays, cur.Location, cur.LocationURL, seq, nowStr, id, in.UserID)
	if err != nil {
		return Task{}, err
	}
	t, err := getTaskTx(tx, in.UserID, id)
	if err != nil {
		return Task{}, err
	}
	if err := tx.Commit(); err != nil {
		return Task{}, err
	}
	s.notify(seq)
	return t, nil
}

func (s *Store) nextInstanceDate(t Task, now time.Time) (string, bool) {
	// now is already in the owner's location; querying the DB here would
	// deadlock when called with the task transition transaction open.
	loc := now.Location()
	if t.Recurrence == "none" || t.SeriesStoppedAt != nil {
		return "", false
	}
	var base time.Time
	if t.RecurrenceAnchor != nil && *t.RecurrenceAnchor == "completion" {
		base = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
	} else {
		baseStr := ""
		if t.InstanceDate != nil && *t.InstanceDate != "" {
			baseStr = *t.InstanceDate
		} else if t.DueAt != nil && *t.DueAt != "" {
			baseStr = *t.DueAt
		} else {
			baseStr = now.Format("2006-01-02")
		}
		var err error
		base, err = time.ParseInLocation("2006-01-02", baseStr, loc)
		if err != nil {
			base = now
		}
	}
	var next time.Time
	switch t.Recurrence {
	case "daily":
		next = base.AddDate(0, 0, 1)
	case "weekly":
		next = base.AddDate(0, 0, 7)
	case "monthly":
		next = base.AddDate(0, 1, 0)
	case "yearly":
		next = base.AddDate(1, 0, 0)
	default:
		return "", false
	}
	nextStr := next.Format("2006-01-02")
	if t.RecurrenceEndDate != nil && *t.RecurrenceEndDate != "" && nextStr > *t.RecurrenceEndDate {
		return "", false
	}
	return nextStr, true
}

func (s *Store) spawnNext(tx *sql.Tx, cur Task, now time.Time, nowStr string) (int64, error) {
	loc := now.Location()
	rootID := cur.ID
	if cur.InstanceOfID != nil {
		rootID = *cur.InstanceOfID
	}
	if rootID != cur.ID {
		var rootStopped sql.NullString
		if err := tx.QueryRow(`SELECT series_stopped_at FROM tasks WHERE id=? AND user_id=?`, rootID, cur.UserID).Scan(&rootStopped); err != nil {
			if err == sql.ErrNoRows {
				return 0, nil
			}
			return 0, err
		}
		if rootStopped.Valid {
			cur.SeriesStoppedAt = &rootStopped.String
		}
	}
	nextStr, ok := s.nextInstanceDate(cur, now)
	if !ok {
		return 0, nil
	}
	// A persisted occurrence at or after the computed successor date is
	// authoritative. Re-completing an earlier occurrence (reopen -> complete,
	// which for a completion anchor computes a later date) must never
	// duplicate, shift or overwrite the successor already in the chain, for
	// both fixed and completion anchors.
	var existing int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND (instance_of_id=? OR id=?) AND instance_date IS NOT NULL AND instance_date<>'' AND (instance_date=? OR instance_date > ?)`,
		cur.UserID, rootID, rootID, nextStr, occurrenceDate(cur)).Scan(&existing); err != nil {
		return 0, err
	}
	if existing > 0 {
		return 0, nil
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return 0, err
	}
	spawnRemind := cur.RemindAt
	spawnReminder := 0
	if cur.ReminderEnabled {
		spawnReminder = 1
		if day, derr := time.ParseInLocation("2006-01-02", nextStr, loc); derr == nil {
			day = day.AddDate(0, 0, -cur.ReminderOffsetDays)
			tm := "09:00"
			if cur.DueTime != nil && *cur.DueTime != "" {
				tm = *cur.DueTime
			}
			parts := strings.Split(tm, ":")
			if len(parts) == 2 {
				h, _ := strconv.Atoi(parts[0])
				mm, _ := strconv.Atoi(parts[1])
				v := wallTimeInLocation(day, h, mm, loc).UTC().Format(time.RFC3339)
				spawnRemind = &v
			}
		}
	}
	res, err := tx.Exec(`INSERT INTO tasks(user_id,title,category_id,status,notes,priority,due_at,due_time,recurrence,recurrence_anchor,recurrence_end_date,instance_of_id,instance_date,remind_at,reminder_enabled,reminder_offset_days,location,location_url,seq,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		cur.UserID, cur.Title, cur.CategoryID, "open", cur.Notes, cur.Priority, nextStr, cur.DueTime, cur.Recurrence, cur.RecurrenceAnchor, cur.RecurrenceEndDate, rootID, nextStr, spawnRemind, spawnReminder, cur.ReminderOffsetDays, cur.Location, cur.LocationURL, seq, nowStr, nowStr)
	if err != nil {
		return 0, err
	}
	newID, _ := res.LastInsertId()
	if err := insertActivity(tx, newID, "created", "", seq, now); err != nil {
		return 0, err
	}
	return seq, nil
}

func (s *Store) Transition(id int64, in TransitionInput) (Task, error) {
	if in.Action == "abandon" && strings.TrimSpace(in.Reason) == "" {
		return Task{}, fmt.Errorf("%w: reason required", ErrBadRequest)
	}
	if in.Action == "defer" && strings.TrimSpace(in.DeferredUntil) == "" {
		return Task{}, fmt.Errorf("%w: deferred_until required", ErrBadRequest)
	}
	now := s.nowForUser(in.UserID)
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return Task{}, err
	}
	defer tx.Rollback()
	cur, err := getTaskTx(tx, in.UserID, id)
	if err != nil {
		return Task{}, err
	}
	if in.ClientOpID != "" {
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM processed_ops WHERE client_op_id=?`, in.ClientOpID).Scan(&n); err != nil {
			return Task{}, err
		}
		if n > 0 {
			return cur, nil
		}
	}
	already := false
	switch in.Action {
	case "complete":
		if cur.Status == "done" {
			already = true
		} else if cur.Status != "open" && cur.Status != "deferred" {
			return Task{}, fmt.Errorf("%w: cannot complete %s task", ErrConflict, cur.Status)
		}
	case "abandon":
		if cur.Status == "abandoned" && cur.AbandonedReason != nil && *cur.AbandonedReason == strings.TrimSpace(in.Reason) {
			already = true
		} else if cur.Status != "open" && cur.Status != "deferred" {
			return Task{}, fmt.Errorf("%w: cannot abandon %s task", ErrConflict, cur.Status)
		}
	case "defer":
		if cur.Status != "open" && cur.Status != "deferred" {
			return Task{}, fmt.Errorf("%w: cannot defer %s task", ErrConflict, cur.Status)
		}
	case "reopen":
		if cur.Status == "open" {
			already = true
		} else if cur.Status != "done" && cur.Status != "abandoned" && cur.Status != "deferred" && cur.Status != "skipped" {
			return Task{}, fmt.Errorf("%w: cannot reopen %s task", ErrConflict, cur.Status)
		}
	case "skip":
		if cur.Status == "skipped" {
			already = true
		} else if cur.Status != "open" && cur.Status != "deferred" {
			return Task{}, fmt.Errorf("%w: cannot skip %s task", ErrConflict, cur.Status)
		}
	default:
		return Task{}, fmt.Errorf("%w: invalid action", ErrBadRequest)
	}
	if already {
		if in.ClientOpID != "" {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO processed_ops(client_op_id,processed_at) VALUES(?,?)`, in.ClientOpID, nowStr); err != nil {
				return Task{}, err
			}
			if err := tx.Commit(); err != nil {
				return Task{}, err
			}
		}
		return cur, nil
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return Task{}, err
	}
	var event string
	switch in.Action {
	case "complete":
		event = "completed"
		cur.Status = "done"
		cur.CompletedAt = &nowStr
		cur.DeferredUntil = nil
		_, err = tx.Exec(`UPDATE tasks SET status='done',completed_at=?,deferred_until=NULL,seq=?,updated_at=? WHERE id=? AND user_id=?`, nowStr, seq, nowStr, id, in.UserID)
	case "abandon":
		event = "abandoned"
		reason := strings.TrimSpace(in.Reason)
		cur.Status = "abandoned"
		cur.AbandonedAt = &nowStr
		cur.AbandonedReason = &reason
		cur.DeferredUntil = nil
		_, err = tx.Exec(`UPDATE tasks SET status='abandoned',abandoned_at=?,abandoned_reason=?,deferred_until=NULL,seq=?,updated_at=? WHERE id=? AND user_id=?`, nowStr, reason, seq, nowStr, id, in.UserID)
	case "defer":
		event = "deferred"
		v := strings.TrimSpace(in.DeferredUntil)
		cur.Status = "deferred"
		cur.DeferredUntil = &v
		_, err = tx.Exec(`UPDATE tasks SET status='deferred',deferred_until=?,seq=?,updated_at=? WHERE id=? AND user_id=?`, v, seq, nowStr, id, in.UserID)
	case "reopen":
		event = "reopened"
		cur.Status = "open"
		cur.CompletedAt = nil
		cur.AbandonedAt = nil
		cur.AbandonedReason = nil
		cur.DeferredUntil = nil
		_, err = tx.Exec(`UPDATE tasks SET status='open',completed_at=NULL,abandoned_at=NULL,abandoned_reason=NULL,deferred_until=NULL,seq=?,updated_at=? WHERE id=? AND user_id=?`, seq, nowStr, id, in.UserID)
	case "skip":
		event = "skipped"
		cur.Status = "skipped"
		cur.DeferredUntil = nil
		_, err = tx.Exec(`UPDATE tasks SET status='skipped',deferred_until=NULL,seq=?,updated_at=? WHERE id=? AND user_id=?`, seq, nowStr, id, in.UserID)
	}
	if err != nil {
		return Task{}, err
	}
	note := ""
	if in.Action == "abandon" {
		note = strings.TrimSpace(in.Reason)
	}
	if err := insertActivity(tx, id, event, note, seq, now); err != nil {
		return Task{}, err
	}
	lastSeq := seq
	if in.Action == "complete" || in.Action == "skip" {
		spawnSeq, err := s.spawnNext(tx, cur, now, nowStr)
		if err != nil {
			return Task{}, err
		}
		lastSeq = maxSeq(lastSeq, spawnSeq)
	}
	if in.ClientOpID != "" {
		if _, err := tx.Exec(`INSERT INTO processed_ops(client_op_id,processed_at) VALUES(?,?)`, in.ClientOpID, nowStr); err != nil {
			return Task{}, err
		}
	}
	t, err := getTaskTx(tx, in.UserID, id)
	if err != nil {
		return Task{}, err
	}
	if err := tx.Commit(); err != nil {
		return Task{}, err
	}
	s.notify(lastSeq)
	return t, nil
}

func (s *Store) Changes(userID, since int64) (ChangesResult, error) {
	if since < 0 {
		since = 0
	}
	res := ChangesResult{Since: since, Tasks: []Task{}, Activity: []Activity{}, Categories: []Category{}}
	var maxSeqVal int64
	if err := s.DB.QueryRow(`SELECT COALESCE(MAX(value),0) FROM meta WHERE key='change_seq'`).Scan(&maxSeqVal); err != nil {
		return res, err
	}
	res.Seq = maxSeqVal
	rows, err := s.DB.Query(`SELECT `+taskColumns+` FROM tasks WHERE seq > ? AND user_id=? ORDER BY seq ASC, id ASC`, since, userID)
	if err != nil {
		return res, err
	}
	for rows.Next() {
		t, err := scanTask(rows)
		if err != nil {
			rows.Close()
			return res, err
		}
		res.Tasks = append(res.Tasks, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return res, err
	}
	arows, err := s.DB.Query(`SELECT activity_log.id,activity_log.task_id,activity_log.event,activity_log.note,activity_log.seq,activity_log.created_at FROM activity_log JOIN tasks ON tasks.id=activity_log.task_id WHERE activity_log.seq > ? AND tasks.user_id=? ORDER BY activity_log.seq ASC, activity_log.id ASC`, since, userID)
	if err != nil {
		return res, err
	}
	defer arows.Close()
	for arows.Next() {
		var a Activity
		if err := arows.Scan(&a.ID, &a.TaskID, &a.Event, &a.Note, &a.Seq, &a.CreatedAt); err != nil {
			return res, err
		}
		res.Activity = append(res.Activity, a)
	}
	if err := arows.Err(); err != nil {
		return res, err
	}
	crows, err := s.DB.Query(`SELECT id,user_id,name,color,sort_order,archived,seq,created_at,updated_at FROM categories WHERE seq > ? AND user_id=? ORDER BY seq ASC, id ASC`, since, userID)
	if err != nil {
		return res, err
	}
	defer crows.Close()
	for crows.Next() {
		var c Category
		var archived int
		if err := crows.Scan(&c.ID, &c.UserID, &c.Name, &c.Color, &c.SortOrder, &archived, &c.Seq, &c.CreatedAt, &c.UpdatedAt); err != nil {
			return res, err
		}
		c.Archived = archived == 1
		res.Categories = append(res.Categories, c)
	}
	if err := crows.Err(); err != nil {
		return res, err
	}
	crows.Close()

	row := s.DB.QueryRow(`SELECT `+userSettingsColumns+` FROM user_settings WHERE user_id=? AND seq>?`, userID, since)
	st, err := scanSettings(row)
	if err == nil {
		settings := st.Public()
		res.Settings = &settings
	} else if !errors.Is(err, sql.ErrNoRows) {
		return res, err
	}
	return res, nil
}

func (s *Store) CurrentSeq() (int64, error) {
	var v int64
	err := s.DB.QueryRow(`SELECT COALESCE(MAX(value),0) FROM meta WHERE key='change_seq'`).Scan(&v)
	return v, err
}

const (
	SessionKindWeb    = "web"
	SessionKindNative = "native"
)

// SessionInfo is the stored shape of a session row. Web sessions live in an
// httpOnly cookie and keep a fixed expiry; native sessions are bearer tokens
// with a long sliding expiry, so a phone that stays idle for weeks still works.
type SessionInfo struct {
	UserID      int64
	Kind        string
	DeviceLabel string
	ExpiresAt   time.Time
	LastUsedAt  time.Time
}

func (s *Store) CreateSession(tokenHash string, userID int64, expires time.Time) error {
	return s.CreateSessionWithKind(tokenHash, userID, expires, SessionKindWeb, "")
}

func (s *Store) CreateSessionWithKind(tokenHash string, userID int64, expires time.Time, kind, deviceLabel string) error {
	nowStr := fmtTime(s.now())
	_, err := s.DB.Exec(`INSERT INTO sessions(token_hash,user_id,created_at,expires_at,kind,device_label,last_used_at) VALUES(?,?,?,?,?,?,?)`,
		tokenHash, userID, nowStr, fmtTime(expires.UTC()), kind, deviceLabel, nowStr)
	return err
}

func (s *Store) CreateSessionWithKindIfPasswordHashMatches(tokenHash string, userID int64, passwordHash string, expires time.Time, kind, deviceLabel string) (bool, error) {
	nowStr := fmtTime(s.now())
	res, err := s.DB.Exec(`INSERT INTO sessions(token_hash,user_id,created_at,expires_at,kind,device_label,last_used_at)
		SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)`,
		tokenHash, userID, nowStr, fmtTime(expires.UTC()), kind, deviceLabel, nowStr, userID, passwordHash)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	return n == 1, nil
}

func (s *Store) sessionInfo(tokenHash string) (SessionInfo, bool) {
	var info SessionInfo
	var userID sql.NullInt64
	var expires, lastUsed, kind, label sql.NullString
	err := s.DB.QueryRow(`SELECT user_id,expires_at,kind,device_label,last_used_at FROM sessions WHERE token_hash=?`, tokenHash).
		Scan(&userID, &expires, &kind, &label, &lastUsed)
	if err != nil || !userID.Valid {
		return info, false
	}
	exp, perr := time.Parse(time.RFC3339, expires.String)
	if perr != nil || !s.now().UTC().Before(exp.UTC()) {
		return info, false
	}
	info.UserID = userID.Int64
	info.Kind = kind.String
	if info.Kind == "" {
		info.Kind = SessionKindWeb
	}
	info.DeviceLabel = label.String
	info.ExpiresAt = exp
	if lastUsed.Valid {
		info.LastUsedAt, _ = time.Parse(time.RFC3339, lastUsed.String)
	}
	return info, true
}

func (s *Store) SessionUser(tokenHash string) (User, bool) {
	return s.AuthenticateSession(tokenHash, 0)
}

// AuthenticateSession resolves a session and, for native sessions, slides the
// expiry forward so the phone session does not die from idleness. The write is
// throttled to once an hour; web sessions are never extended.
func (s *Store) AuthenticateSession(tokenHash string, nativeTTL time.Duration) (User, bool) {
	info, ok := s.sessionInfo(tokenHash)
	if !ok {
		return User{}, false
	}
	now := s.now()
	if info.Kind == SessionKindNative && nativeTTL > 0 && (info.ExpiresAt.Sub(now) < nativeTTL || now.Sub(info.LastUsedAt) > time.Hour) {
		_, _ = s.DB.Exec(`UPDATE sessions SET expires_at=?, last_used_at=? WHERE token_hash=?`,
			fmtTime(now.Add(nativeTTL).UTC()), fmtTime(now), tokenHash)
	}
	u, err := s.GetUserByID(info.UserID)
	if err != nil {
		return User{}, false
	}
	return u, true
}

// PurgeExpiredSessions removes rows past their own expiry. Native rows are
// covered by their long sliding expiry, never by the web idle rule.
func (s *Store) PurgeExpiredSessions() error {
	_, err := s.DB.Exec(`DELETE FROM sessions WHERE expires_at <= ?`, fmtTime(s.now().UTC()))
	return err
}

func (s *Store) ValidSession(tokenHash string) bool {
	_, ok := s.SessionUser(tokenHash)
	return ok
}

func (s *Store) DeleteSession(tokenHash string) error {
	_, err := s.DB.Exec(`DELETE FROM sessions WHERE token_hash=?`, tokenHash)
	return err
}
