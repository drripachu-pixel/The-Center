import { direct, linuxAddress, linuxHost } from '../src/lib/browsing';
import { useEffect, useState } from 'react';
let socket: WebSocket | null = null,
  seq = 0,
  unlocked = false;
const events = new EventTarget();
let usedSeconds: number | null = null;
let outage = '';
let running = false;
const unlockName = linuxHost ? 'center.linuxUnlock' : 'center.unlock';
const ticketName = 'center.session.v1';
async function lock() {
  const ws = socket;
  sessionStorage.removeItem(unlockName);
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
  if (!unlocked || linuxHost) return;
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
    const key = sessionStorage.getItem(unlockName);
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
      if (msg.ticket && sessionStorage.getItem(unlockName))
        sessionStorage.setItem(ticketName, msg.ticket);
      else sessionStorage.removeItem(ticketName);
    }
    if (msg.type === 'browser:error') {
      outage = msg.error;
      if (/daily/i.test(outage)) refreshUsage();
      events.dispatchEvent(new Event('change'));
    }
    if (msg.type === 'auth') {
      if (msg.ok && outage.startsWith('Waiting for the server.')) outage = '';
      update(msg.ok);
      if (msg.ok) refreshUsage();
      if (!msg.ok) {
        sessionStorage.removeItem(unlockName);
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
    else if (linuxHost)
      outage =
        'Waiting for the server. Check its address and allow several minutes after setup. Retrying automatically.';
    socket = null;
    running = false;
    update(false);
    for (const call of pending.values())
      call.reject(Error('Cloud browser connection lost. Launch again after reconnecting.'));
    pending.clear();
  });
}
async function hexHash(data: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
}
// A separate server-specific credential keeps the Cloudflare key on this device.
async function linuxKey(input: string) {
  return (await hexHash('center-linux-v1:' + input.trim())).slice(0, 40);
}
function LinuxSetup() {
  const [key, setKey] = useState('');
  const [code, setCode] = useState('');
  const [address, setAddress] = useState(localStorage.getItem('center.lastLinux') || '');
  const [message, setMessage] = useState('');
  const field = 'bg-slate-950 rounded-lg px-3 py-2 w-full max-w-sm text-slate-200';
  return (
    <form
      className="basis-full space-y-3 border-t border-slate-700 pt-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const host = linuxAddress(address);
        if (!host) return setMessage('Enter the public IP or hostname of your own HTTPS server.');
        if (!/^[a-f0-9]{40}$/.test(key.trim()))
          return setMessage('Enter your 40-character private browser key.');
        const derived = await linuxKey(key);
        sessionStorage.removeItem(ticketName);
        sessionStorage.removeItem('center.unlock');
        sessionStorage.setItem('center.linuxUnlock', derived);
        sessionStorage.setItem('center.linuxHost', host);
        sessionStorage.setItem('center.mode', 'cloud');
        localStorage.setItem('center.lastLinux', host);
        location.reload();
      }}
    >
      <p className="font-semibold text-slate-100">Run isolated slots on your own Linux server</p>
      <p>
        Only connect to a server you control. It runs the sites you visit and handles all input,
        including sign-ins.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          className={field}
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setCode('');
            setMessage('');
          }}
          autoComplete="off"
          type="password"
          aria-label="Linux setup private browser key"
          placeholder="Your existing Center private browser key"
          required
        />
        <button
          type="button"
          className="underline text-blue-200"
          onClick={async () => {
            if (!/^[a-f0-9]{40}$/.test(key.trim()))
              return setMessage('Enter your 40-character private browser key.');
            setCode(await hexHash(await linuxKey(key)));
            setMessage('');
          }}
        >
          Get setup code
        </button>
      </div>
      {code && (
        <div className="space-y-2 leading-relaxed">
          <p>Keep your original key private. Copy the setup code below only to your chosen host.</p>
          <code className="block break-all select-all text-blue-200">{code}</code>
          <p>
            <a target="_blank" rel="noopener noreferrer" className="underline text-blue-200" href="https://render.com/deploy?repo=https://github.com/drripachu-pixel/The-Center">Create a free Render server</a>{' '}
            for one active slot. Paste the code into CENTER_ACCESS_HASH. Use a free workspace without a payment method to prevent bandwidth charges. Enter the resulting onrender.com hostname below.
          </p>
          <p>
            <a
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-blue-200"
              href="https://cloud.oracle.com/resourcemanager/stacks/create?zipUrl=https://github.com/drripachu-pixel/The-Center/archive/refs/heads/main.zip"
            >
              Open Oracle Cloud setup
            </a>{' '}
            for up to three slots. Paste the code into access_hash in your home region. Review the certificate terms, remaining Always Free capacity and plan
            before applying. Skip this step if you already have a server.
          </p>
          <p>
            Use only a free account with capacity for 1 A1 core, 6 GB RAM and 50 GB disk. Allow several
            minutes for setup, then enter the server address from Outputs.
          </p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          autoComplete="off"
          className={field}
          placeholder="Server IP or hostname"
          aria-label="Server address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          required
        />
        <button className="bg-blue-600 text-white px-3 py-2 rounded-lg" type="submit">
          Connect server
        </button>
      </div>
      {message && (
        <p role="alert" className="text-amber-300">
          {message}
        </p>
      )}
    </form>
  );
}
export function CloudAccess() {
  const [setup, setSetup] = useState(false);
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
    sessionStorage.removeItem('center.linuxHost');
    sessionStorage.removeItem('center.linuxUnlock');
    if (direct) sessionStorage.setItem('center.mode', 'cloud');
    else {
      sessionStorage.removeItem('center.mode');
      sessionStorage.removeItem(unlockName);
      sessionStorage.removeItem(ticketName);
    }
    location.reload();
  };
  if (direct)
    return (
      <section className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-400/25 bg-blue-500/10 p-4 text-xs text-slate-300">
        <div>
          <strong className="text-sm text-white">Web browsing</strong>
          <p className="mt-1">
            No timer or key. Windows share this browser’s sign-ins. Choose cloud slots for separate
            accounts.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="bg-blue-600 px-3 py-2 text-white rounded-lg"
            aria-expanded={setup}
            onClick={() => setSetup(!setup)}
          >
            Linux server
          </button>
          <button
            type="button"
            onClick={toggleMode}
            className="px-3 py-2 rounded-lg bg-slate-800 text-blue-200 hover:bg-slate-700"
          >
            Cloud slots
          </button>
        </div>
        {setup && <LinuxSetup />}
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
              : linuxHost
                ? 'Connecting to Linux server…'
                : 'Connecting to Cloudflare…'}
        </strong>
        {!running && (
          <button type="button" onClick={toggleMode} className="text-blue-200 underline">
            Web browsing
          </button>
        )}
        {unlocked ? (
          <button onClick={lock}>Stop and lock</button>
        ) : (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const input = String(new FormData(e.currentTarget).get('key')).trim();
              const key = linuxHost ? await linuxKey(input) : input;
              warn('');
              sessionStorage.setItem(unlockName, key);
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
      {linuxHost ? (
        <p className="mt-2">
          Linux server · {linuxHost} · {linuxHost.endsWith('.onrender.com') ? 'One active slot on a small server.' : 'Up to 3 isolated slots.'} No Cloudflare browser minutes used. If the
          address is incorrect, choose Web browsing and reconnect under Linux server.
        </p>
      ) : exhausted ? (
        <p role="status" className="mt-2 text-amber-200">
          Cloudflare's 10 daily minutes are used. Resets at{' '}
          {reset.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} your time. Select
          Web browsing for windows without a timer.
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
