# Architecture (proposed design)
A starting proposal. Improve it when research or testing gives a reason, and record the trade-off. The final repo ARCHITECTURE.md must describe what was actually built.

## Stack
JavaScript only, so every line is explainable: Node + Express + `ws` + Mongoose; React + Vite (mobile-first); MongoDB Atlas M0; bcrypt + JWT; Zod for validation; Vitest + Supertest.
Deploy: ONE Render web service (region Singapore) serving API, WebSocket and the built React app. One URL, no CORS. Atlas in the same region.

## Flow
```mermaid
flowchart LR
  Sim[Simulator: single writer] --> Eng[Scoring engine, pure functions]
  Eng --> DB[(MongoDB)]
  Eng --> Hub[WebSocket hub]
  Hub --> Fans[Fan browsers]
  Sim -. over plan .-> AI[AI worker, async]
  AI --> DB
  API[Express REST] --> DB
  API --> AI
  Hub <-. optional .-> Redis[(Redis pub/sub)]
```

## Layers
routes -> controllers -> services -> models (database) and providers (LLM, Redis)
- routes: URL, middleware (auth, role, validation, rate limit).
- controllers: read the request, call a service, send the status and response. No database calls.
- services: all business rules (predictions lock, scoring, chat, ask). No req/res.
- models: Mongoose schemas and indexes. No separate repository layer; it adds files without benefit at this size.
- The simulator and WebSocket hub call the same services, so REST and realtime share one set of rules.
- engine: pure scoring functions, no I/O, easy to unit test.

Folders: server/src/{routes, controllers, services, models, providers, engine, sim, ws, middleware}, server/test, web/src, scripts/load50.js

## Data model
- users: email (unique), passwordHash, name, role (fan|admin), createdAt
- matches: _id "demo", teams, cycle, innings, state (runs, wickets, legalBalls, batters, bowler, target)
- balls: matchId, seq, cycle, innings, over, ballInOver, striker, bowler, runsBat, extras, extraType, wicket, scoreAfter, commentary. Unique (matchId, seq)
- predictions: matchId, cycle, innings, over, userId, bucket, points|null. Unique (matchId, cycle, innings, over, userId)
- chats: matchId, userId, name, text, createdAt

`seq` never resets, even when the match loops. `cycle` increments each loop; the server adds it, so the request body stays {innings, over, bucket}.

## Realtime (the 20-point part)
Write order per ball: compute -> save to DB -> update state -> broadcast -> commentary later.
Use a recursive setTimeout (~2.5 s), so ticks never overlap. On restart, resume from the last saved seq and state. If an insert hits a duplicate seq, reload the state and continue.

Connect with `since`:
1. Add the socket to the hub in "buffering" mode (live balls queue up).
2. Query balls with seq > since, ascending, and send them.
3. Flush the queue, skipping seq <= last sent.
4. Switch to live.
No `since` means live only.

Client: ignore seq <= lastSeq; if seq jumps past lastSeq+1, refetch over REST; reconnect with exponential backoff and jitter. Server pings every 30 s and drops dead sockets. Serialize each message once, then send to all.

Retention: keep the last ~10 cycles of balls (M0 is 512 MB and ~28,800 balls/day would fill it before 31 Jan). Predictions are never pruned.

## Scoring rules
Wides and no-balls add runs but are not legal balls. Overs show as floor(legal/6).(legal%6). Run rate = runs*6/legal, 0 when legal = 0.

## Predictions
Only the next over is open, and the match API returns it as nextOver {innings, over}. If an innings ends early, predictions for overs that never happen are voided; the next innings' first over may get no window, because balls cannot pause. When its first delivery starts, it is locked (server check, not UI). Duplicate -> 409 (unique index). Locked -> 409. After the over: 10 exact, 3 adjacent bucket, else 0. An over cut short by innings end is scored on runs made. Leaderboard = sum of points per user.

## AI: free quota is the main constraint
28,800 balls/day; Gemini free tier reportedly ~20/day on Flash and ~500/day on Flash-Lite. So never call once per ball.
- Provider chain: Gemini Flash-Lite -> Groq (gpt-oss-20b) -> code template. Model names in env vars.
- Save a pure `templateLine(ball)` with every ball so commentary is never empty.
- When an over or innings ends, and at least one WebSocket client is connected, fire ONE unawaited LLM call (8 s timeout; default stays 2.5 s) returning JSON `{"<seq>": "<line>"}` for that over's balls.
- Call the LLM only when at least one WS client is watching; otherwise keep the template.
- Input is ball data only. Reject any line containing a number not in that ball's data and keep the template.
- Save accepted lines and broadcast `{type:"commentary", seq, text}` without changing `lastSentSeq` / `lastSeq`. The ball queue and feed never wait.

## Ask the match
question -> pick ONE whitelisted query (regex first, LLM classifier as fallback) -> code computes from DB -> answer built from a template.
Queries: score, run rate, top scorer, best bowler, a batter's runs, wickets, last over, required rate, leaderboard.
No match -> polite refusal. The LLM never produces numbers, so it cannot invent them.

## Chat and moderation
Sliding window in memory, 5 per 10 s per user -> 429. Local English/Hindi/Hinglish blocklist first, then LLM classifier; blocked -> 422. If the LLM is down, the blocklist still applies. Render text as text (no HTML).

## Security
bcrypt hashes; JWT with expiry; role read on the server; signup ignores `role`; admin seeded from env; rate limit on auth and ask; secrets only in env.

## Scaling (G1 and the walkthrough)
With REDIS_URL set, the one instance running the simulator publishes and every instance fans out to its own sockets. Demo with docker compose (2 instances); keep it off in production, since ~864k publishes/month exceeds Upstash's 500k free commands.

What breaks first at 100,000 fans: a single Node process's CPU and outbound bandwidth during each broadcast, then reconnect storms hitting replay queries, then in-memory rate limits across instances. Fixes: many stateless hub instances behind a load balancer, Redis pub/sub, an in-memory ring buffer of recent balls for replay, jittered backoff, smaller payloads.

## Keeping it up until 31 Jan
Render free sleeps after 15 idle minutes: ping /api/health every 5 minutes (e.g. UptimeRobot). Run only this one free service so the 750 monthly hours last. Watch the 5 GB monthly bandwidth.

## Voice Ask (bonus)
The browser Web Speech API is the cheapest route but works unevenly across browsers: feature-detect it and always keep typed input. If it proves unreliable, send recorded audio to Groq Whisper (check current free limits).
