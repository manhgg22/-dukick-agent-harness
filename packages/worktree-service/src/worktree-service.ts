import path from 'node:path';
import { promises as fs } from 'node:fs';
import simpleGit, { type SimpleGit } from 'simple-git';
import type { DiffResult } from '@dukick/shared';
import { slugify } from '@dukick/shared';

/** Manages git worktrees for tasks. Each task gets its own worktree on a
 *  dedicated branch so multiple agents never edit the same checkout.
 *
 *  Safety: never operates destructively on the main repo. Worktrees live under
 *  `.harness/worktrees/{taskId}`. Cleanup is opt-in and never auto-invoked. */

export interface CreateWorktreeOptions {
  taskId: string;
  title: string;
  repoPath: string;
  /** base branch/ref to branch from; defaults to current HEAD */
  baseRef?: string;
  /** root dir for worktrees, defaults to <repoPath>/.harness */
  harnessRoot?: string;
}

export interface WorktreeInfo {
  taskId: string;
  worktreePath: string;
  branch: string;
  baseRef: string;
}

export class WorktreeService {
  /** Ensure the target repo is a git repo; init if missing (MVP: just validate). */
  static async ensureRepo(repoPath: string): Promise<SimpleGit> {
    const git = simpleGit(repoPath);
    const isRepo = await git.checkIsRepo();
    if (!isRepo) {
      // Initialize a repo so worktree can work for a fresh local folder.
      await git.init();
      // commit everything if nothing committed yet so HEAD exists
      try {
        await git.add('.');
        await git.commit('harness: initial commit', undefined, { '--allow-empty': null });
      } catch {
        // ignore — HEAD may already exist
      }
    }
    return git;
  }

  static branchName(taskId: string, title: string): string {
    return `task/${taskId}-${slugify(title)}`;
  }

  static worktreeDir(harnessRoot: string, taskId: string): string {
    return path.join(harnessRoot, 'worktrees', taskId);
  }

  /** Create a worktree on a new branch. Idempotent: returns existing info if
   *  the worktree already exists for this task. */
  static async create(opts: CreateWorktreeOptions): Promise<WorktreeInfo> {
    const repoPath = path.resolve(opts.repoPath);
    const harnessRoot = opts.harnessRoot ?? path.join(repoPath, '.harness');
    const worktreePath = this.worktreeDir(harnessRoot, opts.taskId);
    const branch = this.branchName(opts.taskId, opts.title);

    const git = await this.ensureRepo(repoPath);

    // Already exists?
    const worktrees = await this.listWorktrees(repoPath);
    const existing = worktrees.find(w => w.path === worktreePath);
    if (existing) {
      const baseRef = opts.baseRef ?? 'HEAD';
      return { taskId: opts.taskId, worktreePath, branch, baseRef };
    }

    await fs.mkdir(harnessRoot, { recursive: true });

    // baseRef default: current branch HEAD
    let baseRef = opts.baseRef;
    if (!baseRef) {
      try {
        baseRef = await git.revparse(['HEAD']);
      } catch {
        // No commits yet — init made an empty commit, so HEAD should exist.
        baseRef = 'HEAD';
      }
    }

    try {
      await git.raw(['worktree', 'add', '-b', branch, worktreePath, baseRef]);
    } catch (e) {
      // If branch already exists, reuse: worktree add existing branch.
      try {
        await git.raw(['worktree', 'add', worktreePath, branch]);
      } catch {
        throw e;
      }
    }

    return { taskId: opts.taskId, worktreePath, branch, baseRef };
  }

  static async listWorktrees(repoPath: string): Promise<{ path: string; branch: string; head: string }[]> {
    const git = simpleGit(repoPath);
    const raw = await git.raw(['worktree', 'list', '--porcelain']);
    const entries: { path: string; branch: string; head: string }[] = [];
    let cur: { path?: string; branch?: string; head?: string } = {};
    for (const line of raw.split('\n')) {
      if (line.startsWith('worktree ')) cur.path = line.slice('worktree '.length);
      else if (line.startsWith('HEAD ')) cur.head = line.slice('HEAD '.length);
      else if (line.startsWith('branch ')) cur.branch = line.slice('branch '.length);
      else if (line === '' && cur.path) {
        entries.push({ path: cur.path, branch: cur.branch ?? '', head: cur.head ?? '' });
        cur = {};
      }
    }
    if (cur.path) entries.push({ path: cur.path, branch: cur.branch ?? '', head: cur.head ?? '' });
    return entries;
  }

  /** Diff of the worktree vs its base ref. */
  static async diff(worktreePath: string, baseRef = 'HEAD'): Promise<DiffResult> {
    const git = simpleGit(worktreePath);
    const patch = await git.diff(['--no-color']);
    const statRaw = await git.diffSummary(['HEAD']);
    const files = statRaw.files.map(f => {
      const ins = 'insertions' in f ? (f as { insertions?: number }).insertions ?? 0 : 0;
      const del = 'deletions' in f ? (f as { deletions?: number }).deletions ?? 0 : 0;
      return {
        path: f.file,
        status: ins > 0 || del > 0 ? 'modified' : 'unchanged',
        additions: ins,
        deletions: del,
      };
    });
    const totalAdd = files.reduce((s, f) => s + f.additions, 0);
    const totalDel = files.reduce((s, f) => s + f.deletions, 0);
    const summary = `${files.length} file(s) changed, +${totalAdd} -${totalDel}`;
    return { branch: '', baseRef, files, patch, summary };
  }

  /** Safe cleanup: removes the worktree + branch. NEVER auto-called by MVP.
   *  Caller must confirm. Refuses to touch the main repo checkout. */
  static async cleanup(repoPath: string, worktreePath: string, branch?: string): Promise<void> {
    const repoResolved = path.resolve(repoPath);
    const wtResolved = path.resolve(worktreePath);
    if (wtResolved === repoResolved) {
      throw new Error('Refusing to remove the main repository checkout.');
    }
    const git = simpleGit(repoPath);
    await git.raw(['worktree', 'remove', wtResolved, '--force']);
    if (branch) {
      try {
        await git.raw(['branch', '-D', branch]);
      } catch {
        // branch may not exist or be checked out
      }
    }
  }
}