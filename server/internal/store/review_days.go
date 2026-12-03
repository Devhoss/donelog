package store

import (
	"fmt"
	"sort"
	"time"
)

// ReviewDaysDefaultWeeks is the heatmap window the design asks for.
const ReviewDaysDefaultWeeks = 12

// ReviewDaysMaxWeeks caps a single request (53 weeks ~ a year and a day).
const ReviewDaysMaxWeeks = 53

// reviewDaysItemsPerDay caps the titles returned per day; the client shows
// "and N more" from the count.
const reviewDaysItemsPerDay = 3

type DayItem struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

type DayCount struct {
	Date      string    `json:"date"`
	Done      int       `json:"done"`
	Abandoned int       `json:"abandoned"`
	Skipped   int       `json:"skipped"`
	Items     []DayItem `json:"items"`
}

type ReviewDaysResult struct {
	From     string     `json:"from"`
	To       string     `json:"to"`
	Timezone string     `json:"timezone"`
	Days     []DayCount `json:"days"`
}

type dayRow struct {
	id    int64
	title string
	at    time.Time
}

// ReviewDays returns per-day recorded counts for the session user's ledger.
// Days are bucketed in the ledger location, using the same timestamps and
// boundaries as Review's monthly series, so the day cells of a month add up to
// that month's bar.
func (s *Store) ReviewDays(userID int64, from, to string, weeks int, now time.Time) (ReviewDaysResult, error) {
	if weeks == 0 {
		weeks = ReviewDaysDefaultWeeks
	}
	if weeks < 1 || weeks > ReviewDaysMaxWeeks {
		return ReviewDaysResult{}, fmt.Errorf("%w: invalid weeks", ErrBadRequest)
	}
	loc := s.LocationForUser(userID)
	local := now.In(loc)
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	var start, end time.Time
	switch {
	case from == "" && to == "":
		end = today
		start = end.AddDate(0, 0, -(weeks*7 - 1))
	case from == "" || to == "":
		return ReviewDaysResult{}, fmt.Errorf("%w: from and to must be given together", ErrBadRequest)
	default:
		var err error
		start, err = time.ParseInLocation("2006-01-02", from, loc)
		if err != nil {
			return ReviewDaysResult{}, fmt.Errorf("%w: invalid from", ErrBadRequest)
		}
		end, err = time.ParseInLocation("2006-01-02", to, loc)
		if err != nil {
			return ReviewDaysResult{}, fmt.Errorf("%w: invalid to", ErrBadRequest)
		}
	}
	if end.Before(start) {
		return ReviewDaysResult{}, fmt.Errorf("%w: to must not be before from", ErrBadRequest)
	}
	if end.AddDate(0, 0, 1).After(start.AddDate(0, 0, ReviewDaysMaxWeeks*7)) {
		return ReviewDaysResult{}, fmt.Errorf("%w: range too large", ErrBadRequest)
	}

	res := ReviewDaysResult{
		From:     start.Format("2006-01-02"),
		To:       end.Format("2006-01-02"),
		Timezone: loc.String(),
		Days:     []DayCount{},
	}
	startUTC := fmtTime(start.UTC())
	endUTC := fmtTime(end.AddDate(0, 0, 1).UTC())

	byDate := map[string]*DayCount{}
	items := map[string][]dayRow{}
	day := func(at time.Time) *DayCount {
		key := at.In(loc).Format("2006-01-02")
		d, ok := byDate[key]
		if !ok {
			d = &DayCount{Date: key, Items: []DayItem{}}
			byDate[key] = d
		}
		return d
	}
	collect := func(query string, withItems bool, apply func(*DayCount)) error {
		rows, err := s.DB.Query(query, userID, startUTC, endUTC)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var id int64
			var title, at string
			if err := rows.Scan(&id, &title, &at); err != nil {
				return err
			}
			ts, err := time.Parse(time.RFC3339, at)
			if err != nil {
				continue
			}
			d := day(ts)
			apply(d)
			if withItems {
				items[d.Date] = append(items[d.Date], dayRow{id: id, title: title, at: ts})
			}
		}
		return rows.Err()
	}

	if err := collect(`SELECT id,title,completed_at FROM tasks WHERE user_id=? AND status='done' AND completed_at IS NOT NULL AND completed_at>=? AND completed_at<?`, true, func(d *DayCount) { d.Done++ }); err != nil {
		return res, err
	}
	if err := collect(`SELECT id,title,abandoned_at FROM tasks WHERE user_id=? AND status='abandoned' AND abandoned_at IS NOT NULL AND abandoned_at>=? AND abandoned_at<?`, false, func(d *DayCount) { d.Abandoned++ }); err != nil {
		return res, err
	}
	if err := collect(`SELECT id,title,updated_at FROM tasks WHERE user_id=? AND status='skipped' AND updated_at IS NOT NULL AND updated_at>=? AND updated_at<?`, false, func(d *DayCount) { d.Skipped++ }); err != nil {
		return res, err
	}

	for date, rows := range items {
		sort.Slice(rows, func(i, j int) bool {
			if rows[i].at.Equal(rows[j].at) {
				return rows[i].id > rows[j].id
			}
			return rows[i].at.After(rows[j].at)
		})
		if len(rows) > reviewDaysItemsPerDay {
			rows = rows[:reviewDaysItemsPerDay]
		}
		for _, r := range rows {
			byDate[date].Items = append(byDate[date].Items, DayItem{ID: r.id, Title: r.title})
		}
	}

	for _, d := range byDate {
		res.Days = append(res.Days, *d)
	}
	sort.Slice(res.Days, func(i, j int) bool { return res.Days[i].Date < res.Days[j].Date })
	return res, nil
}
