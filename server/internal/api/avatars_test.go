package api

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"donelog/internal/store"
)

// anonymous asks a helper to send no session at all.
const anonymous = "-"

// pngSquare paints a solid square PNG the size the test asks for.
func pngSquare(t *testing.T, w, h int, c color.Color) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func uploadAvatar(t *testing.T, env *testEnv, cookie, filename, contentType string, data []byte) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", `form-data; name="file"; filename="`+filename+`"`)
	h.Set("Content-Type", contentType)
	fw, err := mw.CreatePart(h)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fw.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest("POST", env.server.URL+"/api/me/avatar", &buf)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if cookie == "" {
		cookie = env.cookie
	}
	if cookie != anonymous {
		req.AddCookie(&http.Cookie{Name: "donelog_session", Value: cookie})
		env.addWebIdentity(req, cookie)
	}
	return reqResp(t, env, req)
}

func avatarGet(t *testing.T, env *testEnv, cookie string) *http.Response {
	t.Helper()
	req, err := http.NewRequest("GET", env.server.URL+"/api/me/avatar", nil)
	if err != nil {
		t.Fatal(err)
	}
	if cookie == "" {
		cookie = env.cookie
	}
	if cookie != anonymous {
		req.AddCookie(&http.Cookie{Name: "donelog_session", Value: cookie})
		env.addWebIdentity(req, cookie)
	}
	return reqResp(t, env, req)
}

func avatarDelete(t *testing.T, env *testEnv, cookie string) *http.Response {
	t.Helper()
	req, err := http.NewRequest("DELETE", env.server.URL+"/api/me/avatar", nil)
	if err != nil {
		t.Fatal(err)
	}
	if cookie == "" {
		cookie = env.cookie
	}
	if cookie != anonymous {
		req.AddCookie(&http.Cookie{Name: "donelog_session", Value: cookie})
		env.addWebIdentity(req, cookie)
	}
	return reqResp(t, env, req)
}

func avatarUser(t *testing.T, resp *http.Response) store.User {
	t.Helper()
	defer resp.Body.Close()
	var out struct {
		User store.User `json:"user"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("decode avatar response: %v", err)
	}
	return out.User
}

func TestAvatarUploadStoresSquareJPEGAndExposesVersion(t *testing.T) {
	env := setupWithUploads(t)
	resp := uploadAvatar(t, env, "", "selfie.png", "image/png", pngSquare(t, 600, 400, color.RGBA{R: 200, A: 255}))
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("upload status %d: %s", resp.StatusCode, body)
	}
	user := avatarUser(t, resp)
	if user.AvatarHash == "" {
		t.Fatal("upload did not return an avatar version")
	}

	// The version travels with the account payload so clients know to refetch.
	me, err := env.do("GET", "/api/me", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := avatarUser(t, me); got.AvatarHash != user.AvatarHash {
		t.Fatalf("/api/me avatar_hash=%q want %q", got.AvatarHash, user.AvatarHash)
	}

	got := avatarGet(t, env, "")
	defer got.Body.Close()
	if got.StatusCode != http.StatusOK {
		t.Fatalf("get status %d", got.StatusCode)
	}
	if ct := got.Header.Get("Content-Type"); ct != "image/jpeg" {
		t.Fatalf("content-type=%q want image/jpeg", ct)
	}
	if etag := got.Header.Get("ETag"); etag != `"`+user.AvatarHash+`"` {
		t.Fatalf("etag=%q want the avatar version", etag)
	}
	if cc := got.Header.Get("Cache-Control"); !strings.Contains(cc, "private") {
		t.Fatalf("cache-control=%q must stay private", cc)
	}
	img, format, err := image.Decode(got.Body)
	if err != nil {
		t.Fatalf("stored avatar does not decode: %v", err)
	}
	if format != "jpeg" {
		t.Fatalf("stored format=%q want jpeg", format)
	}
	if b := img.Bounds(); b.Dx() != 256 || b.Dy() != 256 {
		t.Fatalf("stored size=%dx%d want 256x256", b.Dx(), b.Dy())
	}

	// A second GET with the current version must not resend the picture.
	req, _ := http.NewRequest("GET", env.server.URL+"/api/me/avatar", nil)
	req.AddCookie(&http.Cookie{Name: "donelog_session", Value: env.cookie})
	env.addWebIdentity(req, env.cookie)
	req.Header.Set("If-None-Match", `"`+user.AvatarHash+`"`)
	cached := reqResp(t, env, req)
	cached.Body.Close()
	if cached.StatusCode != http.StatusNotModified {
		t.Fatalf("conditional GET status %d want 304", cached.StatusCode)
	}
}

func TestAvatarUploadRejectsNonImageBytes(t *testing.T) {
	env := setupWithUploads(t)
	resp := uploadAvatar(t, env, "", "fake.png", "image/png", []byte("this is not a picture, just text"))
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("status %d want 400", resp.StatusCode)
	}
	if got := avatarGet(t, env, ""); got.StatusCode != http.StatusNotFound {
		got.Body.Close()
		t.Fatalf("rejected upload left an avatar: GET status %d", got.StatusCode)
	} else {
		got.Body.Close()
	}
}

func TestAvatarUploadRejectsOversize(t *testing.T) {
	env := setupWithUploads(t)
	// A real PNG padded past the ceiling: the size check must run before the
	// decoder ever sees it.
	big := append(pngSquare(t, 64, 64, color.RGBA{G: 200, A: 255}), make([]byte, store.MaxAvatarBytes)...)
	resp := uploadAvatar(t, env, "", "huge.png", "image/png", big)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("status %d want 413", resp.StatusCode)
	}
}

func TestAvatarReplacementChangesVersionAndKeepsOneFile(t *testing.T) {
	env := setupWithUploads(t)
	first := avatarUser(t, uploadAvatar(t, env, "", "a.png", "image/png", pngSquare(t, 300, 300, color.RGBA{R: 220, A: 255})))

	second := avatarUser(t, uploadAvatar(t, env, "", "b.png", "image/png", pngSquare(t, 300, 300, color.RGBA{B: 220, A: 255})))
	if second.AvatarHash == "" || second.AvatarHash == first.AvatarHash {
		t.Fatalf("replacement version=%q want a new version (was %q)", second.AvatarHash, first.AvatarHash)
	}

	entries, err := os.ReadDir(filepath.Join(filepath.Dir(env.store.UploadsDir), "avatars"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("stored avatar files=%d want 1", len(entries))
	}

	got := avatarGet(t, env, "")
	defer got.Body.Close()
	img, _, err := image.Decode(got.Body)
	if err != nil {
		t.Fatal(err)
	}
	// The new picture is blue-dominant; the first was red-dominant.
	r, _, b, _ := img.At(128, 128).RGBA()
	if b <= r {
		t.Fatalf("served avatar is still the first upload (r=%d b=%d)", r, b)
	}
}

func TestAvatarRemovalClearsVersionAndFile(t *testing.T) {
	env := setupWithUploads(t)
	first := avatarUser(t, uploadAvatar(t, env, "", "a.png", "image/png", pngSquare(t, 120, 120, color.RGBA{R: 200, A: 255})))
	if first.AvatarHash == "" {
		t.Fatal("upload produced no version")
	}
	resp := avatarDelete(t, env, "")
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		t.Fatalf("delete status %d", resp.StatusCode)
	}
	if got := avatarUser(t, resp); got.AvatarHash != "" {
		t.Fatalf("avatar_hash=%q want empty after removal", got.AvatarHash)
	}
	got := avatarGet(t, env, "")
	defer got.Body.Close()
	if got.StatusCode != http.StatusNotFound {
		t.Fatalf("GET after removal status %d want 404", got.StatusCode)
	}
	entries, err := os.ReadDir(filepath.Join(filepath.Dir(env.store.UploadsDir), "avatars"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("stored avatar files=%d want 0", len(entries))
	}
}

func TestAvatarIsPerAccount(t *testing.T) {
	env := setupWithUploads(t)
	other := signupCookie(t, env, "other@example.com", "otheruser")

	// The second account has no picture and cannot see the first one.
	probe := avatarGet(t, env, other)
	probe.Body.Close()
	if probe.StatusCode != http.StatusNotFound {
		t.Fatalf("a fresh account sees an avatar: status %d", probe.StatusCode)
	}

	firstUser := avatarUser(t, uploadAvatar(t, env, "", "a.png", "image/png", pngSquare(t, 120, 120, color.RGBA{R: 220, A: 255})))
	secondUser := avatarUser(t, uploadAvatar(t, env, other, "b.png", "image/png", pngSquare(t, 120, 120, color.RGBA{B: 220, A: 255})))
	if firstUser.AvatarHash == "" || secondUser.AvatarHash == "" || firstUser.AvatarHash == secondUser.AvatarHash {
		t.Fatalf("avatars are not separate: first=%q second=%q", firstUser.AvatarHash, secondUser.AvatarHash)
	}

	// Each account fetches its own picture, and removing one leaves the other.
	for cookie, wantBlue := range map[string]bool{"": false, other: true} {
		resp := avatarGet(t, env, cookie)
		img, _, err := image.Decode(resp.Body)
		resp.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		r, _, b, _ := img.At(128, 128).RGBA()
		if (b > r) != wantBlue {
			t.Fatalf("wrong picture served for one account (r=%d b=%d wantBlue=%v)", r, b, wantBlue)
		}
	}

	del := avatarDelete(t, env, "")
	del.Body.Close()
	if del.StatusCode != http.StatusOK {
		t.Fatalf("delete status %d", del.StatusCode)
	}
	still := avatarGet(t, env, other)
	still.Body.Close()
	if still.StatusCode != http.StatusOK {
		t.Fatalf("removing one account's avatar broke another's: status %d", still.StatusCode)
	}
}

func TestAvatarRequiresAuth(t *testing.T) {
	env := setupWithUploads(t)
	if got := avatarGet(t, env, anonymous); got.StatusCode != http.StatusUnauthorized {
		got.Body.Close()
		t.Fatalf("GET without a session status %d want 401", got.StatusCode)
	} else {
		got.Body.Close()
	}
	req, _ := http.NewRequest("POST", env.server.URL+"/api/me/avatar", strings.NewReader(""))
	resp := reqResp(t, env, req)
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("POST without a session status %d want 401", resp.StatusCode)
	}
}

