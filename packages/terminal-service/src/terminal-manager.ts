import type { TerminalSession, SpawnOptions } from './terminal-session.js';

/** Registry of active terminal sessions keyed by taskId. Enforces
 *  maxParallelAgents=1 by refusing a second spawn while one is live. */

export class TerminalManager {
  private sessions = new Map<string, TerminalSession>();
  private maxAgents: number;

  constructor(maxAgents = 1) {
    this.maxAgents = maxAgents;
  }

  count(): number {
    return this.sessions.size;
  }

  has(taskId: string): boolean {
    return this.sessions.has(taskId);
  }

  get(taskId: string): TerminalSession | undefined {
    return this.sessions.get(taskId);
  }

  async spawn(opts: SpawnOptions): Promise<TerminalSession> {
    if (this.sessions.size >= this.maxAgents && !this.sessions.has(opts.taskId)) {
      throw new Error(
        `Agent slot full (maxParallelAgents=${this.maxAgents}). Stop the running task first.`,
      );
    }
    // dynamic import to avoid circular type import at module load
    const { TerminalSession } = await import('./terminal-session.js');
    const session = new TerminalSession(opts);
    session.on('exit', () => {
      // keep session around for a moment? Remove after exit.
      this.sessions.delete(opts.taskId);
    });
    await session.start();
    this.sessions.set(opts.taskId, session);
    return session;
  }

  /** Send input to a running session. Throws if no session. */
  send(taskId: string, input: string): boolean {
    const s = this.sessions.get(taskId);
    if (!s) throw new Error(`No active terminal for task ${taskId}`);
    return s.send(input);
  }

  stop(taskId: string): void {
    const s = this.sessions.get(taskId);
    if (s) s.stop();
  }

  stopAll(): void {
    for (const s of this.sessions.values()) s.stop();
    this.sessions.clear();
  }
}