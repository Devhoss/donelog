package store

import (
	"fmt"
	"time"
)

type ByCategory struct {
	CategoryID int64  `json:"category_id"`
	Name       string `json:"name"`
	Done       int    `json:"done"`
	Abandoned  int    `json:"abandoned"`
	Open       int    `json:"open"`
}

type MonthlyPoint struct {
	Month string `json:"month"`
	Done  int    `json:"done"`
}

type LongestOpen struct {
	ID       int64  `json:"id"`
	Title    string `json:"title"`
	DaysOpen int    `json:"days_open"`
}

type AbandonedItem struct {
	ID          int64   `json:"id"`
	Title       string  `json:"title"`
	Reason      *string `json:"reason"`
	AbandonedAt *string `json:"abandoned_at"`
}

type ReviewResult struct {
	Range          string          `json:"range"`
	Done           int             `json:"done"`
	Abandoned      int             `json:"abandoned"`
	Skipped        int             `json:"skipped"`
	StillOpen      int             `json:"still_open"`
	Overdue        int             `json:"overdue"`
	CompletionRate float64         `json:"completion_rate"`
	ByCategory     []ByCategory    `json:"by_category"`
	Monthly        []MonthlyPoint  `json:"monthly"`
	LongestOpen    []LongestOpen   `json:"longest_open"`
	AbandonedList  []AbandonedItem `json:"abandoned_list"`
}

func (s *Store) Review(userID int64, rangeStr string, now time.Time) (ReviewResult, error) {
	res := ReviewResult{ByCategory: []ByCategory{}, Monthly: []MonthlyPoint{}, LongestOpen: []LongestOpen{}, AbandonedList: []AbandonedItem{}}
	if rangeStr == "" {
		rangeStr = "month"
	}
	res.Range = rangeStr
	loc := s.LocationForUser(userID)
	nowCairo := now.In(loc)
	var start, end time.Time
	var useRange bool
	switch rangeStr {
	case "week":
		// "Week" means the week containing today, on the owner's week-start
		// day — the same boundary the calendar and the Today header use.
		weekStart := 6
		if st, err := s.GetSettings(userID); err == nil {
			weekStart = st.WeekStart
		}
		day := time.Date(nowCairo.Year(), nowCairo.Month(), nowCairo.Day(), 0, 0, 0, 0, loc)
		offset := (int(day.Weekday()) - weekStart + 7) % 7
		start = day.AddDate(0, 0, -offset)
		end = start.AddDate(0, 0, 7)
		useRange = true
	case "month":
		start = time.Date(nowCairo.Year(), nowCairo.Month(), 1, 0, 0, 0, 0, loc)
		end = start.AddDate(0, 1, 0)
		useRange = true
	case "year":
		start = time.Date(nowCairo.Year(), 1, 1, 0, 0, 0, 0, loc)
		end = time.Date(nowCairo.Year()+1, 1, 1, 0, 0, 0, 0, loc)
		useRange = true
	case "all":
		useRange = false
	default:
		return ReviewResult{}, fmt.Errorf("%w: invalid range", ErrBadRequest)
	}
	var startStr, endStr string
	if useRange {
		startStr = fmtTime(start.UTC())
		endStr = fmtTime(end.UTC())
	}
	count := func(q string, args ...any) int {
		var n int
		_ = s.DB.QueryRow(q, args...).Scan(&n)
		return n
	}
	if useRange {
		res.Done = count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status='done' AND completed_at >= ? AND completed_at < ?`, userID, startStr, endStr)
		res.Abandoned = count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status='abandoned' AND abandoned_at >= ? AND abandoned_at < ?`, userID, startStr, endStr)
		res.Skipped = count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status='skipped' AND updated_at >= ? AND updated_at < ?`, userID, startStr, endStr)
	} else {
		res.Done = count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status='done'`, userID)
		res.Abandoned = count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status='abandoned'`, userID)
		res.Skipped = count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status='skipped'`, userID)
	}
	res.StillOpen = count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status IN ('open','deferred')`, userID)
	todayStr := nowCairo.Format("2006-01-02")
	res.Overdue = count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status IN ('open','deferred') AND due_at IS NOT NULL AND due_at < ?`, userID, todayStr)
	denom := res.Done + res.Abandoned
	if denom > 0 {
		res.CompletionRate = float64(res.Done) / float64(denom)
	}
	cats, err := s.ListCategories(userID)
	if err != nil {
		return res, err
	}
	for _, c := range cats {
		var d, a, o int
		if useRange {
			_ = s.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND category_id=? AND status='done' AND completed_at >= ? AND completed_at < ?`, userID, c.ID, startStr, endStr).Scan(&d)
			_ = s.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND category_id=? AND status='abandoned' AND abandoned_at >= ? AND abandoned_at < ?`, userID, c.ID, startStr, endStr).Scan(&a)
		} else {
			_ = s.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND category_id=? AND status='done'`, userID, c.ID).Scan(&d)
			_ = s.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND category_id=? AND status='abandoned'`, userID, c.ID).Scan(&a)
		}
		_ = s.DB.QueryRow(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND category_id=? AND status IN ('open','deferred')`, userID, c.ID).Scan(&o)
		if d == 0 && a == 0 && o == 0 {
			continue
		}
		res.ByCategory = append(res.ByCategory, ByCategory{CategoryID: c.ID, Name: c.Name, Done: d, Abandoned: a, Open: o})
	}
	if res.ByCategory == nil {
		res.ByCategory = []ByCategory{}
	}
	base := time.Date(nowCairo.Year(), nowCairo.Month(), 1, 0, 0, 0, 0, loc)
	for i := 11; i >= 0; i-- {
		ms := base.AddDate(0, -i, 0)
		me := ms.AddDate(0, 1, 0)
		label := ms.Format("2006-01")
		n := count(`SELECT COUNT(*) FROM tasks WHERE user_id=? AND status='done' AND completed_at >= ? AND completed_at < ?`, userID, fmtTime(ms.UTC()), fmtTime(me.UTC()))
		res.Monthly = append(res.Monthly, MonthlyPoint{Month: label, Done: n})
	}
	rows, err := s.DB.Query(`SELECT id,title,created_at FROM tasks WHERE user_id=? AND status IN ('open','deferred') ORDER BY created_at ASC, id ASC LIMIT 5`, userID)
	if err != nil {
		return res, err
	}
	for rows.Next() {
		var lo LongestOpen
		var created string
		if err := rows.Scan(&lo.ID, &lo.Title, &created); err != nil {
			rows.Close()
			return res, err
		}
		days := 0
		if ct, err := time.Parse(time.RFC3339, created); err == nil {
			createdLocal := ct.In(loc)
			cDate := time.Date(createdLocal.Year(), createdLocal.Month(), createdLocal.Day(), 0, 0, 0, 0, time.UTC)
			tDate := time.Date(nowCairo.Year(), nowCairo.Month(), nowCairo.Day(), 0, 0, 0, 0, time.UTC)
			days = int(tDate.Sub(cDate).Hours() / 24)
			if days < 0 {
				days = 0
			}
		}
		lo.DaysOpen = days
		res.LongestOpen = append(res.LongestOpen, lo)
	}
	rows.Close()
	if useRange {
		ar, err := s.DB.Query(`SELECT id,title,abandoned_reason,abandoned_at FROM tasks WHERE user_id=? AND status='abandoned' AND abandoned_at >= ? AND abandoned_at < ? ORDER BY abandoned_at DESC`, userID, startStr, endStr)
		if err != nil {
			return res, err
		}
		for ar.Next() {
			var it AbandonedItem
			var reasonNull, atNull sqlNull
			if err := ar.Scan(&it.ID, &it.Title, &reasonNull, &atNull); err != nil {
				ar.Close()
				return res, err
			}
			if reasonNull.Valid {
				v := reasonNull.Value
				it.Reason = &v
			}
			if atNull.Valid {
				v := atNull.Value
				it.AbandonedAt = &v
			}
			res.AbandonedList = append(res.AbandonedList, it)
		}
		ar.Close()
	} else {
		ar, err := s.DB.Query(`SELECT id,title,abandoned_reason,abandoned_at FROM tasks WHERE user_id=? AND status='abandoned' ORDER BY abandoned_at DESC`, userID)
		if err != nil {
			return res, err
		}
		for ar.Next() {
			var it AbandonedItem
			var reasonNull, atNull sqlNull
			if err := ar.Scan(&it.ID, &it.Title, &reasonNull, &atNull); err != nil {
				ar.Close()
				return res, err
			}
			if reasonNull.Valid {
				v := reasonNull.Value
				it.Reason = &v
			}
			if atNull.Valid {
				v := atNull.Value
				it.AbandonedAt = &v
			}
			res.AbandonedList = append(res.AbandonedList, it)
		}
		ar.Close()
	}
	return res, nil
}

type sqlNull struct {
	Value string
	Valid bool
}

func (n *sqlNull) Scan(src any) error {
	if src == nil {
		n.Valid = false
		return nil
	}
	switch v := src.(type) {
	case string:
		n.Value = v
		n.Valid = true
	case []byte:
		n.Value = string(v)
		n.Valid = true
	}
	return nil
}
