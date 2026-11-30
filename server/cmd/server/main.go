package main

import (
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"donelog/internal/api"
	"donelog/internal/db"
	"donelog/internal/store"
)

func main() {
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
