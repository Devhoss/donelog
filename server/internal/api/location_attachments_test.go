package api

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"donelog/internal/db"
	"donelog/internal/store"
)

func setupWithUploads(t *testing.T) *testEnv {
	t.Helper()
	env := setup(t)
	env.store.UploadsDir = filepath.Join(t.TempDir(), "uploads")
	return env
}

func signupCookie(t *testing.T, env *testEnv, email, username string) string {
	t.Helper()
	resp, err := env.do("POST", "/api/signup", map[string]string{"email": email, "username": username, "password": "test-password"}, "x")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 201 {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("second signup status %d: %s", resp.StatusCode, body)
	}
	for _, c := range resp.Cookies() {
		if c.Name == "donelog_session" {
			return c.Value
		}
	}
	t.Fatal("no second session cookie")
	return ""
}

func uploadFile(t *testing.T, env *testEnv, cookie, filename, contentType string, data []byte, taskID int64) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	if taskID != 0 {
		_ = mw.WriteField("task_id", strconv.FormatInt(taskID, 10))
	}
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", "form-data; name=\"file\"; filename=\""+filename+"\"")
	h.Set("Content-Type", contentType)
	fw, err := mw.CreatePart(h)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fw.Write(data); err != nil {
		t.Fatal(err)
	}
	_ = mw.Close()
	req, err := http.NewRequest("POST", env.server.URL+"/api/attachments", &buf)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	ck := cookie
	if ck == "" {
		ck = env.cookie
	}
	if ck != "" {
		req.AddCookie(&http.Cookie{Name: "donelog_session", Value: ck})
		env.addWebIdentity(req, ck)
	}
	return reqResp(t, env, req)
}

func itoa(v int64) string { return strconv.FormatInt(v, 10) }

func reqResp(t *testing.T, env *testEnv, req *http.Request) *http.Response {
	t.Helper()
	resp, err := env.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

type attachmentResp struct {
	Attachment store.Attachment `json:"attachment"`
	Error      string           `json:"error"`
}

func decodeAttachment(t *testing.T, resp *http.Response) attachmentResp {
	t.Helper()
	defer resp.Body.Close()
	var ar attachmentResp
	if err := json.NewDecoder(resp.Body).Decode(&ar); err != nil {
		t.Fatalf("decode attachment: %v", err)
	}
	return ar
}

func TestLocationAutoURL(t *testing.T) {
	env := setupWithUploads(t)
	tr := env.create("Visit Tower", map[string]any{"location": "Cairo Tower"})
	if tr.Task.Location == nil || *tr.Task.Location != "Cairo Tower" {
		t.Fatalf("location not stored: %+v", tr.Task)
	}
	if tr.Task.LocationURL == nil || !strings.Contains(*tr.Task.LocationURL, "google.com/maps/search") || !strings.Contains(*tr.Task.LocationURL, "Cairo+Tower") {
		t.Fatalf("location_url not auto-filled: %v", tr.Task.LocationURL)
	}
	custom := "https://example.com/custom"
	resp, err := env.do("PATCH", "/api/tasks/"+itoa(tr.Task.ID), map[string]any{"location_url": custom}, "")
	if err != nil {
		t.Fatal(err)
	}
	upd := decodeTask(t, resp)
	if upd.Task.LocationURL == nil || *upd.Task.LocationURL != custom {
		t.Fatalf("custom location_url not preserved: %v", upd.Task.LocationURL)
	}
	resp2, err := env.do("PATCH", "/api/tasks/"+itoa(tr.Task.ID), map[string]any{"location": "New Place"}, "")
	if err != nil {
		t.Fatal(err)
	}
	upd2 := decodeTask(t, resp2)
	if upd2.Task.Location == nil || *upd2.Task.Location != "New Place" {
		t.Fatalf("patched location missing: %+v", upd2.Task)
	}
	if upd2.Task.LocationURL == nil || !strings.Contains(*upd2.Task.LocationURL, "New+Place") {
		t.Fatalf("patched location_url not auto-filled: %v", upd2.Task.LocationURL)
	}
}

func TestAttachmentRoundTripListAndAttachAfter(t *testing.T) {
	env := setupWithUploads(t)
	tr := env.create("With photo", map[string]any{})
	data := []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 'x', 'y', 'z'}
	resp := uploadFile(t, env, "", "../evil photo!.png", "image/png", data, tr.Task.ID)
	if resp.StatusCode != 201 {
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		t.Fatalf("upload status %d: %s", resp.StatusCode, body)
	}
	ar := decodeAttachment(t, resp)
	if ar.Attachment.ID == 0 || ar.Attachment.Filename != "evil_photo_.png" {
		t.Fatalf("bad attachment meta: %+v", ar.Attachment)
	}
	if ar.Attachment.DownloadURL == "" || !strings.Contains(ar.Attachment.DownloadURL, "/download") {
		t.Fatalf("missing download_url: %+v", ar.Attachment)
	}
	dl, err := env.do("GET", ar.Attachment.DownloadURL, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer dl.Body.Close()
	if dl.StatusCode != 200 {
		t.Fatalf("download status %d", dl.StatusCode)
	}
	got, _ := io.ReadAll(dl.Body)
	if !bytes.Equal(got, data) {
		t.Fatalf("download bytes mismatch: %q vs %q", got, data)
	}
	if cd := dl.Header.Get("Content-Disposition"); !strings.HasPrefix(cd, "inline") {
		t.Fatalf("content disposition %q want inline", cd)
	}
	listResp, err := env.do("GET", "/api/tasks/"+itoa(tr.Task.ID)+"/attachments", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer listResp.Body.Close()
	var list struct {
		Attachments []store.Attachment `json:"attachments"`
	}
	if err := json.NewDecoder(listResp.Body).Decode(&list); err != nil {
		t.Fatal(err)
	}
	if len(list.Attachments) != 1 || list.Attachments[0].ID != ar.Attachment.ID {
		t.Fatalf("list mismatch: %+v", list.Attachments)
	}
	orphan := uploadFile(t, env, "", "note.txt", "text/plain", []byte("hello"), 0)
	if orphan.StatusCode != 201 {
		orphan.Body.Close()
		t.Fatalf("orphan upload status %d", orphan.StatusCode)
	}
	orphanAr := decodeAttachment(t, orphan)
	patchResp, err := env.do("PATCH", "/api/attachments/"+itoa(orphanAr.Attachment.ID), map[string]any{"task_id": tr.Task.ID}, "")
	if err != nil {
		t.Fatal(err)
	}
	patched := decodeAttachment(t, patchResp)
	if patched.Attachment.TaskID == nil || *patched.Attachment.TaskID != tr.Task.ID {
		t.Fatalf("attach-after-upload failed: %+v", patched.Attachment)
	}
}

func TestAttachmentWrongUser404(t *testing.T) {
	env := setupWithUploads(t)
	other := signupCookie(t, env, "other@example.com", "otheruser")
	tr := env.create("Mine", map[string]any{})
	resp := uploadFile(t, env, "", "a.png", "image/png", []byte("pngdata"), tr.Task.ID)
	if resp.StatusCode != 201 {
		resp.Body.Close()
		t.Fatalf("upload status %d", resp.StatusCode)
	}
	ar := decodeAttachment(t, resp)
	dl, err := env.do("GET", ar.Attachment.DownloadURL, nil, other)
	if err != nil {
		t.Fatal(err)
	}
	dl.Body.Close()
	if dl.StatusCode != 404 {
		t.Fatalf("wrong user download status %d want 404", dl.StatusCode)
	}
	listResp, err := env.do("GET", "/api/tasks/"+itoa(tr.Task.ID)+"/attachments", nil, other)
	if err != nil {
		t.Fatal(err)
	}
	listResp.Body.Close()
	if listResp.StatusCode != 404 {
		t.Fatalf("wrong user list status %d want 404", listResp.StatusCode)
	}
}

func TestAttachmentOversize413(t *testing.T) {
	env := setupWithUploads(t)
	big := make([]byte, store.MaxUploadBytes+1)
	for i := range big {
		big[i] = 'a'
	}
	resp := uploadFile(t, env, "", "big.txt", "text/plain", big, 0)
	resp.Body.Close()
	if resp.StatusCode != 413 {
		t.Fatalf("oversize status %d want 413", resp.StatusCode)
	}
}

func TestAttachmentBadMime400(t *testing.T) {
	env := setupWithUploads(t)
	resp := uploadFile(t, env, "", "evil.exe", "application/octet-stream", []byte{0x4d, 0x5a, 0x00, 0x01}, 0)
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatalf("bad mime status %d want 400", resp.StatusCode)
	}
}

func TestReminderAndDigestFormattedWithLocation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "fmt.db")
	sdb, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb}
	uid := pairUser(t, st, "fmt@example.com", "fmtuser", "tok", "chat-fmt")
	loc := "Cairo Tower"
	notes := "Bring <ticket> & id\nsecond line"
	today := time.Now().In(time.UTC).Format("2006-01-02")
	tr, _, err := st.CreateTask(store.CreateInput{UserID: uid, Title: "Visit <Tower>", Notes: notes, Priority: "flag", DueAt: &today, Location: &loc})
	if err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-1 * time.Hour).UTC().Format(time.RFC3339)
	en := true
	if _, err := st.UpdateTask(tr.ID, store.UpdateInput{UserID: uid, RemindAt: &past, ReminderEnabled: &en}); err != nil {
		t.Fatal(err)
	}
	oldSleep := store.Sleep
	store.Sleep = func(d time.Duration) {}
	defer func() { store.Sleep = oldSleep }()
	fake := &chatTextSender{}
	if _, err := st.RunDueReminders(fake, time.Now()); err != nil {
		t.Fatal(err)
	}
	texts := fake.texts["chat-fmt"]
	if len(texts) != 1 {
		t.Fatalf("reminder texts: %+v", fake.texts)
	}
	txt := texts[0]
	for _, want := range []string{"<b>Visit &lt;Tower&gt;</b>", "⚑", "📍", "google.com/maps/search", "Cairo+Tower", "Bring &lt;ticket&gt;"} {
		if !strings.Contains(txt, want) {
			t.Fatalf("reminder missing %q in %q", want, txt)
		}
	}
	if strings.Contains(txt, "second line") {
		t.Fatalf("reminder should contain only first notes line: %q", txt)
	}
	if _, err := st.RunDigest(fake, time.Now()); err != nil {
		t.Fatal(err)
	}
	texts = fake.texts["chat-fmt"]
	if len(texts) != 2 {
		t.Fatalf("digest texts: %+v", fake.texts)
	}
	digest := texts[1]
	for _, want := range []string{"<b>DoneLog ·", "Due today (1)", "Overdue (0)", "Flagged (1)", "<b>Visit &lt;Tower&gt;</b>", "📍", "google.com/maps/search"} {
		if !strings.Contains(digest, want) {
			t.Fatalf("digest missing %q in %q", want, digest)
		}
	}
}

func TestTelegramSendMessageParseModeHTML(t *testing.T) {
	var got map[string]string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&got)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":1}}`))
	}))
	defer srv.Close()
	client := &store.TelegramClient{HTTP: http.DefaultClient, BaseURL: srv.URL}
	if err := client.SendMessage("tok", "123", "<b>hi</b>"); err != nil {
		t.Fatal(err)
	}
	if got["parse_mode"] != "HTML" {
		t.Fatalf("parse_mode=%q want HTML in %+v", got["parse_mode"], got)
	}
}
