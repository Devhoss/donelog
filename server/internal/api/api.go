package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"donelog/internal/store"

	"golang.org/x/crypto/argon2"
)

var PingInterval = 20 * time.Second
var resetRandomRead = rand.Read
var resetTelegramEnqueue = (*API).sendUserTelegram

type API struct {
	Store                *store.Store
	mu                   sync.Mutex
	subs                 map[chan int64]struct{}
	TG                   *store.TelegramClient
	trustedProxies       []*net.IPNet
	resetRequests        *rateLimiter
	resetConfirmIP       *rateLimiter
	resetConfirmUser     *rateLimiter
	resetConfirmCode     *rateLimiter
	telegramDeliveryMu   sync.Mutex
	telegramDeliveryTail map[int64]chan struct{}
	resetIssueMu         sync.Mutex
	resetIssueTail       map[int64]chan struct{}
}

func New(st *store.Store) (*API, error) {
	trustedProxies, err := trustedProxiesFromEnv()
	if err != nil {
		return nil, fmt.Errorf("DONELOG_TRUSTED_PROXIES: %w", err)
	}
	a := &API{
		Store:            st,
		subs:             make(map[chan int64]struct{}),
		TG:               store.NewTelegramClient(),
		trustedProxies:   trustedProxies,
		resetRequests:    newRateLimiter(resetRequestLimit, resetRateWindow, time.Now),
		resetConfirmIP:   newRateLimiter(resetConfirmIPLimit, resetRateWindow, time.Now),
		resetConfirmUser: newRateLimiter(resetConfirmUserLimit, resetRateWindow, time.Now),
		resetConfirmCode: newRateLimiter(resetConfirmCodeLimit, resetRateWindow, time.Now),
	}
	st.OnWrite = a.broadcast
	return a, nil
}

// HashPassword creates the Argon2id hash shared by HTTP and CLI account recovery.
func HashPassword(pw string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hash := argon2.IDKey([]byte(pw), salt, 1, 64*1024, 4, 32)
	return hex.EncodeToString(salt) + ":" + hex.EncodeToString(hash), nil
}

// VerifyPassword checks a password against an Argon2id hash in constant time.
func VerifyPassword(pw, stored string) bool {
	parts := strings.SplitN(stored, ":", 2)
	if len(parts) != 2 {
		return false
	}
	salt, err := hex.DecodeString(parts[0])
	if err != nil {
		return false
	}
	want, err := hex.DecodeString(parts[1])
	if err != nil {
		return false
	}
	hash := argon2.IDKey([]byte(pw), salt, 1, 64*1024, 4, 32)
	return subtle.ConstantTimeCompare(hash, want) == 1
}

var (
	emailRe    = regexp.MustCompile(`^[^@\s]+@[^@\s]+\.[^@\s]+$`)
	usernameRe = regexp.MustCompile(`^[a-zA-Z0-9_]{3,24}$`)
)

// Unknown users still pay the Argon2 cost so login timing does not reveal account existence.
const dummyPasswordHash = "00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000"

type userCtxKey struct{}

func userFromRequest(r *http.Request) (store.User, bool) {
	u, ok := r.Context().Value(userCtxKey{}).(store.User)
	return u, ok
}

func hashToken(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

func (a *API) sendUserTelegram(userID int64, operation, text string) {
	a.telegramDeliveryMu.Lock()
	if a.telegramDeliveryTail == nil {
		a.telegramDeliveryTail = make(map[int64]chan struct{})
	}
	previous := a.telegramDeliveryTail[userID]
	done := make(chan struct{})
	a.telegramDeliveryTail[userID] = done
	a.telegramDeliveryMu.Unlock()

	go func() {
		if previous != nil {
			<-previous
		}
		defer func() {
			a.telegramDeliveryMu.Lock()
			if a.telegramDeliveryTail[userID] == done {
				delete(a.telegramDeliveryTail, userID)
			}
			a.telegramDeliveryMu.Unlock()
			close(done)
		}()
		settings, err := a.Store.GetSettings(userID)
		if err != nil {
			log.Printf("DoneLog Telegram %s failed for user %d: settings unavailable", operation, userID)
			return
		}
		if !settings.TgConnected || settings.TgToken == nil || settings.TgChat == "" {
			return
		}
		if err := a.TG.SendMessage(*settings.TgToken, settings.TgChat, text); err != nil {
			status := 0
			var telegramErr *store.TelegramError
			if errors.As(err, &telegramErr) {
				status = telegramErr.StatusCode
			}
			log.Printf("DoneLog Telegram %s failed for user %d (status=%d)", operation, userID, status)
		}
	}()
}

func (a *API) broadcast(seq int64) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for ch := range a.subs {
		select {
		case ch <- seq:
		default:
		}
	}
}

const (
	webSessionTTL    = 30 * 24 * time.Hour
	nativeSessionTTL = 180 * 24 * time.Hour
)

func (a *API) Handler() http.Handler {
	return a.withCORS(a.routes())
}

// corsOriginSet is the allowlist of native app origins and explicitly configured
// separate web origins. No wildcard is accepted; credentials are allowed only
// for an exact match.
func corsOriginSet() map[string]struct{} {
	raw := strings.TrimSpace(os.Getenv("DONELOG_CORS_ORIGINS"))
	if raw == "" {
		raw = "https://localhost,capacitor://localhost,http://localhost"
	}
	set := make(map[string]struct{})
	for _, origin := range strings.Split(raw, ",") {
		if o := strings.TrimSpace(origin); o != "" {
			set[o] = struct{}{}
		}
	}
	return set
}

func (a *API) withCORS(next http.Handler) http.Handler {
	allowed := corsOriginSet()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			w.Header().Add("Vary", "Origin")
			if _, ok := allowed[origin]; ok {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Access-Control-Allow-Credentials", "true")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Donelog-Account-ID")
				w.Header().Set("Access-Control-Max-Age", "600")
				if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
					w.WriteHeader(http.StatusNoContent)
					return
				}
			} else if r.Method == http.MethodOptions {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin not allowed"})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (a *API) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/healthz", a.healthz)
	mux.HandleFunc("POST /api/signup", a.signup)
	mux.HandleFunc("GET /api/auth-state", a.authState)
	mux.HandleFunc("POST /api/reset/request", a.resetRequest)
	mux.HandleFunc("POST /api/reset/confirm", a.resetConfirm)
	mux.HandleFunc("POST /api/login", a.login)
	mux.HandleFunc("POST /api/logout", a.logout)
	mux.HandleFunc("GET /api/me", a.requireAuth(a.me))
	mux.HandleFunc("PUT /api/me/timezone", a.requireAuth(a.updateTimezone))
	mux.HandleFunc("POST /api/me/avatar", a.requireAuth(a.uploadAvatar))
	mux.HandleFunc("GET /api/me/avatar", a.requireAuth(a.getAvatar))
	mux.HandleFunc("DELETE /api/me/avatar", a.requireAuth(a.removeAvatar))
	mux.HandleFunc("GET /api/tasks", a.requireAuth(a.listTasks))
	mux.HandleFunc("POST /api/tasks", a.requireAuth(a.createTask))
	mux.HandleFunc("GET /api/calendar", a.requireAuth(a.calendar))
	mux.HandleFunc("POST /api/reminders/ack", a.requireAuth(a.ackReminder))
	mux.HandleFunc("GET /api/tasks/{id}", a.requireAuth(a.getTask))
	mux.HandleFunc("PATCH /api/tasks/{id}", a.requireAuth(a.updateTask))
	mux.HandleFunc("POST /api/attachments", a.requireAuth(a.uploadAttachment))
	mux.HandleFunc("GET /api/attachments/{id}/download", a.requireAuth(a.downloadAttachment))
	mux.HandleFunc("PATCH /api/attachments/{id}", a.requireAuth(a.patchAttachment))
	mux.HandleFunc("GET /api/tasks/{id}/attachments", a.requireAuth(a.listTaskAttachments))
	mux.HandleFunc("POST /api/tasks/{id}/complete", a.requireAuth(a.transition("complete")))
	mux.HandleFunc("POST /api/tasks/{id}/abandon", a.requireAuth(a.transition("abandon")))
	mux.HandleFunc("POST /api/tasks/{id}/defer", a.requireAuth(a.transition("defer")))
	mux.HandleFunc("POST /api/tasks/{id}/reopen", a.requireAuth(a.transition("reopen")))
	mux.HandleFunc("POST /api/tasks/{id}/skip", a.requireAuth(a.transition("skip")))
	mux.HandleFunc("POST /api/tasks/{id}/stop-series", a.requireAuth(a.stopSeries))
	mux.HandleFunc("POST /api/tasks/{id}/resume-series", a.requireAuth(a.resumeSeries))
	mux.HandleFunc("GET /api/categories", a.requireAuth(a.listCategories))
	mux.HandleFunc("POST /api/categories", a.requireAuth(a.createCategory))
	mux.HandleFunc("PATCH /api/categories/{id}", a.requireAuth(a.updateCategory))
	mux.HandleFunc("POST /api/categories/{id}/archive", a.requireAuth(a.archiveCategory))
	mux.HandleFunc("POST /api/categories/{id}/restore", a.requireAuth(a.restoreCategory))
	mux.HandleFunc("GET /api/settings", a.requireAuth(a.getSettings))
	mux.HandleFunc("PUT /api/settings", a.requireAuth(a.putSettings))
	mux.HandleFunc("POST /api/settings/telegram/connect", a.requireAuth(a.telegramConnect))
	mux.HandleFunc("POST /api/settings/telegram/disconnect", a.requireAuth(a.telegramDisconnect))
	mux.HandleFunc("GET /api/review", a.requireAuth(a.review))
	mux.HandleFunc("GET /api/review/days", a.requireAuth(a.reviewDays))
	mux.HandleFunc("GET /api/export.json", a.requireAuth(a.exportJSON))
	mux.HandleFunc("GET /api/export/markdown", a.requireAuth(a.exportMarkdown))
	mux.HandleFunc("GET /api/changes", a.requireAuth(a.changes))
	mux.HandleFunc("GET /changes", a.requireAuth(a.changes))
	mux.HandleFunc("GET /api/events", a.requireAuth(a.events))
	mux.HandleFunc("GET /events", a.requireAuth(a.events))
	mux.Handle("/", a.webHandler())
	return mux
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
	case errors.Is(err, store.ErrBadRequest):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	case errors.Is(err, store.ErrTooLarge):
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "file too large"})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
	}
}

func decodeBody(r *http.Request, v any) error {
	if r.Body == nil {
		return nil
	}
	defer r.Body.Close()
	return json.NewDecoder(r.Body).Decode(v)
}

func (a *API) healthz(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *API) issueSession(w http.ResponseWriter, user store.User, passwordHash string, status int) {
	a.issueSessionKind(w, user, passwordHash, status, store.SessionKindWeb, "")
}

// issueSessionKind creates the session row only while the verified password
// hash is still current, then returns the credential the client can use.
func (a *API) issueSessionKind(w http.ResponseWriter, user store.User, passwordHash string, status int, kind, deviceLabel string) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
		return
	}
	token := hex.EncodeToString(raw)
	ttl := webSessionTTL
	if kind == store.SessionKindNative {
		ttl = nativeSessionTTL
	}
	expires := time.Now().Add(ttl)
	created, err := a.Store.CreateSessionWithKindIfPasswordHashMatches(hashToken(token), user.ID, passwordHash, expires, kind, deviceLabel)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
		return
	}
	if !created {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid credentials"})
		return
	}
	body := map[string]any{"user": user}
	if kind == store.SessionKindNative {
		body["token"] = token
		body["expires_at"] = expires.UTC().Format(time.RFC3339)
	} else {
		http.SetCookie(w, &http.Cookie{Name: "donelog_session", Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Expires: expires})
	}
	writeJSON(w, status, body)
}

func (a *API) issuePasswordReset(userID int64, token string) error {
	a.resetIssueMu.Lock()
	if a.resetIssueTail == nil {
		a.resetIssueTail = make(map[int64]chan struct{})
	}
	previous := a.resetIssueTail[userID]
	done := make(chan struct{})
	a.resetIssueTail[userID] = done
	a.resetIssueMu.Unlock()

	if previous != nil {
		<-previous
	}
	defer func() {
		a.resetIssueMu.Lock()
		if a.resetIssueTail[userID] == done {
			delete(a.resetIssueTail, userID)
		}
		a.resetIssueMu.Unlock()
		close(done)
	}()
	if err := a.Store.RequestPasswordReset(userID, hashToken(token)); err != nil {
		return err
	}
	resetTelegramEnqueue(a, userID, "reset delivery", fmt.Sprintf("Your DoneLog password reset code is:\n\n<code>%s</code>\n\nIt expires in one hour. If you did not request this, ignore this message.", token))
	return nil
}

func (a *API) resetRequest(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Identifier string `json:"identifier"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	identifier := strings.TrimSpace(body.Identifier)
	if identifier == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "identifier required"})
		return
	}
	ip := a.clientIP(r)
	identifierKey := hashToken(strings.ToLower(identifier))
	if !a.resetRequests.Allow("ip:"+ip) || !a.resetRequests.Allow("identifier:"+identifierKey) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	user, _, err := a.Store.GetUserByIdentifier(identifier)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	raw := make([]byte, 32)
	if _, err := resetRandomRead(raw); err != nil {
		log.Printf("DoneLog password reset request failed for user %d: random source unavailable", user.ID)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	token := hex.EncodeToString(raw)
	if err := a.issuePasswordReset(user.ID, token); err != nil {
		log.Printf("DoneLog password reset request failed for user %d: reset storage unavailable", user.ID)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *API) resetConfirm(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	tokenHash := hashToken(strings.TrimSpace(body.Token))
	if !a.resetConfirmIP.Allow("ip:"+a.clientIP(r)) || !a.resetConfirmCode.Allow("code:"+tokenHash) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid or expired reset code"})
		return
	}
	userID, err := a.Store.PasswordResetUserID(tokenHash)
	if err != nil {
		if errors.Is(err, store.ErrBadRequest) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid or expired reset code"})
			return
		}
		writeErr(w, err)
		return
	}
	if !a.resetConfirmUser.Allow("user:" + strconv.FormatInt(userID, 10)) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid or expired reset code"})
		return
	}
	if len(body.Password) < 8 {
		if err := a.Store.RecordFailedPasswordReset(tokenHash); err != nil {
			if errors.Is(err, store.ErrBadRequest) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid or expired reset code"})
				return
			}
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "password too short"})
		return
	}
	hash, err := HashPassword(body.Password)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
		return
	}
	confirmedUserID, err := a.Store.ConfirmPasswordReset(tokenHash, hash)
	if err != nil {
		if errors.Is(err, store.ErrBadRequest) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid or expired reset code"})
			return
		}
		writeErr(w, err)
		return
	}
	a.sendUserTelegram(confirmedUserID, "reset notification", store.PasswordResetNotification)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *API) signup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email       string `json:"email"`
		Username    string `json:"username"`
		Password    string `json:"password"`
		Native      bool   `json:"native"`
		DeviceLabel string `json:"device_label"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	email := strings.TrimSpace(body.Email)
	username := strings.TrimSpace(body.Username)
	if !emailRe.MatchString(email) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid email"})
		return
	}
	if !usernameRe.MatchString(username) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid username"})
		return
	}
	if len(body.Password) < 8 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "password too short"})
		return
	}
	hash, err := HashPassword(body.Password)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
		return
	}
	user, err := a.Store.CreateUser(email, username, hash)
	if err != nil {
		writeErr(w, err)
		return
	}
	if body.Native {
		a.issueSessionKind(w, user, hash, http.StatusCreated, store.SessionKindNative, nativeLabel(body.DeviceLabel))
		return
	}
	a.issueSession(w, user, hash, http.StatusCreated)
}

func nativeLabel(label string) string {
	label = strings.TrimSpace(label)
	if label == "" {
		return "DoneLog mobile"
	}
	if len(label) > 64 {
		return label[:64]
	}
	return label
}

func (a *API) login(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Identifier  string `json:"identifier"`
		Password    string `json:"password"`
		Native      bool   `json:"native"`
		DeviceLabel string `json:"device_label"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	identifier := strings.TrimSpace(body.Identifier)
	if identifier == "" || body.Password == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid credentials"})
		return
	}
	user, hash, err := a.Store.GetUserByIdentifier(identifier)
	passwordOK := false
	if err == nil {
		passwordOK = VerifyPassword(body.Password, hash)
	} else {
		_ = VerifyPassword(body.Password, dummyPasswordHash)
	}
	if err != nil || !passwordOK {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid credentials"})
		return
	}
	if err := a.Store.AdoptSettings(user.ID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
		return
	}
	if body.Native {
		a.issueSessionKind(w, user, hash, http.StatusOK, store.SessionKindNative, nativeLabel(body.DeviceLabel))
		return
	}
	a.issueSession(w, user, hash, http.StatusOK)
}

func (a *API) authState(w http.ResponseWriter, r *http.Request) {
	token, native := requestToken(r)
	var user store.User
	ok := false
	if token != "" {
		user, ok = a.authenticate(token, native)
	}
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"authed": false, "user": nil})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"authed": true, "user": user})
}

func (a *API) me(w http.ResponseWriter, r *http.Request) {
	user, _ := userFromRequest(r)
	writeJSON(w, http.StatusOK, map[string]any{"user": user})
}

func (a *API) updateTimezone(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	var body struct {
		Timezone string `json:"timezone"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	updated, err := a.Store.UpdateUserTimezone(user.ID, strings.TrimSpace(body.Timezone))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}

func sessionToken(r *http.Request) string {
	c, err := r.Cookie("donelog_session")
	if err != nil {
		return ""
	}
	return c.Value
}

// bearerToken reads the native app's Authorization header. EventSource cannot
// send headers, which is why the native client streams /events with fetch.
func bearerToken(r *http.Request) string {
	header := r.Header.Get("Authorization")
	const prefix = "bearer "
	if len(header) <= len(prefix) || !strings.EqualFold(header[:len(prefix)], prefix) {
		return ""
	}
	return strings.TrimSpace(header[len(prefix):])
}

// requestToken returns the credential plus whether it arrived as a bearer
// token (native) or as the httpOnly cookie (web).
func requestToken(r *http.Request) (string, bool) {
	if t := bearerToken(r); t != "" {
		return t, true
	}
	return sessionToken(r), false
}

func (a *API) authenticate(token string, native bool) (store.User, bool) {
	if native {
		return a.Store.AuthenticateSession(hashToken(token), nativeSessionTTL)
	}
	return a.Store.SessionUser(hashToken(token))
}

func (a *API) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, native := requestToken(r)
		if token == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		user, ok := a.authenticate(token, native)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		if !native {
			accountID, err := strconv.ParseInt(r.Header.Get("X-Donelog-Account-ID"), 10, 64)
			if err != nil || accountID <= 0 || accountID != user.ID {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
				return
			}
		}
		ctx := context.WithValue(r.Context(), userCtxKey{}, user)
		next(w, r.WithContext(ctx))
	}
}

func (a *API) logout(w http.ResponseWriter, r *http.Request) {
	if token, _ := requestToken(r); token != "" {
		_ = a.Store.DeleteSession(hashToken(token))
	}
	http.SetCookie(w, &http.Cookie{Name: "donelog_session", Value: "", Path: "/", HttpOnly: true, MaxAge: -1})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

type createReq struct {
	ClientOpID         string  `json:"client_op_id"`
	Title              string  `json:"title"`
	CategoryID         *int64  `json:"category_id"`
	Notes              string  `json:"notes"`
	Priority           string  `json:"priority"`
	DueAt              *string `json:"due_at"`
	DueTime            *string `json:"due_time"`
	Recurrence         string  `json:"recurrence"`
	RecurrenceAnchor   *string `json:"recurrence_anchor"`
	RecurrenceEndDate  *string `json:"recurrence_end_date"`
	RemindAt           *string `json:"remind_at"`
	ReminderEnabled    *bool   `json:"reminder_enabled"`
	ReminderOffsetDays *int    `json:"reminder_offset_days"`
	Location           *string `json:"location"`
	LocationURL        *string `json:"location_url"`
}

func (a *API) createTask(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	var body createReq
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	t, deduped, err := a.Store.CreateTask(store.CreateInput{
		UserID:     user.ID,
		ClientOpID: body.ClientOpID, Title: body.Title, CategoryID: body.CategoryID, Notes: body.Notes,
		Priority: body.Priority, DueAt: body.DueAt, DueTime: body.DueTime, Recurrence: body.Recurrence,
		RecurrenceAnchor: body.RecurrenceAnchor, RecurrenceEndDate: body.RecurrenceEndDate,
		RemindAt: body.RemindAt, ReminderEnabled: body.ReminderEnabled, ReminderOffsetDays: body.ReminderOffsetDays,
		Location: body.Location, LocationURL: body.LocationURL,
	})
	if err != nil {
		if deduped && errors.Is(err, store.ErrConflict) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
			return
		}
		writeErr(w, err)
		return
	}
	if deduped {
		writeJSON(w, http.StatusOK, map[string]any{"task": t, "deduped": true})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"task": t})
}

func (a *API) listTasks(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	view := r.URL.Query().Get("view")
	if view == "" {
		view = "all"
	}
	tasks, err := a.Store.ListTasks(user.ID, view)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tasks": tasks})
}

func (a *API) calendar(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	q := r.URL.Query()
	res, err := a.Store.Calendar(user.ID, q.Get("from"), q.Get("to"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func parseID(r *http.Request) (int64, error) {
	return strconv.ParseInt(r.PathValue("id"), 10, 64)
}

func (a *API) getTask(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	id, err := parseID(r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	t, err := a.Store.GetTask(user.ID, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": t})
}

type optionalJSONString struct {
	Set   bool
	Value *string
}

func (o *optionalJSONString) UnmarshalJSON(data []byte) error {
	o.Set = true
	if string(data) == "null" {
		o.Value = nil
		return nil
	}
	var v string
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	o.Value = &v
	return nil
}

type updateReq struct {
	Title              *string            `json:"title"`
	CategoryID         *int64             `json:"category_id"`
	Notes              *string            `json:"notes"`
	Priority           *string            `json:"priority"`
	DueAt              *string            `json:"due_at"`
	DueTime            *string            `json:"due_time"`
	Recurrence         *string            `json:"recurrence"`
	RecurrenceAnchor   *string            `json:"recurrence_anchor"`
	RecurrenceEndDate  optionalJSONString `json:"recurrence_end_date"`
	DeferredUntil      *string            `json:"deferred_until"`
	RemindAt           *string            `json:"remind_at"`
	ReminderEnabled    *bool              `json:"reminder_enabled"`
	ReminderOffsetDays *int               `json:"reminder_offset_days"`
	Location           *string            `json:"location"`
	LocationURL        *string            `json:"location_url"`
}

func (a *API) updateTask(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	id, err := parseID(r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	var body updateReq
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	var recurrenceEndDate *string
	if body.RecurrenceEndDate.Set {
		v := ""
		if body.RecurrenceEndDate.Value != nil {
			v = *body.RecurrenceEndDate.Value
		}
		recurrenceEndDate = &v
	}
	t, err := a.Store.UpdateTask(id, store.UpdateInput{
		UserID: user.ID,
		Title:  body.Title, CategoryID: body.CategoryID, Notes: body.Notes, Priority: body.Priority,
		DueAt: body.DueAt, DueTime: body.DueTime, Recurrence: body.Recurrence, RecurrenceAnchor: body.RecurrenceAnchor,
		RecurrenceEndDate: recurrenceEndDate, DeferredUntil: body.DeferredUntil,
		RemindAt: body.RemindAt, ReminderEnabled: body.ReminderEnabled, ReminderOffsetDays: body.ReminderOffsetDays,
		Location: body.Location, LocationURL: body.LocationURL,
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": t})
}

type reminderAckReq struct {
	TaskID     int64  `json:"task_id"`
	RemindAt   string `json:"remind_at"`
	ClientOpID string `json:"client_op_id"`
}

func (a *API) ackReminder(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	var body reminderAckReq
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if _, err := a.Store.AckReminder(user.ID, body.TaskID, body.RemindAt, body.ClientOpID); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *API) transition(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, ok := userFromRequest(r)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		id, err := parseID(r)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
			return
		}
		var body struct {
			Reason        string `json:"reason"`
			DeferredUntil string `json:"deferred_until"`
			ClientOpID    string `json:"client_op_id"`
		}
		_ = decodeBody(r, &body)
		t, err := a.Store.Transition(id, store.TransitionInput{UserID: user.ID, Action: action, Reason: body.Reason, DeferredUntil: body.DeferredUntil, ClientOpID: body.ClientOpID})
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"task": t})
	}
}

func (a *API) listCategories(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	cats, err := a.Store.ListCategories(user.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"categories": cats})
}

func (a *API) changes(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	sinceStr := r.URL.Query().Get("since")
	var since int64
	if sinceStr != "" {
		v, err := strconv.ParseInt(sinceStr, 10, 64)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid since"})
			return
		}
		since = v
	}
	res, err := a.Store.Changes(user.ID, since)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *API) events(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "streaming unsupported"})
		return
	}
	ch := make(chan int64, 16)
	a.mu.Lock()
	a.subs[ch] = struct{}{}
	a.mu.Unlock()
	defer func() {
		a.mu.Lock()
		delete(a.subs, ch)
		a.mu.Unlock()
	}()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()
	ticker := time.NewTicker(PingInterval)
	defer ticker.Stop()
	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		case seq := <-ch:
			payload, _ := json.Marshal(map[string]any{"type": "tasks_changed", "seq": seq})
			fmt.Fprintf(w, "event: tasks_changed\ndata: %s\n\n", payload)
			flusher.Flush()
		}
	}
}
