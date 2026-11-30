package store

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"donelog/internal/db"
)

func newAttachmentTestStore(t *testing.T) *Store {
	t.Helper()
	sdb, err := db.Open(filepath.Join(t.TempDir(), "attachments.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sdb.Close() })
	return &Store{
		DB:         sdb,
		UploadsDir: filepath.Join(t.TempDir(), "uploads"),
		Now: func() time.Time {
			return time.Date(2026, 11, 24, 9, 0, 0, 0, time.UTC)
		},
	}
}

func createAttachmentTestUser(t *testing.T, st *Store) int64 {
	t.Helper()
	u, err := st.CreateUser("attachments@example.com", "attachments", "hash")
	if err != nil {
		t.Fatal(err)
	}
	return u.ID
}

func createAttachmentTestTask(t *testing.T, st *Store, userID int64) Task {
	t.Helper()
	task, _, err := st.CreateTask(CreateInput{UserID: userID, Title: "Attachment task"})
	if err != nil {
		t.Fatal(err)
	}
	return task
}

func assertAttachmentBytes(t *testing.T, st *Store, att Attachment, want []byte) {
	t.Helper()
	path, err := st.AttachmentFilePath(att)
	if err != nil {
		t.Fatalf("resolve attachment path: %v", err)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read attachment at %s: %v", path, err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("attachment bytes=%q want %q", got, want)
	}
}

func assertAttachmentAssociationUnchanged(t *testing.T, st *Store, userID int64, before Attachment) {
	t.Helper()
	after, err := st.GetAttachment(userID, before.ID)
	if err != nil {
		t.Fatalf("get attachment after failure: %v", err)
	}
	sameTask := (before.TaskID == nil && after.TaskID == nil) ||
		(before.TaskID != nil && after.TaskID != nil && *before.TaskID == *after.TaskID)
	if !sameTask {
		t.Errorf("task_id changed after failure: before=%v after=%v", before.TaskID, after.TaskID)
	}
	if after.StoragePath != before.StoragePath {
		t.Errorf("storage_path changed after failure: before=%q after=%q", before.StoragePath, after.StoragePath)
	}
	if after.Seq != before.Seq {
		t.Errorf("seq changed after failure: before=%d after=%d", before.Seq, after.Seq)
	}
}

func injectAttachmentCommitFailure(t *testing.T, st *Store, event string) {
	t.Helper()
	if _, err := st.DB.Exec(`CREATE TABLE attachment_commit_failure (
		id INTEGER PRIMARY KEY,
		task_id INTEGER NOT NULL REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED
	)`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(fmt.Sprintf(`CREATE TRIGGER fail_attachment_commit AFTER %s ON attachments
		BEGIN INSERT INTO attachment_commit_failure(task_id) VALUES(-1); END`, event)); err != nil {
		t.Fatal(err)
	}
}

func TestCreateAttachmentFilesystemFailureRollsBackMetadata(t *testing.T) {
	cases := []struct {
		name  string
		block func(t *testing.T, st *Store)
	}{
		{
			name: "mkdir",
			block: func(t *testing.T, st *Store) {
				t.Helper()
				if err := os.MkdirAll(st.UploadsDir, 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(st.UploadsDir, "unattached"), []byte("blocked"), 0o644); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "write",
			block: func(t *testing.T, st *Store) {
				t.Helper()
				if err := os.MkdirAll(filepath.Join(st.UploadsDir, "unattached", "1-note.txt"), 0o755); err != nil {
					t.Fatal(err)
				}
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			st := newAttachmentTestStore(t)
			userID := createAttachmentTestUser(t, st)
			if _, err := st.DB.Exec(`CREATE TRIGGER reject_attachment_delete BEFORE DELETE ON attachments
				BEGIN SELECT RAISE(ABORT,'injected attachment delete failure'); END`); err != nil {
				t.Fatal(err)
			}
			seqBefore, err := st.CurrentSeq()
			if err != nil {
				t.Fatal(err)
			}
			var notified []int64
			st.OnWrite = func(seq int64) { notified = append(notified, seq) }
			tc.block(t, st)

			_, err = st.CreateAttachment(userID, nil, "note.txt", "text/plain", []byte("complete bytes"))
			if err == nil {
				t.Error("CreateAttachment succeeded despite the filesystem obstruction")
			}
			var count int
			if err := st.DB.QueryRow(`SELECT COUNT(*) FROM attachments WHERE user_id=?`, userID).Scan(&count); err != nil {
				t.Fatal(err)
			}
			if count != 0 {
				t.Errorf("committed attachments=%d want 0 after filesystem failure", count)
			}
			seqAfter, err := st.CurrentSeq()
			if err != nil {
				t.Fatal(err)
			}
			if seqAfter != seqBefore {
				t.Errorf("change_seq=%d want %d after rolled-back create", seqAfter, seqBefore)
			}
			if len(notified) != 0 {
				t.Errorf("notifications=%v want none after failed create", notified)
			}
		})
	}
}

func TestCreateAttachmentCommitFailureLeavesCompleteUnreferencedFile(t *testing.T) {
	st := newAttachmentTestStore(t)
	userID := createAttachmentTestUser(t, st)
	injectAttachmentCommitFailure(t, st, "INSERT")
	seqBefore, err := st.CurrentSeq()
	if err != nil {
		t.Fatal(err)
	}
	var notified []int64
	st.OnWrite = func(seq int64) { notified = append(notified, seq) }
	data := []byte("complete bytes")

	_, err = st.CreateAttachment(userID, nil, "note.txt", "text/plain", data)
	if err == nil || !strings.Contains(err.Error(), "FOREIGN KEY constraint failed") {
		t.Fatalf("CreateAttachment error=%v want injected commit failure", err)
	}
	var count int
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM attachments WHERE user_id=?`, userID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Errorf("committed attachments=%d want 0 after failed commit", count)
	}
	seqAfter, err := st.CurrentSeq()
	if err != nil {
		t.Fatal(err)
	}
	if seqAfter != seqBefore {
		t.Errorf("change_seq=%d want %d after failed commit", seqAfter, seqBefore)
	}
	if len(notified) != 0 {
		t.Errorf("notifications=%v want none after failed commit", notified)
	}
	path := filepath.Join(st.UploadsDir, "unattached", "1-note.txt")
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read file written before commit at %s: %v", path, err)
	}
	if !bytes.Equal(got, data) {
		t.Errorf("unreferenced file bytes=%q want %q", got, data)
	}
}

func TestAttachToTaskFilesystemFailureLeavesAssociationUnchanged(t *testing.T) {
	cases := []struct {
		name  string
		block func(t *testing.T, st *Store, att Attachment, taskID int64)
	}{
		{
			name: "mkdir",
			block: func(t *testing.T, st *Store, att Attachment, taskID int64) {
				t.Helper()
				if err := os.MkdirAll(st.UploadsDir, 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(st.UploadsDir, fmt.Sprintf("%d", taskID)), []byte("blocked"), 0o644); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "copy",
			block: func(t *testing.T, st *Store, att Attachment, taskID int64) {
				t.Helper()
				path := filepath.Join(st.UploadsDir, fmt.Sprintf("%d", taskID), fmt.Sprintf("%d-%s", att.ID, att.Filename))
				if err := os.MkdirAll(path, 0o755); err != nil {
					t.Fatal(err)
				}
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			st := newAttachmentTestStore(t)
			userID := createAttachmentTestUser(t, st)
			task := createAttachmentTestTask(t, st, userID)
			data := []byte("original attachment")
			att, err := st.CreateAttachment(userID, nil, "note.txt", "text/plain", data)
			if err != nil {
				t.Fatal(err)
			}
			seqBefore, err := st.CurrentSeq()
			if err != nil {
				t.Fatal(err)
			}
			var notified []int64
			st.OnWrite = func(seq int64) { notified = append(notified, seq) }
			tc.block(t, st, att, task.ID)

			_, err = st.AttachToTask(userID, att.ID, &task.ID)
			if err == nil {
				t.Error("AttachToTask succeeded despite the filesystem obstruction")
			}
			assertAttachmentAssociationUnchanged(t, st, userID, att)
			assertAttachmentBytes(t, st, att, data)
			seqAfter, err := st.CurrentSeq()
			if err != nil {
				t.Fatal(err)
			}
			if seqAfter != seqBefore {
				t.Errorf("change_seq=%d want %d after failed relocation", seqAfter, seqBefore)
			}
			if len(notified) != 0 {
				t.Errorf("notifications=%v want none after failed relocation", notified)
			}
		})
	}
}

func TestAttachToTaskDatabaseFailureAfterCopyKeepsOriginal(t *testing.T) {
	cases := []struct {
		name      string
		inject    func(t *testing.T, st *Store)
		wantError string
	}{
		{
			name: "update",
			inject: func(t *testing.T, st *Store) {
				t.Helper()
				if _, err := st.DB.Exec(`CREATE TRIGGER reject_attachment_storage_path BEFORE UPDATE OF storage_path ON attachments
					BEGIN SELECT RAISE(ABORT,'injected storage_path update failure'); END`); err != nil {
					t.Fatal(err)
				}
			},
			wantError: "injected storage_path update failure",
		},
		{
			name: "commit",
			inject: func(t *testing.T, st *Store) {
				t.Helper()
				injectAttachmentCommitFailure(t, st, "UPDATE OF storage_path")
			},
			wantError: "FOREIGN KEY constraint failed",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			st := newAttachmentTestStore(t)
			userID := createAttachmentTestUser(t, st)
			task := createAttachmentTestTask(t, st, userID)
			data := []byte("original attachment")
			att, err := st.CreateAttachment(userID, nil, "note.txt", "text/plain", data)
			if err != nil {
				t.Fatal(err)
			}
			seqBefore, err := st.CurrentSeq()
			if err != nil {
				t.Fatal(err)
			}
			var notified []int64
			st.OnWrite = func(seq int64) { notified = append(notified, seq) }
			tc.inject(t, st)

			_, err = st.AttachToTask(userID, att.ID, &task.ID)
			if err == nil || !strings.Contains(err.Error(), tc.wantError) {
				t.Fatalf("AttachToTask error=%v want %q", err, tc.wantError)
			}
			assertAttachmentAssociationUnchanged(t, st, userID, att)
			assertAttachmentBytes(t, st, att, data)
			destination := filepath.Join(st.UploadsDir, fmt.Sprintf("%d", task.ID), fmt.Sprintf("%d-%s", att.ID, att.Filename))
			if _, err := os.ReadFile(destination); !errors.Is(err, os.ErrNotExist) {
				t.Errorf("destination after failed transaction: error=%v want not-exist", err)
			}
			seqAfter, err := st.CurrentSeq()
			if err != nil {
				t.Fatal(err)
			}
			if seqAfter != seqBefore {
				t.Errorf("change_seq=%d want %d after failed relocation", seqAfter, seqBefore)
			}
			if len(notified) != 0 {
				t.Errorf("notifications=%v want none after failed relocation", notified)
			}
		})
	}
}

func TestAttachToTaskUnlinkRetainsUnattachedFile(t *testing.T) {
	st := newAttachmentTestStore(t)
	userID := createAttachmentTestUser(t, st)
	task := createAttachmentTestTask(t, st, userID)
	data := []byte("retained attachment")
	att, err := st.CreateAttachment(userID, &task.ID, "note.txt", "text/plain", data)
	if err != nil {
		t.Fatal(err)
	}
	assertAttachmentBytes(t, st, att, data)
	seqBefore, err := st.CurrentSeq()
	if err != nil {
		t.Fatal(err)
	}
	var notified []int64
	st.OnWrite = func(seq int64) { notified = append(notified, seq) }

	updated, err := st.AttachToTask(userID, att.ID, nil)
	if err != nil {
		t.Fatal(err)
	}
	if updated.TaskID != nil {
		t.Errorf("unlinked task_id=%v want nil", updated.TaskID)
	}
	wantPath := filepath.Join(st.UploadsDir, "unattached", fmt.Sprintf("%d-%s", att.ID, att.Filename))
	if updated.StoragePath != wantPath {
		t.Errorf("storage_path=%q want %q", updated.StoragePath, wantPath)
	}
	if updated.Seq != seqBefore+1 {
		t.Errorf("seq=%d want %d", updated.Seq, seqBefore+1)
	}
	if updated.CreatedAt != "2026-11-24T09:00:00Z" {
		t.Errorf("created_at=%q want UTC timestamp", updated.CreatedAt)
	}
	if len(notified) != 1 || notified[0] != updated.Seq {
		t.Errorf("notifications=%v want [%d]", notified, updated.Seq)
	}
	assertAttachmentBytes(t, st, updated, data)
	if _, err := os.Stat(att.StoragePath); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("old attached copy after unlink: error=%v want not-exist", err)
	}
}
