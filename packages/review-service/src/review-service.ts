import type { Review, RunLogEntry, RiskLevel, ReviewRecommendation, Task } from '@dukick/shared';
import { genId, nowIso } from '@dukick/shared';
import { WorktreeService } from '@dukick/worktree-service';

/** Builds a review summary from the worktree diff + run logs.
 *  Never merges. Recommendations guide the human, they don't act. */

export interface ReviewInput {
  task: Task;
  runLogs: RunLogEntry[];
}

export interface ReviewServiceDeps {
  saveReview: (review: Review) => Promise<Review>;
}

const TEST_PASS_RE = /\b(passing|passing tests|✓ \d+|\d+ passing)\b/i;
const TEST_FAIL_RE = /\b(failing|failed|\d+ failing|FAIL\b|error TS\d+)\b/i;

export class ReviewService {
  constructor(private deps: ReviewServiceDeps) {}

  async review(input: ReviewInput): Promise<Review> {
    const { task, runLogs } = input;
    if (!task.worktreePath) throw new Error('Task has no worktree to review.');

    const diff = await WorktreeService.diff(task.worktreePath);
    const filesChanged = diff.files.map(f => f.path);

    // Test result heuristic from logs (last chunk heuristic).
    const combined = runLogs.map(r => r.command + '\n' + r.output).join('\n');
    const streamText = ''; // stream chunks handled by caller optionally
    const text = combined + '\n' + streamText;
    const testResult: Review['testResult'] = TEST_FAIL_RE.test(text)
      ? 'fail'
      : TEST_PASS_RE.test(text)
        ? 'pass'
        : 'unknown';

    // Risk: large diff or infra/env/secret-adjacent changes raise risk.
    const riskyFiles = filesChanged.filter(f =>
      /(\.env|secrets?|docker-compose|Dockerfile|\.github\/workflows|infra|terraform|lock\b)/i.test(f),
    );
    let riskLevel: RiskLevel = 'low';
    if (riskyFiles.length > 0) riskLevel = 'high';
    else if (diff.files.length > 20 || filesChanged.length > 10) riskLevel = 'medium';
    else if (diff.files.some(f => f.additions + f.deletions > 200)) riskLevel = 'medium';

    // Recommendation.
    let recommendation: ReviewRecommendation;
    const blocked = task.status === 'blocked' || runLogs.some(r => /blocked by guardrail/i.test(r.output));
    if (blocked) recommendation = 'blocked';
    else if (riskLevel === 'high' || riskyFiles.length > 0) recommendation = 'unsafe';
    else if (testResult === 'fail') recommendation = 'needs_fix';
    else recommendation = 'ready_for_human_review';

    const lastExit = runLogs.length ? runLogs[runLogs.length - 1]?.exitCode : undefined;
    if (recommendation === 'ready_for_human_review' && lastExit !== undefined && lastExit !== 0) {
      recommendation = 'needs_fix';
    }

    const notes = [
      `Files changed: ${filesChanged.length} (${diff.summary}).`,
      riskyFiles.length ? `Risky paths touched: ${riskyFiles.join(', ')}.` : 'No risky paths detected.',
      `Last agent exit code: ${lastExit === undefined ? 'n/a' : lastExit}.`,
      task.retryCount > 0 ? `Retries used: ${task.retryCount}.` : 'No retries.',
      'Merge NOT performed. Human must review and merge manually.',
    ].join(' ');

    const review: Review = {
      id: genId('rev'),
      taskId: task.id,
      diffSummary: diff.summary,
      filesChanged,
      testResult,
      riskLevel,
      recommendation,
      notes,
      status: 'reviewed',
      createdAt: nowIso(),
    };
    await this.deps.saveReview(review);
    return review;
  }
}