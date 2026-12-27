// Run after node cloudflare/build.mjs. Uses two real Chromium processes, a
// loopback-only sign-in fixture, and a mock of the Cloudflare session binding.
import assert from 'node:assert/strict';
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
  .readFileSync('cloudflare/browser.js', 'utf8')
  .replace(/const digest\s*=\s*'[a-f0-9]+';/, "const digest='" + hash + "';")
  .replace('function serve(socket, binding)', 'export function serve(socket, binding)')
  .replace(
    'const url = new URL(address);',
    'const url = new URL(address); if(url.hostname==="127.0.0.1") return url.href;',
  );
fs.writeFileSync(fixture, source);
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
  serve(ws, {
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
  });
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
let b, p;
try {
  b = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-gpu'] });
  p = await b.newPage({ serviceWorkers: 'block', viewport: { width: 1180, height: 780 } });
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => console.log(e.message));
  await p.goto(base);
  const button = (name) => p.getByRole('button', { name, exact: true });
  const draft = p.getByLabel('Address or search for Slot 1', {exact: true});
  await draft.fill('cats in hats');
  assert.equal(await p.getByRole('link',{name:'Open in new tab'}).first().getAttribute('href'), 'https://duckduckgo.com/?q=cats%20in%20hats');
  await draft.fill(base + '/test');
  const [native] = await Promise.all([p.waitForEvent('popup'), draft.press('Enter')]);
  await native.waitForURL(base + '/test');
  assert.equal(await native.evaluate(() => window.opener), null);
  await native.getByText('Click',{exact:true}).click();
  await button('Show window').click();
  assert.equal(await native.title(), 'Clicked');
  assert.equal(connections,0);
  await button('Stop Slot 1 browser').click();
  await button('Open window').first().waitFor();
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
  await button('Cloud slots').click();
  await p.getByPlaceholder('Private browser key').fill(key);
  await button('Unlock').click();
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
  const inspect = await chromium.connectOverCDP(endpoint);
  const fixturePage = inspect
    .contexts()
    .flatMap((c) => c.pages())
    .find((x) => x.url().endsWith('/test'));
  assert(fixturePage);
  await fixturePage.waitForFunction(() => Number(document.querySelector('input').value) > 80, null, {
    timeout: 5000,
  });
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
  await fixturePage.waitForFunction(() => document.title === 'Clicked', null, { timeout: 5000 });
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
  if (process.env.TEST_IDLE) {
    await p.waitForTimeout(Number(process.env.TEST_IDLE) * 1000);
    assert(heartbeats >= Math.floor(Number(process.env.TEST_IDLE) / 25000));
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
  await fixturePage.waitForURL(base + '/slow', { waitUntil: 'commit', timeout: 4000 });
  await click(0.15, 0.1);
  await fixturePage.waitForFunction(() => document.body.dataset.clicked === '1', null, {
    timeout: 3000,
  });
  console.log('PASS Go keeps the typed URL and clicks work during navigation');
  await button('Close browser window').click();
  await button('Stop and lock').click();
  await button('Unlock').waitFor();
  assert.equal(await p.evaluate(() => sessionStorage.getItem('center.session.v1')), null);
  console.log('PASS stop and lock');
} catch (e) {
  if (p) console.log((await p.locator('body').innerText()).slice(-800));
  throw e;
} finally {
  await b?.close();
  remote?.kill();
  wss.close();
  server.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
