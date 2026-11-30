package main

import (
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"donelog/internal/api"
	"donelog/internal/db"
	"donelog/internal/store"

	"golang.org/x/term"
)

var (
	version   = "dev"
	commit    = "unknown"
	buildDate = "unknown"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "version" {
		os.Exit(versionCommand(os.Stdout))
	}
	if len(os.Args) > 1 && os.Args[1] == "reset-password" {
		os.Exit(resetPasswordCommand(os.Args[2:], readTerminalPassword, os.Stdout, os.Stderr))
	}
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		port := os.Getenv("ADDR")
		if port == "" {
			port = ":8080"
		}
		if port[0] == ':' {
			port = "127.0.0.1" + port
		}
		if resp, err := http.Get("http://" + port + "/api/healthz"); err == nil && resp.StatusCode == http.StatusOK {
			os.Exit(0)
		}
		os.Exit(1)
	}
	path := os.Getenv("DONELOG_DB")
	if path == "" {
		path = "./data/donelog.db"
	}
	if err := os.MkdirAll(dirOf(path), 0o755); err != nil {
		log.Fatal(err)
	}
	sdb, err := db.Open(path)
	if err != nil {
		log.Fatal(err)
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb, UploadsDir: filepath.Join(dirOf(path), "uploads")}
	a, err := api.New(st)
	if err != nil {
		log.Fatal(err)
	}
	tg := store.NewTelegramClient()
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			if err := st.SchedulerTick(tg, time.Now()); err != nil {
				log.Printf("scheduler tick: %v", err)
			}
			if err := st.PurgeExpiredSessions(); err != nil {
				log.Printf("session purge: %v", err)
			}
		}
	}()
	addr := os.Getenv("ADDR")
	if addr == "" {
		addr = ":8080"
	}
	log.Printf("donelog listening on %s db=%s", addr, path)
	log.Fatal(http.ListenAndServe(addr, a.Handler()))
}

func versionCommand(stdout io.Writer) int {
	fmt.Fprintf(stdout, "donelog %s %s %s\n", version, commit, buildDate)
	return 0
}

func resetPasswordCommand(args []string, readSecret func() (string, error), stdout, stderr io.Writer) int {
	if len(args) != 2 || args[0] != "--identifier" || strings.TrimSpace(args[1]) == "" {
		fmt.Fprintln(stderr, "usage: donelog reset-password --identifier <email-or-username>")
		return 2
	}
	identifier := strings.TrimSpace(args[1])
	path := os.Getenv("DONELOG_DB")
	if path == "" {
		path = "./data/donelog.db"
	}
	if err := os.MkdirAll(dirOf(path), 0o755); err != nil {
		fmt.Fprintf(stderr, "reset failed: %v\n", err)
		return 1
	}
	sdb, err := db.Open(path)
	if err != nil {
		fmt.Fprintf(stderr, "reset failed: %v\n", err)
		return 1
	}
	defer sdb.Close()
	st := &store.Store{DB: sdb, UploadsDir: filepath.Join(dirOf(path), "uploads")}
	user, _, err := st.GetUserByIdentifier(identifier)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			fmt.Fprintln(stderr, "account not found")
		} else {
			fmt.Fprintf(stderr, "reset failed: %v\n", err)
		}
		return 1
	}

	fmt.Fprint(stderr, "New password: ")
	password, err := readSecret()
	fmt.Fprintln(stderr)
	if err != nil {
		fmt.Fprintln(stderr, "could not read password")
		return 1
	}
	fmt.Fprint(stderr, "Confirm password: ")
	confirmation, err := readSecret()
	fmt.Fprintln(stderr)
	if err != nil {
		fmt.Fprintln(stderr, "could not read password confirmation")
		return 1
	}
	if password != confirmation {
		fmt.Fprintln(stderr, "passwords do not match")
		return 1
	}
	if len(password) < 8 {
		fmt.Fprintln(stderr, "password must be at least 8 characters")
		return 1
	}
	hash, err := api.HashPassword(password)
	if err != nil {
		fmt.Fprintln(stderr, "could not hash password")
		return 1
	}
	if err := st.ResetPassword(user.ID, hash); err != nil {
		fmt.Fprintf(stderr, "reset failed: %v\n", err)
		return 1
	}
	if err := st.NotifyPasswordReset(user.ID, store.NewTelegramClient()); err != nil {
		fmt.Fprintln(stderr, "warning: Telegram notification failed")
	}
	fmt.Fprintf(stdout, "Password reset for %s. All sessions were revoked.\n", user.Username)
	return 0
}

func readTerminalPassword() (string, error) {
	password, err := term.ReadPassword(int(os.Stdin.Fd()))
	return string(password), err
}

func dirOf(path string) string {
	for i := len(path) - 1; i >= 0; i-- {
		if path[i] == '/' || path[i] == '\\' {
			if i == 0 {
				return string(path[0])
			}
			return path[:i]
		}
	}
	return "."
}
