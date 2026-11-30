package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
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
	id, err := res.LastInsertId()
	if err != nil {
		return Attachment{}, err
	}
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
	if err := os.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		return Attachment{}, err
	}
	if err := os.WriteFile(absPath, data, 0o644); err != nil {
		_ = os.Remove(absPath)
		return Attachment{}, err
	}
	if err := tx.Commit(); err != nil {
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

func copyAttachmentFile(source, destination string) error {
	if err := os.MkdirAll(filepath.Dir(destination), 0o755); err != nil {
		return err
	}
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(destination, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(destination)
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	}
	return nil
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
	oldPath, err := s.AttachmentFilePath(att)
	if err != nil {
		return Attachment{}, err
	}
	bucket := "unattached"
	if taskID != nil {
		bucket = fmt.Sprintf("%d", *taskID)
	}
	newPath, err := s.AttachmentFilePath(Attachment{StoragePath: filepath.Join(s.uploadsRoot(), bucket, fmt.Sprintf("%d-%s", att.ID, att.Filename))})
	if err != nil {
		return Attachment{}, err
	}
	copied := oldPath != newPath
	if copied {
		if err := copyAttachmentFile(oldPath, newPath); err != nil {
			return Attachment{}, err
		}
	}
	removeDestination := copied
	defer func() {
		if removeDestination {
			_ = os.Remove(newPath)
		}
	}()

	tx, err := s.DB.Begin()
	if err != nil {
		return Attachment{}, err
	}
	defer tx.Rollback()
	seq, err := nextSeq(tx)
	if err != nil {
		return Attachment{}, err
	}
	res, err := tx.Exec(`UPDATE attachments SET task_id=?,seq=?,storage_path=? WHERE id=? AND user_id=?`, taskID, seq, newPath, attachmentID, userID)
	if err != nil {
		return Attachment{}, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return Attachment{}, err
	}
	if n == 0 {
		return Attachment{}, ErrNotFound
	}
	updated, err := scanAttachment(tx.QueryRow(`SELECT `+attachmentColumns+` FROM attachments WHERE id=? AND user_id=?`, attachmentID, userID))
	if err != nil {
		return Attachment{}, err
	}
	if err := tx.Commit(); err != nil {
		return Attachment{}, err
	}
	removeDestination = false
	if copied {
		_ = os.Remove(oldPath)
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
