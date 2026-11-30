# DoneLog

A personal, self-hosted todo app where finished work becomes a permanent, reviewable log — instead of disappearing when checked off.

Every item has a lifecycle (`open → done / abandoned / deferred`), no item is ever hard-deleted, and the payoff screen is the **Review**: what you got done this month/year, what you abandoned and why, and what's been sitting open the longest.

Self-hosted in one Docker container (Go + SQLite) on the homelab. React PWA for phone + desktop. Spec: `E:\dev\.hermes\plans\2026-11-06-donelog-mvp.md`. Designs: `E:\dev\.hermes\donelog-designs\`.

## Status

Phase 1 (backend core + sync) in progress. Frontend consumes the frozen REST + SSE contract in `server/API.md` once Phase 1 lands.
