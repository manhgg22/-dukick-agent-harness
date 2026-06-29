import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

interface Props {
  taskId: string | null;
  /** bump to force re-subscribe */
  subscribeKey: string | null;
  onWs?: (ws: WebSocket) => void;
}

/** A live xterm.js terminal attached to a task's WebSocket stream. */
export function TerminalView({ taskId, subscribeKey, onWs }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    const term = new Terminal({ convertEol: true, fontSize: 13, cols: 120, rows: 30 });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;
    const onResize = () => fit.fit();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      term.dispose();
      termRef.current = null;
    };
  }, []);

  // (Re)connect stream when task or subscribeKey changes.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (!taskId) return;
    term.clear();
    term.writeln(`\x1b[36m[harness] connecting to task ${taskId}...\x1b[0m`);
    const ws = openStreamRaw(taskId, (chunk) => term.write(chunk));
    wsRef.current = ws;
    onWs?.(ws);
    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [taskId, subscribeKey]);

  return <div ref={hostRef} className="term-host" />;
}

function openStreamRaw(taskId: string, onData: (chunk: string) => void): WebSocket {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${location.host}/tasks/${taskId}/stream`;
  const ws = new WebSocket(url);
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') return;
    if (e.data.startsWith('{') && e.data.includes('"__meta"')) {
      try {
        const meta = JSON.parse(e.data) as { type: string; status?: string; reason?: string };
        onData(`\r\n\x1b[33m[harness] ${meta.type}${meta.status ? ': ' + meta.status : ''}${meta.reason ? ' — ' + meta.reason : ''}\x1b[0m\r\n`);
      } catch {
        onData(e.data);
      }
    } else {
      onData(e.data);
    }
  };
  return ws;
}