import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import puppeteer from 'puppeteer-core';
import { serve } from '../cloudflare/engine.js';

// Keep the browser process and its private DevTools pipe in this service.
// Reconnection requires both the access key and the tab's encrypted ticket.
export function createHost({
  digest,
  origin,
  executablePath,
  launch = (opts) => puppeteer.launch(opts),
  handler = serve,
}) {
  if (!/^[a-f0-9]{64}$/.test(digest || '') || !origin || new URL(origin).origin !== origin)
    throw Error('Configure CENTER_ACCESS_HASH and CENTER_ORIGIN.');
  const unauthenticated = new WeakMap();
  const sessions = new Map();
  const ids = new WeakMap();
  let starting = 0;
  const runtime = {
    dedicated: true,
    authenticated(ws) {
      clearTimeout(unauthenticated.get(ws));
    },
    id: (browser) => ids.get(browser),
    async limits() {
      return { allowedBrowserAcquisitions: Math.max(0, 2 - sessions.size - starting) };
    },
    async launch() {
      if (sessions.size + starting >= 2) throw Error('Server capacity');
      starting++;
      try {
        const browser = await launch({
          executablePath,
          headless: true,
          pipe: true,
          args: ['--disable-dev-shm-usage', '--no-first-run', '--disable-background-networking'],
          env: Object.fromEntries(
            ['HOME', 'LANG', 'PATH', 'USER', 'LOGNAME', 'XDG_RUNTIME_DIR', 'TMPDIR']
              .filter((k) => process.env[k])
              .map((k) => [k, process.env[k]]),
          ),
        });
        const id = randomUUID();
        ids.set(browser, id);
        sessions.set(id, { browser });
        browser.once('disconnected', () => {
          clearTimeout(sessions.get(id)?.timer);
          sessions.delete(id);
        });
        return browser;
      } finally {
        starting--;
      }
    },
    async release(browser) {
      const entry = sessions.get(ids.get(browser));
      if (!entry || entry.timer) return;
      // Only abandoned connections expire. Active and idle open dashboards have no timer.
      entry.timer = setTimeout(() => void browser.close().catch(() => {}), 30 * 60_000);
      entry.timer.unref();
    },
    async connect(_, id) {
      const entry = sessions.get(id);
      if (!entry?.timer || !entry.browser.connected) throw Error('Unavailable');
      clearTimeout(entry.timer);
      entry.timer = null;
      return entry.browser;
    },
  };
  const server = http.createServer((req, res) => {
    if (req.url === '/health') res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Center online');
    else res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32768, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws/browser' || req.headers.origin !== origin || wss.clients.size >= 16) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => ws.terminate());
      // Release dead connections on network loss even without a close frame.
      let alive = true;
      const timer = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
      }, 30000);
      ws.on('pong', () => {
        alive = true;
      });
      unauthenticated.set(
        ws,
        setTimeout(() => ws.close(1008, 'Authentication required'), 60000),
      );
      ws.once('close', () => {
        clearInterval(timer);
        clearTimeout(unauthenticated.get(ws));
      });
      handler(ws, runtime, runtime, digest);
    });
  });
  return { server, wss, sessions };
}
