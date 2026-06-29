import type { Task, Review, DiffResult } from '@dukick/shared';

const API = '/api';

async function j<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error((e as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function listTasks(): Promise<Task[]> {
  const r = await fetch(`${API}/tasks`);
  const data = await j<{ tasks: Task[] }>(r);
  return data.tasks;
}

export async function createTask(input: {
  title?: string;
  goal: string;
  repoPath: string;
  repoUrl?: string;
  agent?: Task['agent'];
  prompt?: string;
}): Promise<Task> {
  return j<Task>(await fetch(`${API}/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }));
}

export async function getTask(id: string): Promise<Task> {
  return j<Task>(await fetch(`${API}/tasks/${id}`));
}

export async function startTask(id: string): Promise<Task> {
  return j<Task>(await fetch(`${API}/tasks/${id}/start`, { method: 'POST' }));
}
export async function sendInput(id: string, input: string): Promise<{ sent: boolean }> {
  return j(await fetch(`${API}/tasks/${id}/send`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input }),
  }));
}
export async function cancelTask(id: string): Promise<Task> {
  return j<Task>(await fetch(`${API}/tasks/${id}/cancel`, { method: 'POST' }));
}
export async function retryTask(id: string): Promise<Task> {
  return j<Task>(await fetch(`${API}/tasks/${id}/retry`, { method: 'POST' }));
}
export async function getLogs(id: string): Promise<{ chunks: { ts: string; stream: string; data: string }[]; runLogs: unknown[] }> {
  return j(await fetch(`${API}/tasks/${id}/logs`));
}
export async function getDiff(id: string): Promise<DiffResult> {
  return j<DiffResult>(await fetch(`${API}/tasks/${id}/diff`));
}
export async function reviewTask(id: string): Promise<Review> {
  return j<Review>(await fetch(`${API}/tasks/${id}/review`, { method: 'POST' }));
}
export async function getReview(id: string): Promise<Review | null> {
  const r = await fetch(`${API}/tasks/${id}/review`);
  if (r.status === 404) return null;
  return j<Review>(r);
}

/** Open the WebSocket terminal stream for a task. Returns the socket. */
export function openStream(id: string, onData: (chunk: string) => void): WebSocket {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${location.host}/tasks/${id}/stream`;
  const ws = new WebSocket(url);
  ws.onmessage = e => {
    if (typeof e.data === 'string') {
      // meta messages are JSON; raw chunks are plain terminal output
      if (e.data.startsWith('{') && e.data.includes('"__meta"')) {
        try {
          const meta = JSON.parse(e.data) as { type: string; status?: string; reason?: string };
          onData(`\r\n[harness] ${meta.type}${meta.status ? ': ' + meta.status : ''}${meta.reason ? ' — ' + meta.reason : ''}\r\n`);
        } catch {
          onData(e.data);
        }
      } else {
        onData(e.data);
      }
    }
  };
  return ws;
}