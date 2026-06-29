import { EventEmitter } from 'node:events';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { maskSecrets } from '@dukick/shared';
import { LogWriter } from './log-writer.js';

/** A live terminal attached to a task's worktree. Uses node-pty when available
 *  (full TTY, codex/claude interactive); falls back to child_process pipe mode
 *  if the native module failed to load (e.g. no build tools on Windows).
 *
 *  Events:
 *   - 'data'  (data: string, raw: string)  — masked output chunk
 *   - 'exit'  (exitCode: number | null)
 *   - 'error' (err: Error) */

export interface SpawnOptions {
  taskId: string;
  cwd: string;
  /** Command to launch directly as the agent (e.g. ['codex','exec',prompt]).
   *  If omitted, spawns the user's shell. */
  command?: string[];
  env?: Record<string, string>;
  logDir: string;
}

// Lazy-loaded node-pty types (kept loose to avoid hard type dependency).
interface IPty {
  write(data: string): void;
  kill(signal?: string): void;
  on(evt: 'data', cb: (d: string) => void): void;
  on(evt: 'exit', cb: (code: number, signal?: number) => void): void;
  pid: number;
}

let ptyLoader: Promise<typeof import('node-pty') | null> | null = null;
async function loadPty(): Promise<typeof import('node-pty') | null> {
  if (ptyLoader) return ptyLoader;
  ptyLoader = (async () => {
    try {
      const mod = await import('node-pty');
      return mod;
    } catch (e) {
      console.warn('[terminal-service] node-pty unavailable, using child_process fallback:', (e as Error).message);
      return null;
    }
  })();
  return ptyLoader;
}

export class TerminalSession extends EventEmitter {
  readonly taskId: string;
  readonly cwd: string;
  readonly logWriter: LogWriter;
  private pty: IPty | null = null;
  private child: ChildProcessWithoutNullStreams | null = null;
  private _closed = false;
  mode: 'pty' | 'pipe' = 'pty';

  constructor(private opts: SpawnOptions) {
    super();
    this.taskId = opts.taskId;
    this.cwd = opts.cwd;
    this.logWriter = LogWriter.forTask(opts.logDir, opts.taskId);
  }

  async start(): Promise<void> {
    const pty = await loadPty();
    const cmd = this.opts.command;
    const defaultShell =
      process.env.SHELL || (process.platform === 'win32' ? 'cmd.exe' : 'bash');
    if (pty) {
      this.mode = 'pty';
      const shell = cmd?.[0] ?? defaultShell;
      const args = cmd ? cmd.slice(1) : [];
      const inst = pty.spawn(shell, args, {
        name: 'xterm-color',
        cols: 120,
        rows: 40,
        cwd: this.cwd,
        env: { ...process.env, ...this.opts.env } as Record<string, string>,
      });
      this.pty = inst as unknown as IPty;
      inst.onData(d => this.handleData(d));
      inst.onExit(({ exitCode }) => this.handleExit(exitCode ?? null));
    } else {
      this.mode = 'pipe';
      const shell = cmd?.[0] ?? defaultShell;
      const args = cmd ? cmd.slice(1) : ['-l'] /* login shell */;
      const child = spawn(shell, args, {
        cwd: this.cwd,
        env: { ...process.env, ...this.opts.env },
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      }) as ChildProcessWithoutNullStreams;
      this.child = child;
      child.stdout.on('data', d => this.handleData(d.toString()));
      child.stderr.on('data', d => this.handleData(d.toString(), 'stderr'));
      child.on('error', err => this.emit('error', err));
      child.on('exit', code => this.handleExit(code));
    }
  }

  private handleData(raw: string, stream: 'stdout' | 'stderr' = 'stdout'): void {
    const masked = maskSecrets(raw);
    this.emit('data', masked, raw);
    // persist raw line; logWriter masks again (idempotent)
    this.logWriter
      .appendRaw(JSON.stringify({ ts: new Date().toISOString(), stream, data: masked }))
      .catch(() => {});
  }

  private handleExit(code: number | null): void {
    if (this._closed) return;
    this._closed = true;
    this.emit('exit', code);
  }

  /** Write input to the terminal. Returns false if session closed. */
  send(input: string): boolean {
    if (this._closed) return false;
    if (this.pty) {
      this.pty.write(input);
      return true;
    }
    if (this.child && this.child.stdin.writable) {
      this.child.stdin.write(input);
      return true;
    }
    return false;
  }

  isClosed(): boolean {
    return this._closed;
  }

  stop(): void {
    if (this._closed) return;
    if (this.pty) {
      try { this.pty.kill(); } catch {}
    }
    if (this.child) {
      try { this.child.kill('SIGTERM'); } catch {}
    }
    this._closed = true;
  }
}