package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"donelog/internal/store"
)

func uploadContentType(declared, filename string, data []byte) string {
	declared = strings.ToLower(strings.TrimSpace(strings.Split(declared, ";")[0]))
	if store.AllowedContentTypes[declared] {
		return declared
	}
	sniffed := strings.ToLower(strings.TrimSpace(strings.Split(http.DetectContentType(data), ";")[0]))
	if store.AllowedContentTypes[sniffed] {
		return sniffed
	}
	ext := strings.ToLower(filepath.Ext(filename))
	byExt := map[string]string{
		".png":  "image/png",
		".jpg":  "image/jpeg",
		".jpeg": "image/jpeg",
		".webp": "image/webp",
		".gif":  "image/gif",
		".pdf":  "application/pdf",
		".txt":  "text/plain",
		".md":   "text/markdown",
	}
	if ct, ok := byExt[ext]; ok {
		return ct
	}
	if mt := mime.TypeByExtension(ext); mt != "" {
		mt = strings.ToLower(strings.TrimSpace(strings.Split(mt, ";")[0]))
		if store.AllowedContentTypes[mt] {
			return mt
		}
	}
	return ""
}

func (a *API) uploadAttachment(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, store.MaxUploadBytes+(1<<20))
	if err := r.ParseMultipartForm(store.MaxUploadBytes + (1 << 20)); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) || strings.Contains(err.Error(), "request body too large") {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "file too large"})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid multipart form"})
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "file required"})
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, store.MaxUploadBytes+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "cannot read file"})
		return
	}
	if len(data) > store.MaxUploadBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "file too large"})
		return
	}
	contentType := uploadContentType(header.Header.Get("Content-Type"), header.Filename, data)
	if contentType == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unsupported content type"})
		return
	}
	var taskID *int64
	if raw := strings.TrimSpace(r.FormValue("task_id")); raw != "" {
		v, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid task_id"})
			return
		}
		taskID = &v
	}
	att, err := a.Store.CreateAttachment(user.ID, taskID, header.Filename, contentType, data)
	if errors.Is(err, store.ErrTooLarge) {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "file too large"})
		return
	}
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"attachment": att})
}

func (a *API) downloadAttachment(w http.ResponseWriter, r *http.Request) {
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
	att, err := a.Store.GetAttachment(user.ID, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	path, err := a.Store.AttachmentFilePath(att)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
		return
	}
	f, err := os.Open(path)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
		return
	}
	disposition := "attachment"
	if strings.HasPrefix(att.ContentType, "image/") || att.ContentType == "application/pdf" {
		disposition = "inline"
	}
	safeName := store.SanitizeFilename(att.Filename)
	w.Header().Set("Content-Type", att.ContentType)
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disposition, safeName))
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, f)
}

func (a *API) listTaskAttachments(w http.ResponseWriter, r *http.Request) {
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
	list, err := a.Store.ListAttachmentsForTask(user.ID, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"attachments": list})
}

func (a *API) patchAttachment(w http.ResponseWriter, r *http.Request) {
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
	var raw map[string]json.RawMessage
	if err := decodeBody(r, &raw); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	taskRaw, present := raw["task_id"]
	if !present {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "task_id required"})
		return
	}
	var taskID *int64
	if string(taskRaw) != "null" {
		var v int64
		if err := json.Unmarshal(taskRaw, &v); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid task_id"})
			return
		}
		taskID = &v
	}
	att, err := a.Store.AttachToTask(user.ID, id, taskID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"attachment": att})
}
