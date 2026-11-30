package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

type User struct {
	ID       int64  `json:"id"`
	Email    string `json:"email"`
	Username string `json:"username"`
	Timezone string `json:"timezone"`
}

func scanUser(row interface{ Scan(dest ...any) error }) (User, string, error) {
	var u User
	var hash string
	err := row.Scan(&u.ID, &u.Email, &u.Username, &hash, &u.Timezone)
	if err != nil {
		return u, "", err
	}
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
	res, err := s.DB.Exec(`INSERT INTO users(email,username,password_hash,timezone,created_at) VALUES(?,?,?,?,?)`, email, username, passwordHash, "Africa/Cairo", nowStr)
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
	row := s.DB.QueryRow(`SELECT id,email,username,password_hash,timezone FROM users WHERE id=?`, id)
	u, _, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return u, ErrNotFound
	}
	return u, err
}

func (s *Store) GetUserByIdentifier(identifier string) (User, string, error) {
	row := s.DB.QueryRow(`SELECT id,email,username,password_hash,timezone FROM users WHERE email=? COLLATE NOCASE OR username=? COLLATE NOCASE LIMIT 1`, identifier, identifier)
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
		return "Africa/Cairo"
	}
	return tz.String
}

func (s *Store) LocationForUser(userID int64) *time.Location {
	var tz sql.NullString
	err := s.DB.QueryRow(`SELECT timezone FROM users WHERE id=?`, userID).Scan(&tz)
	if err != nil || !tz.Valid || tz.String == "" {
		return Cairo
	}
	loc, err := time.LoadLocation(tz.String)
	if err != nil {
		return Cairo
	}
	return loc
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
		loc = Cairo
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
	exp := s.now().Add(time.Hour)
	_, err := s.DB.Exec(`INSERT INTO password_resets(user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?)`, userID, tokenHash, fmtTime(exp), fmtTime(s.now()))
	return err
}

func (s *Store) ConfirmPasswordReset(tokenHash, newHash string) error {
	row := s.DB.QueryRow(`SELECT id,user_id,expires_at,used_at FROM password_resets WHERE token_hash=? ORDER BY id DESC LIMIT 1`, tokenHash)
	var id, userID int64
	var expires string
	var used sql.NullString
	if err := row.Scan(&id, &userID, &expires, &used); err != nil {
		return fmt.Errorf("%w: invalid or expired token", ErrBadRequest)
	}
	if used.Valid {
		return fmt.Errorf("%w: invalid or expired token", ErrBadRequest)
	}
	if exp, perr := time.Parse(time.RFC3339, expires); perr == nil && s.now().After(exp) {
		return fmt.Errorf("%w: invalid or expired token", ErrBadRequest)
	}
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE users SET password_hash=? WHERE id=?`, newHash, userID); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE password_resets SET used_at=? WHERE id=?`, fmtTime(s.now()), id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=?`, userID); err != nil {
		return err
	}
	return tx.Commit()
}
