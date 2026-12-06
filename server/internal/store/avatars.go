package store

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	_ "image/png"
	"os"
	"path/filepath"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	// MaxAvatarBytes is the upload ceiling for a profile picture. It is smaller
	// than an attachment's because the picture is downscaled on arrival.
	MaxAvatarBytes = 5 << 20

	// avatarSide is the stored square's edge. 256px is sharp on a phone drawer
	// and keeps the file around 10-20 KB.
	avatarSide = 256

	// avatarMaxPixels refuses decompression bombs before decoding the pixels.
	avatarMaxPixels = 40_000_000
)

// AvatarFormats are the upload formats the clients may send. Anything else is
// rejected before it reaches the decoder.
var AvatarFormats = map[string]bool{
	"jpeg": true,
	"png":  true,
	"webp": true,
}

// encodeAvatarSquare validates an upload and returns its center-cropped square
// JPEG. The format comes from the bytes themselves, never from the filename.
func encodeAvatarSquare(data []byte) ([]byte, error) {
	if len(data) == 0 {
		return nil, fmt.Errorf("%w: empty image", ErrBadRequest)
	}
	if len(data) > MaxAvatarBytes {
		return nil, ErrTooLarge
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || !AvatarFormats[format] {
		return nil, fmt.Errorf("%w: unsupported image", ErrBadRequest)
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width*cfg.Height > avatarMaxPixels {
		return nil, fmt.Errorf("%w: image dimensions out of range", ErrBadRequest)
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("%w: unsupported image", ErrBadRequest)
	}
	bounds := img.Bounds()
	side := bounds.Dx()
	if bounds.Dy() < side {
		side = bounds.Dy()
	}
	if side <= 0 {
		return nil, fmt.Errorf("%w: unsupported image", ErrBadRequest)
	}
	// Center crop: the square that shares the picture's middle, then scale it.
	square := image.Rect(
		bounds.Min.X+(bounds.Dx()-side)/2,
		bounds.Min.Y+(bounds.Dy()-side)/2,
		bounds.Min.X+(bounds.Dx()-side)/2+side,
		bounds.Min.Y+(bounds.Dy()-side)/2+side,
	)
	out := image.NewRGBA(image.Rect(0, 0, avatarSide, avatarSide))
	draw.CatmullRom.Scale(out, out.Bounds(), img, square, draw.Src, nil)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, out, &jpeg.Options{Quality: 86}); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// avatarsRoot keeps pictures beside the SQLite database, in the same volume as
// the attachment uploads.
func (s *Store) avatarsRoot() string {
	return filepath.Join(filepath.Dir(s.uploadsRoot()), "avatars")
}

func (s *Store) avatarPath(userID int64) string {
	return filepath.Join(s.avatarsRoot(), fmt.Sprintf("%d.jpg", userID))
}

// UserAvatarPath returns the stored file and its version for one account. The
// path is derived from the authenticated user id alone, so one account can
// never name another account's file.
func (s *Store) UserAvatarPath(userID int64) (string, string, error) {
	var hash sql.NullString
	err := s.DB.QueryRow(`SELECT avatar_hash FROM users WHERE id=?`, userID).Scan(&hash)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", "", ErrNotFound
		}
		return "", "", err
	}
	if !hash.Valid || hash.String == "" {
		return "", "", ErrNotFound
	}
	path := s.avatarPath(userID)
	if _, err := os.Stat(path); err != nil {
		return "", "", ErrNotFound
	}
	return path, hash.String, nil
}

// SetUserAvatar re-encodes the upload and replaces the caller's picture. The
// returned user carries the new avatar_hash so a client can refetch the image.
func (s *Store) SetUserAvatar(userID int64, data []byte) (User, error) {
	jpg, err := encodeAvatarSquare(data)
	if err != nil {
		return User{}, err
	}
	sum := sha256.Sum256(jpg)
	hash := hex.EncodeToString(sum[:])[:16]
	res, err := s.DB.Exec(`UPDATE users SET avatar_hash=? WHERE id=?`, hash, userID)
	if err != nil {
		return User{}, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return User{}, err
	}
	if n == 0 {
		return User{}, ErrNotFound
	}
	dir := s.avatarsRoot()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		_, _ = s.DB.Exec(`UPDATE users SET avatar_hash='' WHERE id=?`, userID)
		return User{}, err
	}
	tmp, err := os.CreateTemp(dir, "avatar-*.tmp")
	if err != nil {
		_, _ = s.DB.Exec(`UPDATE users SET avatar_hash='' WHERE id=?`, userID)
		return User{}, err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(jpg); err != nil {
		tmp.Close()
		_ = os.Remove(tmpName)
		_, _ = s.DB.Exec(`UPDATE users SET avatar_hash='' WHERE id=?`, userID)
		return User{}, err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		_, _ = s.DB.Exec(`UPDATE users SET avatar_hash='' WHERE id=?`, userID)
		return User{}, err
	}
	if err := os.Rename(tmpName, s.avatarPath(userID)); err != nil {
		_ = os.Remove(tmpName)
		_, _ = s.DB.Exec(`UPDATE users SET avatar_hash='' WHERE id=?`, userID)
		return User{}, err
	}
	return s.GetUserByID(userID)
}

// ClearUserAvatar forgets the caller's picture and deletes its file.
func (s *Store) ClearUserAvatar(userID int64) (User, error) {
	res, err := s.DB.Exec(`UPDATE users SET avatar_hash='' WHERE id=?`, userID)
	if err != nil {
		return User{}, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return User{}, err
	}
	if n == 0 {
		return User{}, ErrNotFound
	}
	if err := os.Remove(s.avatarPath(userID)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return User{}, err
	}
	return s.GetUserByID(userID)
}
