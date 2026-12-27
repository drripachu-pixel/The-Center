import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import type {
  BrowserAspectRatio,
  BrowserInputAction,
  BrowserSlotState,
} from '../src/shared/types.ts';

export const VIEWPORTS: Record<
  BrowserAspectRatio,
  { width: number; height: number; thumbW: number; thumbH: number; fullW: number; fullH: number }
> = {
  '16:9': { width: 1280, height: 720, thumbW: 480, thumbH: 270, fullW: 1120, fullH: 630 },
  '9:16': { width: 540, height: 960, thumbW: 270, thumbH: 480, fullW: 540, fullH: 960 },
};

const DEFAULT_HOME_URL = 'https://duckduckgo.com/';
const PROFILES_DIR = path.resolve(process.cwd(), 'data', 'browser-profiles');
const SAFE_SLOT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const PERSIST_INTERVAL_MS = 30_000;
const PERSIST_DEBOUNCE_MS = 2_000;
const THUMB_MIN_FRAME_INTERVAL_MS = 180;
const FULL_MIN_FRAME_INTERVAL_MS = 33;

const ALLOWED_KEYS = new Set([
  'Enter',
  'Backspace',
  'Delete',
  'Tab',
  'Escape',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Control+a',
  'Control+c',
  'Control+v',
  'Control+x',
  'Meta+a',
  'Meta+c',
  'Meta+v',
  'Meta+x',
]);

interface ManagedSlot {
  accountId: string;
  context: BrowserContext;
  mainPage: Page;
  popupPages: Page[];
  cdpPage: Page | null;
  cdp: CDPSession | null;
  status: BrowserSlotState['status'];
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
  aspectRatio: BrowserAspectRatio;
  viewportWidth: number;
  viewportHeight: number;
  lastFrame: Buffer | null;
  lastFrameTs: number;
  lastEmitTs: number;
  pendingFrame: Buffer | null;
  trailingFrameTimer: NodeJS.Timeout | null;
  loadingTimer: NodeJS.Timeout | null;
  screencastMode: 'off' | 'thumb' | 'full';
  screencastRatio: BrowserAspectRatio | null;
  persistTimer: NodeJS.Timeout | null;
  persistDebounceTimer: NodeJS.Timeout | null;
  snapshotTimer: NodeJS.Timeout | null;
  updatedAt: string;
}

export interface BrowserBinaryFrameEvent {
  accountId: string;
  frame: Buffer;
  ts: number;
}

function assertSafeSlotId(accountId: string): string {
  const clean = accountId.trim();
  if (!SAFE_SLOT_ID_RE.test(clean)) {
    throw new Error('Invalid browser slot identifier.');
  }
  return clean;
}

function getProfileDir(accountId: string): string {
  const clean = assertSafeSlotId(accountId);
  const resolved = path.resolve(PROFILES_DIR, clean);
  if (!resolved.startsWith(PROFILES_DIR + path.sep)) {
    throw new Error('Invalid profile directory path.');
  }
  return resolved;
}

function getStateFilePath(accountId: string): string {
  return path.join(getProfileDir(accountId), 'state.json');
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  if (host.includes(':')) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
      return true;
    }
    if (host.startsWith('::ffff:')) {
      return isPrivateOrLocalHostname(host.slice('::ffff:'.length));
    }
  }

  return false;
}

export function normalizeBrowserUrl(rawInput: string | undefined): string {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) return DEFAULT_HOME_URL;
  if (trimmed === 'about:blank') return trimmed;

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (/\s/.test(candidate) || !candidate.includes('.')) {
      return `https://duckduckgo.com/?q=${encodeURIComponent(candidate)}`;
    }
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Enter a valid http:// or https:// web address.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }

  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error('Local and private network addresses are blocked.');
  }

  return parsed.toString();
}

function findChromiumExecutable(): string | undefined {
  const envPath = process.env['CHROMIUM_EXECUTABLE_PATH']?.trim();
  if (envPath && fs.existsSync(envPath)) return envPath;

  const known = [
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const p of known) {
    if (fs.existsSync(p)) return p;
  }

  try {
    const entries = fs.readdirSync('/ms-playwright');
    for (const entry of entries) {
      if (entry.startsWith('chromium-')) {
        const candidate = path.join('/ms-playwright', entry, 'chrome-linux64', 'chrome');
        if (fs.existsSync(candidate)) return candidate;
        const legacy = path.join('/ms-playwright', entry, 'chrome-linux', 'chrome');
        if (fs.existsSync(legacy)) return legacy;
      }
      if (entry.startsWith('chromium_headless_shell-')) {
        const candidate = path.join(
          '/ms-playwright',
          entry,
          'chrome-headless-shell-linux64',
          'chrome-headless-shell'
        );
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch {
    // ignore
  }

  return undefined;
}

const PRIVATE_HOST_ROUTE_RE =
  /^https?:\/\/(localhost|0\.0\.0\.0|\[::1?\]|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|[^/]*\.(local|internal)([:/]|$))/i;

class BrowserManager extends EventEmitter {
  private browser: Browser | null = null;
  private launchingBrowser: Promise<Browser> | null = null;
  private slots = new Map<string, ManagedSlot>();
  private stateCache = new Map<string, BrowserSlotState>();
  private preferredRatios = new Map<string, BrowserAspectRatio>();
  private focusCounts = new Map<string, number>();
  private actionQueues = new Map<string, Promise<void>>();

  constructor() {
    super();
    fs.mkdirSync(PROFILES_DIR, { recursive: true });
  }

  private getRatio(accountId: string): BrowserAspectRatio {
    return this.preferredRatios.get(accountId) ?? '16:9';
  }

  private getActivePage(slot: ManagedSlot): Page {
    for (let i = slot.popupPages.length - 1; i >= 0; i -= 1) {
      const p = slot.popupPages[i];
      if (p && !p.isClosed()) return p;
      slot.popupPages.splice(i, 1);
    }
    return slot.mainPage;
  }

  private async ensureBrowser(): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) return this.browser;
    if (this.launchingBrowser) return this.launchingBrowser;

    const wantsHeaded = process.env['BROWSER_HEADLESS']?.toLowerCase() === 'false';
    const executablePath = wantsHeaded ? undefined : findChromiumExecutable();
    this.launchingBrowser = chromium
      .launch({
        executablePath,
        headless: !wantsHeaded,
        args: [
          '--no-sandbox',
          '--disable-dev-shm-usage',
          ...(wantsHeaded ? [] : ['--disable-gpu']),
          '--disable-extensions',
          '--disable-translate',
          '--mute-audio',
        ],
      })
      .then((b) => {
        this.browser = b;
        b.on('disconnected', () => {
          this.browser = null;
          for (const slot of this.slots.values()) {
            this.cleanupSlotTimers(slot);
            slot.status = 'stopped';
            slot.loading = false;
            slot.cdp = null;
            slot.cdpPage = null;
            slot.popupPages = [];
            slot.error = 'Browser process closed.';
            slot.updatedAt = new Date().toISOString();
            this.emitState(slot.accountId);
          }
          this.slots.clear();
        });
        return b;
      })
      .finally(() => {
        this.launchingBrowser = null;
      });

    return this.launchingBrowser;
  }

  private hasSavedSession(accountId: string): boolean {
    try {
      return fs.existsSync(getStateFilePath(accountId));
    } catch {
      return false;
    }
  }

  getSlotState(accountId: string): BrowserSlotState {
    const active = this.slots.get(accountId);
    if (active) {
      const openPopups = active.popupPages.filter((p) => !p.isClosed()).length;
      return {
        accountId: active.accountId,
        status: active.status,
        url: active.url,
        title: active.title,
        loading: active.loading,
        canGoBack: active.canGoBack,
        canGoForward: active.canGoForward,
        hasSavedSession: this.hasSavedSession(accountId),
        popupCount: openPopups,
        error: active.error,
        aspectRatio: active.aspectRatio,
        viewportWidth: active.viewportWidth,
        viewportHeight: active.viewportHeight,
        updatedAt: active.updatedAt,
      };
    }

    const ratio = this.getRatio(accountId);
    const vp = VIEWPORTS[ratio];
    const cached = this.stateCache.get(accountId);
    if (cached) {
      return {
        ...cached,
        popupCount: 0,
        aspectRatio: ratio,
        viewportWidth: vp.width,
        viewportHeight: vp.height,
        hasSavedSession: this.hasSavedSession(accountId),
      };
    }

    return {
      accountId,
      status: 'stopped',
      url: '',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      hasSavedSession: this.hasSavedSession(accountId),
      popupCount: 0,
      error: null,
      aspectRatio: ratio,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      updatedAt: new Date().toISOString(),
    };
  }

  listStates(accountIds: string[]): BrowserSlotState[] {
    return accountIds.map((id) => this.getSlotState(id));
  }

  getLatestFrame(accountId: string): Buffer | null {
    return this.slots.get(accountId)?.lastFrame ?? null;
  }

  private emitState(accountId: string): void {
    const state = this.getSlotState(accountId);
    this.stateCache.set(accountId, state);
    this.emit('state', state);
  }

  private cleanupSlotTimers(slot: ManagedSlot): void {
    if (slot.persistTimer) {
      clearInterval(slot.persistTimer);
      slot.persistTimer = null;
    }
    if (slot.persistDebounceTimer) {
      clearTimeout(slot.persistDebounceTimer);
      slot.persistDebounceTimer = null;
    }
    if (slot.snapshotTimer) {
      clearTimeout(slot.snapshotTimer);
      slot.snapshotTimer = null;
    }
    if (slot.trailingFrameTimer) {
      clearTimeout(slot.trailingFrameTimer);
      slot.trailingFrameTimer = null;
    }
    if (slot.loadingTimer) {
      clearTimeout(slot.loadingTimer);
      slot.loadingTimer = null;
    }
    slot.pendingFrame = null;
  }

  private emitBinaryFrameNow(slot: ManagedSlot, buf: Buffer): void {
    const now = Date.now();
    slot.lastFrame = buf;
    slot.lastFrameTs = now;
    slot.lastEmitTs = now;
    this.emit('frame', {
      accountId: slot.accountId,
      frame: buf,
      ts: now,
    } satisfies BrowserBinaryFrameEvent);
  }

  private schedulePersistState(slot: ManagedSlot): void {
    if (slot.persistDebounceTimer) clearTimeout(slot.persistDebounceTimer);
    slot.persistDebounceTimer = setTimeout(() => {
      slot.persistDebounceTimer = null;
      void this.persistContextState(slot);
    }, PERSIST_DEBOUNCE_MS);
  }

  private async persistContextState(slot: ManagedSlot): Promise<void> {
    try {
      const dir = getProfileDir(slot.accountId);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = getStateFilePath(slot.accountId);
      const tmpFile = `${file}.tmp`;
      const state = await slot.context.storageState();
      fs.writeFileSync(tmpFile, JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(tmpFile, file);
    } catch {
      // Ignore transient errors during shutdown
    }
  }

  private async refreshHistoryFlags(slot: ManagedSlot): Promise<void> {
    if (!slot.cdp || slot.status !== 'running') return;
    try {
      const history = (await slot.cdp.send('Page.getNavigationHistory')) as {
        currentIndex: number;
        entries: Array<{ url: string; title: string }>;
      };
      slot.canGoBack = history.currentIndex > 0;
      slot.canGoForward = history.currentIndex < history.entries.length - 1;
      const current = history.entries[history.currentIndex];
      if (current?.title) slot.title = current.title;
      if (current?.url) slot.url = current.url;
    } catch {
      // Ignore CDP timing errors
    }
  }

  private async detachScreencast(slot: ManagedSlot): Promise<void> {
    if (!slot.cdp) return;
    const oldCdp = slot.cdp;
    slot.cdp = null;
    slot.cdpPage = null;
    slot.screencastMode = 'off';
    slot.screencastRatio = null;
    await oldCdp.send('Page.stopScreencast').catch(() => {});
    await oldCdp.detach().catch(() => {});
  }

  private async attachScreencast(slot: ManagedSlot, mode: 'thumb' | 'full'): Promise<void> {
    const activePage = this.getActivePage(slot);
    if (activePage.isClosed()) return;

    if (
      slot.cdp &&
      slot.cdpPage === activePage &&
      slot.screencastMode === mode &&
      slot.screencastRatio === slot.aspectRatio
    ) {
      return;
    }

    try {
      if (slot.cdp && slot.cdpPage !== activePage) {
        await this.detachScreencast(slot);
      }

      if (!slot.cdp) {
        const cdp = await slot.context.newCDPSession(activePage);
        slot.cdp = cdp;
        slot.cdpPage = activePage;
        cdp.on('Page.screencastFrame', (evt) => {
          if (slot.cdp !== cdp) return;
          void cdp.send('Page.screencastFrameAck', { sessionId: evt.sessionId }).catch(() => {});
          const buf = Buffer.from(evt.data, 'base64');
          const now = Date.now();
          const minInterval =
            slot.screencastMode === 'full' ? FULL_MIN_FRAME_INTERVAL_MS : THUMB_MIN_FRAME_INTERVAL_MS;
          const elapsed = now - slot.lastEmitTs;
          if (elapsed >= minInterval) {
            if (slot.trailingFrameTimer) {
              clearTimeout(slot.trailingFrameTimer);
              slot.trailingFrameTimer = null;
            }
            slot.pendingFrame = null;
            this.emitBinaryFrameNow(slot, buf);
          } else {
            // Trailing-edge flush: never drop the final frame of a transition/redirect
            slot.pendingFrame = buf;
            if (!slot.trailingFrameTimer) {
              slot.trailingFrameTimer = setTimeout(() => {
                slot.trailingFrameTimer = null;
                if (slot.pendingFrame && slot.status === 'running') {
                  const latest = slot.pendingFrame;
                  slot.pendingFrame = null;
                  this.emitBinaryFrameNow(slot, latest);
                }
              }, Math.max(10, minInterval - elapsed));
            }
          }
        });
      } else if (slot.screencastMode !== 'off') {
        await slot.cdp.send('Page.stopScreencast').catch(() => {});
      }

      const vp = VIEWPORTS[slot.aspectRatio];
      const isFull = mode === 'full';
      await slot.cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: isFull ? 58 : 38,
        maxWidth: isFull ? vp.fullW : vp.thumbW,
        maxHeight: isFull ? vp.fullH : vp.thumbH,
        everyNthFrame: isFull ? 1 : 2,
      });
      slot.screencastMode = mode;
      slot.screencastRatio = slot.aspectRatio;
    } catch {
      slot.screencastMode = 'off';
    }
  }

  private scheduleFallbackSnapshot(slot: ManagedSlot): void {
    if (slot.snapshotTimer) clearTimeout(slot.snapshotTimer);
    const requestedAt = Date.now();
    slot.snapshotTimer = setTimeout(() => {
      slot.snapshotTimer = null;
      if (slot.lastFrameTs >= requestedAt) return;
      void this.captureSnapshot(slot);
    }, 550);
  }

  private async captureSnapshot(slot: ManagedSlot): Promise<void> {
    const activePage = this.getActivePage(slot);
    if (activePage.isClosed()) return;
    try {
      const isFull = (this.focusCounts.get(slot.accountId) ?? 0) > 0;
      const buf = await activePage.screenshot({
        type: 'jpeg',
        quality: isFull ? 58 : 38,
        animations: 'allow',
        timeout: 6000,
      });
      const now = Date.now();
      slot.lastFrame = buf;
      slot.lastFrameTs = now;
      slot.lastEmitTs = now;
      this.emit('frame', {
        accountId: slot.accountId,
        frame: buf,
        ts: now,
      } satisfies BrowserBinaryFrameEvent);
    } catch {
      // ignore transient navigation screenshot failures
    }
  }

  private wirePageEvents(slot: ManagedSlot, page: Page): void {
    const updateMeta = async () => {
      if (page.isClosed() || this.getActivePage(slot) !== page) return;
      slot.url = page.url();
      slot.title = await page.title().catch(() => slot.title);
      await this.refreshHistoryFlags(slot);
      slot.updatedAt = new Date().toISOString();
      this.emitState(slot.accountId);
    };

    // Preserve real OAuth / SSO popups so window.opener.postMessage() works!
    page.on('popup', async (popup) => {
      try {
        slot.popupPages.push(popup);
        await popup.setViewportSize({ width: slot.viewportWidth, height: slot.viewportHeight }).catch(() => {});
        this.wirePageEvents(slot, popup);
        popup.on('close', () => {
          const idx = slot.popupPages.indexOf(popup);
          if (idx >= 0) slot.popupPages.splice(idx, 1);
          const nextPage = this.getActivePage(slot);
          const mode = (this.focusCounts.get(slot.accountId) ?? 0) > 0 ? 'full' : 'thumb';
          slot.url = nextPage.isClosed() ? slot.url : nextPage.url();
          slot.loading = false;
          slot.updatedAt = new Date().toISOString();
          void this.attachScreencast(slot, mode).then(() => {
            void this.refreshHistoryFlags(slot);
            this.emitState(slot.accountId);
            void this.captureSnapshot(slot);
            this.schedulePersistState(slot);
          });
        });

        const mode = (this.focusCounts.get(slot.accountId) ?? 0) > 0 ? 'full' : 'thumb';
        slot.url = popup.url() || slot.url;
        slot.loading = true;
        slot.updatedAt = new Date().toISOString();
        await this.attachScreencast(slot, mode);
        this.emitState(slot.accountId);
        this.scheduleFallbackSnapshot(slot);
      } catch {
        // ignore popup teardown race
      }
    });

    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && this.getActivePage(slot) === page) {
        const nextUrl = frame.url();
        slot.url = nextUrl;
        slot.updatedAt = new Date().toISOString();
        // Check if this was just an SPA history.pushState (document already complete)
        void page
          .evaluate(() => document.readyState)
          .then((rs) => {
            if (this.getActivePage(slot) !== page) return;
            slot.loading = rs !== 'complete';
            slot.updatedAt = new Date().toISOString();
            this.emitState(slot.accountId);
          })
          .catch(() => {
            slot.loading = true;
            this.emitState(slot.accountId);
          });
        if (slot.loadingTimer) clearTimeout(slot.loadingTimer);
        slot.loadingTimer = setTimeout(() => {
          slot.loadingTimer = null;
          if (slot.loading && this.getActivePage(slot) === page) {
            slot.loading = false;
            slot.updatedAt = new Date().toISOString();
            this.emitState(slot.accountId);
          }
        }, 4000);
        this.emitState(slot.accountId);
      }
    });

    page.on('domcontentloaded', () => {
      if (this.getActivePage(slot) !== page) return;
      slot.loading = false;
      void updateMeta();
      this.scheduleFallbackSnapshot(slot);
      this.schedulePersistState(slot);
    });

    page.on('load', () => {
      if (this.getActivePage(slot) !== page) return;
      slot.loading = false;
      void updateMeta();
      this.scheduleFallbackSnapshot(slot);
      this.schedulePersistState(slot);
    });
  }

  setFocused(accountId: string, delta: number): void {
    const next = Math.max(0, (this.focusCounts.get(accountId) ?? 0) + delta);
    this.focusCounts.set(accountId, next);
    const slot = this.slots.get(accountId);
    if (slot && slot.status === 'running') {
      const mode = next > 0 ? 'full' : 'thumb';
      void this.attachScreencast(slot, mode);
      this.scheduleFallbackSnapshot(slot);
    }
  }

  async setViewportAspectRatio(
    accountId: string,
    aspectRatio: BrowserAspectRatio
  ): Promise<BrowserSlotState> {
    const cleanId = assertSafeSlotId(accountId);
    const ratio: BrowserAspectRatio = aspectRatio === '9:16' ? '9:16' : '16:9';
    this.preferredRatios.set(cleanId, ratio);
    const vp = VIEWPORTS[ratio];

    const slot = this.slots.get(cleanId);
    if (!slot || slot.status !== 'running') {
      this.emitState(cleanId);
      return this.getSlotState(cleanId);
    }

    slot.aspectRatio = ratio;
    slot.viewportWidth = vp.width;
    slot.viewportHeight = vp.height;
    slot.updatedAt = new Date().toISOString();

    const activePage = this.getActivePage(slot);
    await slot.mainPage.setViewportSize({ width: vp.width, height: vp.height }).catch(() => {});
    if (activePage !== slot.mainPage && !activePage.isClosed()) {
      await activePage.setViewportSize({ width: vp.width, height: vp.height }).catch(() => {});
    }
    const mode = (this.focusCounts.get(cleanId) ?? 0) > 0 ? 'full' : 'thumb';
    await this.attachScreencast(slot, mode);
    this.emitState(cleanId);
    void this.captureSnapshot(slot);
    return this.getSlotState(cleanId);
  }

  async startSlot(
    accountId: string,
    initialUrl?: string,
    aspectRatio?: BrowserAspectRatio
  ): Promise<BrowserSlotState> {
    const cleanId = assertSafeSlotId(accountId);
    if (aspectRatio === '9:16' || aspectRatio === '16:9') {
      this.preferredRatios.set(cleanId, aspectRatio);
    }
    const existing = this.slots.get(cleanId);
    if (existing && (existing.status === 'running' || existing.status === 'starting')) {
      if (aspectRatio && existing.aspectRatio !== aspectRatio) {
        await this.setViewportAspectRatio(cleanId, aspectRatio);
      }
      if (initialUrl) {
        await this.navigate(cleanId, initialUrl);
      }
      return this.getSlotState(cleanId);
    }

    const ratio = this.getRatio(cleanId);
    const vp = VIEWPORTS[ratio];
    const targetUrl = normalizeBrowserUrl(initialUrl);

    this.stateCache.set(cleanId, {
      ...this.getSlotState(cleanId),
      status: 'starting',
      url: targetUrl,
      loading: true,
      popupCount: 0,
      error: null,
      aspectRatio: ratio,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      updatedAt: new Date().toISOString(),
    });
    this.emitState(cleanId);

    try {
      const browser = await this.ensureBrowser();
      const stateFile = getStateFilePath(cleanId);
      const storageState = fs.existsSync(stateFile) ? stateFile : undefined;

      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        locale: 'en-US',
        storageState,
        ignoreHTTPSErrors: false,
      });

      // Block only private/loopback/metadata hosts (avoid round-tripping public site assets)
      await context.route(PRIVATE_HOST_ROUTE_RE, (route) => route.abort('blockedbyclient'));

      const page = await context.newPage();

      const slot: ManagedSlot = {
        accountId: cleanId,
        context,
        mainPage: page,
        popupPages: [],
        cdpPage: null,
        cdp: null,
        status: 'running',
        url: targetUrl,
        title: '',
        loading: true,
        canGoBack: false,
        canGoForward: false,
        error: null,
        aspectRatio: ratio,
        viewportWidth: vp.width,
        viewportHeight: vp.height,
        lastFrame: null,
        lastFrameTs: 0,
        lastEmitTs: 0,
        pendingFrame: null,
        trailingFrameTimer: null,
        loadingTimer: null,
        screencastMode: 'off',
        screencastRatio: null,
        persistTimer: null,
        persistDebounceTimer: null,
        snapshotTimer: null,
        updatedAt: new Date().toISOString(),
      };

      this.slots.set(cleanId, slot);
      this.wirePageEvents(slot, page);

      const initialMode = (this.focusCounts.get(cleanId) ?? 0) > 0 ? 'full' : 'thumb';
      await this.attachScreencast(slot, initialMode);

      slot.persistTimer = setInterval(() => {
        void this.persistContextState(slot);
      }, PERSIST_INTERVAL_MS);

      this.emitState(cleanId);

      void page
        .goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 })
        .then(async () => {
          slot.loading = false;
          slot.error = null;
          slot.url = page.url();
          slot.title = await page.title().catch(() => '');
          await this.refreshHistoryFlags(slot);
          slot.updatedAt = new Date().toISOString();
          this.emitState(cleanId);
          this.scheduleFallbackSnapshot(slot);
          this.schedulePersistState(slot);
        })
        .catch((err) => {
          slot.loading = false;
          slot.error = err instanceof Error ? err.message : 'Page failed to load.';
          slot.updatedAt = new Date().toISOString();
          this.emitState(cleanId);
          this.scheduleFallbackSnapshot(slot);
        });

      return this.getSlotState(cleanId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start browser.';
      this.stateCache.set(cleanId, {
        ...this.getSlotState(cleanId),
        status: 'error',
        loading: false,
        error: msg,
        updatedAt: new Date().toISOString(),
      });
      this.emitState(cleanId);
      throw err;
    }
  }

  async stopSlot(accountId: string): Promise<BrowserSlotState> {
    const cleanId = assertSafeSlotId(accountId);
    const slot = this.slots.get(cleanId);
    if (!slot) return this.getSlotState(cleanId);

    this.cleanupSlotTimers(slot);
    await this.persistContextState(slot);
    try {
      await this.detachScreencast(slot);
      await slot.context.close().catch(() => {});
    } finally {
      this.slots.delete(cleanId);
      this.stateCache.set(cleanId, {
        accountId: cleanId,
        status: 'stopped',
        url: slot.url,
        title: slot.title,
        loading: false,
        canGoBack: false,
        canGoForward: false,
        hasSavedSession: this.hasSavedSession(cleanId),
        popupCount: 0,
        error: null,
        aspectRatio: slot.aspectRatio,
        viewportWidth: slot.viewportWidth,
        viewportHeight: slot.viewportHeight,
        updatedAt: new Date().toISOString(),
      });
      this.emitState(cleanId);
    }
    return this.getSlotState(cleanId);
  }

  async clearSession(accountId: string): Promise<BrowserSlotState> {
    const cleanId = assertSafeSlotId(accountId);
    const slot = this.slots.get(cleanId);
    if (slot) {
      await slot.context.clearCookies().catch(() => {});
      const activePage = this.getActivePage(slot);
      await activePage
        .evaluate(() => {
          try {
            localStorage.clear();
            sessionStorage.clear();
          } catch {
            // ignore
          }
        })
        .catch(() => {});
      await activePage.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
    }
    const file = getStateFilePath(cleanId);
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
    this.emitState(cleanId);
    return this.getSlotState(cleanId);
  }

  async navigate(accountId: string, rawUrl: string): Promise<BrowserSlotState> {
    const cleanId = assertSafeSlotId(accountId);
    const url = normalizeBrowserUrl(rawUrl);
    const slot = this.slots.get(cleanId);
    if (!slot) {
      return this.startSlot(cleanId, url);
    }

    const activePage = this.getActivePage(slot);
    slot.loading = true;
    slot.error = null;
    slot.url = url;
    slot.updatedAt = new Date().toISOString();
    this.emitState(cleanId);

    void activePage
      .goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 })
      .then(async () => {
        slot.loading = false;
        slot.url = activePage.url();
        slot.title = await activePage.title().catch(() => '');
        await this.refreshHistoryFlags(slot);
        slot.updatedAt = new Date().toISOString();
        this.emitState(cleanId);
        this.scheduleFallbackSnapshot(slot);
        this.schedulePersistState(slot);
      })
      .catch((err) => {
        slot.loading = false;
        slot.error = err instanceof Error ? err.message : 'Navigation failed.';
        slot.updatedAt = new Date().toISOString();
        this.emitState(cleanId);
        this.scheduleFallbackSnapshot(slot);
      });

    return this.getSlotState(cleanId);
  }

  async performAction(accountId: string, action: BrowserInputAction): Promise<void> {
    const cleanId = assertSafeSlotId(accountId);
    if (action.kind === 'navigate') {
      await this.navigate(cleanId, action.url);
      return;
    }

    // Serialize all mouse/keyboard actions per slot so clicks focus before typing
    // and rapid keystrokes never arrive out of order.
    const prev = this.actionQueues.get(cleanId) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => this.executeAction(cleanId, action));
    this.actionQueues.set(cleanId, next);
    await next;
  }

  private async executeAction(cleanId: string, action: BrowserInputAction): Promise<void> {
    const slot = this.slots.get(cleanId);
    if (!slot || slot.status !== 'running') return;

    if (action.kind === 'close_popup') {
      const popup = slot.popupPages.pop();
      if (popup && !popup.isClosed()) {
        await popup.close().catch(() => {});
      }
      return;
    }

    const activePage = this.getActivePage(slot);
    if (activePage.isClosed()) return;

    switch (action.kind) {
      case 'back':
        await activePage.goBack({ waitUntil: 'domcontentloaded', timeout: 12_000 }).catch(() => {});
        await this.refreshHistoryFlags(slot);
        this.emitState(cleanId);
        this.scheduleFallbackSnapshot(slot);
        break;
      case 'forward':
        await activePage.goForward({ waitUntil: 'domcontentloaded', timeout: 12_000 }).catch(() => {});
        await this.refreshHistoryFlags(slot);
        this.emitState(cleanId);
        this.scheduleFallbackSnapshot(slot);
        break;
      case 'reload':
        slot.loading = true;
        this.emitState(cleanId);
        await activePage.reload({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {});
        slot.loading = false;
        await this.refreshHistoryFlags(slot);
        this.emitState(cleanId);
        this.scheduleFallbackSnapshot(slot);
        break;
      case 'down':
      case 'up': {
        const x = Math.max(0, Math.min(slot.viewportWidth - 1, action.x * slot.viewportWidth));
        const y = Math.max(0, Math.min(slot.viewportHeight - 1, action.y * slot.viewportHeight));
        await activePage.mouse.move(x, y);
        await activePage.mouse[action.kind]({ button: action.button, clickCount: action.clickCount });
        break;
      }
      case 'click': {
        const x = Math.max(0, Math.min(1, action.x)) * slot.viewportWidth;
        const y = Math.max(0, Math.min(1, action.y)) * slot.viewportHeight;
        const button = action.button === 'right' || action.button === 'middle' ? action.button : 'left';
        await activePage.mouse.click(x, y, { button }).catch(() => {});
        break;
      }
      case 'dblclick': {
        const x = Math.max(0, Math.min(1, action.x)) * slot.viewportWidth;
        const y = Math.max(0, Math.min(1, action.y)) * slot.viewportHeight;
        await activePage.mouse.dblclick(x, y).catch(() => {});
        break;
      }
      case 'move': {
        const x = Math.max(0, Math.min(1, action.x)) * slot.viewportWidth;
        const y = Math.max(0, Math.min(1, action.y)) * slot.viewportHeight;
        await activePage.mouse.move(x, y).catch(() => {});
        break;
      }
      case 'wheel': {
        const dx = Math.max(-2000, Math.min(2000, Number(action.deltaX) || 0));
        const dy = Math.max(-2000, Math.min(2000, Number(action.deltaY) || 0));
        await activePage.mouse.wheel(dx, dy).catch(() => {});
        break;
      }
      case 'type': {
        const safeText = String(action.text ?? '').slice(0, 1000);
        if (!safeText) break;
        // Single characters use full keydown/keypress/input/keyup cycle so login form validators fire
        if (safeText.length === 1) {
          await activePage.keyboard.type(safeText).catch(() => {});
        } else {
          await activePage.keyboard.insertText(safeText).catch(() => {});
        }
        break;
      }
      case 'key': {
        const k = String(action.key ?? '');
        if (ALLOWED_KEYS.has(k) || k.length === 1) {
          await activePage.keyboard.press(k).catch(() => {});
        }
        break;
      }
    }
  }

  async stopAll(): Promise<void> {
    const ids = Array.from(this.slots.keys());
    await Promise.all(ids.map((id) => this.stopSlot(id)));
  }

  async shutdown(): Promise<void> {
    await this.stopAll();
    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
    }
  }
}

export const browserManager = new BrowserManager();
