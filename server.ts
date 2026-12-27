import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  addAuditLog,
  applyTikTokSyncedData,
  bulkControlSessions,
  clearAccountTikTokConnection,
  controlAccountSession,
  createAccount,
  createComment,
  createMetricSnapshot,
  createSchedule,
  createTemplate,
  deleteAccount,
  deleteComment,
  deleteSchedule,
  deleteTemplate,
  getAccount,
  getAccountPrivateNoteEnc,
  getAccountTikTokTokensEnc,
  getDbFileSizeBytes,
  getSetting,
  listAccountVideos,
  listAccounts,
  listAuditLogs,
  listComments,
  listMetrics,
  listSchedules,
  listTemplates,
  saveAccountTikTokConnection,
  setAccountPrivateNoteEnc,
  setSetting,
  updateAccount,
  updateComment,
  updateSchedule,
} from './server/db.ts';
import {
  STATE_COOKIE_NAME,
  buildTikTokAuthorizeUrl,
  consumeOAuthState,
  createOAuthState,
  exchangeCodeForTokens,
  fetchTikTokProfileAndVideos,
  getRedirectUri,
  isAllowedRequestOrigin,
  isTikTokOAuthConfigured,
  refreshTikTokTokens,
  renderOAuthCallbackHtml,
  type TikTokTokenBundle,
} from './server/tiktokOAuth.ts';
import { generateCommentSuggestions } from './server/gemini.ts';
import {
  createAdminSession,
  csvCell,
  decryptNote,
  encryptNote,
  extractBearerToken,
  getVaultKeySource,
  hashPasscode,
  isValidAdminToken,
  revokeAdminToken,
  revokeAllAdminTokens,
  sanitizeExternalUrl,
  verifyEnvPasscode,
  verifyPasscodeHash,
} from './server/security.ts';
import { browserManager, type BrowserBinaryFrameEvent } from './server/browserManager.ts';
import type {
  AppBootstrapPayload,
  BrowserAspectRatio,
  BrowserInputAction,
  BrowserWsClientEvent,
  BrowserWsServerEvent,
  SecurityStatus,
  SystemMetrics,
  WsEvent,
} from './src/shared/types.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

const WORKFLOW_MODES = [
  'Idle',
  'Content Review',
  'Comment Triage',
  'Analytics Sync',
  'Drafting',
  'Schedule Prep',
] as const;

const CONNECTION_STATUSES = ['connected', 'pending', 'expiring', 'disconnected'] as const;
const COMMENT_STATUSES = ['draft', 'pending_approval', 'approved', 'posted', 'archived'] as const;

const createAccountSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  handle: z.string().trim().min(2).max(60),
  niche: z.string().trim().min(1).max(60).default('General Creator'),
  googleEmail: z.string().trim().max(120).default(''),
  browserProfile: z.string().trim().max(80).default(''),
  profileUrl: z.string().trim().max(300).default(''),
  connectionStatus: z.enum(CONNECTION_STATUSES).default('pending'),
  sessionExpiresAt: z.string().trim().min(1),
  targetDurationMinutes: z.number().int().min(5).max(480).default(60),
  notes: z.string().max(1500).default(''),
  followers: z.number().int().min(0).max(500_000_000).default(0),
});

const updateAccountSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  handle: z.string().trim().min(2).max(60).optional(),
  niche: z.string().trim().min(1).max(60).optional(),
  googleEmail: z.string().trim().max(120).optional(),
  browserProfile: z.string().trim().max(80).optional(),
  profileUrl: z.string().trim().max(300).optional(),
  configured: z.boolean().optional(),
  connectionStatus: z.enum(CONNECTION_STATUSES).optional(),
  sessionExpiresAt: z.string().trim().min(1).optional(),
  workflowMode: z.enum(WORKFLOW_MODES).optional(),
  targetDurationMinutes: z.number().int().min(5).max(480).optional(),
  notes: z.string().max(1500).optional(),
  errorMessage: z.string().max(500).nullable().optional(),
  followers: z.number().int().min(0).max(500_000_000).optional(),
});

const sessionControlSchema = z.object({
  action: z.enum(['start', 'pause', 'stop', 'reset']),
  workflowMode: z.enum(WORKFLOW_MODES).optional(),
});

const bulkSessionSchema = z.object({
  action: z.enum(['start_all', 'pause_all', 'stop_all']),
});

const privateNoteSchema = z.object({
  note: z.string().max(4000),
});

const createScheduleSchema = z.object({
  accountId: z.string().min(1),
  title: z.string().trim().min(1).max(120),
  workflowMode: z.enum(WORKFLOW_MODES),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  days: z.array(z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])).min(1),
  enabled: z.boolean().default(true),
});

const updateScheduleSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  workflowMode: z.enum(WORKFLOW_MODES).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  days: z.array(z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])).min(1).optional(),
  enabled: z.boolean().optional(),
});

const createCommentSchema = z.object({
  accountId: z.string().min(1),
  videoTitle: z.string().trim().min(1).max(160),
  videoUrl: z.string().trim().max(400).default(''),
  body: z.string().trim().min(1).max(500),
  tone: z.string().trim().max(40).default('Conversational'),
  source: z.enum(['manual', 'template', 'ai']).default('manual'),
  status: z.enum(COMMENT_STATUSES).default('draft'),
});

const updateCommentSchema = z.object({
  body: z.string().trim().min(1).max(500).optional(),
  videoTitle: z.string().trim().min(1).max(160).optional(),
  videoUrl: z.string().trim().max(400).optional(),
  tone: z.string().trim().max(40).optional(),
  status: z.enum(COMMENT_STATUSES).optional(),
});

const createTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(40),
  body: z.string().trim().min(1).max(500),
});

const createMetricSchema = z.object({
  accountId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  views: z.number().int().min(0),
  likes: z.number().int().min(0),
  comments: z.number().int().min(0),
  shares: z.number().int().min(0),
  followers: z.number().int().min(0),
  uptimeMinutes: z.number().int().min(0).max(1440).default(0),
});

const aiSuggestSchema = z.object({
  accountId: z.string().min(1),
  videoTitle: z.string().trim().min(2).max(200),
  context: z.string().trim().max(600).default(''),
  tone: z.string().trim().max(40).default('Conversational'),
  count: z.number().int().min(1).max(6).default(3),
});

const passcodeSchema = z.object({
  passcode: z.string().min(6).max(128),
});

function getConfiguredPasscodeState(): {
  envPasscode: string;
  dbHash: string | null;
  passcodeConfigured: boolean;
  isLocked: boolean;
} {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim() ?? '';
  const dbHash = getSetting('admin_passcode_hash');
  const passcodeConfigured = Boolean(envPasscode || dbHash);
  const lockEnabled = getSetting('lock_enabled') === 'true' || Boolean(envPasscode);
  return {
    envPasscode,
    dbHash,
    passcodeConfigured,
    isLocked: passcodeConfigured && lockEnabled,
  };
}

function buildSecurityStatus(reqToken?: string): SecurityStatus {
  const { envPasscode, passcodeConfigured, isLocked } = getConfiguredPasscodeState();
  const accounts = listAccounts();
  const now = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  let expiringSoonCount = 0;
  let expiredCount = 0;
  for (const acc of accounts) {
    const exp = Date.parse(acc.sessionExpiresAt);
    if (Number.isFinite(exp)) {
      if (exp < now) expiredCount += 1;
      else if (exp - now <= sevenDaysMs) expiringSoonCount += 1;
    }
  }
  return {
    passcodeConfigured,
    envPasscodeActive: Boolean(envPasscode),
    isLocked,
    authenticated: !isLocked || isValidAdminToken(reqToken),
    vaultKeySource: getVaultKeySource(),
    expiringSoonCount,
    expiredCount,
  };
}

function getSystemMetrics(wsClients: number): SystemMetrics {
  const accounts = listAccounts();
  const activeSessions = accounts.filter((a) => a.sessionState === 'running').length;
  return {
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.arch()}`,
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(os.uptime()),
    cpuLoad1m: Number((os.loadavg()[0] ?? 0).toFixed(2)),
    cpuCount: Math.max(1, os.cpus().length),
    memoryUsedBytes: os.totalmem() - os.freemem(),
    memoryTotalBytes: os.totalmem(),
    dbSizeBytes: getDbFileSizeBytes(),
    wsClients,
    activeSessions,
    vaultKeyPersistent: getVaultKeySource() === 'env',
    sampledAt: new Date().toISOString(),
  };
}

function buildBootstrap(wsClients: number, reqToken?: string): AppBootstrapPayload {
  return {
    accounts: listAccounts(),
    schedules: listSchedules(),
    comments: listComments(),
    templates: listTemplates(),
    metrics: listMetrics(),
    auditLogs: listAuditLogs(200),
    system: getSystemMetrics(wsClients),
    security: buildSecurityStatus(reqToken),
  };
}

function parseErrorMessage(err: unknown): string {
  if (err instanceof z.ZodError) {
    return err.issues.map((i) => `${i.path.join('.') || 'field'}: ${i.message}`).join('; ');
  }
  if (err instanceof Error) return err.message;
  return 'Unexpected server error.';
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const browserWss = new WebSocketServer({ noServer: true });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // Route WebSocket upgrades cleanly to /ws and /ws/browser
  server.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
      if (reqUrl.pathname === '/ws') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      } else if (reqUrl.pathname === '/ws/browser') {
        browserWss.handleUpgrade(request, socket, head, (ws) => {
          browserWss.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    } catch {
      socket.destroy();
    }
  });

  // Track per-client browser subscriptions for low-bandwidth streaming & focus mode
  const clientSubs = new WeakMap<WebSocket, Map<string, 'thumb' | 'full'>>();

  const sendBrowserEvent = (ws: WebSocket, event: BrowserWsServerEvent): void => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  };

  browserManager.on('state', (state) => {
    const raw = JSON.stringify({ type: 'browser:state', payload: state } satisfies BrowserWsServerEvent);
    for (const client of browserWss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  });

  const packBinaryFrame = (accountId: string, frame: Buffer): Buffer => {
    const idBuf = Buffer.from(accountId, 'utf8');
    const header = Buffer.allocUnsafe(1 + idBuf.length);
    header[0] = idBuf.length;
    idBuf.copy(header, 1);
    return Buffer.concat([header, frame]);
  };

  browserManager.on('frame', (evt: BrowserBinaryFrameEvent) => {
    let packet: Buffer | null = null;
    for (const client of browserWss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      // Drop frames if client socket is backed up to prevent latency snowballing
      if (client.bufferedAmount > 512_000) continue;
      const subs = clientSubs.get(client);
      if (subs?.has(evt.accountId)) {
        if (!packet) packet = packBinaryFrame(evt.accountId, evt.frame);
        client.send(packet, { binary: true });
      }
    }
  });

  browserWss.on('connection', (ws) => {
    const subs = new Map<string, 'thumb' | 'full'>();
    clientSubs.set(ws, subs);

    const accountIds = listAccounts().map((a) => a.id);
    sendBrowserEvent(ws, {
      type: 'browser:states',
      payload: browserManager.listStates(accountIds),
    });

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as BrowserWsClientEvent;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'subscribe' && typeof msg.accountId === 'string') {
          const prev = subs.get(msg.accountId);
          const nextMode: 'thumb' | 'full' = msg.mode === 'full' ? 'full' : 'thumb';
          subs.set(msg.accountId, nextMode);
          if (prev !== 'full' && nextMode === 'full') {
            browserManager.setFocused(msg.accountId, 1);
          } else if (prev === 'full' && nextMode !== 'full') {
            browserManager.setFocused(msg.accountId, -1);
          }
          const latest = browserManager.getLatestFrame(msg.accountId);
          if (latest && ws.readyState === WebSocket.OPEN) {
            ws.send(packBinaryFrame(msg.accountId, latest), { binary: true });
          }
        } else if (msg.type === 'unsubscribe' && typeof msg.accountId === 'string') {
          const prev = subs.get(msg.accountId);
          if (prev === 'full') {
            browserManager.setFocused(msg.accountId, -1);
          }
          subs.delete(msg.accountId);
        } else if (msg.type === 'input' && typeof msg.accountId === 'string' && msg.action) {
          const { isLocked } = getConfiguredPasscodeState();
          if (isLocked) {
            sendBrowserEvent(ws, {
              type: 'browser:error',
              accountId: msg.accountId,
              error: 'Console is locked. Unlock in Security to interact with browsers.',
            });
            return;
          }
          await browserManager.performAction(msg.accountId, msg.action as BrowserInputAction);
        }
      } catch (err) {
        const msgText = err instanceof Error ? err.message : 'Browser action failed.';
        sendBrowserEvent(ws, { type: 'browser:error', accountId: '', error: msgText });
      }
    });

    ws.on('close', () => {
      for (const [accId, mode] of subs.entries()) {
        if (mode === 'full') {
          browserManager.setFocused(accId, -1);
        }
      }
      subs.clear();
    });
  });

  const broadcast = (event: WsEvent): void => {
    const raw = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  };

  const logAndBroadcast = (params: {
    category: 'account' | 'session' | 'schedule' | 'comment' | 'analytics' | 'security' | 'system';
    targetId?: string | null;
    targetLabel: string;
    action: string;
    details: string;
  }) => {
    const entry = addAuditLog(params);
    broadcast({ type: 'audit:created', payload: entry });
    return entry;
  };

  const requireUnlocked = (req: Request, res: Response, next: NextFunction): void => {
    const { isLocked } = getConfiguredPasscodeState();
    if (!isLocked) {
      next();
      return;
    }
    const token = extractBearerToken(req.headers.authorization);
    if (!isValidAdminToken(token)) {
      res.status(401).json({ error: 'Console is locked. Enter administrator passcode to continue.' });
      return;
    }
    next();
  };

  wss.on('connection', (ws) => {
    const payload = buildBootstrap(wss.clients.size);
    ws.send(JSON.stringify({ type: 'init', payload } satisfies WsEvent));
    broadcast({ type: 'system:metrics', payload: getSystemMetrics(wss.clients.size) });

    ws.on('close', () => {
      broadcast({ type: 'system:metrics', payload: getSystemMetrics(wss.clients.size) });
    });
  });

  setInterval(() => {
    if (wss.clients.size > 0) {
      broadcast({ type: 'system:metrics', payload: getSystemMetrics(wss.clients.size) });
    }
  }, 5000);

  // Bootstrap
  app.get('/api/bootstrap', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    res.json(buildBootstrap(wss.clients.size, token));
  });

  // Helper to sync a specific slot using its stored encrypted TikTok tokens
  async function syncAccountFromTikTok(accountId: string) {
    const enc = getAccountTikTokTokensEnc(accountId);
    if (!enc) {
      throw new Error('This account slot is not connected to TikTok OAuth yet.');
    }
    let tokens = JSON.parse(decryptNote(enc)) as TikTokTokenBundle;
    if (Date.now() > tokens.expiresAt - 60_000) {
      if (!tokens.refreshToken) {
        throw new Error('TikTok access token expired. Reconnect this account.');
      }
      tokens = await refreshTikTokTokens(tokens.refreshToken);
      saveAccountTikTokConnection({
        id: accountId,
        openId: tokens.openId,
        tokensEnc: encryptNote(JSON.stringify(tokens)),
        expiresAtIso: new Date(tokens.refreshExpiresAt).toISOString(),
      });
    }

    const { profile, videos, warnings } = await fetchTikTokProfileAndVideos(
      tokens.accessToken,
      accountId
    );
    const { account, metric } = applyTikTokSyncedData({
      accountId,
      displayName: profile.displayName,
      username: profile.username,
      avatarUrl: profile.avatarUrl,
      followers: profile.followers,
      totalLikes: profile.totalLikes,
      videoCount: profile.videoCount,
      videos,
    });
    if (account) broadcast({ type: 'account:updated', payload: account });
    if (metric) broadcast({ type: 'metric:created', payload: metric });
    return { account, videos, warnings };
  }

  // TikTok OAuth 2.0 configuration & popup auth flow
  app.get('/api/tiktok/config', (_req, res) => {
    res.json({
      configured: isTikTokOAuthConfigured(),
      redirectUri: getRedirectUri('/auth/callback'),
    });
  });

  app.get('/api/auth/url', (req, res) => {
    const accountId = typeof req.query['accountId'] === 'string' ? req.query['accountId'].trim() : '';
    const acc = accountId ? getAccount(accountId) : null;
    if (!acc) {
      res.status(400).json({ error: 'Select a valid account slot to connect.' });
      return;
    }
    if (!isTikTokOAuthConfigured()) {
      res.status(500).json({
        error: 'TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET are not configured in Settings > Secrets.',
      });
      return;
    }

    const { state, nonce } = createOAuthState(acc.id);
    res.cookie(STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/auth/callback',
      maxAge: 10 * 60 * 1000,
    });

    res.json({ url: buildTikTokAuthorizeUrl(state) });
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const errorDesc = typeof req.query['error_description'] === 'string' ? req.query['error_description'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const cookieNonce = (req.cookies?.[STATE_COOKIE_NAME] as string | undefined) ?? undefined;

    res.clearCookie(STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/auth/callback',
    });

    if (error || !code) {
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, undefined, errorDesc || error || 'Authorization cancelled.'));
      return;
    }

    const stateCheck = consumeOAuthState(state, cookieNonce);
    if (!stateCheck.valid) {
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, undefined, 'Invalid or expired OAuth state. Try connecting again.'));
      return;
    }

    try {
      const tokens = await exchangeCodeForTokens(code);
      const updated = saveAccountTikTokConnection({
        id: stateCheck.accountId,
        openId: tokens.openId,
        tokensEnc: encryptNote(JSON.stringify(tokens)),
        expiresAtIso: new Date(tokens.refreshExpiresAt).toISOString(),
      });
      if (updated) {
        broadcast({ type: 'account:updated', payload: updated });
      }

      try {
        await syncAccountFromTikTok(stateCheck.accountId);
        logAndBroadcast({
          category: 'account',
          targetId: stateCheck.accountId,
          targetLabel: updated?.handle ?? stateCheck.accountId,
          action: 'Connected & synced TikTok',
          details: 'Authorized via TikTok OAuth and synced profile, followers, and videos.',
        });
      } catch (syncErr) {
        logAndBroadcast({
          category: 'account',
          targetId: stateCheck.accountId,
          targetLabel: updated?.handle ?? stateCheck.accountId,
          action: 'Connected TikTok (sync warning)',
          details: syncErr instanceof Error ? syncErr.message : 'Initial sync returned warnings.',
        });
      }

      res.type('html').send(renderOAuthCallbackHtml(true, stateCheck.accountId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Token exchange failed.';
      logAndBroadcast({
        category: 'security',
        targetId: stateCheck.accountId,
        targetLabel: stateCheck.accountId,
        action: 'TikTok OAuth error',
        details: msg,
      });
      // Avoid 502/503/504 (intercepted by AI Studio proxy warmup.html)
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, stateCheck.accountId, msg));
    }
  });

  app.get('/api/accounts/:id/videos', (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ videos: listAccountVideos(acc.id) });
  });

  app.post('/api/accounts/:id/sync-tiktok', requireUnlocked, async (req, res) => {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    try {
      const result = await syncAccountFromTikTok(req.params.id);
      logAndBroadcast({
        category: 'analytics',
        targetId: req.params.id,
        targetLabel: result.account?.handle ?? req.params.id,
        action: 'Synced TikTok data',
        details: `Updated follower count and ${result.videos.length} videos.`,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.post('/api/accounts/:id/disconnect-tiktok', requireUnlocked, (req, res) => {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    const updated = clearAccountTikTokConnection(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    broadcast({ type: 'account:updated', payload: updated });
    logAndBroadcast({
      category: 'account',
      targetId: updated.id,
      targetLabel: updated.handle,
      action: 'Disconnected TikTok',
      details: 'Cleared encrypted OAuth tokens and cached videos.',
    });
    res.json(updated);
  });

  // Security routes
  app.get('/api/security/status', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    res.json(buildSecurityStatus(token));
  });

  app.post('/api/security/setup', (req, res) => {
    const parsed = passcodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Passcode must be at least 6 characters.' });
      return;
    }
    const { envPasscode, dbHash } = getConfiguredPasscodeState();
    if (envPasscode) {
      res.status(400).json({ error: 'ADMIN_PASSCODE is managed via environment settings.' });
      return;
    }
    if (dbHash) {
      res.status(409).json({ error: 'Administrator passcode is already configured.' });
      return;
    }
    const hash = hashPasscode(parsed.data.passcode);
    setSetting('admin_passcode_hash', hash);
    setSetting('lock_enabled', 'true');
    const token = createAdminSession();
    logAndBroadcast({
      category: 'security',
      targetLabel: 'Administrator Access',
      action: 'Configured passcode',
      details: 'Enabled administrator passcode protection.',
    });
    const status = buildSecurityStatus(token);
    broadcast({ type: 'security:updated', payload: { ...status, authenticated: false } });
    res.json({ token, security: status });
  });

  app.post('/api/security/unlock', (req, res) => {
    const parsed = passcodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid passcode.' });
      return;
    }
    const { envPasscode, dbHash } = getConfiguredPasscodeState();
    let ok = false;
    if (envPasscode) {
      ok = verifyEnvPasscode(parsed.data.passcode, envPasscode);
    } else if (dbHash) {
      ok = verifyPasscodeHash(parsed.data.passcode, dbHash);
    } else {
      ok = true;
    }
    if (!ok) {
      logAndBroadcast({
        category: 'security',
        targetLabel: 'Administrator Access',
        action: 'Failed unlock',
        details: 'Incorrect passcode attempt rejected.',
      });
      res.status(401).json({ error: 'Incorrect administrator passcode.' });
      return;
    }
    const token = createAdminSession();
    logAndBroadcast({
      category: 'security',
      targetLabel: 'Administrator Access',
      action: 'Unlocked console',
      details: 'Issued short-lived administrator session token.',
    });
    res.json({ token, security: buildSecurityStatus(token) });
  });

  app.post('/api/security/lock', (req, res) => {
    const { passcodeConfigured } = getConfiguredPasscodeState();
    if (!passcodeConfigured) {
      res.status(400).json({ error: 'Configure an administrator passcode first.' });
      return;
    }
    revokeAllAdminTokens();
    setSetting('lock_enabled', 'true');
    logAndBroadcast({
      category: 'security',
      targetLabel: 'Administrator Access',
      action: 'Locked console',
      details: 'Revoked active tokens and locked administrative controls.',
    });
    const status = buildSecurityStatus();
    broadcast({ type: 'security:updated', payload: status });
    res.json({ security: status });
  });

  app.post('/api/security/logout', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    revokeAdminToken(token);
    res.json({ security: buildSecurityStatus() });
  });

  // Account routes
  app.post('/api/accounts', requireUnlocked, (req, res) => {
    try {
      const parsed = createAccountSchema.parse(req.body);
      const safeUrl = sanitizeExternalUrl(parsed.profileUrl || `https://www.tiktok.com/${parsed.handle.startsWith('@') ? parsed.handle : `@${parsed.handle}`}`);
      const account = createAccount({ ...parsed, profileUrl: safeUrl });
      broadcast({ type: 'account:created', payload: account });
      logAndBroadcast({
        category: 'account',
        targetId: account.id,
        targetLabel: account.handle,
        action: 'Created account',
        details: `Added profile slot ${account.slotIndex} (${account.niche}).`,
      });
      res.status(201).json(account);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.patch('/api/accounts/:id', requireUnlocked, (req, res) => {
    try {
      const parsed = updateAccountSchema.parse(req.body);
      const patch = { ...parsed };
      if (patch.profileUrl !== undefined) {
        patch.profileUrl = sanitizeExternalUrl(patch.profileUrl);
      }
      const updated = updateAccount(req.params.id, {
        ...patch,
        lastActivityText: 'Updated account configuration',
      });
      if (!updated) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      broadcast({ type: 'account:updated', payload: updated });
      logAndBroadcast({
        category: 'account',
        targetId: updated.id,
        targetLabel: updated.handle,
        action: 'Updated account',
        details: `Saved profile settings (${updated.connectionStatus}).`,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.delete('/api/accounts/:id', requireUnlocked, (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    void browserManager.stopSlot(req.params.id).catch(() => {});
    deleteAccount(req.params.id);
    broadcast({ type: 'account:deleted', payload: { id: req.params.id } });
    logAndBroadcast({
      category: 'account',
      targetId: acc.id,
      targetLabel: acc.handle,
      action: 'Deleted account',
      details: `Removed creator slot ${acc.slotIndex}.`,
    });
    res.json({ deleted: true });
  });

  // Real isolated Chromium browser routes
  app.get('/api/browsers', (_req, res) => {
    const ids = listAccounts().map((a) => a.id);
    res.json({ browsers: browserManager.listStates(ids) });
  });

  app.get('/api/accounts/:id/browser/screenshot', (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const frame = browserManager.getLatestFrame(acc.id);
    if (!frame) {
      res.status(204).end();
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.send(frame);
  });

  app.post('/api/accounts/:id/browser/start', requireUnlocked, async (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    try {
      const requestedUrl =
        typeof req.body?.url === 'string' && req.body.url.trim()
          ? req.body.url.trim()
          : acc.configured && acc.profileUrl && !acc.profileUrl.includes('/login')
            ? acc.profileUrl
            : 'https://duckduckgo.com/';
      const aspectRatio: BrowserAspectRatio | undefined =
        req.body?.aspectRatio === '9:16'
          ? '9:16'
          : req.body?.aspectRatio === '16:9'
            ? '16:9'
            : undefined;
      const state = await browserManager.startSlot(acc.id, requestedUrl, aspectRatio);
      logAndBroadcast({
        category: 'session',
        targetId: acc.id,
        targetLabel: acc.displayName,
        action: 'Started browser',
        details: `Launched isolated Chromium browser (${state.aspectRatio}) for slot ${acc.slotIndex}.`,
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.post('/api/accounts/:id/browser/viewport', requireUnlocked, async (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const aspectRatio: BrowserAspectRatio = req.body?.aspectRatio === '9:16' ? '9:16' : '16:9';
    try {
      const state = await browserManager.setViewportAspectRatio(acc.id, aspectRatio);
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.post('/api/browsers/viewport', requireUnlocked, async (req, res) => {
    const aspectRatio: BrowserAspectRatio = req.body?.aspectRatio === '9:16' ? '9:16' : '16:9';
    const accounts = listAccounts();
    try {
      const states = await Promise.all(
        accounts.map((acc) => browserManager.setViewportAspectRatio(acc.id, aspectRatio))
      );
      res.json({ browsers: states });
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.post('/api/accounts/:id/browser/stop', requireUnlocked, async (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    try {
      const state = await browserManager.stopSlot(acc.id);
      logAndBroadcast({
        category: 'session',
        targetId: acc.id,
        targetLabel: acc.displayName,
        action: 'Stopped browser',
        details: `Saved session state and closed browser for slot ${acc.slotIndex}.`,
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.post('/api/accounts/:id/browser/navigate', requireUnlocked, async (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    try {
      const state = await browserManager.navigate(acc.id, url);
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.post('/api/accounts/:id/browser/action', requireUnlocked, async (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    try {
      if (action === 'clear_session') {
        const state = await browserManager.clearSession(acc.id);
        logAndBroadcast({
          category: 'security',
          targetId: acc.id,
          targetLabel: acc.displayName,
          action: 'Cleared browser session',
          details: `Cleared saved cookies and storage for slot ${acc.slotIndex}.`,
        });
        res.json(state);
        return;
      }
      if (action === 'back' || action === 'forward' || action === 'reload') {
        await browserManager.performAction(acc.id, { kind: action });
        res.json(browserManager.getSlotState(acc.id));
        return;
      }
      res.status(400).json({ error: 'Unsupported browser action.' });
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.post('/api/browsers/bulk', requireUnlocked, async (req, res) => {
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const aspectRatio: BrowserAspectRatio | undefined =
      req.body?.aspectRatio === '9:16'
        ? '9:16'
        : req.body?.aspectRatio === '16:9'
          ? '16:9'
          : undefined;
    const accounts = listAccounts();
    try {
      if (action === 'stop_all') {
        await browserManager.stopAll();
        logAndBroadcast({
          category: 'session',
          targetLabel: 'All Browsers',
          action: 'Stopped all browsers',
          details: 'Saved all browser session states and closed active contexts.',
        });
        res.json({ browsers: browserManager.listStates(accounts.map((a) => a.id)) });
        return;
      }
      if (action === 'start_all') {
        const defaultUrl =
          typeof req.body?.url === 'string' && req.body.url.trim()
            ? req.body.url.trim()
            : 'https://duckduckgo.com/';
        // Launch in small parallel batches of 2 for faster boot without spiking CPU
        for (let i = 0; i < accounts.length; i += 2) {
          const batch = accounts.slice(i, i + 2);
          await Promise.all(
            batch.map((acc) => {
              const targetUrl =
                acc.configured && acc.profileUrl && !acc.profileUrl.includes('/login')
                  ? acc.profileUrl
                  : defaultUrl;
              return browserManager.startSlot(acc.id, targetUrl, aspectRatio).catch(() => {});
            })
          );
        }
        logAndBroadcast({
          category: 'session',
          targetLabel: 'All Browsers',
          action: 'Started all browsers',
          details: `Launched ${accounts.length} isolated Chromium browser sessions.`,
        });
        res.json({ browsers: browserManager.listStates(accounts.map((a) => a.id)) });
        return;
      }
      res.status(400).json({ error: 'Unsupported bulk browser action.' });
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  // Private encrypted note vault
  app.get('/api/accounts/:id/private-note', requireUnlocked, (req, res) => {
    const acc = getAccount(req.params.id);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const enc = getAccountPrivateNoteEnc(acc.id);
    if (!enc) {
      res.json({ note: '', encrypted: true, vaultKeySource: getVaultKeySource() });
      return;
    }
    try {
      const note = decryptNote(enc);
      res.json({ note, encrypted: true, vaultKeySource: getVaultKeySource() });
    } catch {
      res.status(500).json({
        error: 'Unable to decrypt stored note. Check VAULT_ENCRYPTION_KEY consistency.',
      });
    }
  });

  app.put('/api/accounts/:id/private-note', requireUnlocked, (req, res) => {
    try {
      const parsed = privateNoteSchema.parse(req.body);
      const acc = getAccount(req.params.id);
      if (!acc) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const enc = parsed.note.trim() ? encryptNote(parsed.note) : null;
      const updated = setAccountPrivateNoteEnc(acc.id, enc);
      if (updated) {
        broadcast({ type: 'account:updated', payload: updated });
      }
      logAndBroadcast({
        category: 'security',
        targetId: acc.id,
        targetLabel: acc.handle,
        action: enc ? 'Updated private note' : 'Cleared private note',
        details: enc ? 'Encrypted note saved with AES-256-GCM.' : 'Removed encrypted vault note.',
      });
      res.json({ saved: true, hasPrivateNote: Boolean(enc) });
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  // Session runtime controls
  app.post('/api/accounts/:id/session', requireUnlocked, (req, res) => {
    try {
      const parsed = sessionControlSchema.parse(req.body);
      const updated = controlAccountSession(req.params.id, parsed.action, parsed.workflowMode);
      if (!updated) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      broadcast({ type: 'account:updated', payload: updated });
      broadcast({ type: 'system:metrics', payload: getSystemMetrics(wss.clients.size) });
      logAndBroadcast({
        category: 'session',
        targetId: updated.id,
        targetLabel: updated.handle,
        action: `Session ${parsed.action}`,
        details: `Workflow: ${updated.workflowMode} · State: ${updated.sessionState}.`,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.post('/api/accounts/bulk-session', requireUnlocked, (req, res) => {
    try {
      const parsed = bulkSessionSchema.parse(req.body);
      const accounts = bulkControlSessions(parsed.action);
      broadcast({ type: 'accounts:bulk', payload: accounts });
      broadcast({ type: 'system:metrics', payload: getSystemMetrics(wss.clients.size) });
      logAndBroadcast({
        category: 'session',
        targetLabel: 'All Accounts',
        action: `Master ${parsed.action.replace('_', ' ')}`,
        details: `Applied ${parsed.action.replace('_', ' ')} across creator accounts.`,
      });
      res.json(accounts);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  // Schedules
  app.post('/api/schedules', requireUnlocked, (req, res) => {
    try {
      const parsed = createScheduleSchema.parse(req.body);
      const acc = getAccount(parsed.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Target account not found.' });
        return;
      }
      const item = createSchedule(parsed);
      broadcast({ type: 'schedule:created', payload: item });
      logAndBroadcast({
        category: 'schedule',
        targetId: item.id,
        targetLabel: acc.handle,
        action: 'Created schedule',
        details: `${item.title} (${item.startTime}–${item.endTime} · ${item.days.join(', ')}).`,
      });
      res.status(201).json(item);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.patch('/api/schedules/:id', requireUnlocked, (req, res) => {
    try {
      const parsed = updateScheduleSchema.parse(req.body);
      const updated = updateSchedule(req.params.id, parsed);
      if (!updated) {
        res.status(404).json({ error: 'Schedule not found.' });
        return;
      }
      broadcast({ type: 'schedule:updated', payload: updated });
      logAndBroadcast({
        category: 'schedule',
        targetId: updated.id,
        targetLabel: updated.title,
        action: 'Updated schedule',
        details: `${updated.enabled ? 'Enabled' : 'Disabled'} · ${updated.startTime}–${updated.endTime}.`,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.delete('/api/schedules/:id', requireUnlocked, (req, res) => {
    const deleted = deleteSchedule(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }
    broadcast({ type: 'schedule:deleted', payload: { id: req.params.id } });
    logAndBroadcast({
      category: 'schedule',
      targetId: req.params.id,
      targetLabel: 'Schedule',
      action: 'Deleted schedule',
      details: 'Removed recurring session block.',
    });
    res.json({ deleted: true });
  });

  // Comments & Templates
  app.post('/api/comments', requireUnlocked, (req, res) => {
    try {
      const parsed = createCommentSchema.parse(req.body);
      const acc = getAccount(parsed.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const item = createComment({
        ...parsed,
        videoUrl: sanitizeExternalUrl(parsed.videoUrl),
      });
      broadcast({ type: 'comment:created', payload: item });
      logAndBroadcast({
        category: 'comment',
        targetId: item.id,
        targetLabel: acc.handle,
        action: 'Queued comment draft',
        details: `Source: ${item.source} · Status: ${item.status}.`,
      });
      res.status(201).json(item);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.patch('/api/comments/:id', requireUnlocked, (req, res) => {
    try {
      const parsed = updateCommentSchema.parse(req.body);
      const patch = { ...parsed };
      if (patch.videoUrl !== undefined) {
        patch.videoUrl = sanitizeExternalUrl(patch.videoUrl);
      }
      const updated = updateComment(req.params.id, patch);
      if (!updated) {
        res.status(404).json({ error: 'Comment draft not found.' });
        return;
      }
      const acc = getAccount(updated.accountId);
      broadcast({ type: 'comment:updated', payload: updated });
      logAndBroadcast({
        category: 'comment',
        targetId: updated.id,
        targetLabel: acc?.handle ?? updated.accountId,
        action: `Comment ${updated.status.replace('_', ' ')}`,
        details: `Updated comment for "${updated.videoTitle}".`,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.delete('/api/comments/:id', requireUnlocked, (req, res) => {
    const deleted = deleteComment(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Comment not found.' });
      return;
    }
    broadcast({ type: 'comment:deleted', payload: { id: req.params.id } });
    logAndBroadcast({
      category: 'comment',
      targetId: req.params.id,
      targetLabel: 'Comment Draft',
      action: 'Deleted comment',
      details: 'Removed comment entry from queue.',
    });
    res.json({ deleted: true });
  });

  app.post('/api/templates', requireUnlocked, (req, res) => {
    try {
      const parsed = createTemplateSchema.parse(req.body);
      const tpl = createTemplate(parsed);
      broadcast({ type: 'template:created', payload: tpl });
      logAndBroadcast({
        category: 'comment',
        targetId: tpl.id,
        targetLabel: tpl.name,
        action: 'Created template',
        details: `Saved reusable ${tpl.category} template.`,
      });
      res.status(201).json(tpl);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.delete('/api/templates/:id', requireUnlocked, (req, res) => {
    const deleted = deleteTemplate(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Template not found.' });
      return;
    }
    broadcast({ type: 'template:deleted', payload: { id: req.params.id } });
    logAndBroadcast({
      category: 'comment',
      targetId: req.params.id,
      targetLabel: 'Template',
      action: 'Deleted template',
      details: 'Removed comment template from library.',
    });
    res.json({ deleted: true });
  });

  // AI Comment Suggestions (Server-side Gemini API)
  app.post('/api/ai/suggest-comments', requireUnlocked, async (req, res) => {
    try {
      const parsed = aiSuggestSchema.parse(req.body);
      const acc = getAccount(parsed.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const suggestions = await generateCommentSuggestions({
        niche: acc.niche,
        accountHandle: acc.handle,
        videoTitle: parsed.videoTitle,
        context: parsed.context,
        tone: parsed.tone,
        count: parsed.count,
      });
      logAndBroadcast({
        category: 'comment',
        targetId: acc.id,
        targetLabel: acc.handle,
        action: 'Generated AI drafts',
        details: `Created ${suggestions.length} comment suggestions for "${parsed.videoTitle}".`,
      });
      res.json({ suggestions });
    } catch (err) {
      res.status(500).json({ error: parseErrorMessage(err) });
    }
  });

  // Metrics
  app.post('/api/metrics', requireUnlocked, (req, res) => {
    try {
      const parsed = createMetricSchema.parse(req.body);
      const acc = getAccount(parsed.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const snap = createMetricSnapshot(parsed);
      broadcast({ type: 'metric:created', payload: snap });
      const updatedAcc = getAccount(parsed.accountId);
      if (updatedAcc) {
        broadcast({ type: 'account:updated', payload: updatedAcc });
      }
      logAndBroadcast({
        category: 'analytics',
        targetId: acc.id,
        targetLabel: acc.handle,
        action: 'Logged metrics',
        details: `${snap.date}: ${snap.views.toLocaleString()} views · ${snap.engagementRate}% eng.`,
      });
      res.status(201).json(snap);
    } catch (err) {
      res.status(400).json({ error: parseErrorMessage(err) });
    }
  });

  app.get('/api/audit-logs/export', (_req, res) => {
    const logs = listAuditLogs(500);
    const header = ['Timestamp', 'Actor', 'Category', 'Target', 'Action', 'Details'].map(csvCell).join(',');
    const rows = logs.map((l) =>
      [l.timestamp, l.actor, l.category, l.targetLabel, l.action, l.details].map(csvCell).join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pulsedeck-audit-log.csv"');
    res.send([header, ...rows].join('\n'));
  });

  app.get('/api/metrics/export', (_req, res) => {
    const metrics = listMetrics();
    const accounts = new Map(listAccounts().map((a) => [a.id, a.handle]));
    const header = ['Date', 'Account', 'Views', 'Likes', 'Comments', 'Shares', 'Followers', 'EngagementRate', 'UptimeMinutes']
      .map(csvCell)
      .join(',');
    const rows = metrics.map((m) =>
      [
        m.date,
        accounts.get(m.accountId) ?? m.accountId,
        m.views,
        m.likes,
        m.comments,
        m.shares,
        m.followers,
        m.engagementRate,
        m.uptimeMinutes,
      ]
        .map(csvCell)
        .join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pulsedeck-analytics.csv"');
    res.send([header, ...rows].join('\n'));
  });

  // One-click downloadable desktop package (.zip) with Windows/macOS/Linux launchers
  app.get('/api/download-app', (_req, res) => {
    const tmpZip = path.join(os.tmpdir(), `pulsedeck-desktop-${Date.now()}-${process.pid}.zip`);
    const rootDir = process.cwd();
    const pyScript = [
      'import os, sys, zipfile',
      'root, out_zip = sys.argv[1], sys.argv[2]',
      'allow_files = {',
      '  "package.json", "bun.lock", "tsconfig.json", "vite.config.ts", "index.html",',
      '  "metadata.json", "README.md", "Dockerfile", "docker-compose.yml",',
      '  ".env.example", ".gitignore", "server.ts", "START-WINDOWS.bat", "START-MAC-LINUX.sh",',
      '  "public/icon.svg", "public/pwa-192x192.png", "public/pwa-512x512.png",',
      '  "public/pwa-maskable-512x512.png", "public/apple-touch-icon.png"',
      '}',
      'allow_dirs = {"src", "server", ".github"}',
      'with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:',
      '  for f in sorted(allow_files):',
      '    full = os.path.join(root, f)',
      '    if os.path.isfile(full) and not os.path.islink(full):',
      '      zf.write(full, f"pulsedeck/{f}")',
      '  for d in sorted(allow_dirs):',
      '    base = os.path.join(root, d)',
      '    if not os.path.isdir(base):',
      '      continue',
      '    for cur, dirs, files in os.walk(base):',
      '      dirs[:] = [x for x in dirs if x not in ("node_modules", ".git", "dist", "data")]',
      '      for fn in sorted(files):',
      '        if fn.startswith(".env") and fn != ".env.example":',
      '          continue',
      '        fp = os.path.join(cur, fn)',
      '        if os.path.islink(fp):',
      '          continue',
      '        rel = os.path.relpath(fp, root).replace(os.sep, "/")',
      '        zf.write(fp, f"pulsedeck/{rel}")',
    ].join('\n');

    const child = spawn('python3', ['-c', pyScript, rootDir, tmpZip], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', () => {
      res.status(500).json({ error: 'Unable to build desktop ZIP archive.' });
    });
    child.on('close', (code) => {
      if (code !== 0) {
        fs.unlink(tmpZip, () => {});
        res.status(500).json({ error: stderr.trim() || 'ZIP packaging failed.' });
        return;
      }
      res.download(tmpZip, 'pulsedeck-desktop.zip', () => {
        fs.unlink(tmpZip, () => {});
      });
    });
  });

  // Frontend middleware / static serving
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PulseDeck server listening on http://localhost:${PORT}`);
  });

  const handleShutdown = () => {
    void browserManager.shutdown().finally(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
}

startServer().catch((err) => {
  console.error('Failed to start PulseDeck server:', err);
  process.exit(1);
});
