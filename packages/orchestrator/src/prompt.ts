import type { Task } from '@dukick/shared';

/** Build the default prompt sent to the agent when a task starts. */
export function buildDefaultPrompt(task: Pick<Task, 'id' | 'goal'>): string {
  return [
    `Bạn đang chạy trong worktree riêng cho task ${task.id}.`,
    `Mục tiêu: ${task.goal}`,
    '',
    'Hãy:',
    '1. Inspect repo.',
    '2. Detect stack (Node/Python/PHP/Go…).',
    '3. Tìm cách install dependencies.',
    '4. Chạy build/test/dev nếu phù hợp.',
    '5. Nếu lỗi, sửa tối thiểu (không refactor lan man).',
    '6. KHÔNG commit, KHÔNG push, KHÔNG merge.',
    '7. Cuối cùng báo cáo: lệnh đã chạy, file đã sửa, test/build result.',
  ].join('\n');
}

/** Escape a string for embedding inside double quotes in a shell command.
 *  Conservative: escapes ", $, `, \, and newline. */
function shellQuote(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`')
    .replace(/\n/g, ' ');
}

/** Build the shell command line that invokes the chosen agent with the prompt.
 *  Returns the line to write into the shell (without trailing newline). */
export function buildAgentInvocation(task: Pick<Task, 'agent' | 'goal' | 'id'>, prompt: string): string {
  const p = shellQuote(prompt);
  switch (task.agent) {
    case 'claude':
      return `claude -p "${p}"`;
    case 'codex':
      return `codex exec "${p}"`;
    case 'gemini':
      return `gemini "${p}"`;
    case 'shell':
    default:
      // No agent CLI: print the goal as guidance and leave the shell open.
      return `echo "[goal] ${shellQuote(task.goal)}" && echo "[prompt] ${p}"`;
  }
}