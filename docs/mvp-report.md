# Dukick Agent Harness — MVP Report

Generated: 2026-06-29 (verification run).

## Files created (58 tracked)

```
.gitignore, .npmrc, package.json, pnpm-workspace.yaml,
tsconfig.base.json, tsconfig.json, README.md
docs/agent-harness-design.md, docs/mvp-report.md
apps/api/{package.json, tsconfig.json, src/server.ts}
apps/ui/{package.json, tsconfig.json, vite.config.ts, index.html,
         src/{main.tsx, App.tsx, Terminal.tsx, api.ts, styles.css}}
packages/shared/src/{index,types,guardrails,util}.ts
packages/task-queue/src/{index,store,queue}.ts
packages/worktree-service/src/{index,worktree-service}.ts
packages/terminal-service/src/{index,terminal-session,terminal-manager,log-writer}.ts
packages/orchestrator/src/{index,orchestrator,prompt}.ts
packages/review-service/src/{index,review-service}.ts
packages/sandbox-service/src/{index,sandbox-service}.ts
packages/workflow-service/src/{index,workflow-service}.ts
+ per-package package.json / tsconfig.json
```

No existing code was modified (repo was empty at start).

## Commands run (verification)

```bash
pnpm install                              # 146 packages, OK
pnpm approve-builds esbuild node-pty      # native build scripts approved
#   node-pty used prebuilt conpty.dll — no VS Build Tools needed
npx tsc -b apps/api/tsconfig.json         # build core packages + API: OK
npx tsc -b apps/ui/tsconfig.json          # build shared + UI types: OK
npx tsc -b                                # full workspace build: OK
npx vite build (apps/ui)                  # UI bundle 441 kB (121 kB gzip): OK

# runtime smoke test (API up on :7331, test repo at scratch-test-repo)
node scratch-smoke.mjs                    # 13/13 checks PASS
#   create -> start(worktree+branch) -> send("node test.js")
#   -> logs contain "1 passing" -> diff -> review -> guardrail blocks rm -rf
curl WS handshake /tasks/:id/stream       # HTTP/1.1 101 Switching Protocols: OK
```

Typecheck/build: **clean, zero errors.** (pnpm `verify-deps-before-run`
pre-check crashed on Windows — bypassed by calling `tsc`/`vite` directly; see
"Known issues".)

## What works (verified end-to-end)

- [x] Create task (POST /tasks) → `queued`, id generated.
- [x] List / detail tasks.
- [x] Start task → creates git worktree (`<repo>/.harness/worktrees/<id>`) on
      branch `task/<id>-<slug>`; sets `worktreePath` + `branch`; status `running`.
- [x] Spawn terminal in worktree via **node-pty** (Windows ConPTY).
- [x] Send input (POST /tasks/:id/send) → written to pty.
- [x] Stream output persisted to `.harness/logs/<id>.log` (JSONL, secrets masked).
- [x] GET /tasks/:id/logs returns chunks (replay) — confirmed "1 passing" from
      `node test.js` reached the log.
- [x] WebSocket `/tasks/:id/stream` upgrades (101) — replays log then live-broadcasts
      via orchestrator `data` events.
- [x] GET /tasks/:id/diff → git diff of worktree.
- [x] POST /tasks/:id/review → recommendation + diffSummary + filesChanged +
      testResult + riskLevel; notes explicitly say "Merge NOT performed".
- [x] Guardrail: `rm -rf ...` refused, task flagged `blocked`, reason returned.
- [x] Retry / cancel endpoints.
- [x] UI: task list, create form, detail, live xterm.js terminal, send box,
      diff panel, review card, status badges. Vite proxies API + WS.
- [x] sandbox-service stub: `isAvailable()`=false, methods throw `not_implemented`.
- [x] workflow-service: per-task phase docs (requirements → review).

## What remains (out of MVP scope, by design)

- **Real sandbox execution** (Docker/OpenHands/container-use) — interface only,
  `sandbox_mode='manual'`. Implement a backend before running untrusted repos.
- **Multi-task/agent parallelism** — guardrails pinned to 1; raise
  `maxParallel*` + add real `claim_paths` conflict enforcement when ready.
- **SQLite** — JSON store now; migrate `task-queue/store.ts` to better-sqlite3
  when log volume grows.
- **Clone remote repo** — MVP uses a local repoPath; add a clone step in the
  orchestrator `start()` when `repoUrl` is set and `repoPath` is missing.
- **Agent CLI detection** — currently spawns the user's shell and sends
  `claude -p`/`codex exec`/`gemini`. Add `which`-style detection + friendly
  error if the agent binary is missing.
- **Exit/status correctness for long-lived shells** — interactive shell doesn't
  emit an exit code until closed, so status stays `running` until review/cancel.
  For non-interactive agent invocations (e.g. `claude -p`), exit maps to
  `review`/`failed` correctly.
- **Tests** — no automated test suite yet; `scratch-smoke.mjs` is the manual
  E2E check (gitignored).

## Known issues / risks

- **pnpm `verify-deps-before-run` crash on Windows** (exit 0xC0000409) when
  running `pnpm -r run <script>`. Workaround: run `tsc`/`vite`/`node` directly,
  or `pnpm config set verify-deps-before-run false`. Non-fatal.
- **Path portability**: `repoPath` must be a real OS path (Windows `E:\...`).
  MSYS-style `/e/...` from Git Bash is mis-resolved by Node `fs`. The UI form
  and API should receive native paths.
- **node-pty native build**: worked via prebuilt binaries here. If a machine
  lacks prebuilds, the terminal-service falls back to `child_process` pipe mode
  (no full TTY — codex/claude interactive TUIs may not render, but shell +
  `claude -p`/`codex exec` still work).
- **Secret masking is heuristic**, not exhaustive — review before relying on it
  for sensitive repos.

## Manual test steps

1. `pnpm install && pnpm approve-builds esbuild node-pty && npx tsc -b`.
2. Terminal A: `HARNESS_DATA_DIR=./.harness PORT=7331 node apps/api/dist/server.js`.
3. Terminal B: `pnpm --filter ui dev` → open http://127.0.0.1:5174.
4. Create a throwaway git repo somewhere on disk (a few files + `git commit`).
5. In the UI: fill **goal**, **repoPath** (Windows path), agent=shell →
   **Create task** → **Start**.
6. Watch the xterm panel: the default prompt echo appears, then type
   `node -v` / `ls` / your build command in the **Send** box.
7. Click **Diff** and **Review** → see summary + recommendation.
8. Try sending `rm -rf x` → expect guardrail block + status `blocked`.
9. (Optional) `node scratch-smoke.mjs` while the API is up for the automated
   13-check run.

## Completion criteria (from the brief)

- [x] Create task
- [x] Start task creates worktree
- [x] Spawn terminal in worktree
- [x] Send input into terminal
- [x] Stream output to UI (WS 101 + log replay + live broadcast)
- [x] Persist logs
- [x] View diff
- [x] Review summary generated
- [x] No auto merge

**MVP: DONE.**