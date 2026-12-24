# Rules for Krikbuzz Live

- docs/01_ARCHITECTURE.md is the starting design. If you see a better way, say why and ask before changing it.
- Layers: routes -> controllers -> services -> models/providers. Controllers never touch the database; services never touch req/res.
- Contract (never rename): GET /api/health; POST /api/auth/signup, /api/auth/login; GET /api/matches; GET /api/matches/:id/balls?since=; WS /ws?matchId=&since= (ball = {type:"ball", seq}); POST /api/matches/:id/predictions, /chat, /ask, /simulate (admin); GET /api/matches/:id/leaderboard. Demo match id "demo".
- JavaScript only: Express, ws, Mongoose, React + Vite, Zod, Vitest.
- Simple readable code. The owner must explain every line: no clever abstractions, no new dependency without saying why.
- Do only the task asked. No unrelated refactors or rewrites of working files.
- Validate all input on the server. Never commit secrets.
- LLM calls never block the ball feed and always have a fallback.
- Don't run the browser agent. Give me commands to run unless I ask you to run them.
- Keep replies short.
