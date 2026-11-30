package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const MaxUploadBytes = 10 << 20

var AllowedContentTypes = map[string]bool{
	"image/png":       true,
	"image/jpeg":      true,
	"image/webp":      true,
	"image/gif":       true,
	"application/pdf": true,
	"text/plain":      true,
	"text/markdown":   true,
}

type Attachment struct {
	ID          int64  `json:"id"`
	UserID      int64  `json:"user_id,omitempty"`
	TaskID      *int64 `json:"task_id,omitempty"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	Size        int64  `json:"size"`
	SizeBytes   int64  `json:"size_bytes"`
	SHA256      string `json:"sha256"`
	Seq         int64  `json:"seq"`
	CreatedAt   string `json:"created_at"`
	DownloadURL string `json:"download_url"`
	StoragePath string `json:"-"`
}

func SanitizeFilename(name string) string {
	name = filepath.Base(strings.ReplaceAll(name, "\\", "/"))
	name = strings.TrimSpace(name)
	name = strings.TrimLeft(name, ".")
	var b strings.Builder
	for _, r := range name {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteRune('_')
		}
	}
	out := strings.Trim(b.String(), "._-")
	if out == "" {
		out = "file"
	}
	if len(out) > 120 {
		ext := filepath.Ext(out)
		if len(ext) > 10 {
			ext = ""
		}
		out = out[:120-len(ext)] + ext
	}
	return out
}

func (s *Store) uploadsRoot() string {
	if s.UploadsDir != "" {
		return s.UploadsDir
	}
	return filepath.Join("data", "uploads")
}

func scanAttachment(row interface {
	Scan(dest ...any) error
}) (Attachment, error) {
	var a Attachment
	var taskID sql.NullInt64
	err := row.Scan(&a.ID, &a.UserID, &taskID, &a.Filename, &a.ContentType, &a.SizeBytes, &a.StoragePath, &a.SHA256, &a.Seq, &a.CreatedAt)
	if err != nil {
		return a, err
	}
	a.TaskID = nullIntPtr(taskID)
	a.Size = a.SizeBytes
	a.DownloadURL = fmt.Sprintf("/api/attachments/%d/download", a.ID)
	return a, nil
}

const attachmentColumns = `id,user_id,task_id,filename,content_type,size_bytes,storage_path,sha256,seq,created_at`

func (s *Store) CreateAttachment(userID int64, taskID *int64, filename, contentType string, data []byte) (Attachment, error) {
	if !AllowedContentTypes[strings.ToLower(strings.TrimSpace(contentType))] {
		return Attachment{}, fmt.Errorf("%w: unsupported content type", ErrBadRequest)
	}
	if len(data) > MaxUploadBytes {
		return Attachment{}, ErrTooLarge
	}
	safe := SanitizeFilename(filename)
	sum := sha256.Sum256(data)
	digest := hex.EncodeToString(sum[:])
	nowStr := fmtTime(s.now())
	tx, err := s.DB.Begin()
	if err != nil {
		return Attachment{}, err
	}
	defer tx.Rollback()
	if taskID != nil {
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM tasks WHERE id=? AND user_id=?`, *taskID, userID).Scan(&n); err != nil {
			return Attachment{}, err
		}
		if n == 0 {
			return Attachment{}, ErrNotFound
		}
	}
	seq, err := nextSeq(tx)
	if err != nil {
		return Attachment{}, err
	}
	res, err := tx.Exec(`INSERT INTO attachments(user_id,task_id,filename,content_type,size_bytes,storage_path,sha256,seq,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
		userID, taskID, safe, contentType, len(data), "", digest, seq, nowStr)
	if err != nil {
		return Attachment{}, err
	}
	id, _ := res.LastInsertId()
	bucket := "unattached"
	if taskID != nil {
		bucket = fmt.Sprintf("%d", *taskID)
	}
	relPath := filepath.Join(bucket, fmt.Sprintf("%d-%s", id, safe))
	absPath := filepath.Join(s.uploadsRoot(), relPath)
	if _, err := tx.Exec(`UPDATE attachments SET storage_path=? WHERE id=? AND user_id=?`, absPath, id, userID); err != nil {
		return Attachment{}, err
	}
	row := tx.QueryRow(`SELECT `+attachmentColumns+` FROM attachments WHERE id=? AND user_id=?`, id, userID)
	att, err := scanAttachment(row)
	if err != nil {
		return Attachment{}, err
	}
	if err := tx.Commit(); err != nil {
		return Attachment{}, err
	}
	if err := os.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		_, _ = s.DB.Exec(`DELETE FROM attachments WHERE id=? AND user_id=?`, id, userID)
		return Attachment{}, err
	}
	if err := os.WriteFile(absPath, data, 0o644); err != nil {
		_, _ = s.DB.Exec(`DELETE FROM attachments WHERE id=? AND user_id=?`, id, userID)
		return Attachment{}, err
	}
	s.notify(seq)
	return att, nil
}

func (s *Store) GetAttachment(userID, id int64) (Attachment, error) {
	row := s.DB.QueryRow(`SELECT `+attachmentColumns+` FROM attachments WHERE id=? AND user_id=?`, id, userID)
	a, err := scanAttachment(row)
	if errors.Is(err, sql.ErrNoRows) {
		return a, ErrNotFound
	}
	return a, err
}

func (s *Store) ListAttachmentsForTask(userID, taskID int64) ([]Attachment, error) {
	if _, err := s.GetTask(userID, taskID); err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(`SELECT `+attachmentColumns+` FROM attachments WHERE user_id=? AND task_id=? ORDER BY seq ASC, id ASC`, userID, taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Attachment{}
	for rows.Next() {
		a, err := scanAttachment(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) AttachToTask(userID, attachmentID int64, taskID *int64) (Attachment, error) {
	att, err := s.GetAttachment(userID, attachmentID)
	if err != nil {
		return Attachment{}, err
	}
	if taskID != nil {
		if _, err := s.GetTask(userID, *taskID); err != nil {
			return Attachment{}, err
		}
	}
	seq, err := func() (int64, error) {
		tx, err := s.DB.Begin()
		if err != nil {
			return 0, err
		}
		defer tx.Rollback()
		v, err := nextSeq(tx)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(`UPDATE attachments SET task_id=?,seq=? WHERE id=? AND user_id=?`, taskID, v, attachmentID, userID); err != nil {
			return 0, err
		}
		if err := tx.Commit(); err != nil {
			return 0, err
		}
		return v, nil
	}()
	if err != nil {
		return Attachment{}, err
	}
	updated, err := s.GetAttachment(userID, attachmentID)
	if err != nil {
		return Attachment{}, err
	}
	bucket := "unattached"
	if taskID != nil {
		bucket = fmt.Sprintf("%d", *taskID)
	}
	newPath := filepath.Join(s.uploadsRoot(), bucket, fmt.Sprintf("%d-%s", updated.ID, updated.Filename))
	if att.StoragePath != "" && newPath != att.StoragePath {
		if err := os.MkdirAll(filepath.Dir(newPath), 0o755); err == nil {
			if err := os.Rename(att.StoragePath, newPath); err == nil {
				_, _ = s.DB.Exec(`UPDATE attachments SET storage_path=? WHERE id=? AND user_id=?`, newPath, attachmentID, userID)
				updated.StoragePath = newPath
			}
		}
	}
	s.notify(seq)
	return updated, nil
}

func (s *Store) AttachmentFilePath(a Attachment) (string, error) {
	root := s.uploadsRoot()
	cleanRoot, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	cleanPath, err := filepath.Abs(a.StoragePath)
	if err != nil {
		return "", err
	}
	rel, err := filepath.Rel(cleanRoot, cleanPath)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", ErrNotFound
	}
	return cleanPath, nil
}
