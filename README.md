# Krikbuzz Live — Part 1

Part 1 delivers the core deployable foundation for **Krikbuzz Live**: a single Node.js service combining an Express + TypeScript backend, SQLite database with migrations and a replaceable repository layer, bcrypt + JWT authentication with server-side RBAC, a continuous cricket ball simulator for the always-live `demo` match, a validated REST API, and a responsive React + Vite + TypeScript frontend shell.

> Predictions, chat, WebSockets, and AI commentary are intentionally out of scope for Part 1 and will be added in later parts.

## Architecture

```text
src/
  shared/types.ts                        # Shared API & domain types
  server/
    index.ts                             # Boot sequence: config -> DB -> migrations -> admin seed -> simulator -> HTTP server
    config.ts                            # Environment variable parsing and validation
    app.ts                               # Express app factory (API + static dist/client serving)
    db/
      index.ts                           # SQLite connection (WAL, foreign keys)
      migrations.ts                      # Idempotent ordered schema migrations
      repositories/
        types.ts                         # Storage-agnostic repository interfaces (PostgreSQL-ready)
        index.ts                         # SQLite repository factory
        sqlite/                          # SQLite implementations (users, matches, balls)
    services/
      authService.ts                     # bcrypt hashing, JWT sign/verify, env-only admin seeding
      scoring.ts                         # Pure scorecard calculation, reconciliation, commentary templates
      ballSimulator.ts                   # Continuous match simulator with forever-increasing seq
    middleware/
      auth.ts                            # Bearer token auth & role checks
      errorHandler.ts                    # Consistent JSON error responses (400/401/403/404/409/500)
    routes/
      health.ts                          # GET /api/health
      auth.ts                            # POST /api/auth/signup, POST /api/auth/login
      matches.ts                         # GET /api/matches, GET /api/matches/:id/balls, POST /api/matches/:id/simulate
  client/
    main.tsx, App.tsx, api.ts, index.css # React shell polling REST API every 2.5s
    components/
      ScoreCard.tsx                      # Live score summary card
      BallFeed.tsx                       # Ball-by-ball feed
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
| `PORT` | `3000` | HTTP server port |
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
| `npm run dev` | Run backend (`tsx watch`) and frontend (`vite`) together |
| `npm run typecheck` | Run TypeScript checks for server and client |
| `npm test` | Run Vitest + Supertest test suite |
| `npm run build` | Build frontend (`dist/client`) and backend (`dist/server`) |
| `npm start` | Start production server serving both API and built frontend |

## REST API Reference

### `GET /api/health`

Response (`200`):
```json
{ "status": "ok" }
```

### `POST /api/auth/signup`

Always creates role `"fan"`. Any `role` supplied by the caller is ignored.

Request:
```json
{
  "email": "fan@example.com",
  "password": "Password123!",
  "name": "Cricket Fan"
}
```

Response (`201`):
```json
{
  "token": "<jwt>",
  "user": {
    "id": "<uuid>",
    "email": "fan@example.com",
    "name": "Cricket Fan",
    "role": "fan"
  }
}
```

Errors: `400` validation failure, `409` duplicate email.

### `POST /api/auth/login`

Request:
```json
{
  "email": "fan@example.com",
  "password": "Password123!"
}
```

Response (`200`): Same shape as signup.

Errors: `400` validation failure, `401` invalid credentials.

### `GET /api/matches`

Returns all matches including the always-live `demo` match.

Response (`200`):
```json
{
  "matches": [
    {
      "id": "demo",
      "title": "Mumbai Strikers vs Bengaluru Royals",
      "teamA": "Mumbai Strikers",
      "teamB": "Bengaluru Royals",
      "status": "live",
      "currentInnings": 1,
      "battingTeam": "Mumbai Strikers",
      "bowlingTeam": "Bengaluru Royals",
      "lastSeq": 12,
      "score": {
        "runs": 18,
        "wickets": 1,
        "overs": "1.5",
        "legalBalls": 11,
        "runRate": 9.82
      },
      "createdAt": "2026-12-26T13:30:00.000Z",
      "updatedAt": "2026-12-26T13:30:30.000Z"
    }
  ]
}
```

### `GET /api/matches/:id/balls?since=<seq>`

Returns balls with `seq > since` ordered ascending by `seq`. `since` defaults to `0` and must be a non-negative integer.

Response (`200`):
```json
{
  "balls": [
    {
      "type": "ball",
      "seq": 1,
      "matchId": "demo",
      "innings": 1,
      "over": 0,
      "ballInOver": 1,
      "legalBall": true,
      "runs": 4,
      "extraRuns": 0,
      "extraType": null,
      "wicket": false,
      "batter": "Aarav Sharma",
      "bowler": "Surya Krishnan",
      "commentary": "0.1 Surya Krishnan to Aarav Sharma, FOUR! Cracked cleanly to the boundary.",
      "score": {
        "runs": 4,
        "wickets": 0,
        "overs": "0.1",
        "legalBalls": 1,
        "runRate": 24
      },
      "createdAt": "2026-12-26T13:30:02.500Z"
    }
  ]
}
```

Errors: `400` invalid match id or `since`, `404` match not found.

### `POST /api/matches/:id/simulate`

Admin-only endpoint that immediately generates, persists, and returns the next ball event.

- **Headers**: `Authorization: Bearer <admin-jwt>`
- **Body**: Optional (empty or `{}`)
- **Response (`201`)**: Single `BallEvent` object (same schema as items in `GET /api/matches/:id/balls`)
- **Errors**: `401` unauthenticated/invalid token, `403` authenticated non-admin (`fan`), `400` invalid match id, `404` match not found

Example:
```bash
curl -X POST http://localhost:3000/api/matches/demo/simulate \
  -H "Authorization: Bearer <admin-jwt>"
```
