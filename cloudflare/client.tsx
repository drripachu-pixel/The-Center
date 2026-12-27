import { direct } from '../src/lib/browsing';
import { useEffect, useState } from 'react';
let socket: WebSocket | null = null,
  seq = 0,
  unlocked = false;
const events = new EventTarget();
let usedSeconds: number | null = null;
let outage = '';
let running = false;
const ticketName = 'center.session.v1';
async function lock() {
  const ws = socket;
  sessionStorage.removeItem('center.unlock');
  sessionStorage.removeItem(ticketName);
  try {
    await call('stopAll');
  } catch {
  } finally {
    sessionStorage.removeItem(ticketName);
    ws?.close();
    update(false);
  }
}
function refreshUsage() {
  if (!unlocked) return;
  void call('stats')
    .then((result) => {
      const usage = result as { usedSeconds: number | null };
      usedSeconds = usage.usedSeconds;
      events.dispatchEvent(new Event('change'));
    })
    .catch(() => {}); // Reporting must not prevent browser use.
}
const pending = new Map<
  number,
  { resolve: (result: unknown) => void; reject: (error: Error) => void }
>();
function update(ok: boolean) {
  unlocked = ok;
  events.dispatchEvent(new Event('change'));
}
function auth(key: string) {
  if (socket?.readyState !== 1) throw Error('Cloud server is reconnecting.');
  socket.send(
    JSON.stringify({ type: 'auth', key: key.trim(), ticket: sessionStorage.getItem(ticketName) }),
  );
}
export function link(ws: WebSocket) {
  socket = ws;
  const active = new Set<string>();
  let awaiting = 0;
  const heartbeat = () => {
    if (socket === ws && unlocked && active.size && ws.readyState === WebSocket.OPEN) {
      if (awaiting && Date.now() - awaiting > 45_000) {
        ws.close();
        return;
      }
      if (!awaiting) awaiting = Date.now();
      ws.send(JSON.stringify({ type: 'command', op: 'heartbeat', seq: -1 }));
    }
  };
  const timer = window.setInterval(heartbeat, 25_000);
  document.addEventListener('visibilitychange', heartbeat);
  ws.addEventListener('open', () => {
    events.dispatchEvent(new Event('change'));
    const key = sessionStorage.getItem('center.unlock');
    if (key) auth(key);
  });
  ws.addEventListener('message', (e) => {
    if (typeof e.data !== 'string') return;
    if (socket !== ws) return;
    const msg = JSON.parse(e.data);
    if (msg.type === 'response' && msg.seq === -1) {
      awaiting = 0;
      return;
    }
    if (msg.type === 'resume') {
      if (msg.ticket && sessionStorage.getItem('center.unlock'))
        sessionStorage.setItem(ticketName, msg.ticket);
      else sessionStorage.removeItem(ticketName);
    }
    if (msg.type === 'browser:error') {
      outage = msg.error;
      if (/daily/i.test(outage)) refreshUsage();
      events.dispatchEvent(new Event('change'));
    }
    if (msg.type === 'auth') {
      update(msg.ok);
      if (msg.ok) refreshUsage();
      if (!msg.ok) {
        sessionStorage.removeItem('center.unlock');
        events.dispatchEvent(new Event('denied'));
      }
    }
    if (msg.type === 'browser:state') {
      const { accountId, status } = msg.payload;
      if (status === 'running') {
        active.add(accountId);
        outage = '';
      } else if (active.delete(accountId) && !active.size) {
        awaiting = 0;
        window.setTimeout(refreshUsage, 2000);
      }
      if (running !== Boolean(active.size)) {
        running = Boolean(active.size);
        events.dispatchEvent(new Event('change'));
      }
    }
    if (msg.type === 'response') {
      const call = pending.get(msg.seq);
      if (!call) return;
      pending.delete(msg.seq);
      if (msg.error) {
        outage = msg.error;
        events.dispatchEvent(new Event('change'));
        call.reject(Error(msg.error));
      } else call.resolve(msg.result);
    }
  });
  ws.addEventListener('close', () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', heartbeat);
    if (socket !== ws) return;
    if (running) outage = 'Connection lost. Trying to rejoin the same browser…';
    socket = null;
    running = false;
    update(false);
    for (const call of pending.values())
      call.reject(Error('Cloud browser connection lost. Launch again after reconnecting.'));
    pending.clear();
  });
}
export function CloudAccess() {
  const [, render] = useState(0),
    [warning, warn] = useState('');
  useEffect(() => {
    const refresh = () => render((n) => n + 1);
    const denied = () => warn('Invalid key. Check your private access file.');
    events.addEventListener('change', refresh);
    events.addEventListener('denied', denied);
    refresh();
    return () => {
      events.removeEventListener('change', refresh);
      events.removeEventListener('denied', denied);
    };
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (unlocked) refreshUsage();
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);
  const toggleMode = () => {
    if (running) return;
    if (direct) sessionStorage.setItem('center.mode', 'cloud');
    else {
      sessionStorage.removeItem('center.mode');
      sessionStorage.removeItem('center.unlock');
      sessionStorage.removeItem(ticketName);
    }
    location.reload();
  };
  if (direct) return (
    <section className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-400/25 bg-blue-500/10 p-4 text-xs text-slate-300">
      <div>
        <strong className="text-sm text-white">Web browsing</strong>
        <p className="mt-1">No timer or key. Windows share this browser’s sign-ins. Choose cloud slots for separate accounts.</p>
      </div>
      <button type="button" onClick={toggleMode} className="px-3 py-2 rounded-lg bg-slate-800 text-blue-200 hover:bg-slate-700">Cloud slots</button>
    </section>
  );
  const exhausted = unlocked && usedSeconds !== null && usedSeconds >= 600;
  const reset = new Date();
  reset.setUTCHours(24, 0, 0, 0);
  return (
    <section className="mb-4 rounded-xl border border-blue-400/25 bg-blue-500/10 px-4 py-3 text-xs text-slate-300">
      <div className="flex gap-3 flex-wrap items-center justify-between">
        <strong className="text-sm text-slate-100">
          {unlocked
            ? exhausted
              ? 'Daily cloud time used'
              : running
                ? 'Cloud browser active'
                : 'Cloud browsers ready'
            : socket?.readyState === 1
              ? 'Unlock cloud browsers'
              : 'Connecting to Cloudflare…'}
        </strong>
        {!running && <button type="button" onClick={toggleMode} className="text-blue-200 underline">Web browsing</button>}
        {unlocked ? (
          <button onClick={lock}>Stop and lock</button>
        ) : (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const key = String(new FormData(e.currentTarget).get('key')).trim();
              warn('');
              sessionStorage.setItem('center.unlock', key);
              try {
                auth(key);
              } catch {
                warn('Waiting for server…');
              }
            }}
          >
            <input
              className="rounded-md bg-slate-950 px-3 py-2"
              name="key"
              type="password"
              placeholder="Private browser key"
              aria-label="Private browser key"
              autoComplete="off"
              required
            />
            <button className="rounded-md bg-blue-600 text-white font-semibold px-4 py-2" type="submit">
              Unlock
            </button>
          </form>
        )}
      </div>
      {!unlocked && warning && (
        <div role="alert" className="text-amber-300">
          {warning}
        </div>
      )}
      {exhausted ? (
        <p role="status" className="mt-2 text-amber-200">
          Cloudflare's 10 daily minutes are used. Resets at{' '}
          {reset.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} your time. Select Web browsing for windows without a timer.
        </p>
      ) : (
        <p className="mt-2">
          10 cloud minutes daily · Up to 3 slots.{' '}
          {unlocked && usedSeconds !== null && (
            <strong>Last reported remaining time: {Math.max(0, 600 - usedSeconds)}s. </strong>
          )}
          Stop sessions when done. Leaving a session open uses time.
        </p>
      )}
      {outage && !exhausted && (
        <p className="mt-1 text-amber-200" role="alert">
          {outage}
        </p>
      )}
      <p className="mt-1">
        Open in new tab uses your regular browser and its sign-ins without a cloud timer. Cloud slots are
        isolated. Stopping a slot ends its sign-in.
      </p>
    </section>
  );
}
function call(op: string, accountId?: string, body?: any) {
  if (!unlocked || socket?.readyState !== 1)
    throw Error('Unlock cloud browsers at the top of the dashboard first.');
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error('Cloud browser timed out. Check your connection.'));
    }, 45000);
    pending.set(id, {
      resolve: (r) => {
        clearTimeout(timer);
        resolve(r);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    socket!.send(JSON.stringify({ type: 'command', op, accountId, body, seq: id }));
  });
}
export function input(event: any) {
  if (!unlocked || socket?.readyState !== 1) return;
  if (event.type === 'subscribe' && event.mode === 'full')
    socket.send(JSON.stringify({ type: 'command', accountId: event.accountId, op: 'focus' }));
  if (event.type === 'input')
    socket.send(
      JSON.stringify({ type: 'command', accountId: event.accountId, op: 'input', body: event.action }),
    );
}
export async function cloud(path: string, options: RequestInit) {
  const body = JSON.parse(String(options.body || '{}'));
  if (!unlocked && (path.endsWith('/start') || path.endsWith('/bulk')))
    throw Error('Unlock cloud browsers at the top first, or use Open in new tab.');
  if (path === '/api/browsers/viewport')
    return unlocked ? call('resizeAll', undefined, body) : { browsers: [] };
  if (path === '/api/browsers/bulk') {
    if (body.action === 'stop_all') return call('stopAll');
    const data = JSON.parse(localStorage.getItem('center.web.v1') || '{}');
    const browsers = [];
    for (const a of data.accounts.slice(0, 3))
      browsers.push(await call('start', a.id, { ...body, url: a.profileUrl || undefined }));
    return { browsers };
  }
  const [, , , id, , op] = path.split('/');
  if (!unlocked && op === 'viewport')
    return { accountId: id, status: 'stopped', aspectRatio: body.aspectRatio };
  return call(op, id, body);
}
