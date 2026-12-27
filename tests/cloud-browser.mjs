// Run after node cloudflare/build.mjs. Uses two real Chromium processes, a
// loopback-only sign-in fixture, and a mock of the Cloudflare session binding.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { chromium } from 'playwright';
const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH || chromium.executablePath();
const temp = fs.mkdtempSync(path.join(tmpdir(), 'center-browser-'));
const build = fs
  .readdirSync('.')
  .filter((d) => d.startsWith('.web-build-') && fs.existsSync(d + '/node_modules/@cloudflare/puppeteer'))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
assert(build, 'Run node cloudflare/build.mjs first');
const key = randomBytes(20).toString('hex');
const hash = createHash('sha256').update(key).digest('hex');
const fixture = path.resolve(build, 'test-' + hash + '.mjs');
const source = fs
  .readFileSync('cloudflare/engine.js', 'utf8')
  .replace(
    'const url = new URL(address);',
    'const url = new URL(address); if(url.hostname==="127.0.0.1") return url.href;',
  );
fs.writeFileSync(fixture, source);
const { default: cf } = await import(
  pathToFileURL(path.resolve(build, 'node_modules/@cloudflare/puppeteer/lib/index.js'))
);
const { serve } = await import(pathToFileURL(fixture));
fs.unlinkSync(fixture);
let remote,
  endpoint,
  socket,
  connections = 0,
  launches = 0,
  heartbeats = 0;
const server = http.createServer((req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname;
  res.setHeader('Content-Type', 'text/html');
  if (route === '/slow') {
    res.write(
      '<title>Loading</title><style>body{margin:0}button{width:30vw;height:20vh}</style><button onclick="document.body.dataset.clicked=1">Click</button>',
    );
    const timer = setTimeout(() => res.end(), 10000);
    res.on('close', () => clearTimeout(timer));
    return;
  }
  if (route === '/test') {
    res.end(`<title>Fixture</title><style>body{margin:0}button{width:30vw;height:20vh;margin:0}input{position:absolute;top:49%;width:80%;left:10%;margin:0}</style>
 <button onclick="window.open('/signin','popup')">Sign in</button><button onclick="document.title='Clicked'">Click</button>
 <input type="range" value="50" oninput="document.title='Value '+this.value">
 <script>onmessage=e=>{if(e.origin===location.origin && e.data==='ok'){document.title='Signed in'; document.body.style.background='lime'}};</script>`);
    return;
  }
  if (route === '/signin') {
    res.end(`<title>Login window</title><style>body{margin:0}input,button{width:60vw;height:20vh;display:block;box-sizing:border-box;margin:0}</style>
 <form><input aria-label="test username"><input type="password"><button>Continue</button></form>
 <script>let keys=0;onkeydown=()=>keys++;document.forms[0].onsubmit=e=>{e.preventDefault();const f=e.target;if(keys>4&&f[0].value==='test@example.test'&&f[1].value==='Pass!34'){location.replace('/return')}else document.title='Rejected'}</script>`);
    return;
  }
  if (route === '/return') {
    res.end('<script>opener.postMessage("ok",location.origin);close()</script>');
    return;
  }
  const file = path.resolve('web-dist', route === '/' ? 'index.html' : route.slice(1));
  if (
    !file.startsWith(path.resolve('web-dist') + path.sep) ||
    !fs.existsSync(file) ||
    !fs.statSync(file).isFile()
  ) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader(
    'Content-Type',
    file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html',
  );
  res.end(fs.readFileSync(file));
});
const wss = new WebSocketServer({ server });
wss.on('connection', (ws) => {
  socket = ws;
  connections++;
  ws.on('message', (d) => {
    if (JSON.parse(d).op === 'heartbeat') heartbeats++;
  });
  serve(
    ws,
    {
      async fetch(url, opts) {
        if (url.endsWith('/limits'))
          return Response.json({ usedBrowserTimeSeconds: 60, allowedBrowserAcquisitions: 1 });
        if (opts?.method === 'POST') {
          launches++;
          remote = spawn(executablePath, [
            '--no-sandbox',
            '--disable-gpu',
            '--headless',
            '--remote-debugging-port=0',
            '--user-data-dir=' + temp,
            'about:blank',
          ]);
          endpoint = await new Promise((resolve, reject) => {
            remote.once('exit', () => reject(Error('Browser stopped')));
            remote.stderr.on('data', (b) => {
              const m = b.toString().match(/DevTools listening on (ws:\/\/\S+)/);
              if (m) resolve(m[1]);
            });
          });
          return Response.json({ sessionId: 'fixture' });
        }
        assert(url.endsWith('/fixture'));
        const webSocket = new WebSocket(endpoint);
        await once(webSocket, 'open');
        webSocket.accept = () => {};
        return { webSocket };
      },
    },
    cf,
    hash,
  );
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
const dedicated = process.env.TEST_LINUX === '1';
let b, p, host, linuxBrowser;
if (dedicated) {
  const { createHost } = await import('../linux/host.mjs');
  const { default: puppeteer } = await import(
    pathToFileURL(createRequire(path.resolve('linux/package.json')).resolve('puppeteer-core'))
  );
  const secret = createHash('sha256')
    .update('center-linux-v1:' + key)
    .digest('hex')
    .slice(0, 40);
  const digest = createHash('sha256').update(secret).digest('hex');
  host = createHost({
    small: !!process.env.TEST_SMALL,
    digest,
    origin: base,
    executablePath,
    launch: async (options) => {
      launches++;
      // Keep the test entirely on loopback with the CI browser binary.
      options.args.push('--no-sandbox', '--disable-gpu');
      options.env = process.env;
      return (linuxBrowser = await puppeteer.launch(options));
    },
    handler: (ws, ...args) => {
      connections++;
      socket = ws;
      ws.on('message', (d) => {
        const m = JSON.parse(d);
        if (m.op === 'heartbeat') heartbeats++;
        if (m.type === 'auth') assert(m.key !== key);
      });
      serve(ws, ...args);
    },
  });
  host.server.listen(0, '127.0.0.1');
  await once(host.server, 'listening');
  const probe = new WebSocket('ws://127.0.0.1:' + host.server.address().port + '/ws/browser', {
    origin: 'https://wrong.test',
  });
  await assert.rejects(once(probe, 'open'), /403/);
  console.log('PASS untrusted origin denied');
}
try {
  b = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-gpu'] });
  p = await b.newPage({ serviceWorkers: 'block', viewport: { width: 1180, height: 780 } });
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => console.log(e.message));
  if (host)
    await p.addInitScript((port) => {
      window.WebSocket = class extends WebSocket {
        constructor(url, ...args) {
          if (url !== 'wss://server.example.test/ws/browser') throw Error('Unexpected server');
          super('ws://127.0.0.1:' + port + '/ws/browser', ...args);
        }
      };
    }, host.server.address().port);
  await p.goto(base);
  const button = (name) => p.getByRole('button', { name, exact: true });
  const draft = p.getByLabel('Address or search for Slot 1', { exact: true });
  await draft.fill('cats in hats');
  assert.equal(
    await p.getByRole('link', { name: 'Open in new tab' }).first().getAttribute('href'),
    'https://duckduckgo.com/?q=cats%20in%20hats',
  );
  await draft.fill(base + '/test');
  const [native] = await Promise.all([p.waitForEvent('popup'), draft.press('Enter')]);
  await native.waitForURL(base + '/test');
  assert.equal(await native.evaluate(() => window.opener), null);
  await native.getByText('Click', { exact: true }).click();
  await button('Show window').click();
  assert.equal(await native.title(), 'Clicked');
  assert.equal(connections, 0);
  await draft.fill('https://fixture.example/test');
  await p.context().route('https://fixture.example/**',r=>r.fulfill({contentType:'text/html',body:'<title>Other site</title><button>OK</button>'}));
  const [second] = await Promise.all([p.waitForEvent('popup'),button('Open another window').click()]);
  await second.getByRole('button',{name:'OK'}).click();
  assert.equal(await second.evaluate(()=>window.opener), null);
  assert.equal(await native.title(), 'Clicked');
  await second.close();
  await native.close();
  await button('Show window').waitFor({state:'hidden'});
  console.log('PASS cross-origin second window and independent close');
  console.log('PASS direct search, click, refocus, no socket');

  await draft.fill(base + '/test');
  const link = p.getByRole('link', { name: 'Open in new tab' }).first();
  assert.equal(await link.getAttribute('href'), base + '/test');
  assert.equal(await link.getAttribute('target'), '_blank');
  const [direct] = await Promise.all([p.waitForEvent('popup'), link.click()]);
  await direct.waitForURL(base + '/test');
  await direct.close();
  assert.equal(launches, 0);
  console.log('PASS direct tab without cloud time');
  if (host) {
    await button('Linux server').click();
    await p.getByLabel('Linux setup private browser key').fill(key);
    await button('Get setup code').click();
    const secret = createHash('sha256')
      .update('center-linux-v1:' + key)
      .digest('hex')
      .slice(0, 40);
    await p.getByText(createHash('sha256').update(secret).digest('hex')).waitFor();
    await p.getByLabel('Server address').fill('server.example.test');
    await button('Connect server').click();
  } else {
    await button('Cloud slots').click();
    await p.getByPlaceholder('Private browser key').fill(key);
    await button('Unlock').click();
  }
  await p.getByText('Cloud browsers ready').waitFor();
  await p
    .getByPlaceholder('https://duckduckgo.com')
    .first()
    .fill(base + '/test');
  await button('Launch Slot 1 browser').click();
  await button('Stop Slot 1 browser').waitFor();
  await button('Expand Slot 1 browser').click();
  const canvas = p.getByRole('img', { name: 'Live browser view for Slot 1' });
  const ready = async (title) => {
    await p.getByText('— ' + title, { exact: true }).waitFor();
    await canvas.waitFor();
    await p.waitForFunction(
      () => document.querySelector('canvas[aria-label^="Live browser view"]')?.width === 960,
    );
  };
  const move = async (x, y, steps = 1) => {
    const box = await canvas.boundingBox();
    const w = Math.min(box.width, (box.height * 16) / 9),
      h = (w * 9) / 16;
    await p.mouse.move(box.x + box.width / 2 + (x - 0.5) * w, box.y + box.height / 2 + (y - 0.5) * h, {
      steps,
    });
  };
  const click = async (x, y) => {
    await move(x, y);
    await p.mouse.down();
    await p.mouse.up();
  };
  await ready('Fixture');
  await move(0.5, 0.506);
  await p.mouse.down();
  await move(0.8, 0.506, 14);
  await p.mouse.up();
  const inspect = host ? null : await chromium.connectOverCDP(endpoint);
  const fixturePage = host
    ? (await linuxBrowser.pages()).find((x) => x.url().endsWith('/test'))
    : inspect
        .contexts()
        .flatMap((c) => c.pages())
        .find((x) => x.url().endsWith('/test'));
  assert(fixturePage);
  await fixturePage.waitForFunction(
    () => Number(document.querySelector('input').value) > 80,
    dedicated ? { timeout: 5000 } : null,
    {
      timeout: 5000,
    },
  );
  console.log('PASS drag');
  await click(0.15, 0.1);
  await ready('Login window');
  await click(0.25, 0.1);
  await p.keyboard.type('test@example.test');
  await p.keyboard.press('Tab');
  await p.keyboard.type('Pass!34');
  await click(0.25, 0.5);
  await ready('Signed in');
  await p.waitForFunction(
    () =>
      document
        .querySelector('canvas[aria-label^="Live browser view"]')
        .getContext('2d')
        .getImageData(480, 420, 1, 1).data[1] > 180,
  );
  console.log('PASS sign-in, keyboard, redirect, popup closes and returns to opener');
  socket.terminate();
  await p.getByText('Cloud browser active').waitFor();
  await p.waitForFunction(
    () => document.querySelector('canvas[aria-label^="Live browser view"]')?.width === 960,
  );
  await ready('Signed in');
  assert(connections > 1);
  assert.equal(launches, 1);
  await click(0.45, 0.1);
  await fixturePage.waitForFunction(
    () => document.title === 'Clicked',
    dedicated ? { timeout: 5000 } : null,
    { timeout: 5000 },
  );
  console.log('PASS same page still receives clicks after socket loss');
  await p.reload();
  await button('Stop Slot 1 browser').waitFor();
  await button('Expand Slot 1 browser').click();
  await ready('Clicked');
  assert.equal(launches, 1);
  await click(0.15, 0.1);
  await ready('Login window');
  await button('Close Popup').click();
  await ready('Clicked');
  console.log('PASS refresh and explicit popup close');
  if (host && !process.env.TEST_SMALL) {
    await fixturePage.evaluate(() => localStorage.setItem('slot-only', 'private'));
    await button('Close browser window').click();
    await p.getByLabel('Address or search for Slot 2', { exact: true }).fill(base + '/test');
    await button('Launch Slot 2 browser').click();
    await button('Stop Slot 2 browser').waitFor();
    const page2 = await linuxBrowser
      .waitForTarget(
        (t) => t.url() === base + '/test' && t.browserContext() !== fixturePage.browserContext(),
        { timeout: 7000 },
      )
      .then((t) => t.page());
    await page2.waitForSelector('input');
    assert.equal(await page2.evaluate(() => localStorage.getItem('slot-only')), null);
    await button('Stop Slot 2 browser').click();
    await button('Launch Slot 2 browser').waitFor();
    await button('Expand Slot 1 browser').click();
    await ready('Clicked');
    console.log('PASS separate storage across two Linux browser slots');
  }
  if (process.env.TEST_IDLE) {
    await p.waitForTimeout(Number(process.env.TEST_IDLE) * 1000);
    assert(heartbeats >= Math.floor(Number(process.env.TEST_IDLE) / 25));
    await click(0.15, 0.1);
    await ready('Login window');
    await button('Close Popup').click();
    await ready('Clicked');
    console.log('PASS still interactive after idle seconds:', process.env.TEST_IDLE);
  }
  const bar = p.getByPlaceholder('Enter URL or search (e.g. google.com)');
  await bar.fill(base + '/slow');
  await button('Go').click();
  await fixturePage.waitForSelector('button', { timeout: 4000 });
  if (!dedicated) await fixturePage.waitForURL(base + '/slow', { waitUntil: 'commit', timeout: 4000 });
  await click(0.15, 0.1);
  await fixturePage.waitForFunction(
    () => document.body.dataset.clicked === '1',
    dedicated ? { timeout: 5000 } : null,
    {
      timeout: 3000,
    },
  );
  console.log('PASS Go keeps the typed URL and clicks work during navigation');
  await button('Close browser window').click();
  await button('Stop and lock').click();
  await button('Unlock').waitFor();
  assert.equal(await p.evaluate(() => sessionStorage.getItem('center.session.v1')), null);
  if (host) assert.equal(host.sessions.size, 0);
  console.log('PASS stop and lock');
} catch (e) {
  if (p) console.log((await p.locator('body').innerText()).slice(-800));
  throw e;
} finally {
  await b?.close();
  if (host) {
    for (const { browser } of host.sessions.values()) await browser.close();
    host.wss.close();
    host.server.close();
  }
  remote?.kill();
  wss.close();
  server.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
