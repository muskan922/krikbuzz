# Krikbuzz Live

A production-ready, single-service real-time cricket score engine and fan match centre featuring ball-by-ball WebSocket streaming with gap-free reconnect replay, over predictions with idempotent scoring and live leaderboard, rate-limited and moderated fan chat, grounded AI commentary/Q&A/innings summaries with zero-hallucination safeguards, PWA offline scorecard support, and browser wicket alerts.

## Features Mapped to Requirements

| ID | Area | Implemented |
| --- | --- | --- |
| **M1** | Auth & Roles | `POST /api/auth/signup` (always creates `fan`), `POST /api/auth/login`, `bcrypt` + JWT Bearer tokens, env-only admin seeding (`ADMIN_*`), server-side RBAC on `POST /api/matches/:id/simulate` (`401`/`403`/`201`). |
| **M2** | Live Feed & Data Model | Always-live match `id: "demo"`, automatic ball generation every `2.5s` (capped `<= 3s`), strictly increasing `seq` persisted inside SQLite transactions, accurate legal-ball overs, extras (wides/no-balls), wickets, and run rate reconciliation. |
| **M3** | Realtime WebSocket | `/ws?matchId=<id>&since=<seq>`, race-free replay-to-live queue & deduplication, serialize-once fan-out via Redis-ready `LiveEventHub`, 30s heartbeat ping/pong, automatic client reconnect with exponential backoff + `localStorage` `lastSeq`. |
| **M4** | Predictions & Leaderboard | `0-5`, `6-10`, `11+` buckets for the next upcoming over, immediate lock on first ball of over (including wides/no-balls), DB unique constraint per user/match/innings/over, idempotent scoring (`10` exact / `3` adjacent / `0` miss), live WS `leaderboard` broadcasts. |
| **M5** | Fan Chat | Per-match realtime chat, chronological persisted history, per-user sliding-window rate limit (**5 msgs / 10s → HTTP 429**), deterministic local + optional AI moderation (**HTTP 422**, never stored or broadcast), JSX-escaped rendering (XSS-safe). |
| **M6** | Grounded AI | Varied single-line deterministic commentary on every ball, async optional Gemini commentary enhancement, `POST /api/matches/:id/ask` strictly grounded in computed DB facts with numeric hallucination guard and clear refusal, 3-highlight innings summaries, full no-key fallback. |
| **M7** | Product Quality | Mobile-first dark stadium UI with desktop 2-column sticky rail, animated score/over/boundary/wicket/FLIP leaderboard transitions, loading skeletons, empty/error/offline/reconnecting states, keyboard focus rings, ARIA labels, `prefers-reduced-motion`, zero placeholder UI. |
| **Bonus** | PWA & Alerts | Web app manifest + service worker (app-shell cache, network-first API, `/ws` never cached, offline scorecard fallback) + user-triggered browser wicket notifications. |

## Architecture

```mermaid
flowchart LR
  subgraph Client["React + Vite PWA (Same Origin)"]
    UI["Live Match Centre"]
    WSClient["useLiveMatchSocket<br/>(backoff + localStorage lastSeq)"]
    SW["Service Worker (sw.js)<br/>App shell + offline cache"]
  end

  subgraph Server["Single Node.js Service (Express + ws)"]
    API["REST API (/api/*)<br/>Zod + JWT + RBAC"]
    WSS["LiveWebSocketServer (/ws)<br/>Replay Queue + Heartbeat"]
    HUB["LiveEventHub<br/>(InMemory / Redis-ready)"]
    SIM["BallSimulator<br/>(2.5s tick, SQLite tx)"]
    PRED["PredictionService<br/>(Idempotent scoring)"]
    MOD["HybridModerationService<br/>(Local + optional LLM)"]
    ASK["AskService & SummaryService<br/>(Computed facts + numeric guard)"]
    AI["AiProvider<br/>(Gemini optional / fallback)"]
  end

  DB[("SQLite (WAL)<br/>migrations v1–v3")]

  UI -->|HTTPS REST| API
  WSClient <-->|WS /ws?matchId&since| WSS
  API --> DB
  API --> PRED --> DB
  API --> MOD --> AI
  API --> ASK --> DB
  ASK --> AI
  SIM --> DB
  SIM -->|after commit| HUB
  SIM --> PRED
  PRED -->|leaderboard| HUB
  API -->|chat| HUB
  HUB -->|serialize once| WSS
```

## Tech Stack
- **Runtime**: Node.js >= 20 (single deployable service)
- **Backend**: Express, TypeScript, `ws`, Zod, `bcrypt`, `jsonwebtoken`, `dotenv`
- **Database**: SQLite (`better-sqlite3`, WAL mode, foreign keys) behind storage-agnostic repository interfaces (`src/server/db/repositories/types.ts`) ready for PostgreSQL
- **Frontend**: React 18, Vite, TypeScript, CSS custom properties & GPU-composited animations, PWA (`manifest.webmanifest` + `sw.js`)
- **Testing**: Vitest + Supertest + `ws`

## Local Setup

```bash
npm install
cp .env.example .env
```

Edit `.env` and set at least `JWT_SECRET` (required in production):
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### Admin Setup
Admin accounts can **only** be seeded from environment variables — public signup always creates role `"fan"`. Set all three in `.env` (or your host's secrets manager):
```env
ADMIN_NAME=Match Admin
ADMIN_EMAIL=admin@yourdomain.com
ADMIN_PASSWORD=<strong-unique-password>
```

### Run Commands
```bash
npm run dev        # Dev mode: Express/WS (:3000) + Vite HMR (:5173)
npm run typecheck  # Strict TypeScript check (server + client)
npm test           # Run all 7 Vitest test suites (28 tests)
npm run build      # Build frontend (dist/client) + server (dist/server)
npm start          # Production server serving UI, REST API, and /ws on PORT
npm run loadtest   # Spawn isolated prod server and test 50 WS clients
```

## Environment Variables

| Variable | Default | Required | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | No | `development`, `production`, or `test` |
| `PORT` | `3000` | No | Single HTTP + WebSocket port |
| `JWT_SECRET` | ephemeral (dev/test) | **Yes (prod)** | Signing secret for JWT Bearer tokens |
| `JWT_EXPIRES_IN` | `24h` | No | JWT expiry duration |
| `DATABASE_PATH` | `./data/krikbuzz.db` | No | SQLite file path (point to persistent disk in prod) |
| `ADMIN_NAME` | unset | No | Seeded admin display name (all 3 `ADMIN_*` required) |
| `ADMIN_EMAIL` | unset | No | Seeded admin email |
| `ADMIN_PASSWORD` | unset | No | Seeded admin password |
| `SIM_ENABLED` | `true` | No | Start automatic demo simulator on boot |
| `SIM_INTERVAL_MS` | `2500` | No | Milliseconds between balls (clamped `250–3000ms`) |
| `SIM_OVERS_PER_INNINGS` | `20` | No | Overs before advancing to next innings |
| `AI_PROVIDER` | `gemini` | No | `gemini` or `none` (extensible for `groq` / `openrouter`) |
| `GEMINI_API_KEY` | unset | No | Optional Gemini key; falls back cleanly when unset |
| `GEMINI_MODEL` | `gemini-2.0-flash` | No | Gemini model name |
| `AI_TIMEOUT_MS` | `4000` | No | Timeout per AI call (`500–15000ms`) |

## REST API Contract

### `GET /api/health`
```json
{ "status": "ok" }
```

### `POST /api/auth/signup`
Public signup always assigns `role: "fan"` (any supplied `role` is ignored).
```json
// Request
{ "email": "fan@example.com", "password": "Password123!", "name": "Riya" }
// Response (201)
{ "token": "<jwt>", "user": { "id": "<uuid>", "email": "fan@example.com", "name": "Riya", "role": "fan" } }
```
Errors: `400` validation, `409` duplicate email.

### `POST /api/auth/login`
```json
// Request
{ "email": "fan@example.com", "password": "Password123!" }
// Response (200) — same shape as signup
```
Errors: `400` validation, `401` invalid credentials.

### `GET /api/matches`
Returns `{ "matches": [...] }` including always-live `id: "demo"` with score, `lastSeq`, `currentBatters`, and `currentBowler`.

### `GET /api/matches/:id/balls?since=<seq>`
Returns `{ "balls": [...] }` containing only deliveries with `seq > since`, sorted ascending by `seq`. Validates `id` (`400`/`404`) and `since` (`400`).

### `POST /api/matches/:id/simulate` (Admin Only)
- Header: `Authorization: Bearer <admin-jwt>`
- Body: optional
- Response (`201`): single `BallEvent`
- Errors: `401` unauthenticated, `403` fan role, `404` missing match.

### `POST /api/matches/:id/predictions` (Authenticated)
- Body: `{ "innings": 1, "over": 0, "bucket": "6-10" }` (`over` is 0-indexed: `0` = Over 1; allowed buckets: `"0-5"`, `"6-10"`, `"11+"`)
- Response (`201`): created prediction (`id`, `matchId`, `userId`, `innings`, `over`, `bucket`, `status: "pending"`, `points: null`, `actualRuns: null`, `createdAt`, `scoredAt`).
- Errors: `401` unauth, `400` invalid bucket/future over, `409` duplicate or locked/started over.

### `GET /api/matches/:id/predictions/me` (Authenticated)
Returns `{ nextTarget, predictions }`.

### `GET /api/matches/:id/leaderboard`
Returns `{ matchId, leaderboard }` sorted by `totalPoints DESC`, `correctPredictions DESC`, `name ASC`.

### `POST /api/matches/:id/chat` & `GET /api/matches/:id/chat?limit=50`
- `POST` (authenticated): `{ "text": "..." }` (1–280 chars) → `201` `ChatEvent`. Returns `429` after 5 messages/10s per user (`Retry-After` header), `422` if blocked by moderation (not stored or broadcast).
- `GET`: returns `{ "messages": [...] }` in chronological order.

### `POST /api/matches/:id/ask`
- Body: `{ "question": "Who is the top scorer?" }`
- Response (`200`): `{ "answer": "..." }` (refuses unsupported questions with `"I can't answer that from the stored match data."`).

### `GET /api/matches/:id/summaries`
Returns `{ matchId, summaries }` with persisted 3-highlight innings summaries.

## WebSocket Replay Protocol

Endpoint: `ws://<host>/ws?matchId=<id>&since=<seq>` (frontend automatically uses `wss:` on HTTPS and `ws:` on HTTP derived from `window.location.host` — zero hardcoded localhost URLs).

Message types:
- `type: "ball"` — `{ type, seq, matchId, innings, over, ballInOver, legalBall, runs, extraRuns, extraType, wicket, batter, bowler, commentary, score: { runs, wickets, overs, legalBalls, runRate }, createdAt }`
- `type: "commentary"` — `{ type, matchId, seq, commentary }` (optional async AI update)
- `type: "leaderboard"` — `{ type, matchId, innings, over, actualRuns, leaderboard }`
- `type: "innings_summary"` — `{ type, matchId, innings, highlights: [string, string, string] }`
- `type: "chat"` — `{ type, id, matchId, user: { id, name }, text, createdAt }`
- `type: "error"` — `{ type, code, error }` (close codes: `4400` invalid params, `4404` unknown match)

### Simulator, Predictions & Chat Behavior
- **Simulator**: Auto-creates `demo`, generates a ball every `2500ms` (max `3000ms`), loops forever, increments `innings` after 10 wickets or `SIM_OVERS_PER_INNINGS` legal overs, keeps `seq` strictly increasing forever across loops/restarts inside a SQLite transaction, and broadcasts **strictly after DB commit**.
- **Predictions**: Valid next over is derived server-side from persisted balls. Locks immediately on the first ball (even a wide/no-ball). Unique constraint enforces 1 pick per user/match/innings/over. Scoring (`10` exact, `3` adjacent, `0` miss) runs inside a transaction using `WHERE id = ? AND status = 'pending'` so double-scoring is impossible even across restarts.
- **Chat**: Per-user sliding window (`5 msgs / 10s → 429`). `HybridModerationService` runs deterministic local rules first (allowing normal cricket banter & mild slang), then optional AI classification (`422` blocked).
- **AI Grounding**: All stats are computed in code from SQLite first. LLMs receive only computed facts JSON, and `hasOnlyAllowedNumbers()` rejects any output introducing numbers outside the fact set. Missing keys, timeouts, or bad outputs always fall back safely.

## Testing & Load Test

```bash
npm run typecheck
npm test
npm run build
npm run loadtest
```

Latest verified test & load-test results (run in this repository):
- **Automated suite**: `7/7` test files, `28/28` tests passed (auth, roles, health, matches, balls `since`/ordering, scorecard wides/no-balls, WS live delivery, WS race-free replay, 50-client test, predictions/locking/scoring/idempotency, leaderboard tie-breaks, chat rate limit `429` & moderation `422`, commentary grounding, Ask answers/refusals, innings summary, and full SQLite restart persistence).
- **50-client load test (`npm run loadtest`)**:
  - Connected `50/50` clients in `28ms`
  - Delivered `seq #1` to `50/50` clients
  - Latency: **`min=4.0ms`, `avg=4.8ms`, `p95=5.0ms`, `max=5.0ms`** (limit: `1000ms`) — **PASS**

## Deployment Guide (Render Blueprint)

A ready-to-use [render.yaml](./render.yaml) is included for single-service deployment with a persistent disk for SQLite.

1. Push the repository to GitHub/GitLab.
2. In Render, choose **New → Blueprint** and select the repo (uses `render.yaml`: builds `npm install && npm run build`, starts `npm start`, health check `/api/health`, mounts a 1 GB persistent disk at `/var/data` with `DATABASE_PATH=/var/data/krikbuzz.db`).
3. Fill in secret env vars (`ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optional `GEMINI_API_KEY`). `JWT_SECRET` is auto-generated.
4. *(Railway / Fly.io equivalent)*: attach a persistent volume for `DATABASE_PATH`, run `npm run build` / `npm start`, let the platform inject `PORT`, and probe `/api/health`.

### Deployment Checklist
- [ ] `NODE_ENV=production`
- [ ] Strong random `JWT_SECRET` set
- [ ] Persistent disk mounted for `DATABASE_PATH` (ephemeral filesystems wipe SQLite on redeploy!)
- [ ] `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` set (or left unset if admin sim not needed)
- [ ] Optional `GEMINI_API_KEY` set (app works cleanly without it)
- [ ] Health check configured to `GET /api/health` returning `{"status":"ok"}`
- [ ] HTTPS enabled so frontend automatically connects over `wss://`

## Known Limitations
- **Single-node SQLite**: Great for a single service with a persistent disk, but multi-instance horizontal scaling requires migrating the repository layer to PostgreSQL.
- **In-memory Hub & Rate Limiter**: `InMemoryLiveEventHub` and `SlidingWindowRateLimiter` live per Node process (interfaces already isolated for Redis).
- **Simulated Match Only**: Part 1–5 streams match `demo` rather than an external live cricket feed.

## Scaling Plan: Reaching 100,000 Concurrent Fans

1. **What breaks first**: File-descriptor/memory pressure and event-loop CPU on a single Node.js WebSocket process (plus SQLite write lock contention for chat/predictions during big wickets).
2. **Horizontal WebSocket Fan-Out (Redis Pub/Sub)**: Replace `InMemoryLiveEventHub` with a `RedisLiveEventHub` behind the existing interface. Workers publish committed balls/chat/leaderboard events to Redis channels (`match:<id>:events`); each WS gateway instance serializes once and fans out to its locally connected clients (~10–20k sockets/instance).
3. **Load Balancing & Sticky Sessions**: Place WS gateways behind an L7 load balancer (ALB / Envoy / Cloudflare) with long idle timeouts and WebSocket upgrade support. Stateless JWTs mean any node can verify auth; sticky sessions are only needed if using long-polling fallbacks (pure WS is already pinned to one socket).
4. **Database Bottlenecks**: Swap the repository implementations behind `src/server/db/repositories/types.ts` from SQLite to **PostgreSQL** (connection pooled via PgBouncer) with read replicas for leaderboard/history reads, plus **Redis caching** for hot `GET /api/matches`, recent balls replay window (last N balls), and cached leaderboard snapshots.
5. **CDN for Frontend Assets**: Serve `dist/client` (hashed JS/CSS, `manifest.webmanifest`, `icon.svg`) from a CDN/edge cache so Node servers only handle API + WebSocket traffic.
6. **Distributed Rate Limiting & Abuse Prevention**: Move the sliding-window chat limiter to Redis (`INCR`/`ZSET` or Lua token bucket) + add edge/WAF limits on `/api/auth/*` and `/api/matches/:id/ask`, plus async queue workers for LLM moderation/commentary so AI latency never blocks request threads.
7. **Observability**: Add structured JSON logs (requestId, matchId, seq), Prometheus/OpenTelemetry metrics (connected WS clients, replay queue depth, p95/p99 broadcast lag, DB latency, 429/422 rates, AI timeout/fallback rates), and alerting on lag > 1s or failed health checks.

## Walkthrough Answers

### 1. How does a reconnecting fan receive missed balls without gaps or duplicates?
Every ball has a strictly increasing `seq` persisted inside a SQLite transaction before broadcast. The client persists `lastSeq` in `localStorage` and reconnects to `/ws?matchId=demo&since=<lastSeq>`. On the server (`src/server/ws/wsServer.ts`), the connection registers in `replaying` state and **subscribes to `LiveEventHub` *before* querying SQLite**. Any live balls broadcast during the DB read are captured in a per-client queue. The server sends stored rows with `seq > since` ascending, then sorts and flushes the queued live balls while skipping any `seq <= lastSentSeq`, and finally transitions to `live` mode. Both server and client deduplicate by `seq`, guaranteeing zero gaps and zero duplicates even across concurrent ball writes.

### 2. How do you stop the AI from inventing statistics?
Stats are **never** computed by the LLM. `computeMatchFacts()` and `reconcileInningsScorecard()` derive every run, wicket, over, boundary, top scorer, top bowler, over summary, leaderboard leader, and target deterministically from SQLite first. Out-of-scope questions are refused immediately (`"I can't answer that from the stored match data."`). When an LLM is configured, it receives only the question and that computed JSON object with strict grounding instructions, and `hasOnlyAllowedNumbers()` parses every numeric token in the LLM output and rejects the answer (falling back to the deterministic template) if **any** ungrounded number appears. The same guard protects async commentary and 3-highlight innings summaries.

### 3. What breaks first at 100,000 fans, and how would you scale it?
The single Node process (memory/FDs/CPU for 100k TLS WS sockets) and single-writer SQLite lock (chat/prediction writes during spikes) break first. To scale: serve static assets via CDN, swap SQLite behind the repository interface for PostgreSQL + read replicas + Redis caching for hot replay/leaderboard reads, move rate limiting to Redis, and run a fleet of stateless WS gateway instances behind a load balancer connected via **Redis pub/sub** implementing the existing `LiveEventHub` interface (keeping serialize-once fan-out per node). Add OpenTelemetry/Prometheus metrics for connected sockets, broadcast p95/p99 latency, and AI fallback rates.
