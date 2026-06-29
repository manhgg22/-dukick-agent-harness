import { EventEmitter } from 'node:events';
import type { HarnessConfig, RunLogEntry, Task } from '@dukick/shared';
import { checkCommand, genId, nowIso } from '@dukick/shared';
import { TaskQueue } from '@dukick/task-queue';
import { WorktreeService } from '@dukick/worktree-service';
import { TerminalManager } from '@dukick/terminal-service';
import { buildAgentInvocation, buildDefaultPrompt } from './prompt.js';

/** Coordinates the task start flow:
 *  1. validate task status (queued|failed) and no other task running
 *  2. create git worktree (+ branch) for the task
 *  3. spawn a terminal in the worktree
 *  4. send the default prompt to the agent
 *  5. stream output via events; on exit set status review|failed and bump retry
 *
 *  Events:
 *   - 'data'  (taskId, chunk: string)
 *   - 'exit'  (taskId, exitCode|null)
 *   - 'status'(taskId, status)
 *   - 'blocked'(taskId, reason)  — guardrail hit
 *   - 'error' (taskId, err) */

export interface OrchestratorDeps {
  config: HarnessConfig;
  queue: TaskQueue;
  terminal: TerminalManager;
  /** root dir for .harness (worktrees+logs+store). Defaults to repoPath/.harness. */
  harnessRootFor: (task: Task) => string;
  logDir: string;
}

export class Orchestrator extends EventEmitter {
  constructor(private deps: OrchestratorDeps) {
    super();
  }

  /** Send input to a task's terminal after guardrail check.
   *  Throws on guardrail block (and marks task blocked). */
  async send(taskId: string, input: string): Promise<boolean> {
    const { queue, terminal } = this.deps;
    const task = await queue.get(taskId);
    if (!task) throw new Error(`Task ${taskId} not found`);

    const guard = checkCommand(input);
    if (guard.blocked) {
      await queue.setStatus(taskId, 'blocked');
      this.emit('blocked', taskId, guard.reason);
      throw new Error(`Blocked by guardrail: ${guard.reason}`);
    }

    const ok = terminal.send(taskId, input + '\n');
    if (ok) {
      const entry: RunLogEntry = {
        id: genId('log'),
        taskId,
        command: input,
        output: '',
        createdAt: nowIso(),
      };
      await queue.appendRunLog(entry);
    }
    return ok;
  }

  async start(taskId: string): Promise<Task> {
    const { queue, terminal } = this.deps;
    const task = await queue.get(taskId);
    if (!task) throw new Error(`Task ${taskId} not found`);
    if (task.status === 'running') throw new Error('Task already running');

    // 1) create worktree (idempotent)
    if (!task.worktreePath) {
      const info = await WorktreeService.create({
        taskId: task.id,
        title: task.title,
        repoPath: task.repoPath,
      });
      await queue.update(task.id, { worktreePath: info.worktreePath, branch: info.branch });
      task.worktreePath = info.worktreePath;
      task.branch = info.branch;
    }
    const worktreePath = task.worktreePath!;

    // 2) spawn terminal in worktree (shell; we'll send agent invocation as input)
    const session = await terminal.spawn({
      taskId: task.id,
      cwd: worktreePath,
      logDir: this.deps.logDir,
    });
    session.on('data', (chunk: string) => this.emit('data', task.id, chunk));
    session.on('exit', (code: number | null) => this.handleExit(task.id, code));

    await queue.setStatus(task.id, 'running');
    this.emit('status', task.id, 'running');

    // 3) send default prompt via agent invocation
    const prompt = task.prompt || buildDefaultPrompt(task);
    const invocation = buildAgentInvocation(task, prompt);
    await this.send(task.id, invocation);

    const updated = (await queue.get(task.id))!;
    return updated;
  }

  private async handleExit(taskId: string, code: number | null): Promise<void> {
    const { queue } = this.deps;
    const task = await queue.get(taskId);
    if (!task) return;
    if (code === 0) {
      await queue.setStatus(taskId, 'review');
      this.emit('status', taskId, 'review');
    } else {
      await queue.setStatus(taskId, 'failed');
      this.emit('status', taskId, 'failed');
      // retry handled explicitly via POST /retry; do not auto-bump here.
    }
    this.emit('exit', taskId, code);
  }

  /** Manual retry: bump count, reset to queued, then start again. */
  async retry(taskId: string): Promise<Task> {
    const { queue, config } = this.deps;
    const { ok, task } = await queue.canRetry(taskId);
    if (!task) throw new Error(`Task ${taskId} not found`);
    if (!ok) {
      await queue.setStatus(taskId, 'blocked');
      throw new Error(`Retry limit reached (${config.retryLimit}). Task blocked.`);
    }
    await queue.bumpRetry(taskId);
    await queue.setStatus(taskId, 'queued');
    this.deps.terminal.stop(taskId);
    return this.start(taskId);
  }

  async cancel(taskId: string): Promise<Task | undefined> {
    this.deps.terminal.stop(taskId);
    return this.deps.queue.setStatus(taskId, 'cancelled');
  }
}

export { buildDefaultPrompt, buildAgentInvocation } from './prompt.js';