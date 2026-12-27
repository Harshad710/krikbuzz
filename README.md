# Krikbuzz Live

A real-time T20 cricket scoreboard, ball-by-ball feed, over predictions, moderated fan chat, and grounded Q&A app.

**Live URL:** https://krikbuzz-plyk.onrender.com

## Features

- Live T20 simulator for match `"demo"` (recursive `setTimeout` every 2.5 s, looping across cycles with a monotonic `seq`).
- Mobile-first scoreboard and newest-first ball feed (plain CSS, `aria-live="polite"` on the score).
- Real-time WebSocket stream (`/ws?matchId=demo&since=`) with buffer → replay → flush → live handoff, gap refill over REST, exponential backoff with jitter, and 30 s heartbeat.
- Over predictions (`0-5`, `6-10`, `11+`) with server-side locking serialized in the same queue as ball writes, automatic scoring (`10` exact, `3` adjacent, `0` otherwise), voiding for unplayed overs, startup recovery, and a public leaderboard (`name` only).
- Moderated fan chat with per-user sliding-window rate limiting (`5` messages per `10 s`), English/Hindi/Hinglish blocklist, and LLM moderation fallback.
- Ball commentary: pure `templateLine(ball)` saved with every ball, plus optional post-over LLM enrichment when at least one WebSocket client is connected, with numeric grounding checks.
- **Ask the Match**: regex-first Q&A with LLM intent classification fallback, computing every number directly from the current cycle in MongoDB.
- Auth with `bcryptjs`, expiring JWTs, server-side role lookup, startup admin seeding, and admin-only single-ball simulation.
- Production hardening: `trust proxy` set to `1`, `helmet` CSP allowing same-origin WebSockets, fail-fast checks for `MONGODB_URI` and `JWT_SECRET` in production, and Express serving `web/dist`.

## Local Setup

Requires **Node.js >= 24**.

```powershell
# 1. Install dependencies
npm --prefix server install
npm --prefix web install

# 2. Configure environment (optional in dev; leave MONGODB_URI empty to use
#    persisted mongodb-memory-server at server/.data)
Copy-Item server/.env.example server/.env

# 3. Run API + Vite dev server (proxies /api and /ws to localhost:3000)
npm run dev
```

Production build & run:

```powershell
npm run build
$env:NODE_ENV="production"
npm start
```

## Environment Variables

From [server/.env.example](server/.env.example) (loaded locally via Node's `--env-file-if-exists=.env`):

| Variable | Description | Default / Example |
| --- | --- | --- |
| `PORT` | HTTP and WebSocket port | `3000` |
| `NODE_ENV` | `development` or `production` | `development` |
| `MONGODB_URI` | MongoDB connection string (required in production; empty uses `mongodb-memory-server` in `server/.data` in dev) | *(empty)* |
| `JWT_SECRET` | Secret for signing JWTs (required in production) | `change-me-to-a-long-random-secret` |
| `JWT_EXPIRES_IN` | JWT expiry duration | `7d` |
| `ADMIN_EMAIL` | Seeded admin email created on startup if missing | `admin@krikbuzz.local` |
| `ADMIN_PASSWORD` | Seeded admin password created on startup if missing | `change-me-admin-password` |
| `GEMINI_API_KEY` | Primary LLM provider API key (optional) | *(empty)* |
| `GEMINI_MODEL` | Gemini model name | `gemini-3.5-flash-lite` (code default) |
| `GROQ_API_KEY` | Fallback LLM provider API key (optional) | *(empty)* |
| `GROQ_MODEL` | Groq model name | `openai/gpt-oss-20b` (code default) |
| `REDIS_URL` | Reserved in `.env.example` (**not implemented** in code) | *(empty)* |

## Test Logins (Placeholders)

- Fan account: `testB@gmail.com` / `testB123` (create via `POST /api/auth/signup` or the UI)
- Admin account: `admin@krikbuzz.local` / `krikbuzz-admin` (seeded automatically on startup when set in env)

## Test Commands

```powershell
# Run all Vitest unit and integration tests (uses mongodb-memory-server)
npm test

# Build the React frontend
npm run build

# 50-client WebSocket load & reconnect-replay test (against a running server)
node scripts/load50.js http://localhost:3000
```

`scripts/load50.js` uses Node's built-in `WebSocket` (no extra dependencies), opens 50 clients, disconnects client `0` after 2 balls, pauses, reconnects with `since=<lastSeq>`, reports gaps, duplicates, out-of-order deliveries, max `sentAt` delay, and max first-to-last client spread per `seq`, and exits `1` on failure.

## API Reference

| Method & Path | Auth | Notes |
| --- | --- | --- |
| `GET /api/health` | Public | Returns `{"status":"ok"}` (no DB required) |
| `POST /api/auth/signup` | Public | `{email, password, name}` → `201 {token, user}`; ignores `role`, `409` duplicate, rate-limited `20/min` per IP |
| `POST /api/auth/login` | Public | `{email, password}` → `200 {token, user}`; rate-limited `20/min` per IP |
| `GET /api/matches` | Public | Returns `{matches}` with `state`, `score`, `overs`, `runRate`, `nextOver` |
| `GET /api/matches/:id/balls?since=` | Public | Returns `{balls}` with `seq > since`, ascending |
| `GET /api/matches/:id/leaderboard` | Public | Returns `{leaderboard}` (`userId`, `name`, `points`; no email) |
| `GET /api/matches/:id/predictions/me` | Bearer | Logged-in user's recent predictions (up to 20) |
| `POST /api/matches/:id/predictions` | Bearer | `{innings, over, bucket}` (`"0-5" \| "6-10" \| "11+"`); `409` on locked/wrong/duplicate over |
| `GET /api/matches/:id/chat` | Public | Last 30 chat messages |
| `POST /api/matches/:id/chat` | Bearer | `{text}` (1–300 chars); `429` over 5/10 s per user, `422` if moderated, broadcasts `{type:"chat"}` |
| `POST /api/matches/:id/ask` | Bearer | `{question}` (1–200 chars) → `{answer}`; `429` over 10/min per user |
| `POST /api/matches/:id/simulate` | Admin | Optional delivery payload; runs through `stepMatch` queue and broadcasts ball |
| `WS /ws?matchId=&since=` | Public | Omitted `since` = live only. Invalid `since` or missing `matchId` → `400`; unknown `matchId` → `404`. Emits `{type:"ball", seq, ..., sentAt}`, `{type:"chat", ...}`, and `{type:"commentary", seq, text}` |

## Feature Status

### Done
- Pure T20 scoring engine (`server/src/engine/scoring.js`)
- MongoDB persistence, crash recovery, 10-cycle ball retention, and recursive 2.5 s simulator
- Serialized per-match queue (`runInMatchQueue`) shared by ball writes and prediction placement
- WebSocket hub with buffer → replay → flush → live, duplicate suppression in live mode, and 30 s heartbeat
- 50-client load test (`scripts/load50.js`)
- Auth (`signup`, `login`, `requireAuth`, `requireRole`, admin seeding, sliding-window rate limiter)
- Admin single-ball simulation (`POST /api/matches/:id/simulate`)
- Over predictions, idempotent scoring, unplayed-over voiding, startup scoring recovery, and leaderboard
- Moderated fan chat (blocklist + LLM fallback) and chat history
- Ball commentary (template on every ball + post-over LLM enrichment with number validation)
- Ask the Match (regex + LLM classifier fallback, grounded templates)
- React + Vite mobile-first UI for scoreboard, feed, auth, predictions, leaderboard, chat, and Ask
- Single-service production setup (`trust proxy 1`, `helmet` CSP, fail-fast env checks, static `web/dist`)
- 10 Vitest test suites (52 tests)

### Not Done
- Redis pub/sub multi-instance fan-out (`REDIS_URL` is unused in code)
- Voice Ask (browser speech / audio transcription)
- Docker Compose multi-instance scaling demo
- AI innings summary (G2)
- Offline PWA
- Wicket push notifications

## Live verification (27 Dec)

Ran `load50` against the live URL (`https://krikbuzz-plyk.onrender.com`):
- **50/50** clients connected and completed
- **0** gaps, **0** duplicates
- Reconnect replay passed
- **40 ms** max first-to-last client spread
- About **240 ms** max delay after clock correction

## AI Usage Log

- **Me (Harshad):** ran the tests, load tests and browser/phone checks, set up Atlas, Render and UptimeRobot, and deployed.
- **Claude:** research, design, prompts, and code review.
- **Antigravity (Gemini Helium/Hydrogen):** code generation.
- **Caught by review or live testing, then fixed:**
  - No-balls were not counted as balls faced (fixed: `!isWide` increments batter `balls`).
  - Dotted player names were used as object keys in `state.batters` (fixed: removed dots from player names).
  - No flag existed to track whether an over had started (fixed: added `state.overStarted`, `true` after any delivery including wide/no-ball, `false` when over or innings ends).
  - Possible duplicate ball delivery when `broadcastBall` ran right after a client finished replay and switched to live (fixed: live mode skips `seq <= client.lastSentSeq` and updates `lastSentSeq`).
  - A prediction scoring or voiding error inside `runStepMatch` could block returning and broadcasting a saved ball (fixed: wrapped in `try/catch` with error logging; pending overs are scored on restart).
  - Gemini config failed silently while mocked tests passed (fixed: switched `thinkingConfig` to `{ thinkingLevel: "MINIMAL" }`, removed `temperature`/`topP`/`topK` for Gemini, read only non-thought text parts, and logged provider/status/timeout/short error without keys or headers).

## Known dependency advisories (27 Dec 2026)

- Fixed: MongoDB driver timeout data leak (GHSA-77w5-j825-v4qm), by overriding the driver to 6.22.0.
- Open: GHSA-qmhq-mh7j-xr7c (SRV validation). Needs control of DNS responses; the fix needs driver 7.x, outside what Mongoose 8 uses. Planned upgrade after submission.
- Open: GHSA-c5cf-gf4q-92vj (OIDC). The app does not use OIDC authentication.
- Vitest advisories affect test tools only, not the deployed server.
