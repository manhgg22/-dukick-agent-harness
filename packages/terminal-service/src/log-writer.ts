import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { RunLogEntry } from '@dukick/shared';
import { genId, nowIso, maskSecrets } from '@dukick/shared';

/** Append-only JSONL log writer per task. Masks secrets before persisting.
 *  Buffering: writes are flushed on every chunk for simplicity (MVP). */

export class LogWriter {
  constructor(private logDir: string, private taskId: string) {}

  static forTask(logDir: string, taskId: string): LogWriter {
    return new LogWriter(logDir, taskId);
  }

  get file(): string {
    return path.join(this.logDir, `${this.taskId}.log`);
  }

  /** Append a streamed chunk. Returns the RunLogEntry that should be persisted
   *  to the task store (caller decides). */
  entry(command: string, output: string, exitCode?: number, stream: 'stdout' | 'stderr' | 'meta' = 'stdout'): RunLogEntry {
    return {
      id: genId('log'),
      taskId: this.taskId,
      command,
      output: maskSecrets(output),
      exitCode,
      stream,
      createdAt: nowIso(),
    };
  }

  async appendRaw(line: string): Promise<void> {
    await fs.appendFile(this.file, line + '\n', 'utf8');
  }
}