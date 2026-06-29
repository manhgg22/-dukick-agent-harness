import path from 'node:path';
import Fastify from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifyWebsocket from '@fastify/websocket';
import type { WebSocket } from '@fastify/websocket';

import { DEFAULT_CONFIG, type AgentKind } from '@dukick/shared';
import { TaskStore, TaskQueue } from '@dukick/task-queue';
import { TerminalManager } from '@dukick/terminal-service';
import { Orchestrator } from '@dukick/orchestrator';
import { ReviewService } from '@dukick/review-service';
import { WorkflowService, type Phase } from '@dukick/workflow-service';
import { SandboxService } from '@dukick/sandbox-service';
import { WorktreeService } from '@dukick/worktree-service';

const HARNESS_DATA_DIR = process.env.HARNESS_DATA_DIR
  ? path.resolve(process.env.HARNESS_DATA_DIR)
  : path.join(process.cwd(), '.harness');
const PORT = Number(process.env.PORT || 7331);
const HOST = process.env.HOST || '127.0.0.1';

async function main() {
  const store = await TaskStore.init(HARNESS_DATA_DIR);
  const queue = new TaskQueue(store, DEFAULT_CONFIG);
  const terminal = new TerminalManager(DEFAULT_CONFIG.maxParallelAgents);
  const logDir = path.join(HARNESS_DATA_DIR, 'logs');
  const orchestrator = new Orchestrator({
    config: DEFAULT_CONFIG,
    queue,
    terminal,
    harnessRootFor: t => path.join(t.repoPath, '.harness'),
    logDir,
  });
  const reviewService = new ReviewService({ saveReview: r => queue.saveReview(r) });
  const workflow = await WorkflowService.init(path.join(HARNESS_DATA_DIR, 'workflow'));
  const sandbox = new SandboxService();

  // ---- WS fan-out: taskId -> set of sockets ----
  const subscribers = new Map<string, Set<WebSocket>>();
  function sub(taskId: string): Set<WebSocket> {
    let s = subscribers.get(taskId);
    if (!s) subscribers.set(taskId, (s = new Set()));
    return s;
  }
  orchestrator.on('data', (taskId: string, chunk: string) => {
    const set = subscribers.get(taskId);
    if (!set) return;
    for (const ws of set) {
      try { ws.send(chunk); } catch { /* client gone */ }
    }
  });
  orchestrator.on('status', (taskId: string, status: string) => {
    const set = subscribers.get(taskId);
    if (!set) return;
    for (const ws of set) {
      try { ws.send(JSON.stringify({ __meta: true, type: 'status', status })); } catch {}
    }
  });
  orchestrator.on('blocked', (taskId: string, reason: string) => {
    const set = subscribers.get(taskId);
    if (!set) return;
    for (const ws of set) {
      try { ws.send(JSON.stringify({ __meta: true, type: 'blocked', reason })); } catch {}
    }
  });

  const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' } });
  await app.register(fastifyCors, { origin: true, credentials: true });
  await app.register(fastifyWebsocket, { options: { maxPayload: 1024 * 1024 * 16 } });

  // ---- Routes ----
  app.post('/tasks', async (req, reply) => {
    const body = (req.body ?? {}) as {
      title?: string; goal: string; repoUrl?: string; repoPath: string;
      agent?: AgentKind; prompt?: string; claimPaths?: string[];
    };
    try {
      const task = await queue.create({
        title: body.title ?? '',
        goal: body.goal,
        repoPath: body.repoPath,
        repoUrl: body.repoUrl,
        agent: body.agent ?? 'shell',
        prompt: body.prompt,
        claimPaths: body.claimPaths,
      });
      return reply.status(201).send(task);
    } catch (e) {
      return reply.status(400).send({ error: (e as Error).message });
    }
  });

  app.get('/tasks', async () => ({ tasks: await queue.list() }));

  app.get('/tasks/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const task = await queue.get(id);
    if (!task) return reply.status(404).send({ error: 'not found' });
    return task;
  });

  app.post('/tasks/:id/start', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const task = await orchestrator.start(id);
      return task;
    } catch (e) {
      return reply.status(409).send({ error: (e as Error).message });
    }
  });

  app.post('/tasks/:id/send', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { input } = (req.body ?? {}) as { input?: string };
    if (typeof input !== 'string') return reply.status(400).send({ error: 'input required' });
    try {
      const ok = await orchestrator.send(id, input);
      return { sent: ok };
    } catch (e) {
      return reply.status(403).send({ error: (e as Error).message });
    }
  });

  app.post('/tasks/:id/cancel', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { return await orchestrator.cancel(id); }
    catch (e) { return reply.status(400).send({ error: (e as Error).message }); }
  });

  app.post('/tasks/:id/retry', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { return await orchestrator.retry(id); }
    catch (e) { return reply.status(409).send({ error: (e as Error).message }); }
  });

  app.get('/tasks/:id/logs', async (req, reply) => {
    const { id } = req.params as { id: string };
    return { chunks: await queue.readStreamLog(id), runLogs: await queue.listRunLogs(id) };
  });

  app.get('/tasks/:id/diff', async (req, reply) => {
    const { id } = req.params as { id: string };
    const task = await queue.get(id);
    if (!task?.worktreePath) return reply.status(404).send({ error: 'no worktree' });
    try { return await WorktreeService.diff(task.worktreePath); }
    catch (e) { return reply.status(500).send({ error: (e as Error).message }); }
  });

  app.post('/tasks/:id/review', async (req, reply) => {
    const { id } = req.params as { id: string };
    const task = await queue.get(id);
    if (!task) return reply.status(404).send({ error: 'not found' });
    const runLogs = await queue.listRunLogs(id);
    try { return await reviewService.review({ task, runLogs }); }
    catch (e) { return reply.status(500).send({ error: (e as Error).message }); }
  });

  app.get('/tasks/:id/review', async (req, reply) => {
    const { id } = req.params as { id: string };
    const review = await queue.getReview(id);
    if (!review) return reply.status(404).send({ error: 'no review yet' });
    return review;
  });

  // ---- Workflow (optional AI DevKit phase docs) ----
  app.get('/tasks/:id/workflow', async (req) => {
    const { id } = req.params as { id: string };
    return await workflow.get(id);
  });
  app.post('/tasks/:id/workflow', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { phase, note } = (req.body ?? {}) as { phase: Phase; note: string };
    if (!phase) return reply.status(400).send({ error: 'phase required' });
    return await workflow.setNote(id, phase, note ?? '');
  });

  // ---- Sandbox status (informational) ----
  app.get('/sandbox', async () => ({ available: sandbox.isAvailable(), mode: DEFAULT_CONFIG.sandboxMode }));

  // ---- WebSocket stream ----
  app.get('/tasks/:id/stream', { websocket: true }, (socket, req) => {
    const { id } = req.params as { id: string };
    const set = sub(id);
    set.add(socket);
    // Replay existing stream log then continue live.
    queue.readStreamLog(id).then(chunks => {
      for (const c of chunks) {
        try { socket.send(c.data); } catch {}
      }
    }).catch(() => {});
    socket.on('close', () => { set.delete(socket); });
  });

  await app.listen({ port: PORT, host: HOST });
  console.log(`[dukick-agent-harness] API on http://${HOST}:${PORT}`);
  console.log(`[dukick-agent-harness] data dir: ${HARNESS_DATA_DIR}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});