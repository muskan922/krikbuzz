# Krikbuzz Live — Architecture

## Overview
Single deployable Node.js/TypeScript service. Express serves the REST API
and the built React PWA from the same origin; a WebSocket server on the
same HTTP server streams live events at /ws. SQLite (better-sqlite3, WAL)
is the only datastore, accessed through repository interfaces so it can
be swapped for Postgres later.

## Live feed & sequencing
A ball simulator ticks every 2.5s and writes each delivery inside a
SQLite transaction with a strictly increasing `seq`. Events are
broadcast only after commit, so clients never see unpersisted balls.
Overs, extras (wides/no-balls), wickets and run rate are reconciled
from legal balls.

## WebSocket replay
Clients connect with /ws?matchId=demo&since=<lastSeq>. The server queues
live events while replaying missed balls from the DB, then flushes the
queue deduplicated by seq — gap-free, duplicate-free reconnect.
30s heartbeat ping/pong; client reconnects with exponential backoff and
persists lastSeq in localStorage.

## Auth & roles
bcrypt + JWT Bearer tokens. Public signup always creates role `fan`;
the admin is seeded only from ADMIN_* env vars. POST /simulate is
admin-only (401 unauthenticated, 403 fan, 201 admin).

## Predictions & leaderboard
Fans predict next-over run buckets (0-5, 6-10, 11+). Predictions lock on
the first ball of the over; a DB unique constraint enforces one pick per
user/match/innings/over. Scoring (10 exact / 3 adjacent / 0 miss) is
idempotent inside a transaction and broadcast as leaderboard events.

## Chat & moderation
Per-match persisted chat, sliding-window rate limit (5 msgs/10s → 429),
deterministic local moderation plus optional AI classification
(blocked → 422, never stored or broadcast). Rendering is JSX-escaped.

## Grounded AI
Commentary, Ask-the-match and innings summaries are computed from DB
facts first. The LLM only receives computed facts JSON, and a numeric
guard rejects any output containing numbers not in the facts. With no
API key, deterministic fallbacks keep every feature working.

## Scaling path
Repository interfaces + a Redis-ready LiveEventHub are the seams:
Postgres for storage, Redis pub/sub for multi-instance WebSocket
fan-out, and a real data feed replacing the simulator.
