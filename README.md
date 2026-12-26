# Krikbuzz Live — Part 1 & Part 2

A single deployable Node.js service combining an Express + TypeScript backend, SQLite database with migrations and a replaceable repository layer, bcrypt + JWT authentication with server-side RBAC, a continuous cricket ball simulator, a real-time WebSocket fan-out server with race-free replay, and a responsive React + Vite + TypeScript Live Match Centre.

> Predictions, chat, and AI commentary are intentionally out of scope until later parts.

## Architecture

```text
src/
  shared/types.ts                        # Shared API, MatchSummary, BallEvent, and WS types
  server/
    index.ts                             # Boot: config -> DB -> migrations -> admin seed -> hub -> WS -> simulator
    config.ts                            # Environment variable parsing and validation
    app.ts                               # Express app factory (REST API + static dist/client)
    db/
      index.ts                           # SQLite connection (WAL, foreign keys)
      migrations.ts                      # Idempotent ordered schema migrations
      repositories/
        types.ts                         # Storage-agnostic repository interfaces (PostgreSQL-ready)
        index.ts                         # SQLite repository factory
        sqlite/                          # SQLite implementations (users, matches, balls)
    ws/
      hub.ts                             # LiveEventHub interface + InMemoryLiveEventHub (Redis-ready)
      wsServer.ts                        # /ws upgrade handler, replay queue, heartbeat ping/pong
    services/
      authService.ts                     # bcrypt hashing, JWT sign/verify, env-only admin seeding
      scoring.ts                         # Pure scorecard calculation, reconciliation, commentary
      ballSimulator.ts                   # Continuous match simulator (persists BEFORE broadcasting)
    middleware/
      auth.ts                            # Bearer token auth & role checks
      errorHandler.ts                    # Consistent JSON error responses (400/401/403/404/409/500)
    routes/
      health.ts                          # GET /api/health
      auth.ts                            # POST /api/auth/signup, POST /api/auth/login
      matches.ts                         # GET /api/matches, GET /api/matches/:id/balls, POST /api/matches/:id/simulate
  client/
    main.tsx, App.tsx, api.ts, storage.ts, index.css
    hooks/
      useLiveMatchSocket.ts              # WS client with exponential backoff, seq dedup & localStorage
    components/
      ConnectionBadge.tsx                # Live / Connecting / Reconnecting / Offline badge
      ScoreCard.tsx                      # Live scoreboard, crease info, admin simulate button
      BallFeed.tsx                       # Newest-first over-grouped feed with outcome chips
      AuthPanel.tsx                      # Login/signup forms, user role badge, logout
```

### Database Schema

- `users`: `id`, `name`, `email` (unique), `password_hash`, `role` (`fan` | `admin`), `created_at`
- `matches`: `id`, `title`, `team_a`, `team_b`, `status`, `current_innings`, `created_at`, `updated_at`
- `balls`: `id`, `match_id`, `seq`, `innings`, `over_number`, `ball_in_over`, `legal_ball`, `runs`, `extra_runs`, `extra_type`, `wicket`, `batter`, `bowler`, `commentary`, `score_runs`, `score_wickets`, `score_legal_balls`, `created_at`

Indexes:
- `idx_balls_match_seq` — `UNIQUE (match_id, seq)`
- `idx_balls_match_innings_over` — `(match_id, innings, over_number)`

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create `.env` from `.env.example`:
   ```bash
   cp .env.example .env
   ```

3. Set `JWT_SECRET` (required when `NODE_ENV=production`) and optionally `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` to seed the admin account.

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | Runtime mode (`development`, `production`, `test`) |
| `PORT` | `3000` | HTTP & WebSocket server port |
| `JWT_SECRET` | ephemeral in dev/test | Secret used to sign/verify JWTs (**required in production**) |
| `JWT_EXPIRES_IN` | `24h` | JWT expiry duration |
| `DATABASE_PATH` | `./data/krikbuzz.db` | SQLite database file path |
| `ADMIN_NAME` | unset | Admin display name (all three `ADMIN_*` vars required to seed) |
| `ADMIN_EMAIL` | unset | Admin email address |
| `ADMIN_PASSWORD` | unset | Admin password |
| `SIM_ENABLED` | `true` | Enable automatic background simulation for match `demo` |
| `SIM_INTERVAL_MS` | `2500` | Delay between generated balls (capped at `3000ms` max) |
| `SIM_OVERS_PER_INNINGS` | `20` | Legal overs before rolling into the next innings |

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Run backend (`tsx watch`) and frontend (`vite` with `/api` + `/ws` proxy) |
| `npm run typecheck` | Run TypeScript checks for server and client |
| `npm test` | Run Vitest + Supertest + WebSocket test suite |
| `npm run build` | Build frontend (`dist/client`) and backend (`dist/server`) |
| `npm start` | Start production server serving API, WebSocket `/ws`, and built frontend |

## WebSocket Live Feed (`/ws`)

### Connection URL
```text
ws://<host>/ws?matchId=<id>&since=<seq>
```
- `matchId` (required): Alphanumeric / `_` / `-`, up to 64 chars; must reference an existing match.
- `since` (optional, default `0`): Non-negative safe integer. Only balls with `seq > since` are sent.

### Message Formats

**Ball delivery** (identical to REST `GET /api/matches/:id/balls` items):
```json
{
  "type": "ball",
  "seq": 12,
  "matchId": "demo",
  "innings": 1,
  "over": 1,
  "ballInOver": 6,
  "legalBall": true,
  "runs": 4,
  "extraRuns": 0,
  "extraType": null,
  "wicket": false,
  "batter": "Aarav Sharma",
  "bowler": "Deepak Chahar",
  "commentary": "1.6 Deepak Chahar to Aarav Sharma, FOUR! Cracked cleanly to the boundary.",
  "score": {
    "runs": 21,
    "wickets": 1,
    "overs": "2.0",
    "legalBalls": 12,
    "runRate": 10.5
  },
  "createdAt": "2026-12-26T14:25:00.000Z"
}
```

**Error frame** (for invalid params, missing match, or malformed client messages):
```json
{ "type": "error", "code": 400, "error": "Query parameter \"since\" must be a non-negative integer." }
```

Close codes:
- `4400`: Invalid `matchId` or `since` query parameters.
- `4404`: Match does not exist.

### Race-Free Replay Algorithm

To guarantee **zero gaps and zero duplicates** during the replay-to-live transition:

1. Validate `matchId` and `since`, and verify the match exists in SQLite.
2. Create client state `{ state: "replaying", lastSentSeq: since, queue: [] }`.
3. **Subscribe** to the `LiveEventHub` **before** querying SQLite. Any ball published while replay is in progress is appended to `client.queue`.
4. Read stored balls via `balls.findSince(matchId, since)` (sorted ascending by `seq`) and send them in order, advancing `lastSentSeq`.
5. Sort and flush `client.queue`, skipping any ball with `seq <= lastSentSeq` (deduplicating overlap between DB read and live broadcast).
6. Transition `client.state = "live"`. All future balls are serialized **once** inside `InMemoryLiveEventHub.publishBall()` and fanned out directly to every subscribed client whose `ball.seq > lastSentSeq`.

### Heartbeat & Scaling

- Every 30 seconds the server sends a WebSocket `ping`. Clients that fail to respond with `pong` before the next tick are terminated and unsubscribed.
- `BallSimulator` commits each ball inside a SQLite transaction **before** calling `hub.publishBall()`.
- `LiveEventHub` (`src/server/ws/hub.ts`) decouples broadcasting from WebSocket socket management so a Redis pub/sub hub can be plugged in later for multi-instance horizontal scaling.

### Client Reconnection

- Stores the latest received `seq` (and a small cache of recent balls) in `localStorage`.
- On disconnect, reconnects using exponential backoff (`1s → 2s → 4s → 8s → 15s` cap with jitter) to `/ws?matchId=demo&since=<lastSeq>`.
- Deduplicates deliveries by `seq` and ignores older deliveries (`seq <= lastSeq`).
- Automatically detects if the server DB was reset (`server.lastSeq < storedLastSeq`) and replays cleanly from `since=0`.

## REST API Reference

- `GET /api/health` → exact `{ "status": "ok" }`
- `POST /api/auth/signup` → `{ token, user }` (always creates role `"fan"`; `409` on duplicate email)
- `POST /api/auth/login` → `{ token, user }` (`401` on invalid credentials)
- `GET /api/matches` → `{ matches: [...] }` (includes always-live `demo` match with `currentBatters` and `currentBowler`)
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }` (ascending by `seq`)
- `POST /api/matches/:id/simulate` → admin-only (`401` unauth, `403` fan, `201` ball event)

Example admin simulate call:
```bash
curl -X POST http://localhost:3000/api/matches/demo/simulate \
  -H "Authorization: Bearer <admin-jwt>"
```

## Part 3: Over Predictions, Leaderboard & Fan Chat

### Database Migration v2
Adds two tables:
- `predictions`: `id`, `match_id`, `user_id`, `innings`, `over_number`, `bucket` (`0-5` | `6-10` | `11+`), `status` (`pending` | `scored`), `points`, `actual_runs`, `created_at`, `scored_at`
  - Unique constraint `idx_predictions_unique_user_over (match_id, user_id, innings, over_number)`
- `chat_messages`: `id`, `match_id`, `user_id`, `user_name`, `text`, `created_at`

### Predictions API
- `POST /api/matches/:id/predictions` (authenticated)
  - Body: `{ "innings": 1, "over": 5, "bucket": "6-10" }`
  - Allowed buckets: `"0-5"`, `"6-10"`, `"11+"`
  - `over` is **0-indexed** (matching `BallEvent.over`: over `0` is displayed as Over 1).
  - Server computes the next open `(innings, over)` strictly from persisted balls.
  - Locks immediately when the first ball of that over (including a wide/no-ball) is bowled.
  - Returns `401` unauth, `400` invalid bucket/future over, `409` duplicate or late/locked over.
- `GET /api/matches/:id/predictions/me` (authenticated) — returns `{ nextTarget, predictions }`.
- `GET /api/matches/:id/leaderboard` — returns ranked `{ userId, name, totalPoints, correctPredictions, totalScoredPredictions }` sorted by `totalPoints DESC, correctPredictions DESC, name ASC`.

### Scoring Rules (Idempotent)
When an over completes (or innings ends), total runs scored in that over (including extras) are calculated from stored balls:
- Exact bucket match: **10 points**
- Adjacent bucket (`0-5 ↔ 6-10`, `6-10 ↔ 11+`): **3 points**
- Otherwise: **0 points**

Scoring uses `WHERE id = ? AND status = 'pending'` inside a SQLite transaction, so repeating scoring or restarting the server never double-scores. After scoring, the server broadcasts:
```json
{
  "type": "leaderboard",
  "matchId": "demo",
  "innings": 1,
  "over": 0,
  "actualRuns": 6,
  "leaderboard": [ ... ]
}
```

### Fan Chat API
- `GET /api/matches/:id/chat?limit=50` — returns recent chat messages in chronological order (`limit` between 1 and 100).
- `POST /api/matches/:id/chat` (authenticated)
  - Body: `{ "text": "..." }` (trimmed, 1–280 characters)
  - **Rate limit**: max **5 messages per user per 10 seconds** (sliding window). 6th message returns HTTP **`429`** with `Retry-After`. Per-user, never global.
  - **Moderation**: deterministic `LocalModerationService` behind a pluggable `ModerationService` interface (ready for an LLM provider in Part 4). Blocks violent threats, harassment, severe profanity, and slurs with HTTP **`422`**, never storing or broadcasting blocked messages. Allows normal cricket talk, criticism, and mild slang.
  - Accepted messages are stored in SQLite, broadcast over `/ws` as `{ "type": "chat", "id", "matchId", "user": { "id", "name" }, "text", "createdAt" }`, and returned with HTTP `201`.

## Part 4: Grounded AI Commentary, Ask the Match, Innings Summary & PWA

### AI Provider Configuration (Optional)
Krikbuzz Live works completely without an AI key using grounded deterministic logic. When configured, an optional LLM enhances commentary, rephrases grounded answers/summaries, and supplements chat moderation. Any error, timeout, missing key, or unsupported number falls back safely to deterministic output.

| Variable | Default | Description |
| --- | --- | --- |
| `AI_PROVIDER` | `gemini` | Provider slot (`gemini`, `none`; extensible for `groq` / `openrouter`) |
| `GEMINI_API_KEY` | unset | Google Gemini API key (optional; never hardcoded) |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Gemini model name |
| `AI_TIMEOUT_MS` | `4000` | Timeout per AI call in ms (clamped `500–15000ms`) |

### AI Commentary
- Every ball immediately gets a varied, single-line deterministic commentary built strictly from that ball's data, score, batter, bowler, and over/innings context.
- If an LLM key is configured, `CommentaryService.enhanceAsync` runs **asynchronously** after ball persistence and initial `ball` fan-out. It rejects any output containing numbers not present in the ball/score facts, updates `balls.commentary` in SQLite (so reconnect replay gets it), and broadcasts:
  ```json
  { "type": "commentary", "matchId": "demo", "seq": 123, "commentary": "..." }
  ```

### Ask the Match API
- `POST /api/matches/:id/ask`
  - Body: `{ "question": "Who is the top scorer?" }`
  - Response: `{ "answer": "..." }`
- Facts (current score, wickets, overs, run rate, top scorer, most boundaries, top bowler, last ball, last over, highest-scoring over, leaderboard leader, and target/RRR when in a chase) are computed in code from SQLite first.
- If an LLM is configured, it receives **only** the question and computed facts JSON, and its output is checked by `hasOnlyAllowedNumbers()` — falling back automatically on any unsupported number, error, or timeout.
- Unsupported/out-of-scope questions return: `"I can't answer that from the stored match data."`

### Hybrid AI Moderation
- `HybridModerationService` runs fast deterministic `LocalModerationService` first, then optionally consults the AI provider for nuanced abuse/harassment/threats.
- Blocked messages still return HTTP `422` and are never stored or broadcast.
- Normal cricket talk, team criticism, and mild slang remain allowed. Any AI timeout/error falls back safely to the local moderator.

### Innings Summary
- When an innings ends, `InningsSummaryService` computes **exactly 3** grounded highlights (top scorer, best bowler, biggest over/turning point), persists them in `innings_summaries` (migration v3), and broadcasts:
  ```json
  { "type": "innings_summary", "matchId": "demo", "innings": 1, "highlights": ["...", "...", "..."] }
  ```
- Saved summaries are available at `GET /api/matches/:id/summaries`.

### Bonus Features: PWA / Offline Scorecard & Wicket Notifications
- **PWA**: `manifest.webmanifest`, `icon.svg`, and `sw.js` cache the app shell and last known scorecard/deliveries for offline viewing. `/ws` is never intercepted and `/api/*` uses network-first so live data always stays fresh. An offline banner appears automatically when disconnected.
- **Wicket Notifications**: Toggle button (`Wicket alerts: ON/OFF`) requests `Notification.requestPermission()` **only** after a user click and notifies only on live wickets (never on replayed history).
