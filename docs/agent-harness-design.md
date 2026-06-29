# Dukick Agent Harness — Technical Design (MVP)

> Mục tiêu: một repo chính `dukick-agent-harness` điều phối AI coding agents
> (Claude Code, Codex CLI, Gemini CLI, OpenHands, container-use) theo mô hình
> backlog + terminal + sandbox. Học **kiến trúc** từ Backlog/dmux/OpenHands,
> **không clone source** của chúng. Ban đầu: 1 repo, 1 task, 1 agent. Không
> auto merge, không auto push, mọi thay đổi phải có report và user duyệt cuối.

---

## 1. Mục tiêu MVP

User đưa một GitHub repo hoặc repo local. Hệ thống:

1. Clone hoặc nhận repo local.
2. Tạo task "setup and run repo".
3. Tạo git worktree riêng cho task.
4. Spawn terminal trong worktree đó.
5. Gửi prompt/lệnh cho Claude hoặc Codex.
6. Agent tự detect stack (Node/Python/PHP/Go…).
7. Agent chạy install/build/test/run.
8. Lỗi → retry tối đa 3 vòng.
9. Lưu toàn bộ logs.
10. Review diff/log/test result.
11. Xuất report cuối cùng:
    - Repo chạy được chưa?
    - Đã chạy lệnh gì?
    - Lỗi gì?
    - Đã sửa file nào?
    - Test/build pass hay fail?
    - Có nên merge không?

### Tiêu chí hoàn thành MVP

- Tạo được task.
- Start task → tạo được worktree.
- Spawn được terminal trong worktree.
- Send được input vào terminal.
- Stream được output ra UI.
- Lưu được logs.
- Xem được diff.
- Tạo được review summary.
- Không auto merge.

---

## 2. Module Architecture

Monorepo `pnpm` workspaces:

```
dukick-agent-harness/
  apps/
    api/              # Fastify backend: REST + WebSocket
    ui/               # React + Vite + xterm.js dashboard
  packages/
    orchestrator/     # Nhận goal → tạo task → gọi service theo flow
    task-queue/       # Task store (JSON), status, retry, claim_paths
    worktree-service/# git worktree + branch + diff (simple-git)
    terminal-service/# spawn shell/codex/claude (node-pty) + stream + log
    sandbox-service/  # Adapter stub cho OpenHands/container-use (MVP: interface)
    review-service/   # git diff + logs → review summary, KHÔNG merge
    workflow-service/ # Lưu docs theo phase AI DevKit
    shared/           # Types (Task, RunLog, Review), config, guardrails
  docs/
  .harness/           # runtime: worktrees/, logs/, store/ (gitignored)
```

Phụ thuộc:

- `apps/api` phụ thuộc `orchestrator`, `task-queue`, `worktree-service`,
  `terminal-service`, `review-service`, `sandbox-service`, `shared`.
- `apps/ui` phụ thuộc `shared` (types).
- `orchestrator` phụ thuộc `task-queue`, `worktree-service`, `terminal-service`.

Lý do tách package: ranh giới module rõ (giống Backlog), dễ test độc lập, dễ
thay adapter (sandbox) sau này mà không động core. MVP giữ mỗi package gọn,
chỉ triển khai đúng scope.

---

## 3. Data Model (MVP)

### Task

| field | type | ghi chú |
|---|---|---|
| id | string (ulid) | |
| title | string | |
| goal | string | prompt/đích |
| repoUrl | string? | github url (nếu remote) |
| repoPath | string | path repo local (đã clone/có sẵn) |
| worktreePath | string? | `.harness/worktrees/{id}` |
| branch | string? | `task/{id}-{slug}` |
| agent | 'claude' \| 'codex' \| 'shell' \| 'gemini' | |
| status | TaskStatus | xem §5 |
| retryCount | number | max 3 |
| claimPaths | string[] | vùng code đã claim |
| prompt | string? | prompt đã gửi cho agent |
| createdAt | ISO string | |
| updatedAt | ISO string | |

### RunLog

| field | type | ghi chú |
|---|---|---|
| id | string | |
| taskId | string | |
| command | string | lệnh/input gửi vào terminal |
| output | string | stdout/stderr gộp |
| exitCode | number? | |
| createdAt | ISO string | |

Lưu trữ: tasks/reviews trong JSON (`store/tasks.json`, `store/reviews.json`);
RunLog append-only vào `.harness/logs/{taskId}.log` (json-lines) + metadata
trong `store/runlogs.json`.

### Review

| field | type | ghi chú |
|---|---|---|
| id | string | |
| taskId | string | |
| diffSummary | string | tóm tắt git diff (files, +/-, chunks) |
| testResult | 'pass' \| 'fail' \| 'unknown' | |
| riskLevel | 'low' \| 'medium' \| 'high' | |
| recommendation | ReviewRecommendation | xem §7 |
| notes | string | |
| status | 'pending' \| 'reviewed' | |

---

## 4. API Design (MVP)

REST + WebSocket trên Fastify.

| Method | Path | Mô tả |
|---|---|---|
| POST | /tasks | Tạo task (body: title, goal, repoUrl?, repoPath, agent) |
| GET | /tasks | List task |
| GET | /tasks/:id | Detail |
| POST | /tasks/:id/start | Chạy task flow (worktree → terminal → prompt) |
| POST | /tasks/:id/send | Gửi input vào terminal hiện tại |
| POST | /tasks/:id/cancel | Huỷ task + dừng terminal (không xoá worktree) |
| POST | /tasks/:id/retry | retryCount++ và start lại (nếu < retry_limit) |
| GET | /tasks/:id/logs | Đọc RunLog (json-lines) |
| GET | /tasks/:id/diff | git diff của worktree |
| POST | /tasks/:id/review | Sinh review summary |
| WS | /tasks/:id/stream | Stream terminal output realtime |

### Lệnh nguy hiểm — guardrail

Trước khi `send` input vào terminal, kiểm tra blocklist:
`git reset --hard`, `git push --force`, `rm -rf`, `drop table`, `drop database`,
`truncate`, `git commit`, `git push`, `git merge`, `chmod -R`, `> /dev/sd*`,
xóa thư mục repo chính…

Nếu khớp → **không gửi**, đánh dấu task `blocked`, ghi log lý do, trả về lỗi
cho user. Không tự ý chạy. (Whitelist có thể config sau.)

---

## 5. Task Lifecycle

```
queued ──start──▶ running ──done─▶ review ──reviewed─▶ done
  │                  │
  │                  ├──error──▶ failed ──retry(<3)──▶ running
  │                  │                └─retry(≥3)──▶ blocked
  └──cancel──────────────────────────────▶ cancelled
```

- `queued`: vừa tạo, chưa start.
- `running`: terminal đang chạy trong worktree.
- `blocked`: gặp lệnh nguy hiểm / đợi user, hoặc retry hết hạn.
- `failed`: terminal exit != 0 hoặc agent báo lỗi.
- `review`: agent báo xong, chờ review.
- `done`: user đã duyệt.
- `cancelled`: user huỷ.

Guardrails: tại một thời điểm **max 1 task running**, **max 1 agent**,
**max 1 repo**. Start chặn nếu đã có task running.

---

## 6. Worktree Lifecycle

1. `POST /tasks/:id/start` → nếu `worktreePath` null:
   - branch = `task/{id}-{slug(title)}`.
   - `git worktree add .harness/worktrees/{id} -b {branch}` từ repo gốc.
2. Terminal spawn với `cwd = worktreePath`.
3. Diff: `git diff` trong worktree (so với branch gốc / HEAD).
4. Cleanup: chỉ tạo **function an toàn** `cleanupWorktree(taskId)` — MVP không
   tự gọi. Yêu cầu user confirm. Không bao giờ xoá repo chính, chỉ xoá worktree
   + branch task (và cũng chỉ khi user duyệt).

Branch format: `task/{taskId}-{slug}`. Slug = title slugify, max 40 ký tự.

---

## 7. Terminal Lifecycle

1. Spawn trong worktree: `node-pty` spawn shell (cmd/bash/zsh tuỳ OS) với
   `cwd = worktreePath`, env kế thừa.
2. Nếu `agent == 'codex'|'claude'|'gemini'` → spawn trực tiếp binary đó với
   prompt mode (vd `codex exec`, `claude -p`) nếu có; ngược lại spawn shell
   rồi `send` lệnh `agent "<prompt>"`.
3. `send(input)`: ghi vào pty. Qua guardrail blocklist trước.
4. Output stream: pty `onData` → WS broadcast cho subcribers của `:id` +
   append vào `.harness/logs/{taskId}.log` (json-lines: {ts, stream, data}).
5. `stop()`: pty.kill(). Không xoá worktree.
6. Exit: ghi exitCode → RunLog → status `failed` (exit!=0) hoặc `review`
   (exit 0). Đếm retry nếu `failed`.
7. Attach lại: WS `/tasks/:id/stream` replay log file rồi stream tiếp (MVP:
   replay toàn bộ log, append tiếp).

---

## 8. Review Flow

`POST /tasks/:id/review` (chỉ khi status ∈ {review, failed, running-done}):

1. `review-service` đọc `git diff` của worktree (files changed, +/- lines,
   chunks) → `diffSummary`.
2. Đọc RunLog cuối → rút lệnh đã chạy, lỗi, exitCode.
3. `testResult`: parse log cho `passing|failing|PASS|FAIL|exitCode 0` (heuristic
   MVP, không hoàn hảo).
4. `riskLevel`: cao nếu có thay đổi file ngoài scope goal, hoặc diff lớn, hoặc
   lệnh nguy hiểm từng bị block.
5. `recommendation`:
   - `ready_for_human_review`: exit 0, diff nhỏ, test pass.
   - `needs_fix`: exit !=0 hoặc test fail.
   - `blocked`: có lệnh nguy hiểm bị block / retry hết hạn.
   - `unsafe`: thay đổi đáng ngờ (env, secret, infra).
6. **Không auto merge.** Review chỉ là gợi ý; merge/push do user quyết.

---

## 9. Workflow Service (AI DevKit phases)

Lưu docs theo phase cho mỗi task (JSON, optional MVP):

```
Requirements → Design → Planning → Implementation → Testing → Review
```

MVP: chỉ tạo stub lưu `workflow.json` per task với các phase rỗng, có API ghi
note per phase. Không cản trở MVP chính.

---

## 10. Risk & Guardrails

| Rủi ro | Giảm thiểu |
|---|---|
| node-pty native build fail trên Windows | Fallback `child_process.spawn` + pipe; terminal không full TTY nhưng đủ cho MVP. Detect khi import fail. |
| 2 agent sửa cùng vùng code | `claimPaths` + max_parallel_tasks=1 (MVP chỉ 1 task chạy). |
| Xoá repo chính / destructive | Blocklist lệnh + không bao giờ `rm` ngoài worktree + cleanup cần user confirm. |
| Leak secret trong log | Quét output stream cho pattern `.env`/`SECRET=`/`TOKEN=`/`API_KEY=`/`AKIA…` → mask `***` trước khi log/stream. |
| Agent tự commit/push/merge | Blocklist `git commit|push|merge` trong `send`. Prompt mặc định cấm. |
| Repo lạ phá máy | `sandbox_mode=manual`: MVP KHÔNG tự chạy sandbox; sandbox-service chỉ interface. User tự quyết định khi nào dùng Docker/OpenHands. |
| Retry vô hạn | `retry_limit=3`, hết → `blocked`. |

### Config guardrails (hardcode MVP, file sau)

```ts
{
  maxParallelRepos: 1,
  maxParallelTasks: 1,
  maxParallelAgents: 1,
  retryLimit: 3,
  autoMerge: false,
  sandboxMode: 'manual',
}
```

### Blocklist (regex, không phân biệt hoa thường)

```
git\s+reset\s+--hard
git\s+push(\s+--force|-f)?
git\s+commit\b
git\s+merge\b
git\s+rebase\b
rm\s+-rf\b
drop\s+(table|database)\b
truncate\s+table\b
chmod\s+-R\b
:\(\)\s*\{\s*:.*;\s*\};   # fork bomb pattern
```

Whitelist cho phép đọc-only: `git status|diff|log|branch|worktree list`, `ls`,
`cat`, `npm run`, `pnpm`, `python`, `go test`… (chỉ hướng dẫn, MVP không ép
whitelist — chỉ block blocklist).

---

## 11. Stack

- Node.js 20+ / TypeScript 5.
- Backend: Fastify + `@fastify/websocket` + `@fastify/cors`.
- Terminal: `node-pty` (fallback `child_process`).
- Git: `simple-git`.
- UI: React 18 + Vite + xterm.js + `@xterm/addon-fit` + WebSocket.
- Storage: JSON (`lowdb`-style tự viết) + append-only log files.
- Monorepo: `pnpm` workspaces.
- Ulid cho id.

---

## 12. Out of scope (MVP)

- Đa task/đa agent song song (cấu hình sẵn = 1).
- Sandbox Docker/OpenHands thực thi (chỉ interface).
- Auto merge / auto push / auto branch cleanup.
- Auth/đa user (single-user local).
- SQLite (chuyển sang sau).
- Tự detect secret trong file (chỉ mask trong log stream).