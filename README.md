# Dukick Agent Harness

A single-repo **Agent Harness / Control Plane** that orchestrates AI coding
agents (Claude Code, Codex CLI, Gemini CLI, OpenHands, container-use) using a
backlog-style task queue, dmux-style per-task terminal + git worktree, and an
opt-in OpenHands/container-use-style sandbox stub.

Architecture is *learned* from Backlog / dmux / OpenHands — their source is NOT
cloned into this repo. MVP runs **1 repo, 1 task, 1 agent** to avoid slowness
and conflicts. **No auto merge, no auto push** — every change needs a report
and human sign-off.

## Layout

```
apps/
  api/   Fastify backend (REST + WebSocket), wires all services
  ui/    React + Vite + xterm.js dashboard
packages/
  shared/            types, config, guardrails (blocklist + secret masking)
  task-queue/        Task store (JSON), status, retry, claim_paths
  worktree-service/  git worktree + branch + diff (simple-git)
  terminal-service/  node-pty spawn + stream + logs (child_process fallback)
  orchestrator/      start flow: worktree -> terminal -> prompt
  review-service/    git diff + logs -> review summary (no merge)
  sandbox-service/   interface stub for Docker/OpenHands (manual mode)
  workflow-service/  AI DevKit phase docs (requirements -> ... -> review)
docs/
  agent-harness-design.md
```

## Quick start

```bash
pnpm install
pnpm approve-builds esbuild node-pty   # native build scripts (one-time)

# build all packages
npx tsc -b

# run backend (dev) — uses tsx
pnpm --filter api dev          # http://127.0.0.1:7331

# run UI (dev) — vite proxies /api and /tasks ws to the backend
pnpm --filter ui dev           # http://127.0.0.1:5174
```

Run from compiled output instead of dev:

```bash
HARNESS_DATA_DIR=./.harness PORT=7331 node apps/api/dist/server.js
```

## API (MVP)

| Method | Path |
|---|---|
| POST | /tasks |
| GET | /tasks |
| GET | /tasks/:id |
| POST | /tasks/:id/start |
| POST | /tasks/:id/send |
| POST | /tasks/:id/cancel |
| POST | /tasks/:id/retry |
| GET | /tasks/:id/logs |
| GET | /tasks/:id/diff |
| POST | /tasks/:id/review |
| GET | /tasks/:id/review |
| WS   | /tasks/:id/stream |
| GET  | /tasks/:id/workflow (+ POST) |
| GET  | /sandbox |

## Guardrails (hardcoded MVP)

- `maxParallelRepos/Tasks/Agents = 1`
- `retryLimit = 3`, then `blocked`
- `autoMerge = false`, `sandboxMode = 'manual'`
- Blocked command patterns: `git reset --hard`, `git push (-f|--force)`,
  `git commit|merge|rebase|branch -D`, `rm -rf`, `drop table/database`,
  `truncate`, `chmod/chown -R`, fork-bomb, `mkfs`, `dd if=/dev/...`
- Secrets masked in logs/stream (env assignments, AWS keys, GitHub tokens,
  Bearer tokens, `.env`-style echoes).

See `docs/agent-harness-design.md` for the full design and `docs/mvp-report.md`
for the verification report.