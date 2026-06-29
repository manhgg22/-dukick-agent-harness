import type { Task, TaskStatus, HarnessConfig, RunLogEntry, StreamChunk } from '@dukick/shared';
import type { TaskStore } from './store.js';

/** Task lifecycle transitions and retry policy. Enforces guardrails:
 *  - maxParallelTasks (default 1): only one task running at a time.
 *  - retryLimit (default 3): failed task may retry up to this many times. */

export type CreateTaskInput = {
  title: string;
  goal: string;
  repoPath: string;
  agent: Task['agent'];
  repoUrl?: string;
  prompt?: string;
  claimPaths?: string[];
};

export class TaskQueue {
  constructor(private store: TaskStore, private config: HarnessConfig) {}

  async create(input: CreateTaskInput): Promise<Task> {
    if (!input.repoPath) throw new Error('repoPath is required');
    if (!input.goal) throw new Error('goal is required');
    return this.store.createTask({
      title: input.title || input.goal.slice(0, 80),
      goal: input.goal,
      repoPath: input.repoPath,
      agent: input.agent,
      repoUrl: input.repoUrl,
      prompt: input.prompt,
      claimPaths: input.claimPaths ?? [],
    });
  }

  async list(): Promise<Task[]> {
    return this.store.listTasks();
  }

  async get(id: string): Promise<Task | undefined> {
    return this.store.getTask(id);
  }

  /** Generic field update (no status validation). */
  async update(id: string, patch: Partial<Task>): Promise<Task | undefined> {
    return this.store.updateTask(id, patch);
  }

  /** Transition status with validation. */
  async setStatus(id: string, status: TaskStatus): Promise<Task | undefined> {
    const task = await this.store.getTask(id);
    if (!task) throw new Error(`Task ${id} not found`);
    // Guardrail: only one running task.
    if (status === 'running') {
      const running = await this.store.hasRunningTask();
      if (running && running.id !== id) {
        throw new Error(
          `Another task is already running (maxParallelTasks=${this.config.maxParallelTasks}). Running: ${running.id}`,
        );
      }
    }
    return this.store.updateTask(id, { status });
  }

  /** Increment retry; returns false if limit reached (task should go blocked). */
  async canRetry(id: string): Promise<{ ok: boolean; task: Task | undefined }> {
    const task = await this.store.getTask(id);
    if (!task) return { ok: false, task: undefined };
    return { ok: task.retryCount < this.config.retryLimit, task };
  }

  async bumpRetry(id: string): Promise<Task | undefined> {
    const task = await this.store.getTask(id);
    if (!task) return undefined;
    return this.store.updateTask(id, { retryCount: task.retryCount + 1 });
  }

  /** Claim paths guard: record which files/folders this task owns. MVP: simple list. */
  async claimPaths(id: string, paths: string[]): Promise<Task | undefined> {
    const task = await this.store.getTask(id);
    if (!task) return undefined;
    const set = new Set([...task.claimPaths, ...paths]);
    return this.store.updateTask(id, { claimPaths: [...set] });
  }

  /** Does any OTHER (running) task already claim any of these paths? */
  async isConflict(id: string, paths: string[]): Promise<boolean> {
    const tasks = await this.list();
    for (const t of tasks) {
      if (t.id === id) continue;
      if (t.status !== 'running' && t.status !== 'queued') continue;
      if (t.claimPaths.some(p => paths.includes(p))) return true;
    }
    return false;
  }

  // ---- Run logs (delegated to store) ----
  async appendRunLog(entry: RunLogEntry): Promise<void> {
    return this.store.appendRunLog(entry);
  }

  async readStreamLog(taskId: string): Promise<StreamChunk[]> {
    return this.store.readStreamLog(taskId);
  }

  async listRunLogs(taskId: string): Promise<RunLogEntry[]> {
    return this.store.listRunLogs(taskId);
  }

  async getReview(taskId: string) {
    return this.store.getReview(taskId);
  }

  async saveReview(review: Parameters<TaskStore['saveReview']>[0]) {
    return this.store.saveReview(review);
  }
}