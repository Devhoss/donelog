package store

import (
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
	_ "time/tzdata"
)

type User struct {
	ID       int64  `json:"id"`
	Email    string `json:"email"`
	Username string `json:"username"`
	Timezone string `json:"timezone"`
	// AvatarHash is the version of the uploaded profile picture, empty when
	// the account has none. Clients cache the image under this key.
	AvatarHash string `json:"avatar_hash,omitempty"`
}

func scanUser(row interface{ Scan(dest ...any) error }) (User, string, error) {
	var u User
	var hash string
	var avatar sql.NullString
	err := row.Scan(&u.ID, &u.Email, &u.Username, &hash, &u.Timezone, &avatar)
	if err != nil {
		return u, "", err
	}
	u.AvatarHash = avatar.String
	return u, hash, nil
}

func (s *Store) CreateUser(email, username, passwordHash string) (User, error) {
	var n int
	if err := s.DB.QueryRow(`SELECT COUNT(*) FROM users WHERE email=? COLLATE NOCASE`, email).Scan(&n); err != nil {
		return User{}, err
	}
	if n > 0 {
		return User{}, fmt.Errorf("%w: email already in use", ErrConflict)
	}
	if err := s.DB.QueryRow(`SELECT COUNT(*) FROM users WHERE username=? COLLATE NOCASE`, username).Scan(&n); err != nil {
		return User{}, err
	}
	if n > 0 {
		return User{}, fmt.Errorf("%w: username already in use", ErrConflict)
	}
	nowStr := fmtTime(s.now())
	res, err := s.DB.Exec(`INSERT INTO users(email,username,password_hash,timezone,created_at) VALUES(?,?,?,?,?)`, email, username, passwordHash, "UTC", nowStr)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint") {
			return User{}, fmt.Errorf("%w: email or username already in use", ErrConflict)
		}
		return User{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return User{}, err
	}
	if err := s.adoptSettingsTx(nil, id); err != nil {
		return User{}, err
	}
	if err := s.ensureUserCategories(id); err != nil {
		return User{}, err
	}
	return s.GetUserByID(id)
}

func (s *Store) GetUserByID(id int64) (User, error) {
	row := s.DB.QueryRow(`SELECT id,email,username,password_hash,timezone,avatar_hash FROM users WHERE id=?`, id)
	u, _, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return u, ErrNotFound
	}
	return u, err
}

func (s *Store) GetUserByIdentifier(identifier string) (User, string, error) {
	row := s.DB.QueryRow(`SELECT id,email,username,password_hash,timezone,avatar_hash FROM users WHERE email=? COLLATE NOCASE OR username=? COLLATE NOCASE LIMIT 1`, identifier, identifier)
	u, hash, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return u, "", ErrNotFound
	}
	return u, hash, err
}

func (s *Store) UpdateUserTimezone(id int64, tz string) (User, error) {
	if strings.TrimSpace(tz) == "" {
		return User{}, fmt.Errorf("%w: invalid timezone", ErrBadRequest)
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return User{}, fmt.Errorf("%w: invalid timezone", ErrBadRequest)
	}
	if _, err := s.DB.Exec(`UPDATE users SET timezone=? WHERE id=?`, tz, id); err != nil {
		return User{}, err
	}
	s.invalidateLocation()
	return s.GetUserByID(id)
}

func (s *Store) AdoptSettings(userID int64) error {
	return s.adoptSettingsTx(nil, userID)
}

func (s *Store) adoptSettingsTx(tx *sql.Tx, userID int64) error {
	exec := func(q string, args ...any) (sql.Result, error) {
		if tx != nil {
			return tx.Exec(q, args...)
		}
		return s.DB.Exec(q, args...)
	}
	if err := ensureUserSettingsTx(exec, userID); err != nil {
		return err
	}
	s.invalidateLocation()
	return nil
}

func (s *Store) firstUserTimezone() string {
	var tz sql.NullString
	err := s.DB.QueryRow(`SELECT timezone FROM users ORDER BY id ASC LIMIT 1`).Scan(&tz)
	if err != nil || !tz.Valid || tz.String == "" {
		return "UTC"
	}
	return tz.String
}

func (s *Store) LocationForUser(userID int64) *time.Location {
	var tz sql.NullString
	err := s.DB.QueryRow(`SELECT timezone FROM users WHERE id=?`, userID).Scan(&tz)
	if err != nil || !tz.Valid || tz.String == "" {
		return time.UTC
	}
	loc, err := time.LoadLocation(tz.String)
	if err != nil {
		return time.UTC
	}
	return loc
}

func (s *Store) nowForUser(userID int64) time.Time {
	loc := s.LocationForUser(userID)
	if s.Now != nil {
		return s.Now().In(loc)
	}
	return time.Now().In(loc)
}

func wallTimeInLocation(day time.Time, hour, minute int, loc *time.Location) time.Time {
	naive := time.Date(day.Year(), day.Month(), day.Day(), hour, minute, 0, 0, time.UTC)
	var exact, shifted time.Time
	var shiftedDelta time.Duration
	for _, sampleOffset := range []time.Duration{-36 * time.Hour, 0, 36 * time.Hour} {
		_, zoneOffset := naive.Add(sampleOffset).In(loc).Zone()
		candidate := naive.Add(-time.Duration(zoneOffset) * time.Second)
		local := candidate.In(loc)
		if local.Year() == naive.Year() && local.Month() == naive.Month() && local.Day() == naive.Day() && local.Hour() == hour && local.Minute() == minute {
			if exact.IsZero() || candidate.Before(exact) {
				exact = candidate
			}
			continue
		}
		wall := time.Date(local.Year(), local.Month(), local.Day(), local.Hour(), local.Minute(), 0, 0, time.UTC)
		delta := wall.Sub(naive)
		if delta > 0 && (shifted.IsZero() || delta < shiftedDelta) {
			shifted = candidate
			shiftedDelta = delta
		}
	}
	if !exact.IsZero() {
		return exact
	}
	if !shifted.IsZero() {
		return shifted
	}
	return time.Date(day.Year(), day.Month(), day.Day(), hour, minute, 0, 0, loc)
}

func (s *Store) Location() *time.Location {
	s.locMu.Lock()
	defer s.locMu.Unlock()
	if s.locCached != nil {
		return s.locCached
	}
	tz := s.firstUserTimezone()
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.UTC
	}
	s.locCached = loc
	return loc
}

func (s *Store) invalidateLocation() {
	s.locMu.Lock()
	defer s.locMu.Unlock()
	s.locCached = nil
}

func (s *Store) RequestPasswordReset(userID int64, tokenHash string) error {
	now := s.now()
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE password_resets SET used_at=? WHERE user_id=? AND used_at IS NULL`, fmtTime(now), userID); err != nil {
		return err
	}
	if _, err := tx.Exec(`INSERT INTO password_resets(user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?)`, userID, tokenHash, fmtTime(now.Add(time.Hour)), fmtTime(now)); err != nil {
		return err
	}
	return tx.Commit()
}

const maxPasswordResetAttempts = 5

func invalidPasswordReset() error {
	return fmt.Errorf("%w: invalid or expired token", ErrBadRequest)
}

func passwordResetTokenEqual(storedHash, tokenHash string) bool {
	return subtle.ConstantTimeCompare([]byte(storedHash), []byte(tokenHash)) == 1
}

func passwordResetExpiryValid(expires string, now time.Time) bool {
	exp, err := time.Parse(time.RFC3339, expires)
	return err == nil && now.Before(exp)
}

func (s *Store) ResetPassword(userID int64, newHash string) error {
	now := fmtTime(s.now())
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`UPDATE users SET password_hash=? WHERE id=?`, newHash, userID)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	if _, err := tx.Exec(`UPDATE password_resets SET used_at=? WHERE user_id=? AND used_at IS NULL`, now, userID); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=?`, userID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) PasswordResetUserID(tokenHash string) (int64, error) {
	row := s.DB.QueryRow(`SELECT token_hash,user_id,expires_at,used_at,failed_attempts FROM password_resets WHERE token_hash=? ORDER BY id DESC LIMIT 1`, tokenHash)
	var id int64
	var storedHash, expires string
	var used sql.NullString
	var attempts int
	if err := row.Scan(&storedHash, &id, &expires, &used, &attempts); err != nil {
		return 0, invalidPasswordReset()
	}
	if !passwordResetTokenEqual(storedHash, tokenHash) || used.Valid || attempts >= maxPasswordResetAttempts {
		return 0, invalidPasswordReset()
	}
	if !passwordResetExpiryValid(expires, s.now()) {
		return 0, invalidPasswordReset()
	}
	return id, nil
}

func (s *Store) RecordFailedPasswordReset(tokenHash string) error {
	row := s.DB.QueryRow(`SELECT token_hash,id,expires_at,used_at,failed_attempts FROM password_resets WHERE token_hash=? ORDER BY id DESC LIMIT 1`, tokenHash)
	var id int64
	var storedHash, expires string
	var used sql.NullString
	var attempts int
	if err := row.Scan(&storedHash, &id, &expires, &used, &attempts); err != nil {
		return invalidPasswordReset()
	}
	if !passwordResetTokenEqual(storedHash, tokenHash) || used.Valid || attempts >= maxPasswordResetAttempts {
		return invalidPasswordReset()
	}
	if !passwordResetExpiryValid(expires, s.now()) {
		return invalidPasswordReset()
	}
	attempts++
	now := fmtTime(s.now())
	var result sql.Result
	var err error
	if attempts >= maxPasswordResetAttempts {
		result, err = s.DB.Exec(`UPDATE password_resets SET failed_attempts=?,used_at=? WHERE id=? AND used_at IS NULL AND failed_attempts=? AND julianday(expires_at)>julianday('now')`, attempts, now, id, attempts-1)
	} else {
		result, err = s.DB.Exec(`UPDATE password_resets SET failed_attempts=? WHERE id=? AND used_at IS NULL AND failed_attempts=? AND julianday(expires_at)>julianday('now')`, attempts, id, attempts-1)
	}
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return invalidPasswordReset()
	}
	return nil
}

func (s *Store) ConfirmPasswordReset(tokenHash, newHash string) (int64, error) {
	row := s.DB.QueryRow(`SELECT token_hash,id,user_id,expires_at,used_at,failed_attempts FROM password_resets WHERE token_hash=? ORDER BY id DESC LIMIT 1`, tokenHash)
	var id, userID int64
	var storedHash, expires string
	var used sql.NullString
	var attempts int
	if err := row.Scan(&storedHash, &id, &userID, &expires, &used, &attempts); err != nil {
		return 0, invalidPasswordReset()
	}
	if !passwordResetTokenEqual(storedHash, tokenHash) || used.Valid || attempts >= maxPasswordResetAttempts {
		return 0, invalidPasswordReset()
	}
	if !passwordResetExpiryValid(expires, s.now()) {
		return 0, invalidPasswordReset()
	}
	now := fmtTime(s.now())
	tx, err := s.DB.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`UPDATE password_resets SET used_at=? WHERE id=? AND used_at IS NULL AND failed_attempts<? AND julianday(expires_at)>julianday('now')`, now, id, maxPasswordResetAttempts)
	if err != nil {
		return 0, err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return 0, err
	}
	if n == 0 {
		return 0, invalidPasswordReset()
	}
	if _, err := tx.Exec(`UPDATE password_resets SET used_at=? WHERE user_id=? AND used_at IS NULL`, now, userID); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(`UPDATE users SET password_hash=? WHERE id=?`, newHash, userID); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=?`, userID); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return userID, nil
}
