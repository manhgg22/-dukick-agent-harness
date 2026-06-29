// Core domain types shared across packages.

export type AgentKind = 'claude' | 'codex' | 'gemini' | 'shell';

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'blocked'
  | 'failed'
  | 'review'
  | 'done'
  | 'cancelled';

export type ReviewRecommendation =
  | 'ready_for_human_review'
  | 'needs_fix'
  | 'blocked'
  | 'unsafe';

export type RiskLevel = 'low' | 'medium' | 'high';

export interface Task {
  id: string;
  title: string;
  goal: string;
  repoUrl?: string;
  repoPath: string;
  worktreePath?: string;
  branch?: string;
  agent: AgentKind;
  status: TaskStatus;
  retryCount: number;
  claimPaths: string[];
  prompt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StreamChunk {
  ts: string;
  stream: 'stdout' | 'stderr' | 'meta';
  data: string;
}

export interface RunLogEntry {
  id: string;
  taskId: string;
  command: string;
  output: string;
  exitCode?: number;
  createdAt: string;
  /** 'stdout' | 'stderr' | 'meta' */
  stream?: 'stdout' | 'stderr' | 'meta';
}

export interface Review {
  id: string;
  taskId: string;
  diffSummary: string;
  filesChanged: string[];
  testResult: 'pass' | 'fail' | 'unknown';
  riskLevel: RiskLevel;
  recommendation: ReviewRecommendation;
  notes: string;
  status: 'pending' | 'reviewed';
  createdAt: string;
}

export interface DiffResult {
  branch: string;
  baseRef: string;
  files: { path: string; status: string; additions: number; deletions: number }[];
  patch: string;
  summary: string;
}

export interface HarnessConfig {
  maxParallelRepos: number;
  maxParallelTasks: number;
  maxParallelAgents: number;
  retryLimit: number;
  autoMerge: boolean;
  sandboxMode: 'manual' | 'auto';
}

export const DEFAULT_CONFIG: HarnessConfig = {
  maxParallelRepos: 1,
  maxParallelTasks: 1,
  maxParallelAgents: 1,
  retryLimit: 3,
  autoMerge: false,
  sandboxMode: 'manual',
};