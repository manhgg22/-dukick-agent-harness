import { useEffect, useState, useCallback } from 'react';
import type { Task, Review, DiffResult, AgentKind } from '@dukick/shared';
import * as api from './api';
import { TerminalView } from './Terminal';

const AGENTS: AgentKind[] = ['claude', 'codex', 'gemini', 'shell'];

export function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [subKey, setSubKey] = useState<string | null>(null);
  const [sendText, setSendText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // ---- Create task form state ----
  const [fGoal, setGoal] = useState('Setup and run this repo: install deps, build, test. Report results.');
  const [fRepo, setRepo] = useState('');
  const [fTitle, setTitle] = useState('');
  const [fAgent, setAgent] = useState<AgentKind>('shell');

  const refresh = useCallback(async () => {
    setTasks(await api.listTasks());
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const select = useCallback(async (id: string) => {
    setSelected(id);
    setSubKey(`${id}:${Date.now()}`);
    setDiff(null);
    setReview(null);
    try { setTask(await api.getTask(id)); } catch (e) { setErr((e as Error).message); }
    try { setReview(await api.getReview(id)); } catch {}
  }, []);

  const refreshTask = useCallback(async () => {
    if (!selected) return;
    try { setTask(await api.getTask(selected)); } catch {}
  }, [selected]);

  const doCreate = async () => {
    setErr(null);
    if (!fRepo || !fGoal) { setErr('repoPath and goal are required'); return; }
    try {
      setBusy(true);
      const t = await api.createTask({ title: fTitle || undefined, goal: fGoal, repoPath: fRepo, agent: fAgent });
      await refresh();
      await select(t.id);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const act = async (fn: () => Promise<unknown>, label: string) => {
    setErr(null);
    try { setBusy(true); await fn(); await refreshTask(); await refresh(); }
    catch (e) { setErr(`${label}: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };

  const doSend = async () => {
    if (!selected || !sendText) return;
    const text = sendText;
    setSendText('');
    await act(async () => api.sendInput(selected!, text), 'send');
  };

  const doReview = async () => {
    if (!selected) return;
    await act(async () => setReview(await api.reviewTask(selected!)), 'review');
    try { setDiff(await api.getDiff(selected!)); } catch {}
  };

  const doDiff = async () => {
    if (!selected) return;
    try { setDiff(await api.getDiff(selected!)); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <header>
          <span>Dukick Harness</span>
          <button onClick={refresh} title="refresh">⟳</button>
        </header>
        <div style={{ padding: 10, borderBottom: '1px solid var(--border)' }}>
          <input placeholder="title (optional)" value={fTitle} onChange={e => setTitle(e.target.value)} style={inp} />
          <input placeholder="goal *" value={fGoal} onChange={e => setGoal(e.target.value)} style={{ ...inp, marginTop: 6 }} />
          <input placeholder="repoPath * (absolute, git or local)" value={fRepo} onChange={e => setRepo(e.target.value)} style={{ ...inp, marginTop: 6 }} />
          <select value={fAgent} onChange={e => setAgent(e.target.value as AgentKind)} style={{ ...inp, marginTop: 6 }}>
            {AGENTS.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <button className="primary" disabled={busy} onClick={doCreate} style={{ marginTop: 8, width: '100%' }}>
            + Create task
          </button>
        </div>
        <div className="task-list">
          {tasks.length === 0 && <div className="muted" style={{ padding: 12 }}>No tasks yet.</div>}
          {tasks.map(t => (
            <div key={t.id} className={`task-item ${selected === t.id ? 'active' : ''}`} onClick={() => select(t.id)}>
              <div className="t-title">{t.title || t.goal.slice(0, 40)}</div>
              <div className="t-meta">
                <span className={`status-badge s-${t.status}`}>{t.status}</span>{' '}
                {t.agent} · retry {t.retryCount}
              </div>
            </div>
          ))}
        </div>
      </aside>

      <main className="main">
        {task ? (
          <>
            <div className="detail">
              <h2>{task.title || task.goal.slice(0, 60)}</h2>
              <div className="goal">{task.goal}</div>
              <div className="muted">
                id: {task.id} · agent: {task.agent} · repo: {task.repoPath}
                {task.branch ? ` · branch: ${task.branch}` : ''}
                {' · '}<span className={`status-badge s-${task.status}`}>{task.status}</span>
              </div>
              <div className="buttons" style={{ marginTop: 10 }}>
                <button className="primary" disabled={busy} onClick={() => act(() => api.startTask(task.id), 'start')}>Start</button>
                <button disabled={busy} onClick={doSend}>Send ▸</button>
                <button disabled={busy} onClick={() => act(() => api.retryTask(task.id), 'retry')}>Retry</button>
                <button disabled={busy} onClick={() => act(() => api.cancelTask(task.id), 'cancel')}>Cancel</button>
                <button disabled={busy} onClick={doDiff}>Diff</button>
                <button disabled={busy} onClick={doReview}>Review</button>
              </div>
              <div className="send-row">
                <input
                  placeholder="type a command / message and press Enter (guardrail-checked)"
                  value={sendText}
                  onChange={e => setSendText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') doSend(); }}
                />
                <button onClick={doSend}>Send</button>
              </div>
              {err && <div className="muted" style={{ color: 'var(--bad)', marginTop: 6 }}>{err}</div>}
              {review && (
                <div className="review-card">
                  <strong>Review:</strong>{' '}
                  <span className={`rec-${review.recommendation === 'ready_for_human_review' ? 'ready' : review.recommendation === 'needs_fix' ? 'needs' : 'blocked'}`}>{review.recommendation}</span>
                  <div className="muted" style={{ marginTop: 4 }}>
                    {review.testResult} · risk {review.riskLevel} · {review.diffSummary}
                  </div>
                  <div className="muted" style={{ marginTop: 4 }}>{review.notes}</div>
                </div>
              )}
            </div>
            <div className="body">
              <TerminalView taskId={selected} subscribeKey={subKey} />
              <div className="diff-panel">
                <div className="muted" style={{ marginBottom: 6 }}>Diff {diff ? `(${diff.summary})` : '— click Diff'}</div>
                <pre>{diff ? diff.patch || '(no changes)' : ''}</pre>
              </div>
            </div>
          </>
        ) : (
          <div className="empty">Select or create a task to begin.</div>
        )}
      </main>
    </div>
  );
}

const inp: React.CSSProperties = {
  width: '100%', background: '#0c0e13', color: 'var(--text)',
  border: '1px solid var(--border)', borderRadius: 6, padding: '7px 10px', fontSize: 12,
};