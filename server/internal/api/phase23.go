package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"time"

	"donelog/internal/store"
)

func (a *API) stopSeries(w http.ResponseWriter, r *http.Request) {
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
	_, _ = io.Copy(io.Discard, r.Body)
	t, err := a.Store.StopSeries(user.ID, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": t})
}

func (a *API) resumeSeries(w http.ResponseWriter, r *http.Request) {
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
	_, _ = io.Copy(io.Discard, r.Body)
	t, err := a.Store.ResumeSeries(user.ID, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": t})
}

func (a *API) createCategory(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	var body struct {
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	c, err := a.Store.CreateCategory(user.ID, body.Name, body.Color)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"category": c})
}

func (a *API) updateCategory(w http.ResponseWriter, r *http.Request) {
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
		Name  *string `json:"name"`
		Color *string `json:"color"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	c, err := a.Store.UpdateCategory(user.ID, id, body.Name, body.Color)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"category": c})
}

func (a *API) archiveCategory(w http.ResponseWriter, r *http.Request) {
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
	_, _ = io.Copy(io.Discard, r.Body)
	c, err := a.Store.ArchiveCategory(user.ID, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"category": c})
}

func (a *API) restoreCategory(w http.ResponseWriter, r *http.Request) {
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
	_, _ = io.Copy(io.Discard, r.Body)
	c, err := a.Store.RestoreCategory(user.ID, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"category": c})
}

func (a *API) getSettings(w http.ResponseWriter, r *http.Request) {
	user, _ := userFromRequest(r)
	st, err := a.Store.GetSettings(user.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": st.Public()})
}

func (a *API) putSettings(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(r.Body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	var patch store.SettingsPatch
	boolField := func(key string, dst **bool) {
		if v, ok := raw[key]; ok {
			var b bool
			if err := json.Unmarshal(v, &b); err == nil {
				*dst = &b
			}
		}
	}
	if v, ok := raw["theme"]; ok && string(v) != "null" {
		var s string
		if err := json.Unmarshal(v, &s); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid theme"})
			return
		}
		patch.Theme = &s
	}
	if v, ok := raw["accent"]; ok && string(v) != "null" {
		var s string
		if err := json.Unmarshal(v, &s); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid accent"})
			return
		}
		patch.Accent = &s
	}
	if _, ok := raw["digest_on"]; ok {
		boolField("digest_on", &patch.DigestOn)
	}
	if v, ok := raw["digest_time"]; ok && string(v) != "null" {
		var s string
		if err := json.Unmarshal(v, &s); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid digest_time"})
			return
		}
		patch.DigestTime = &s
	}
	if _, ok := raw["remind_default"]; ok {
		boolField("remind_default", &patch.RemindDefault)
	}
	if v, ok := raw["phone_reminders"]; ok {
		var b *bool
		if err := json.Unmarshal(v, &b); err != nil || b == nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid phone_reminders"})
			return
		}
		patch.PhoneReminders = b
	}
	if v, ok := raw["week_start"]; ok {
		ws, err := store.ParseWeekStartField(v)
		if err != nil {
			writeErr(w, err)
			return
		}
		patch.WeekStart = &ws
	}
	if v, ok := raw["row_style"]; ok {
		var s string
		if err := json.Unmarshal(v, &s); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid row_style"})
			return
		}
		patch.RowStyle = &s
	}
	if v, ok := raw["time_format"]; ok {
		var s string
		if err := json.Unmarshal(v, &s); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid time_format"})
			return
		}
		patch.TimeFormat = &s
	}
	if v, ok := raw["default_category_id"]; ok {
		patch.DefaultCatSet = true
		if string(v) == "null" {
			patch.DefaultCategoryID = nil
		} else {
			var id int64
			if err := json.Unmarshal(v, &id); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid default_category_id"})
				return
			}
			patch.DefaultCategoryID = &id
		}
	}
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	res, err := a.Store.UpdateSettings(user.ID, patch)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": res})
}

func (a *API) telegramConnect(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token  string `json:"token"`
		ChatID string `json:"chat_id"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	tg := a.TG
	if tg == nil {
		tg = store.NewTelegramClient()
	}
	userU, _ := userFromRequest(r)
	res, err := a.Store.ConnectTelegram(userU.ID, body.Token, body.ChatID, tg)
	if err != nil {
		if errors.Is(err, store.ErrTelegram) {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": res})
}

func (a *API) telegramDisconnect(w http.ResponseWriter, r *http.Request) {
	_, _ = io.Copy(io.Discard, r.Body)
	userU, _ := userFromRequest(r)
	res, err := a.Store.DisconnectTelegram(userU.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": res})
}

func (a *API) review(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	rangeStr := r.URL.Query().Get("range")
	res, err := a.Store.Review(user.ID, rangeStr, time.Now())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// reviewDays serves the heatmap series: real per-day recorded counts inside the
// user's ledger timezone. Additive; no existing endpoint changes.
func (a *API) reviewDays(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	q := r.URL.Query()
	weeks := store.ReviewDaysDefaultWeeks
	if raw := q.Get("weeks"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > store.ReviewDaysMaxWeeks {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid weeks"})
			return
		}
		weeks = n
	}
	res, err := a.Store.ReviewDays(user.ID, q.Get("from"), q.Get("to"), weeks, time.Now())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *API) exportJSON(w http.ResponseWriter, r *http.Request) {
	user, _ := userFromRequest(r)
	res, err := a.Store.ExportJSON(user.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *API) exportMarkdown(w http.ResponseWriter, r *http.Request) {
	user, _ := userFromRequest(r)
	month := r.URL.Query().Get("month")
	body, err := a.Store.ExportMarkdown(user.ID, month)
	if err != nil {
		writeErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(body))
}
