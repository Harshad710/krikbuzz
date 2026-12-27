# Architecture

This document describes what is actually built in the repository.

## High-Level Flow

```mermaid
flowchart LR
  Sim[Simulator: 2.5 s recursive setTimeout] --> Queue[Per-match promise queue]
  Admin[Admin /simulate] --> Queue
  Pred[Prediction /predictions] --> Queue
  Queue --> Eng[Scoring engine: pure functions]
  Queue --> DB[(MongoDB)]
  Queue --> Hub[WebSocket hub]
  Queue -. unawaited on over/innings end .-> Comm[Commentary worker]
  Comm --> LLM[LLM provider: Gemini -> Groq]
  Comm --> DB
  Comm --> Hub
  Hub --> Fans[React + Vite browsers]
  API[Express REST API] --> DB
  API --> LLM
```

## Why These Choices

- **Node/Express and MongoDB:** match a JavaScript-only stack so every line across server, engine, tests, and client stays simple and explainable.
- **`ws` over Socket.IO:** the contract specifies a plain WebSocket (`/ws?matchId=&since=`) without Socket.IO framing or fallback protocols.
- **One Render web service:** serves the REST API, WebSocket upgrades, and built `web/dist` from a single URL with no CORS configuration.

## Layers

```
routes -> controllers -> services -> models (Mongoose) / providers (LLM)
```

- `server/src/routes/`: URL definitions and middleware (`requireAuth`, `requireRole`, `createRateLimiter`).
- `server/src/controllers/`: Zod input validation, calling services, mapping errors to HTTP status codes, and triggering `app.locals.broadcastBall` / `broadcastChat`. No direct DB calls.
- `server/src/services/`: business rules, queueing, persistence, moderation, commentary enrichment, prediction scoring, and grounded Q&A. No `req`/`res`.
- `server/src/models/`: Mongoose schemas and indexes (`Match`, `Ball`, `User`, `Prediction`, `Chat`).
- `server/src/providers/`: `llm.js` (`generate(prompt, { timeoutMs })` using native `fetch`, no SDK).
- `server/src/engine/`: pure T20 scoring (`newMatchState`, `applyDelivery`, `formatOvers`, `runRate`).
- `server/src/sim/`: `simulator.js` (`randomDelivery`, `startSimulator`).
- `server/src/ws/`: `hub.js` (`createWsHub`).
- `server/src/middleware/`: `auth.js` (`requireAuth`, `requireRole`) and `rateLimit.js` (`createRateLimiter`).
- `web/src/`: React + Vite SPA with `api.js`, `hooks/useMatchStream.js`, and small components (`Scoreboard`, `BallFeed`, `AuthPanel`, `PredictionPanel`, `Leaderboard`, `ChatPanel`, `AskPanel`).

In production (`NODE_ENV=production`), one Express server serves the REST API, `/ws` WebSocket upgrades, and the built `web/dist` static assets.

## Data Model

- **users**: `email` (unique, lowercase), `passwordHash`, `name`, `role` (`fan` | `admin`), `createdAt`.
- **matches**: `_id` (`"demo"`), `teams`, `cycle`, `innings`, `lastSeq`, `state` (`runs`, `wickets`, `legalBalls`, `target`, `striker`, `nonStriker`, `nextBatterIndex`, `batters`, `bowlerIndex`, `bowler`, `overStarted`), timestamps.
- **balls**: `matchId`, `seq`, `cycle`, `innings`, `over` (1-based), `ballInOver` (1-based), `striker`, `bowler`, `runsBat`, `extras`, `extraType`, `wicket`, `scoreAfter`, `commentary`, `createdAt`. Unique index `(matchId, seq)`; index `(matchId, cycle)`.
- **predictions**: `matchId`, `cycle`, `innings`, `over`, `userId`, `bucket` (`"0-5" | "6-10" | "11+"`), `points` (`null` until scored), `createdAt`. Unique index `(matchId, cycle, innings, over, userId)`; index `(matchId, points, cycle, innings, over)`.
- **chats**: `matchId`, `userId`, `name`, `text`, `createdAt`. Index `(matchId, createdAt desc)`.

`seq` never resets when the match loops. `cycle` increments at the end of innings 2. Player names contain no dots so they are safe keys in `state.batters`.

## Ball Write Order

Inside `runInMatchQueue(matchId, ...)` in `matchService.js`:

1. `ensureMatch(matchId)` loads the match and recovers any `Ball` rows with `seq > lastSeq` (if a previous write saved a ball without updating `Match`).
2. `applyDelivery(match.state, delivery)` computes `nextState` and `ball` purely.
3. `Ball.create(...)` persists the ball with `commentary: templateLine(ball)`. A duplicate key error (`11000`) reloads/recovers state and returns `null`.
4. `Match.updateOne(...)` updates `cycle`, `innings`, `lastSeq`, and `state`.
5. If `!nextState.overStarted`: `scoreOverPredictions` runs in `try/catch` (errors logged, never blocking).
6. If `ball.inningsEnded`: `voidUnplayedOvers` runs in `try/catch`.
7. If `!nextState.overStarted || ball.inningsEnded`: `overCompleteHandler` is fired unawaited via `Promise.resolve().then(...)`.
8. If `nextState.cycle > match.cycle`: `pruneOldCycles` deletes `Ball` documents older than the last `10` cycles (predictions are never pruned).
9. Caller (`simulator.js` or `POST /simulate`) calls `broadcastBall(matchId, ball)`.

## Reconnect & Replay (`/ws?matchId=&since=`)

Upgrade validation rejects missing/invalid `matchId` or non-digit `since` with HTTP `400`, and unknown `matchId` with HTTP `404`.

- **No `since`:** client joins directly in `live` mode with `lastSentSeq = null`.
- **With `since`:**
  1. Add client in `buffering` mode with `lastSentSeq = since` and an empty `queue`.
  2. Query `getBallsSince(matchId, since)` ascending and send each ball with `seq > client.lastSentSeq`, updating `lastSentSeq`.
  3. Flush `client.queue`, skipping entries with `seq <= client.lastSentSeq`, updating `lastSentSeq`.
  4. Clear queue and switch to `live` mode.

In `live` mode, `broadcastBall` serializes `{ type: "ball", ...ball, seq, sentAt }` **once** per broadcast, skips any client where `lastSentSeq !== null && ball.seq <= client.lastSentSeq`, sends, and updates `lastSentSeq`.

`broadcastChat` (`{ type: "chat", ... }`) and `broadcastCommentary` (`{ type: "commentary", seq, text }`) bypass the ball queue and never alter `lastSentSeq`.

Heartbeat pings run every `30 s`; sockets that fail to reply with `pong` are terminated and removed.

On the client (`useMatchStream.js`): ignores `seq <= lastSeen`, refills gaps via `GET /api/matches/demo/balls?since=`, refetches `/api/matches` on innings/cycle/over transitions, and reconnects using exponential backoff (1 s up to 30 s) with jitter.

## Prediction Locking & Scoring

- `nextOver` is the first over with no delivery yet (`state.overStarted === false` means the current over is open; once any delivery—including a wide or no-ball—is bowled, `overStarted` becomes `true` and the next over is open).
- When `nextOver` is `{ innings: 1, over: 1 }` during innings 2, the server stores `cycle: match.cycle + 1`.
- `placePrediction` runs inside `runInMatchQueue(matchId, ...)` so no delivery can start the target over between the lock check and `Prediction.create`.
- Duplicate, wrong, or locked overs return `409`.
- Scoring uses all runs (`runsBat + extras`): `10` exact, `3` adjacent bucket, `0` otherwise.
- `updateMany` filters by `points: null`, making scoring idempotent.
- Early innings end scores the short over on runs made and voids predictions for `over > lastPlayedOver` with `0`.
- On server startup, `scorePendingPredictions` scores completed unscored overs and voids skipped overs.
- Leaderboard aggregates scored predictions per user and projects only `userId`, `name`, and `points`.

## AI Grounding & Fallbacks

`server/src/providers/llm.js` calls Gemini (`thinkingConfig: { thinkingLevel: "MINIMAL" }`, no `temperature`/`topP`/`topK`, joining non-thought text parts) and falls back to Groq (`reasoning_effort: "low"`). Default timeout is `2500 ms` per provider; failures log provider name, HTTP status/timeout/empty/error, and a short message without keys or headers. Returns `null` if both fail.

- **Commentary (`commentaryService.js`):** Every ball starts with pure `templateLine(ball)`. On over/innings end, if at least one WS client is connected, one unawaited `generate(..., { timeoutMs: 8000 })` call requests `{"<seq>":"<line>"}` from ball data only. Invalid JSON is ignored. Any line containing a number not present in that ball's data is rejected, keeping the template. Accepted lines are saved and broadcast as `{ type: "commentary", seq, text }`.
- **Moderation (`chatService.js`):** Local English/Hindi/Hinglish blocklist runs first, then LLM moderation with user text JSON-escaped inside `<message>` tags as untrusted data. Blocked messages return `422`. If the LLM returns `null`, the blocklist still applies.
- **Ask the Match (`askService.js`):** Refuses predictions/opinions and runs regex classification first. Only ambiguous questions call the LLM to select a whitelisted query (`score`, `run_rate`, `overs`, `wickets`, `target`, `top_scorer`, `batter_runs`, `best_bowler`, `last_over`, `leaderboard`, `none`) and a player name validated against match players. Code computes every number from the current cycle in MongoDB and fills a template. If the LLM is down, regex still works.

## Trade-offs & Known Limits

- **Shared ball/prediction queue:** predictions share the per-match queue (`runInMatchQueue`) with ball writes, so a burst of predictions can delay the next ball.
- **Single instance:** The simulator, `matchQueues`, WebSocket client map, and rate limiters all live in one Node process. Horizontal scaling (e.g. Redis pub/sub via `REDIS_URL`) is not implemented.
- **In-memory rate limits:** `createRateLimiter` resets on restart and is not shared across instances.
- **Post-over commentary:** Enriched commentary arrives after the over finishes (never ahead of time), so live viewers first see `templateLine(ball)` and then see the row update if the LLM returns valid grounded text.
- **Ball retention:** Only the last `10` cycles of `Ball` documents are kept to stay within small MongoDB tiers. Predictions are never pruned.
- **Free-tier limits:** LLM quotas and cold-start sleep on Render free tier can affect availability and latency; templates and regex fallbacks keep core features working without the LLM.

## What Breaks First at 100,000 Fans

1. **Single-process broadcast CPU and outbound bandwidth:** Fanning out each ball every 2.5 s to 100k WebSockets saturates one Node event loop and NIC.
2. **Reconnect storms:** Simultaneous disconnects trigger 100k MongoDB replay queries (`seq > since`).
3. **In-memory state:** Per-instance rate limits, `matchQueues`, and local client tracking prevent scaling out directly behind a load balancer.

Typical next steps: multiple stateless WS hub instances behind a load balancer, Redis pub/sub from the single simulator writer, an in-memory ring buffer of recent balls for replay, smaller WS payloads, and shared rate limiting.
