const encoder = new TextEncoder();
async function valid(key, digest) {
  if (!/^[a-f0-9]{40}$/.test(key)) return false;
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(key));
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('') === digest;
}
function safeUrl(raw) {
  let address = String(raw || 'https://duckduckgo.com/').trim();
  if (!address.includes('://')) address = 'https://' + address;
  const url = new URL(address);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !url.hostname.includes('.') ||
    /^(?:\d+\.){3}\d+$|\.(localhost|local|internal)$/i.test(url.hostname)
  )
    throw Error('Enter a public website address.');
  return url.href;
}

// A reload can reattach to this tab's still-live browser. Never copy site
// cookies, form contents or passwords into dashboard storage.
async function ticketKey(access) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode('center-resume-v1:' + access));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function wrap(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(ciphertext)));
}
async function unwrap(key, ticket) {
  const data = Uint8Array.from(atob(ticket), (c) => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: data.slice(0, 12) },
    key,
    data.slice(12),
  );
  const state = JSON.parse(new TextDecoder().decode(plain));
  if (state.expires < Date.now()) throw Error('Expired');
  return state;
}

export function serve(socket, binding, puppeteer, digest) {
  const dedicated = !!puppeteer.dedicated;
  const compact = dedicated && puppeteer.small;
  const release = (browser) => (dedicated ? puppeteer.release(browser) : browser.disconnect());
  let onDisconnect;
  const slots = new Map();
  let engine,
    authKey,
    closed = false,
    control = Promise.resolve(),
    ticketVersion = 0;
  const send = (data) => {
    if (!closed && socket.readyState === 1) socket.send(JSON.stringify(data));
  };
  const live = (s) => !closed && slots.get(s.state.accountId) === s;
  const publish = (s) => {
    if (live(s)) send({ type: 'browser:state', payload: s.state });
  };
  const alert = (error, accountId) => send({ type: 'browser:error', error, accountId });
  function friendly(e) {
    const reason = String(e?.message);
    if (dedicated && /capacity/.test(reason))
      return 'Server full. Rejoin the original tab or stop an unused session.';
    if (dedicated && /launch|executable|sandbox/.test(reason))
      return 'Chromium could not start. Check the Linux server configuration.';
    if (/quota|browser time limit/i.test(reason))
      return 'Daily cloud time used. Resets at 00:00 UTC. You can still open a site in a new tab.';
    if (/429|concurrent/i.test(reason))
      return 'Cloudflare is limiting new sessions. Stop another browser or retry shortly.';
    if (/public website/.test(reason)) return 'Enter a public website address.';
    if (/net::ERR|navigation/i.test(reason))
      return 'Could not load that site. Check the address or try another site.';
    if (/timeout/i.test(reason)) return 'The website is taking a long time to respond.';
    if (/stop a browser|launch this browser|not connected/i.test(reason)) return reason;
    return 'Could not complete the browser action. Check the connection and retry.';
  }
  async function usage() {
    const limits = await puppeteer.limits(binding);
    const used = limits.usedBrowserTimeSeconds;
    return {
      usedSeconds: Number.isFinite(used) ? Math.ceil(used) : null,
      available: limits.allowedBrowserAcquisitions,
    };
  }
  function stopped(id, ratio = '16:9') {
    return {
      accountId: id,
      status: 'stopped',
      aspectRatio: ratio,
      url: '',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      hasSavedSession: false,
      popupCount: 0,
      error: null,
      viewportWidth: ratio === '9:16' ? 540 : 960,
      viewportHeight: ratio === '9:16' ? 960 : 540,
      updatedAt: new Date().toISOString(),
    };
  }
  async function remember() {
    const version = ++ticketVersion;
    const open = [...slots.values()].filter((s) => s.ctx.id && s.state.status === 'running');
    const ticket =
      engine && open.length
        ? await wrap(authKey, {
            expires: Date.now() + (dedicated ? 24 * 60 : 12) * 60_000,
            session: dedicated ? puppeteer.id(engine) : engine.sessionId(),
            slots: open.map((s) => ({
              id: s.state.accountId,
              ctx: s.ctx.id,
              ratio: s.state.aspectRatio,
              targets: s.pages.map((p) => p.target()._targetId),
            })),
          })
        : null;
    if (version === ticketVersion) send({ type: 'resume', ticket });
  }
  function clean(slot) {
    for (const dispose of slot.disposers) dispose();
    slot.disposers.clear();
    slot.stream?.dispose();
    slot.stream = null;
    slot.inputs.length = 0;
  }
  async function shutdown(detach = false) {
    const current = engine;
    engine = null;
    for (const s of slots.values()) clean(s);
    slots.clear();
    if (current) {
      current.off('disconnected', onDisconnect);
      await (detach ? release(current) : current.close()).catch(() => {});
    }
  }
  function disconnect() {
    if (closed) return;
    closed = true;
    // Leave a short recovery window for Wi-Fi changes or refresh. Explicit
    // Stop / Lock closes the browser immediately instead.
    void shutdown(true);
  }
  socket.addEventListener('close', disconnect);
  socket.addEventListener('error', disconnect);
  function attach(browser) {
    engine = browser;
    onDisconnect = async () => {
      if (engine !== browser || closed) return;
      engine = null;
      for (const s of slots.values()) {
        clean(s);
        send({ type: 'browser:state', payload: stopped(s.state.accountId, s.state.aspectRatio) });
      }
      slots.clear();
      await remember();
      const stats = await usage().catch(() => null);
      if (!engine)
        alert(
          stats?.usedSeconds >= 600
            ? 'Daily cloud time used. Resets at 00:00 UTC.'
            : 'The server closed the session. Launch the browser again.',
        );
    };
    browser.on('disconnected', onDisconnect);
  }
  async function stop(id) {
    const s = slots.get(id);
    slots.delete(id);
    if (s) {
      clean(s);
      await s.ctx.close().catch(() => {});
    }
    if (!slots.size) await shutdown();
    const state = stopped(id, s?.state.aspectRatio);
    send({ type: 'browser:state', payload: state });
    await remember();
    return state;
  }
  async function stopAll() {
    const browsers = [...slots.values()].map((s) => stopped(s.state.accountId, s.state.aspectRatio));
    await shutdown();
    for (const state of browsers) send({ type: 'browser:state', payload: state });
    await remember();
    return { browsers };
  }
  async function resize(s, ratio) {
    const sizes = stopped(s.state.accountId, ratio);
    const { viewportWidth: width, viewportHeight: height } = sizes;
    await s.page.setViewport({ width, height });
    Object.assign(s.state, { viewportWidth: width, viewportHeight: height, aspectRatio: ratio });
    publish(s);
    s.stream?.refresh();
    return s.state;
  }

  // Exactly one screencast and input target per slot, including sign-in windows.
  function stream(s, page, cdp) {
    const prefix = encoder.encode(s.state.accountId);
    let last = 0,
      latest,
      timer,
      snapshotTimer,
      disposed = false,
      version = 0;
    const current = () => !disposed && live(s) && s.page === page && !page.isClosed();
    function render() {
      timer = undefined;
      if (!current() || !latest) return;
      const data = latest;
      latest = null;
      last = Date.now();
      const jpeg = Uint8Array.fromBase64
        ? Uint8Array.fromBase64(data)
        : Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const packet = new Uint8Array(1 + prefix.length + jpeg.length);
      packet[0] = prefix.length;
      packet.set(prefix, 1);
      packet.set(jpeg, prefix.length + 1);
      if (socket.readyState === 1 && !(socket.bufferedAmount > 96_000)) socket.send(packet.buffer);
    }
    function onFrame({ sessionId, data }) {
      void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      if (!current()) return;
      version++;
      latest = data;
      if (timer) return;
      const delay = (compact ? 110 : 85) - (Date.now() - last);
      if (delay > 0) timer = setTimeout(render, delay);
      else render();
    }
    // Some static pages and background tabs emit no frame after a transition.
    function refresh() {
      if (!current()) return;
      clearTimeout(snapshotTimer);
      const start = version;
      snapshotTimer = setTimeout(async () => {
        if (!current() || version !== start) return;
        try {
          const { data } = await cdp.send('Page.captureScreenshot', {
            format: 'jpeg',
            quality: compact ? 48 : 65,
            fromSurface: true,
          });
          if (current() && version === start) {
            latest = data;
            render();
          }
        } catch {}
      }, compact ? 180 : 350);
    }
    async function info() {
      if (!current()) return;
      s.state.url = page.url();
      publish(s);
      try {
        const [hist, title] = await Promise.all([cdp.send('Page.getNavigationHistory'), page.title()]);
        if (!current()) return;
        Object.assign(s.state, {
          title,
          canGoBack: hist.currentIndex > 0,
          canGoForward: hist.currentIndex < hist.entries.length - 1,
        });
        publish(s);
      } catch {}
    }
    const navigated = (frame) => {
      if (frame === page.mainFrame() && current()) {
        void info();
        refresh();
      }
    };
    const loaded = () => {
      if (current()) {
        s.state.loading = false;
        void info();
        refresh();
      }
    };
    cdp.on('Page.screencastFrame', onFrame);
    page.on('framenavigated', navigated);
    page.on('load', loaded);
    page.on('domcontentloaded', loaded);
    return {
      refresh,
      info,
      dispose() {
        disposed = true;
        clearTimeout(timer);
        clearTimeout(snapshotTimer);
        cdp.off('Page.screencastFrame', onFrame);
        page.off('framenavigated', navigated);
        page.off('load', loaded);
        page.off('domcontentloaded', loaded);
        void cdp.send('Page.stopScreencast').catch(() => {}).finally(() => cdp.detach().catch(() => {}));
      },
    };
  }
  async function select(s, page) {
    if (!live(s) || page.isClosed()) return;
    s.stream?.dispose();
    s.stream = null;
    s.page = page;
    s.x = s.y = undefined;
    s.buttons = 0;
    s.inputs.length = 0;
    const epoch = ++s.epoch;
    Object.assign(s.state, {
      title: '',
      url: page.url(),
      popupCount: Math.max(0, s.pages.length - 1),
      loading: true,
    });
    publish(s);
    await page.bringToFront();
    await resize(s, s.state.aspectRatio);
    const cdp = await page.createCDPSession();
    if (!live(s) || s.epoch !== epoch || page.isClosed()) {
      await cdp.detach().catch(() => {});
      return;
    }
    s.cdp = cdp;
    const output = stream(s, page, cdp);
    s.stream = output;
    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: compact ? 44 : 67,
      maxWidth: 960,
      maxHeight: 960,
    });
    if (!live(s) || s.epoch !== epoch) return;
    s.state.loading = false;
    s.state.status = 'running';
    void output.info();
    output.refresh();
    await remember();
  }
  function change(s, page) {
    s.ready = select(s, page).catch((e) => {
      if (live(s) && s.page === page && !page.isClosed()) alert(friendly(e), s.state.accountId);
    });
  }
  function track(s, page) {
    if (!live(s) || !page || page.isClosed() || s.pages.includes(page)) return;
    s.pages.push(page);
    const popup = (child) => {
      if (!live(s) || !child || child.isClosed() || s.pages.includes(child)) return;
      track(s, child);
      change(s, child);
    };
    const dispose = () => {
      page.off('popup', popup);
      page.off('close', onClose);
      s.disposers.delete(dispose);
    };
    const onClose = () => {
      dispose();
      if (!live(s)) return;
      s.pages = s.pages.filter((p) => p !== page && !p.isClosed());
      if (!s.pages.length) {
        void stop(s.state.accountId);
        return;
      }
      if (s.page === page) change(s, s.pages.at(-1));
      else {
        s.state.popupCount = s.pages.length - 1;
        publish(s);
        void remember();
      }
    };
    page.on('popup', popup);
    page.on('close', onClose);
    s.disposers.add(dispose);
  }
  function makeSlot(id, ctx, ratio) {
    const s = {
      ctx,
      disposers: new Set(),
      state: stopped(id, ratio),
      pages: [],
      epoch: 0,
      inputs: [],
      processing: false,
    };
    s.state.status = 'starting';
    slots.set(id, s);
    // Also handle target=_blank with noopener, which may omit 'popup'.
    const newTarget = async (target) => {
      if (!live(s) || target.type() !== 'page') return;
      const page = await target.page().catch(() => null);
      if (!live(s) || !page || page.isClosed() || s.pages.includes(page)) return;
      track(s, page);
      change(s, page);
    };
    ctx.on('targetcreated', newTarget);
    s.disposers.add(() => ctx.off('targetcreated', newTarget));
    return s;
  }
  async function resume(ticket) {
    const state = await unwrap(authKey, ticket);
    const browser = await puppeteer.connect(binding, state.session);
    if (closed) {
      await release(browser);
      return;
    }
    try {
      const restored = [];
      for (const item of state.slots) {
        const ctx = browser.browserContexts().find((c) => c.id && c.id === item.ctx);
        if (!ctx) continue;
        const pages = await ctx.pages();
        pages.sort(
          (a, b) =>
            item.targets.indexOf(a.target()._targetId) - item.targets.indexOf(b.target()._targetId),
        );
        if (pages.length) restored.push({ item, ctx, pages });
      }
      if (!restored.length || closed) throw Error('No active pages');
      attach(browser);
      for (const { item, ctx, pages } of restored) {
        const s = makeSlot(item.id, ctx, item.ratio);
        for (const page of pages) track(s, page);
        await select(s, pages.at(-1));
      }
    } catch (e) {
      if (engine === browser) {
        browser.off('disconnected', onDisconnect);
        engine = null;
        for (const s of slots.values()) clean(s);
        slots.clear();
      }
      await release(browser).catch(() => {});
      throw e;
    }
  }
  async function navigate(s, raw, method) {
    const page = s.page;
    s.state.loading = true;
    publish(s);
    try {
      const options = { waitUntil: 'domcontentloaded', timeout: 20000 };
      if (method) await page[method](options);
      else await page.goto(safeUrl(raw), options);
    } catch (e) {
      if (live(s) && s.page === page && !/ERR_ABORTED/.test(e.message) && e.name !== 'TimeoutError')
        alert(friendly(e), s.state.accountId);
    } finally {
      if (live(s) && s.page === page) {
        s.state.loading = false;
        void s.stream?.info();
        s.stream?.refresh();
      }
    }
  }
  async function start(id, body) {
    const url = safeUrl(body.url);
    if (compact && slots.size >= 2) throw Error('Stop a browser before launching another on this small server. Maximum 2 active slots.');
    if (slots.size >= 3) throw Error('Stop a browser before launching another. Maximum 3 active slots.');
    if (!binding) throw Error('Browser service is not connected.');
    if (!engine) {
      const browser = await puppeteer.launch(binding, { keep_alive: 120_000 });
      if (closed) {
        await browser.close();
        throw Error('Disconnected');
      }
      attach(browser);
    }
    let ctx;
    try {
      ctx = await engine.createBrowserContext();
      const page = await ctx.newPage();
      const s = makeSlot(id, ctx, body.aspectRatio);
      s.state.url = url;
      publish(s);
      track(s, page);
      await select(s, page);
      if (!live(s)) throw Error('Disconnected');
      void navigate(s, url);
      return s.state;
    } catch (e) {
      if (slots.has(id)) await stop(id);
      else {
        if (ctx) await ctx.close().catch(() => {});
        if (!slots.size) await shutdown();
      }
      throw e;
    }
  }
  async function input(s, a) {
    const p = s.page;
    if (a.kind === 'close_popup') {
      if (s.pages.length > 1) await p.close();
      return;
    }
    if (a.kind === 'type') {
      const text = String(a.text).slice(0, 8192);
      if (text.length === 1) await p.keyboard.type(text);
      else await p.keyboard.sendCharacter(text);
    }
    if (a.kind === 'key') {
      const keys = a.key.split('+');
      const key = keys.pop();
      const mods = keys.map((x) => (x === 'Meta' ? 'Control' : x));
      try {
        for (const mod of mods) await p.keyboard.down(mod);
        await p.keyboard.press(key);
      } finally {
        for (const mod of mods.reverse()) await p.keyboard.up(mod).catch(() => {});
      }
    }
    if (a.kind === 'wheel') await p.mouse.wheel({ deltaX: a.deltaX, deltaY: a.deltaY });
    if (['click', 'dblclick', 'move', 'down', 'up'].includes(a.kind)) {
      const { viewportWidth: w, viewportHeight: h } = s.state;
      const x = Math.max(0, Math.min(w - 1, a.x * w)),
        y = Math.max(0, Math.min(h - 1, a.y * h));
      if (a.kind === 'down' || a.kind === 'up') {
        const button = ['left', 'middle', 'right'].includes(a.button) ? a.button : 'left';
        const mask = { left: 1, right: 2, middle: 4 }[button];
        s.buttons = a.kind === 'down' ? (s.buttons || 0) | mask : (s.buttons || 0) & ~mask;
        await s.cdp.send('Input.dispatchMouseEvent', {
          type: a.kind === 'down' ? 'mousePressed' : 'mouseReleased',
          x, y, button, buttons: s.buttons, clickCount: a.clickCount === 2 ? 2 : 1,
        });
      } else if (a.kind === 'move') await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: s.buttons || 0 });
      else
        await p.mouse.click(x, y, { button: a.button || 'left', count: a.kind === 'dblclick' ? 2 : 1 });
      s.x = x;
      s.y = y;
    }
    if (!['move', 'down'].includes(a.kind)) s.stream?.refresh();
  }
  // Preserve presses, releases and text in order. Only adjacent moves can be
  // coalesced, so a burst of hover events cannot bury a click behind seconds of work.
  async function enqueue(s, a) {
    const last = s.inputs.at(-1);
    if (last?.kind === 'move' && a.kind === 'move') s.inputs[s.inputs.length - 1] = a;
    else if (last?.kind === 'wheel' && a.kind === 'wheel') {
      last.deltaX += a.deltaX;
      last.deltaY += a.deltaY;
    } else s.inputs.push(a);
    if (s.processing) return;
    s.processing = true;
    try {
      while (live(s) && s.inputs.length) {
        const action = s.inputs.shift();
        const epoch = s.epoch;
        try {
          if (s.ready) await s.ready;
          if (live(s) && s.epoch === epoch && !s.page.isClosed()) await input(s, action);
        } catch (e) {
          if (live(s) && s.epoch === epoch && !s.page.isClosed()) alert(friendly(e), s.state.accountId);
        }
      }
    } finally {
      s.processing = false;
    }
  }
  async function command({ accountId: id, op, body = {} }) {
    if (op === 'stats') return usage();
    if (op === 'heartbeat') {
      const slot = [...slots.values()].find((s) => s.stream);
      if (engine && slot) {
        await slot.cdp.send('Page.getLayoutMetrics');
        if (dedicated) await remember();
      }
      return;
    }
    if (op === 'stopAll') return stopAll();
    if (op === 'resizeAll') {
      const browsers = await Promise.all([...slots.values()].map((s) => resize(s, body.aspectRatio)));
      await remember();
      return { browsers };
    }
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw Error('Invalid slot');
    const s = slots.get(id);
    if (op === 'stop' || body.action === 'clear_session') return stop(id);
    if (op === 'viewport') {
      if (!s) return stopped(id, body.aspectRatio);
      await resize(s, body.aspectRatio);
      await remember();
      return s.state;
    }
    if (op === 'start' && !s) return start(id, body);
    if (!s && op === 'focus') return;
    if (!s) throw Error('Launch this browser first.');
    if (op === 'focus') {
      await s.page.bringToFront();
      s.stream?.refresh();
    }
    if (op === 'navigate' || op === 'start') void navigate(s, safeUrl(body.url));
    if (op === 'action') {
      const method = { back: 'goBack', forward: 'goForward', reload: 'reload' }[body.action];
      if (['goBack', 'goForward', 'reload'].includes(method)) void navigate(s, null, method);
    }
    return s.state;
  }
  async function handle(msg) {
    if (closed) return;
    if (msg.type === 'auth' && !authKey) {
      if (!(await valid(msg.key, digest))) {
        send({ type: 'auth', ok: false });
        return;
      }
      authKey = await ticketKey(msg.key);
      if (dedicated) puppeteer.authenticated(socket);
      if (msg.ticket) {
        try {
          await resume(msg.ticket);
        } catch {
          send({ type: 'resume', ticket: null });
          alert('Previous browser session unavailable. Launch a slot to start again.');
        }
      }
      send({ type: 'auth', ok: true });
      return;
    }
    if (!authKey || msg.type !== 'command') return;
    try {
      const result = await command(msg);
      if (msg.seq) send({ type: 'response', seq: msg.seq, result });
    } catch (e) {
      send({
        type: msg.seq ? 'response' : 'browser:error',
        seq: msg.seq,
        error: friendly(e),
        accountId: msg.accountId,
      });
    }
  }
  socket.addEventListener('message', (e) => {
    if (typeof e.data !== 'string' || e.data.length > 32768 || closed) return;
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'command' && authKey) {
      if (msg.op === 'input') {
        const s = slots.get(msg.accountId);
        if (s && msg.body?.kind) void enqueue(s, msg.body);
        return;
      }
      if (['heartbeat', 'stats'].includes(msg.op)) {
        void handle(msg);
        return;
      }
    }
    control = control
      .then(() => handle(msg))
      .catch(() => alert('Browser connection failed. Please reconnect.'));
  });
}
