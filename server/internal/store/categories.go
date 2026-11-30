package store

import (
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

var hexColorRe = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)

func IsHexColor(v string) bool { return hexColorRe.MatchString(v) }

func scanCategory(row interface{ Scan(dest ...any) error }) (Category, error) {
	var c Category
	var archived int
	err := row.Scan(&c.ID, &c.Name, &c.Color, &c.SortOrder, &archived, &c.Seq, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		return c, err
	}
	c.Archived = archived == 1
	return c, nil
}

func getCategoryTx(tx *sql.Tx, id int64) (Category, error) {
	row := tx.QueryRow(`SELECT id,name,color,sort_order,archived,seq,created_at,updated_at FROM categories WHERE id=?`, id)
	c, err := scanCategory(row)
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

func (s *Store) GetCategory(id int64) (Category, error) {
	row := s.DB.QueryRow(`SELECT id,name,color,sort_order,archived,seq,created_at,updated_at FROM categories WHERE id=?`, id)
	c, err := scanCategory(row)
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

func (s *Store) CreateCategory(name, color string) (Category, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Category{}, fmt.Errorf("%w: name required", ErrBadRequest)
	}
	if !IsHexColor(color) {
		return Category{}, fmt.Errorf("%w: invalid color", ErrBadRequest)
	}
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return Category{}, err
	}
	defer tx.Rollback()
	var n int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM categories WHERE name=?`, name).Scan(&n); err != nil {
		return Category{}, err
	}
	if n > 0 {
		return Category{}, fmt.Errorf("%w: name already exists", ErrBadRequest)
	}
	var maxOrder int
	_ = tx.QueryRow(`SELECT COALESCE(MAX(sort_order),0) FROM categories`).Scan(&maxOrder)
	seq, err := nextSeq(tx)
	if err != nil {
		return Category{}, err
	}
	res, err := tx.Exec(`INSERT INTO categories(name,color,sort_order,archived,seq,created_at,updated_at) VALUES(?,?,?,0,?,?,?)`, name, color, maxOrder+1, seq, nowStr, nowStr)
	if err != nil {
		return Category{}, err
	}
	id, _ := res.LastInsertId()
	c, err := getCategoryTx(tx, id)
	if err != nil {
		return Category{}, err
	}
	if err := tx.Commit(); err != nil {
		return Category{}, err
	}
	s.notify(seq)
	return c, nil
}

func (s *Store) UpdateCategory(id int64, name, color *string) (Category, error) {
	if name != nil {
		if strings.TrimSpace(*name) == "" {
			return Category{}, fmt.Errorf("%w: name required", ErrBadRequest)
		}
	}
	if color != nil && !IsHexColor(*color) {
		return Category{}, fmt.Errorf("%w: invalid color", ErrBadRequest)
	}
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return Category{}, err
	}
	defer tx.Rollback()
	cur, err := getCategoryTx(tx, id)
	if err != nil {
		return Category{}, err
	}
	if name != nil {
		nName := strings.TrimSpace(*name)
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM categories WHERE name=? AND id != ?`, nName, id).Scan(&n); err != nil {
			return Category{}, err
		}
		if n > 0 {
			return Category{}, fmt.Errorf("%w: name already exists", ErrBadRequest)
		}
		cur.Name = nName
	}
	if color != nil {
		cur.Color = *color
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return Category{}, err
	}
	if _, err := tx.Exec(`UPDATE categories SET name=?,color=?,seq=?,updated_at=? WHERE id=?`, cur.Name, cur.Color, seq, nowStr, id); err != nil {
		return Category{}, err
	}
	c, err := getCategoryTx(tx, id)
	if err != nil {
		return Category{}, err
	}
	if err := tx.Commit(); err != nil {
		return Category{}, err
	}
	s.notify(seq)
	return c, nil
}

func (s *Store) setArchived(id int64, archived bool) (Category, error) {
	now := s.now()
	nowStr := fmtTime(now)
	tx, err := s.DB.Begin()
	if err != nil {
		return Category{}, err
	}
	defer tx.Rollback()
	cur, err := getCategoryTx(tx, id)
	if err != nil {
		return Category{}, err
	}
	if cur.Archived == archived {
		return cur, nil
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return Category{}, err
	}
	archInt := 0
	if archived {
		archInt = 1
	}
	if _, err := tx.Exec(`UPDATE categories SET archived=?,seq=?,updated_at=? WHERE id=?`, archInt, seq, nowStr, id); err != nil {
		return Category{}, err
	}
	c, err := getCategoryTx(tx, id)
	if err != nil {
		return Category{}, err
	}
	if err := tx.Commit(); err != nil {
		return Category{}, err
	}
	s.notify(seq)
	return c, nil
}

func (s *Store) ArchiveCategory(id int64) (Category, error) { return s.setArchived(id, true) }
func (s *Store) RestoreCategory(id int64) (Category, error) { return s.setArchived(id, false) }

func (s *Store) CategoryNameColor(id *int64) (string, string, error) {
	if id == nil {
		return "", "", nil
	}
	c, err := s.GetCategory(*id)
	if err != nil {
		return "", "", err
	}
	return c.Name, c.Color, nil
}
