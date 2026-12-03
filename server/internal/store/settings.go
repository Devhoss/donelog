package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

var (
	validThemes      = map[string]bool{"near-black": true, "charcoal": true, "paper": true}
	validAccents     = map[string]bool{"white": true, "blue": true, "green": true, "pink": true, "orange": true, "purple": true, "cyan": true, "yellow": true, "indigo": true}
	validRowStyles   = map[string]bool{"wash": true, "ring": true}
	validTimeFormats = map[string]bool{"12h": true, "24h": true}
)

type Settings struct {
	ID                int64   `json:"-"`
	Theme             string  `json:"theme"`
	Accent            string  `json:"accent"`
	DigestOn          bool    `json:"digest_on"`
	DigestTime        string  `json:"digest_time"`
	RemindDefault     bool    `json:"remind_default"`
	PhoneReminders    bool    `json:"phone_reminders"`
	WeekStart         int     `json:"week_start"`
	RowStyle          string  `json:"row_style"`
	TimeFormat        string  `json:"time_format"`
	DefaultCategoryID *int64  `json:"default_category_id"`
	TgBot             string  `json:"tg_bot"`
	TgChat            string  `json:"tg_chat"`
	TgConnected       bool    `json:"tg_connected"`
	TgToken           *string `json:"-"`
	UserID            *int64  `json:"-"`
	Seq               int64   `json:"seq"`
	UpdatedAt         string  `json:"updated_at,omitempty"`
}

type PublicSettings struct {
	Theme             string `json:"theme"`
	Accent            string `json:"accent"`
	DigestOn          bool   `json:"digest_on"`
	DigestTime        string `json:"digest_time"`
	RemindDefault     bool   `json:"remind_default"`
	PhoneReminders    bool   `json:"phone_reminders"`
	WeekStart         int    `json:"week_start"`
	RowStyle          string `json:"row_style"`
	TimeFormat        string `json:"time_format"`
	DefaultCategoryID *int64 `json:"default_category_id"`
	TgBot             string `json:"tg_bot"`
	TgChat            string `json:"tg_chat"`
	TgConnected       bool   `json:"tg_connected"`
	Seq               int64  `json:"seq"`
}

func (s Settings) Public() PublicSettings {
	return PublicSettings{
		Theme: s.Theme, Accent: s.Accent, DigestOn: s.DigestOn, DigestTime: s.DigestTime,
		RemindDefault: s.RemindDefault, PhoneReminders: s.PhoneReminders, WeekStart: s.WeekStart, RowStyle: s.RowStyle, TimeFormat: s.TimeFormat,
		DefaultCategoryID: s.DefaultCategoryID,
		TgBot:             s.TgBot, TgChat: s.TgChat, TgConnected: s.TgConnected, Seq: s.Seq,
	}
}

type SettingsPatch struct {
	Theme             *string
	Accent            *string
	DigestOn          *bool
	DigestTime        *string
	RemindDefault     *bool
	PhoneReminders    *bool
	WeekStart         *int
	RowStyle          *string
	TimeFormat        *string
	DefaultCatSet     bool
	DefaultCategoryID *int64
}

func parseWeekStart(raw json.RawMessage) (int, error) {
	if len(raw) == 0 {
		return 0, fmt.Errorf("empty")
	}
	var n int
	if err := json.Unmarshal(raw, &n); err == nil {
		if n < 0 || n > 6 {
			return 0, fmt.Errorf("%w: invalid week_start", ErrBadRequest)
		}
		return n, nil
	}
	var st string
	if err := json.Unmarshal(raw, &st); err != nil {
		return 0, fmt.Errorf("%w: invalid week_start", ErrBadRequest)
	}
	switch strings.ToLower(strings.TrimSpace(st)) {
	case "sunday":
		return 0, nil
	case "monday":
		return 1, nil
	case "tuesday":
		return 2, nil
	case "wednesday":
		return 3, nil
	case "thursday":
		return 4, nil
	case "friday":
		return 5, nil
	case "saturday":
		return 6, nil
	}
	return 0, fmt.Errorf("%w: invalid week_start", ErrBadRequest)
}

func ParseWeekStartField(raw json.RawMessage) (int, error) { return parseWeekStart(raw) }

func validDigestTime(v string) bool {
	if len(v) != 5 || v[2] != ':' {
		return false
	}
	_, err := time.Parse("15:04", v)
	return err == nil
}

func scanSettings(row interface{ Scan(dest ...any) error }) (Settings, error) {
	var st Settings
	var digestOn, remindDefault, phoneReminders, tgConnected int
	var defCat sql.NullInt64
	var token sql.NullString
	var updated sql.NullString
	var userID sql.NullInt64
	err := row.Scan(&userID, &st.Theme, &st.Accent, &digestOn, &st.DigestTime, &remindDefault, &phoneReminders, &st.WeekStart, &defCat, &st.TgBot, &st.TgChat, &tgConnected, &token, &st.Seq, &updated, &st.RowStyle, &st.TimeFormat)
	if err != nil {
		return st, err
	}
	st.DigestOn = digestOn == 1
	st.RemindDefault = remindDefault == 1
	st.PhoneReminders = phoneReminders == 1
	st.TgConnected = tgConnected == 1
	st.DefaultCategoryID = nullIntPtr(defCat)
	if token.Valid {
		v := token.String
		st.TgToken = &v
	}
	if updated.Valid {
		st.UpdatedAt = updated.String
	}
	st.UserID = nullIntPtr(userID)
	if userID.Valid {
		st.ID = userID.Int64
	}
	return st, nil
}

const userSettingsColumns = `user_id,theme,accent,digest_on,digest_time,remind_default,phone_reminders,week_start,default_category_id,tg_bot,tg_chat,tg_connected,tg_token,seq,updated_at,row_style,time_format`

func defaultSettings(userID int64) Settings {
	uid := userID
	return Settings{ID: userID, Theme: "near-black", Accent: "white", DigestOn: true, DigestTime: "08:30", RemindDefault: true, PhoneReminders: true, WeekStart: 6, RowStyle: "wash", TimeFormat: "24h", TgBot: "", TgChat: "", UserID: &uid}
}

func ensureUserSettingsTx(exec func(q string, args ...any) (sql.Result, error), userID int64) error {
	_, err := exec(`INSERT OR IGNORE INTO user_settings(user_id,theme,accent,digest_on,digest_time,remind_default,phone_reminders,week_start,tg_bot,tg_chat,tg_connected,seq,updated_at) VALUES(?,'near-black','white',1,'08:30',1,1,6,'','',0,0,'')`, userID)
	return err
}

func (s *Store) GetSettings(userID int64) (Settings, error) {
	if err := ensureUserSettingsTx(func(q string, args ...any) (sql.Result, error) { return s.DB.Exec(q, args...) }, userID); err != nil {
		return Settings{}, err
	}
	row := s.DB.QueryRow(`SELECT `+userSettingsColumns+` FROM user_settings WHERE user_id=?`, userID)
	st, err := scanSettings(row)
	if errors.Is(err, sql.ErrNoRows) {
		return defaultSettings(userID), nil
	}
	return st, err
}

func (s *Store) UpdateSettings(userID int64, p SettingsPatch) (PublicSettings, error) {
	if p.Theme != nil && !validThemes[*p.Theme] {
		return PublicSettings{}, fmt.Errorf("%w: invalid theme", ErrBadRequest)
	}
	if p.Accent != nil && !validAccents[*p.Accent] {
		return PublicSettings{}, fmt.Errorf("%w: invalid accent", ErrBadRequest)
	}
	if p.DigestTime != nil && !validDigestTime(*p.DigestTime) {
		return PublicSettings{}, fmt.Errorf("%w: invalid digest_time", ErrBadRequest)
	}
	if p.WeekStart != nil && (*p.WeekStart < 0 || *p.WeekStart > 6) {
		return PublicSettings{}, fmt.Errorf("%w: invalid week_start", ErrBadRequest)
	}
	if p.RowStyle != nil && !validRowStyles[*p.RowStyle] {
		return PublicSettings{}, fmt.Errorf("%w: invalid row_style", ErrBadRequest)
	}
	if p.TimeFormat != nil && !validTimeFormats[*p.TimeFormat] {
		return PublicSettings{}, fmt.Errorf("%w: invalid time_format", ErrBadRequest)
	}
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return PublicSettings{}, err
	}
	defer tx.Rollback()
	exec := func(q string, args ...any) (sql.Result, error) { return tx.Exec(q, args...) }
	if err := ensureUserSettingsTx(exec, userID); err != nil {
		return PublicSettings{}, err
	}
	row := tx.QueryRow(`SELECT `+userSettingsColumns+` FROM user_settings WHERE user_id=?`, userID)
	cur, err := scanSettings(row)
	if err != nil {
		return PublicSettings{}, err
	}
	if p.Theme != nil {
		cur.Theme = *p.Theme
	}
	if p.Accent != nil {
		cur.Accent = *p.Accent
	}
	if p.DigestOn != nil {
		cur.DigestOn = *p.DigestOn
	}
	if p.DigestTime != nil {
		cur.DigestTime = *p.DigestTime
	}
	if p.RemindDefault != nil {
		cur.RemindDefault = *p.RemindDefault
	}
	if p.PhoneReminders != nil {
		cur.PhoneReminders = *p.PhoneReminders
	}
	if p.WeekStart != nil {
		cur.WeekStart = *p.WeekStart
	}
	if p.RowStyle != nil {
		cur.RowStyle = *p.RowStyle
	}
	if p.TimeFormat != nil {
		cur.TimeFormat = *p.TimeFormat
	}
	if p.DefaultCatSet {
		if p.DefaultCategoryID != nil {
			var n int
			if err := tx.QueryRow(`SELECT COUNT(*) FROM categories WHERE id=? AND user_id=?`, *p.DefaultCategoryID, userID).Scan(&n); err != nil {
				return PublicSettings{}, err
			}
			if n == 0 {
				return PublicSettings{}, fmt.Errorf("%w: category not found", ErrBadRequest)
			}
		}
		cur.DefaultCategoryID = p.DefaultCategoryID
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return PublicSettings{}, err
	}
	digestOn := 0
	if cur.DigestOn {
		digestOn = 1
	}
	remindDef := 0
	if cur.RemindDefault {
		remindDef = 1
	}
	phoneReminders := 0
	if cur.PhoneReminders {
		phoneReminders = 1
	}
	_, err = tx.Exec(`UPDATE user_settings SET theme=?,accent=?,digest_on=?,digest_time=?,remind_default=?,phone_reminders=?,week_start=?,default_category_id=?,row_style=?,time_format=?,seq=?,updated_at=? WHERE user_id=?`,
		cur.Theme, cur.Accent, digestOn, cur.DigestTime, remindDef, phoneReminders, cur.WeekStart, cur.DefaultCategoryID, cur.RowStyle, cur.TimeFormat, seq, nowStr, userID)
	if err != nil {
		return PublicSettings{}, err
	}
	if !cur.PhoneReminders {
		if _, err := tx.Exec(`DELETE FROM reminder_acks WHERE user_id=?`, userID); err != nil {
			return PublicSettings{}, err
		}
	}
	row = tx.QueryRow(`SELECT `+userSettingsColumns+` FROM user_settings WHERE user_id=?`, userID)
	st, err := scanSettings(row)
	if err != nil {
		return PublicSettings{}, err
	}
	if err := tx.Commit(); err != nil {
		return PublicSettings{}, err
	}
	s.notify(seq)
	return st.Public(), nil
}

func (s *Store) AllUserIDs() ([]int64, error) {
	rows, err := s.DB.Query(`SELECT id FROM users ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
