import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Task, RunLogEntry, Review, StreamChunk } from '@dukick/shared';
import { genId, nowIso } from '@dukick/shared';

/** JSON-file backed store for MVP. Single-writer assumption (max_parallel_tasks=1).
 *  Tasks/reviews kept in JSON; run-log entries mirrored as append-only JSONL per task. */

export interface TaskStorePaths {
  root: string; // .harness
  storeDir: string; // .harness/store
  logDir: string; // .harness/logs
  tasksFile: string;
  reviewsFile: string;
  runlogsFile: string;
}

export function resolvePaths(root: string): TaskStorePaths {
  const storeDir = path.join(root, 'store');
  const logDir = path.join(root, 'logs');
  return {
    root,
    storeDir,
    logDir,
    tasksFile: path.join(storeDir, 'tasks.json'),
    reviewsFile: path.join(storeDir, 'reviews.json'),
    runlogsFile: path.join(storeDir, 'runlogs.json'),
  };
}

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(file, 'utf8');
    return JSON.parse(raw) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw e;
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
}

export class TaskStore {
  constructor(public paths: TaskStorePaths) {}

  static async init(root: string): Promise<TaskStore> {
    const paths = resolvePaths(root);
    await ensureDir(paths.storeDir);
    await ensureDir(paths.logDir);
    await fs.writeFile(paths.tasksFile, '[]', { flag: 'a' }).catch(() => {});
    await fs.writeFile(paths.reviewsFile, '[]', { flag: 'a' }).catch(() => {});
    await fs.writeFile(paths.runlogsFile, '[]', { flag: 'a' }).catch(() => {});
    return new TaskStore(paths);
  }

  // ---- Tasks ----
  async listTasks(): Promise<Task[]> {
    return readJson<Task[]>(this.paths.tasksFile, []);
  }

  async getTask(id: string): Promise<Task | undefined> {
    return (await this.listTasks()).find(t => t.id === id);
  }

  async saveTasks(tasks: Task[]): Promise<void> {
    await writeJson(this.paths.tasksFile, tasks);
  }

  async createTask(input: Omit<Task, 'id' | 'status' | 'retryCount' | 'claimPaths' | 'createdAt' | 'updatedAt'> & Partial<Pick<Task, 'claimPaths' | 'status' | 'retryCount'>>): Promise<Task> {
    const now = nowIso();
    const task: Task = {
      id: genId('task'),
      title: input.title,
      goal: input.goal,
      repoUrl: input.repoUrl,
      repoPath: input.repoPath,
      worktreePath: input.worktreePath,
      branch: input.branch,
      agent: input.agent,
      prompt: input.prompt,
      status: input.status ?? 'queued',
      retryCount: input.retryCount ?? 0,
      claimPaths: input.claimPaths ?? [],
      createdAt: now,
      updatedAt: now,
    };
    const tasks = await this.listTasks();
    tasks.push(task);
    await this.saveTasks(tasks);
    return task;
  }

  async updateTask(id: string, patch: Partial<Task>): Promise<Task | undefined> {
    const tasks = await this.listTasks();
    const idx = tasks.findIndex(t => t.id === id);
    if (idx === -1) return undefined;
    tasks[idx] = { ...tasks[idx], ...patch, updatedAt: nowIso() } as Task;
    await this.saveTasks(tasks);
    return tasks[idx];
  }

  async hasRunningTask(): Promise<Task | undefined> {
    return (await this.listTasks()).find(t => t.status === 'running');
  }

  // ---- Run logs ----
  /** Discrete command/exit records (kept in runlogs.json). */
  async appendRunLog(entry: RunLogEntry): Promise<void> {
    const all = await readJson<RunLogEntry[]>(this.paths.runlogsFile, []);
    all.push(entry);
    await writeJson(this.paths.runlogsFile, all);
  }

  async listRunLogs(taskId: string): Promise<RunLogEntry[]> {
    const all = await readJson<RunLogEntry[]>(this.paths.runlogsFile, []);
    return all.filter(e => e.taskId === taskId);
  }

  /** Raw streamed chunks (append-only JSONL per task under logs/). */
  async readStreamLog(taskId: string): Promise<StreamChunk[]> {
    const file = path.join(this.paths.logDir, `${taskId}.log`);
    try {
      const raw = await fs.readFile(file, 'utf8');
      return raw
        .split('\n')
        .filter(Boolean)
        .map(l => JSON.parse(l) as StreamChunk);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  // ---- Reviews ----
  async listReviews(): Promise<Review[]> {
    return readJson<Review[]>(this.paths.reviewsFile, []);
  }

  async saveReview(review: Review): Promise<Review> {
    const all = await this.listReviews();
    const idx = all.findIndex(r => r.taskId === review.taskId);
    if (idx >= 0) all[idx] = review;
    else all.push(review);
    await writeJson(this.paths.reviewsFile, all);
    return review;
  }

  async getReview(taskId: string): Promise<Review | undefined> {
    return (await this.listReviews()).find(r => r.taskId === taskId);
  }
}