/** Sandbox adapter — MVP STUB ONLY.
 *
 *  Per design: sandbox_mode='manual'. The harness does NOT auto-launch Docker /
 *  OpenHands / container-use. This interface lets a future implementation plug in
 *  a sandbox backend for running untrusted repos, without touching the core.
 *
 *  MVP behavior: every method throws `not_implemented` so callers know the
 *  sandbox is intentionally disabled and must ask the user. */

export interface SandboxRunRequest {
  taskId: string;
  repoPath: string;
  command: string[];
  /** 'docker' | 'openhands' | 'container-use' */
  backend: string;
}

export interface SandboxRunResult {
  ok: boolean;
  exitCode: number | null;
  output: string;
  backend: string;
}

export class SandboxService {
  /** Whether any sandbox backend is available. MVP: false. */
  isAvailable(): boolean {
    return false;
  }

  /** Run a command inside a sandbox. MVP: not implemented. */
  async run(_req: SandboxRunRequest): Promise<SandboxRunResult> {
    throw new Error(
      'not_implemented: sandbox_mode=manual. Sandbox (Docker/OpenHands/container-use) is a stub in MVP. ' +
        'Set up a trusted environment or implement a backend before running untrusted repos.',
    );
  }

  /** Create an isolated sandbox container/worktree for a repo. MVP: stub. */
  async create(_taskId: string, _repoPath: string, _backend: string): Promise<string> {
    throw new Error('not_implemented: sandbox create is a stub in MVP.');
  }

  async destroy(_taskId: string): Promise<void> {
    throw new Error('not_implemented: sandbox destroy is a stub in MVP.');
  }
}