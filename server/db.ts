import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AuditCategory,
  AuditLogEntry,
  CommentItem,
  CommentTemplate,
  ConnectionStatus,
  CreatorAccount,
  MetricSnapshot,
  ScheduleItem,
  SessionState,
  TikTokVideoItem,
  WorkflowMode,
} from '../src/shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const DB_PATH = path.join(DATA_DIR, 'pulsedeck.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    slot_index INTEGER NOT NULL,
    display_name TEXT NOT NULL,
    handle TEXT NOT NULL,
    niche TEXT NOT NULL,
    google_email TEXT NOT NULL,
    browser_profile TEXT NOT NULL DEFAULT '',
    profile_url TEXT NOT NULL,
    avatar_url TEXT,
    avatar_initials TEXT NOT NULL,
    avatar_tone TEXT NOT NULL,
    configured INTEGER NOT NULL DEFAULT 0,
    connection_status TEXT NOT NULL,
    session_expires_at TEXT NOT NULL,
    workflow_mode TEXT NOT NULL,
    session_state TEXT NOT NULL,
    target_duration_minutes INTEGER NOT NULL DEFAULT 60,
    elapsed_seconds INTEGER NOT NULL DEFAULT 0,
    session_started_at TEXT,
    last_activity_text TEXT NOT NULL,
    last_activity_at TEXT NOT NULL,
    error_message TEXT,
    notes TEXT NOT NULL DEFAULT '',
    private_note_enc TEXT,
    followers INTEGER NOT NULL DEFAULT 0,
    avg_engagement_rate REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    title TEXT NOT NULL,
    workflow_mode TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    days_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    video_title TEXT NOT NULL,
    video_url TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    tone TEXT NOT NULL DEFAULT 'Conversational',
    source TEXT NOT NULL DEFAULT 'manual',
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS metrics (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    date TEXT NOT NULL,
    views INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    comments INTEGER NOT NULL DEFAULT 0,
    shares INTEGER NOT NULL DEFAULT 0,
    followers INTEGER NOT NULL DEFAULT 0,
    engagement_rate REAL NOT NULL DEFAULT 0,
    uptime_minutes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    title TEXT NOT NULL,
    cover_url TEXT NOT NULL DEFAULT '',
    share_url TEXT NOT NULL DEFAULT '',
    create_time INTEGER NOT NULL DEFAULT 0,
    duration INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    comments INTEGER NOT NULL DEFAULT 0,
    shares INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL,
    actor TEXT NOT NULL,
    category TEXT NOT NULL,
    target_id TEXT,
    target_label TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL
  );
`);

// Safe migrations for existing DB files
const existingCols = new Set(
  (db.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).map((c) => c.name)
);
if (!existingCols.has('browser_profile')) {
  db.exec("ALTER TABLE accounts ADD COLUMN browser_profile TEXT NOT NULL DEFAULT ''");
}
if (!existingCols.has('configured')) {
  db.exec('ALTER TABLE accounts ADD COLUMN configured INTEGER NOT NULL DEFAULT 1');
}
if (!existingCols.has('tiktok_open_id')) {
  db.exec('ALTER TABLE accounts ADD COLUMN tiktok_open_id TEXT');
}
if (!existingCols.has('tiktok_tokens_enc')) {
  db.exec('ALTER TABLE accounts ADD COLUMN tiktok_tokens_enc TEXT');
}
if (!existingCols.has('video_count')) {
  db.exec('ALTER TABLE accounts ADD COLUMN video_count INTEGER NOT NULL DEFAULT 0');
}
if (!existingCols.has('total_likes')) {
  db.exec('ALTER TABLE accounts ADD COLUMN total_likes INTEGER NOT NULL DEFAULT 0');
}
if (!existingCols.has('last_synced_at')) {
  db.exec('ALTER TABLE accounts ADD COLUMN last_synced_at TEXT');
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function daysFromNowIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function makeInitials(name: string, fallback: string): string {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
  return letters || fallback;
}

function mapAccountRow(row: Record<string, unknown>): CreatorAccount {
  return {
    id: String(row.id),
    slotIndex: Number(row.slot_index),
    displayName: String(row.display_name),
    handle: String(row.handle),
    niche: String(row.niche),
    googleEmail: String(row.google_email),
    browserProfile: String(row.browser_profile ?? ''),
    profileUrl: String(row.profile_url),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    avatarInitials: String(row.avatar_initials),
    avatarTone: String(row.avatar_tone),
    configured: Boolean(row.configured),
    connectionStatus: String(row.connection_status) as ConnectionStatus,
    sessionExpiresAt: String(row.session_expires_at),
    workflowMode: String(row.workflow_mode) as WorkflowMode,
    sessionState: String(row.session_state) as SessionState,
    targetDurationMinutes: Number(row.target_duration_minutes),
    elapsedSeconds: Number(row.elapsed_seconds),
    sessionStartedAt: row.session_started_at ? String(row.session_started_at) : null,
    lastActivityText: String(row.last_activity_text),
    lastActivityAt: String(row.last_activity_at),
    errorMessage: row.error_message ? String(row.error_message) : null,
    notes: String(row.notes ?? ''),
    hasPrivateNote: Boolean(row.private_note_enc),
    followers: Number(row.followers),
    videoCount: Number(row.video_count ?? 0),
    totalLikes: Number(row.total_likes ?? 0),
    avgEngagementRate: Number(row.avg_engagement_rate),
    tiktokConnected: Boolean(row.tiktok_tokens_enc),
    lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapScheduleRow(row: Record<string, unknown>): ScheduleItem {
  let days: string[] = [];
  try {
    const parsed = JSON.parse(String(row.days_json));
    if (Array.isArray(parsed)) days = parsed.map(String);
  } catch {
    days = [];
  }
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    title: String(row.title),
    workflowMode: String(row.workflow_mode) as WorkflowMode,
    startTime: String(row.start_time),
    endTime: String(row.end_time),
    days,
    enabled: Boolean(row.enabled),
    createdAt: String(row.created_at),
  };
}

function mapCommentRow(row: Record<string, unknown>): CommentItem {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    videoTitle: String(row.video_title),
    videoUrl: String(row.video_url ?? ''),
    body: String(row.body),
    tone: String(row.tone),
    source: String(row.source) as CommentItem['source'],
    status: String(row.status) as CommentItem['status'],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapTemplateRow(row: Record<string, unknown>): CommentTemplate {
  return {
    id: String(row.id),
    name: String(row.name),
    category: String(row.category),
    body: String(row.body),
    createdAt: String(row.created_at),
  };
}

function mapMetricRow(row: Record<string, unknown>): MetricSnapshot {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    date: String(row.date),
    views: Number(row.views),
    likes: Number(row.likes),
    comments: Number(row.comments),
    shares: Number(row.shares),
    followers: Number(row.followers),
    engagementRate: Number(row.engagement_rate),
    uptimeMinutes: Number(row.uptime_minutes),
    createdAt: String(row.created_at),
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(row.id),
    timestamp: String(row.timestamp),
    actor: String(row.actor),
    category: String(row.category) as AuditCategory,
    targetId: row.target_id ? String(row.target_id) : null,
    targetLabel: String(row.target_label),
    action: String(row.action),
    details: String(row.details),
  };
}

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function addAuditLog(params: {
  actor?: string;
  category: AuditCategory;
  targetId?: string | null;
  targetLabel: string;
  action: string;
  details: string;
}): AuditLogEntry {
  const entry: AuditLogEntry = {
    id: newId('aud'),
    timestamp: nowIso(),
    actor: params.actor ?? 'Administrator',
    category: params.category,
    targetId: params.targetId ?? null,
    targetLabel: params.targetLabel,
    action: params.action,
    details: params.details,
  };
  db.prepare(
    `INSERT INTO audit_logs (id, timestamp, actor, category, target_id, target_label, action, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.timestamp,
    entry.actor,
    entry.category,
    entry.targetId,
    entry.targetLabel,
    entry.action,
    entry.details
  );
  return entry;
}

function seedEmptySlots(): void {
  const countRow = db.prepare('SELECT COUNT(*) as count FROM accounts').get() as { count: number };
  if (countRow.count > 0) return;

  const created = nowIso();
  const insertAccount = db.prepare(`
    INSERT INTO accounts (
      id, slot_index, display_name, handle, niche, google_email, browser_profile, profile_url,
      avatar_url, avatar_initials, avatar_tone, configured, connection_status, session_expires_at,
      workflow_mode, session_state, target_duration_minutes, elapsed_seconds,
      session_started_at, last_activity_text, last_activity_at, error_message,
      notes, private_note_enc, followers, avg_engagement_rate, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, '#1E293B', 0, 'pending', ?, 'Idle', 'idle', 60, 0, NULL, 'Ready to configure your TikTok account', ?, NULL, '', NULL, 0, 0, ?, ?)
  `);

  const tx = db.transaction(() => {
    for (let i = 1; i <= 8; i++) {
      const padded = String(i).padStart(2, '0');
      insertAccount.run(
        `slot_${padded}`,
        i,
        `Account Slot ${padded}`,
        `@not-set-${i}`,
        'Unassigned',
        '',
        `Browser Profile ${padded}`,
        'https://www.tiktok.com/login',
        padded,
        daysFromNowIso(30),
        created,
        created,
        created
      );
    }

    addAuditLog({
      actor: 'System',
      category: 'system',
      targetId: null,
      targetLabel: 'Workspace',
      action: 'Initialized',
      details: 'Created 8 empty account slots ready for your TikTok accounts.',
    });
  });

  tx();
}

seedEmptySlots();

export function listAccounts(): CreatorAccount[] {
  const rows = db.prepare('SELECT * FROM accounts ORDER BY slot_index ASC, created_at ASC').all() as Record<string, unknown>[];
  return rows.map(mapAccountRow);
}

export function getAccount(id: string): CreatorAccount | null {
  const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapAccountRow(row) : null;
}

export function getAccountPrivateNoteEnc(id: string): string | null {
  const row = db.prepare('SELECT private_note_enc FROM accounts WHERE id = ?').get(id) as
    | { private_note_enc: string | null }
    | undefined;
  return row?.private_note_enc ?? null;
}

export function setAccountPrivateNoteEnc(id: string, enc: string | null): CreatorAccount | null {
  const updatedAt = nowIso();
  db.prepare('UPDATE accounts SET private_note_enc = ?, updated_at = ? WHERE id = ?').run(enc, updatedAt, id);
  return getAccount(id);
}

export function createAccount(input: {
  displayName: string;
  handle: string;
  niche: string;
  googleEmail: string;
  browserProfile: string;
  profileUrl: string;
  connectionStatus: ConnectionStatus;
  sessionExpiresAt: string;
  targetDurationMinutes: number;
  notes: string;
  followers: number;
}): CreatorAccount {
  const maxSlotRow = db.prepare('SELECT COALESCE(MAX(slot_index), 0) as max_slot FROM accounts').get() as { max_slot: number };
  const slotIndex = maxSlotRow.max_slot + 1;
  const id = newId('acc');
  const now = nowIso();
  const initials = makeInitials(input.displayName, String(slotIndex).padStart(2, '0'));
  const tones = ['#2563EB', '#0D9488', '#4F46E5', '#0284C7', '#D97706', '#334155'];
  const avatarTone = tones[slotIndex % tones.length];

  db.prepare(`
    INSERT INTO accounts (
      id, slot_index, display_name, handle, niche, google_email, browser_profile, profile_url,
      avatar_url, avatar_initials, avatar_tone, configured, connection_status, session_expires_at,
      workflow_mode, session_state, target_duration_minutes, elapsed_seconds,
      session_started_at, last_activity_text, last_activity_at, error_message,
      notes, private_note_enc, followers, avg_engagement_rate, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 1, ?, ?, 'Idle', 'idle', ?, 0, NULL, 'Account added', ?, NULL, ?, NULL, ?, 0, ?, ?)
  `).run(
    id,
    slotIndex,
    input.displayName,
    input.handle.startsWith('@') ? input.handle : `@${input.handle}`,
    input.niche,
    input.googleEmail,
    input.browserProfile || `Browser Profile ${String(slotIndex).padStart(2, '0')}`,
    input.profileUrl,
    initials,
    avatarTone,
    input.connectionStatus,
    input.sessionExpiresAt,
    input.targetDurationMinutes,
    now,
    input.notes,
    input.followers,
    now,
    now
  );

  return getAccount(id)!;
}

export function updateAccount(
  id: string,
  patch: Partial<{
    displayName: string;
    handle: string;
    niche: string;
    googleEmail: string;
    browserProfile: string;
    profileUrl: string;
    configured: boolean;
    connectionStatus: ConnectionStatus;
    sessionExpiresAt: string;
    workflowMode: WorkflowMode;
    targetDurationMinutes: number;
    notes: string;
    errorMessage: string | null;
    followers: number;
    lastActivityText: string;
  }>
): CreatorAccount | null {
  const existing = getAccount(id);
  if (!existing) return null;
  const now = nowIso();
  const nextDisplayName = patch.displayName ?? existing.displayName;
  const handle = patch.handle !== undefined
    ? (patch.handle.startsWith('@') ? patch.handle : `@${patch.handle}`)
    : existing.handle;
  const nextConfigured = patch.configured ?? (
    existing.configured ||
    (Boolean(patch.handle) && !String(patch.handle).startsWith('@not-set-'))
  );
  const nextInitials = nextConfigured
    ? makeInitials(nextDisplayName, String(existing.slotIndex).padStart(2, '0'))
    : String(existing.slotIndex).padStart(2, '0');
  const nextTone =
    nextConfigured && existing.avatarTone === '#1E293B'
      ? ['#2563EB', '#0D9488', '#4F46E5', '#0284C7', '#D97706', '#334155'][existing.slotIndex % 6]
      : existing.avatarTone;

  db.prepare(`
    UPDATE accounts SET
      display_name = ?,
      handle = ?,
      niche = ?,
      google_email = ?,
      browser_profile = ?,
      profile_url = ?,
      avatar_initials = ?,
      avatar_tone = ?,
      configured = ?,
      connection_status = ?,
      session_expires_at = ?,
      workflow_mode = ?,
      target_duration_minutes = ?,
      notes = ?,
      error_message = ?,
      followers = ?,
      last_activity_text = ?,
      last_activity_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    nextDisplayName,
    handle,
    patch.niche ?? existing.niche,
    patch.googleEmail ?? existing.googleEmail,
    patch.browserProfile ?? existing.browserProfile,
    patch.profileUrl ?? existing.profileUrl,
    nextInitials,
    nextTone,
    nextConfigured ? 1 : 0,
    patch.connectionStatus ?? existing.connectionStatus,
    patch.sessionExpiresAt ?? existing.sessionExpiresAt,
    patch.workflowMode ?? existing.workflowMode,
    patch.targetDurationMinutes ?? existing.targetDurationMinutes,
    patch.notes ?? existing.notes,
    patch.errorMessage === undefined ? existing.errorMessage : patch.errorMessage,
    patch.followers ?? existing.followers,
    patch.lastActivityText ?? existing.lastActivityText,
    patch.lastActivityText ? now : existing.lastActivityAt,
    now,
    id
  );

  return getAccount(id);
}

export function deleteAccount(id: string): boolean {
  const res = db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  return res.changes > 0;
}

function computeElapsed(acc: CreatorAccount): number {
  if (acc.sessionState === 'running' && acc.sessionStartedAt) {
    const delta = Math.max(0, Math.floor((Date.now() - Date.parse(acc.sessionStartedAt)) / 1000));
    return acc.elapsedSeconds + delta;
  }
  return acc.elapsedSeconds;
}

export function controlAccountSession(
  id: string,
  action: 'start' | 'pause' | 'stop' | 'reset',
  workflowMode?: WorkflowMode
): CreatorAccount | null {
  const acc = getAccount(id);
  if (!acc) return null;
  const now = nowIso();
  const nextWorkflow = workflowMode ?? (acc.workflowMode === 'Idle' && action === 'start' ? 'Content Review' : acc.workflowMode);

  let nextState: SessionState = acc.sessionState;
  let nextElapsed = acc.elapsedSeconds;
  let nextStartedAt: string | null = acc.sessionStartedAt;
  let activityText = acc.lastActivityText;

  if (action === 'start') {
    if (acc.sessionState !== 'running') {
      nextState = 'running';
      nextStartedAt = now;
      activityText = `Started ${nextWorkflow} session`;
    } else if (workflowMode && workflowMode !== acc.workflowMode) {
      activityText = `Switched workflow to ${workflowMode}`;
    }
  } else if (action === 'pause') {
    nextElapsed = computeElapsed(acc);
    nextState = 'paused';
    nextStartedAt = null;
    activityText = `Paused ${acc.workflowMode} session`;
  } else if (action === 'stop') {
    nextElapsed = computeElapsed(acc);
    nextState = 'stopped';
    nextStartedAt = null;
    activityText = `Stopped ${acc.workflowMode} session`;
  } else if (action === 'reset') {
    nextElapsed = 0;
    nextState = 'idle';
    nextStartedAt = null;
    activityText = 'Reset session timer';
  }

  db.prepare(`
    UPDATE accounts SET
      session_state = ?,
      elapsed_seconds = ?,
      session_started_at = ?,
      workflow_mode = ?,
      last_activity_text = ?,
      last_activity_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(nextState, nextElapsed, nextStartedAt, nextWorkflow, activityText, now, now, id);

  return getAccount(id);
}

export function bulkControlSessions(action: 'start_all' | 'pause_all' | 'stop_all'): CreatorAccount[] {
  const accounts = listAccounts();
  const tx = db.transaction(() => {
    for (const acc of accounts) {
      if (action === 'start_all') {
        if (acc.configured && acc.connectionStatus !== 'disconnected') {
          controlAccountSession(acc.id, 'start');
        }
      } else if (action === 'pause_all') {
        if (acc.sessionState === 'running') {
          controlAccountSession(acc.id, 'pause');
        }
      } else if (action === 'stop_all') {
        if (acc.sessionState === 'running' || acc.sessionState === 'paused') {
          controlAccountSession(acc.id, 'stop');
        }
      }
    }
  });
  tx();
  return listAccounts();
}

export function listSchedules(): ScheduleItem[] {
  const rows = db.prepare('SELECT * FROM schedules ORDER BY start_time ASC, created_at DESC').all() as Record<string, unknown>[];
  return rows.map(mapScheduleRow);
}

export function createSchedule(input: {
  accountId: string;
  title: string;
  workflowMode: WorkflowMode;
  startTime: string;
  endTime: string;
  days: string[];
  enabled: boolean;
}): ScheduleItem {
  const id = newId('sch');
  const created = nowIso();
  db.prepare(`
    INSERT INTO schedules (id, account_id, title, workflow_mode, start_time, end_time, days_json, enabled, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.accountId, input.title, input.workflowMode, input.startTime, input.endTime, JSON.stringify(input.days), input.enabled ? 1 : 0, created);
  const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as Record<string, unknown>;
  return mapScheduleRow(row);
}

export function updateSchedule(
  id: string,
  patch: Partial<{ title: string; workflowMode: WorkflowMode; startTime: string; endTime: string; days: string[]; enabled: boolean }>
): ScheduleItem | null {
  const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const current = mapScheduleRow(row);
  db.prepare(`
    UPDATE schedules SET title = ?, workflow_mode = ?, start_time = ?, end_time = ?, days_json = ?, enabled = ? WHERE id = ?
  `).run(
    patch.title ?? current.title,
    patch.workflowMode ?? current.workflowMode,
    patch.startTime ?? current.startTime,
    patch.endTime ?? current.endTime,
    JSON.stringify(patch.days ?? current.days),
    (patch.enabled ?? current.enabled) ? 1 : 0,
    id
  );
  const updated = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as Record<string, unknown>;
  return mapScheduleRow(updated);
}

export function deleteSchedule(id: string): boolean {
  return db.prepare('DELETE FROM schedules WHERE id = ?').run(id).changes > 0;
}

export function listComments(): CommentItem[] {
  const rows = db.prepare('SELECT * FROM comments ORDER BY updated_at DESC').all() as Record<string, unknown>[];
  return rows.map(mapCommentRow);
}

export function createComment(input: {
  accountId: string;
  videoTitle: string;
  videoUrl: string;
  body: string;
  tone: string;
  source: CommentItem['source'];
  status: CommentItem['status'];
}): CommentItem {
  const id = newId('cmt');
  const now = nowIso();
  db.prepare(`
    INSERT INTO comments (id, account_id, video_title, video_url, body, tone, source, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.accountId, input.videoTitle, input.videoUrl, input.body, input.tone, input.source, input.status, now, now);
  const row = db.prepare('SELECT * FROM comments WHERE id = ?').get(id) as Record<string, unknown>;
  return mapCommentRow(row);
}

export function updateComment(
  id: string,
  patch: Partial<{ body: string; videoTitle: string; videoUrl: string; tone: string; status: CommentItem['status'] }>
): CommentItem | null {
  const row = db.prepare('SELECT * FROM comments WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const current = mapCommentRow(row);
  const now = nowIso();
  db.prepare(`
    UPDATE comments SET body = ?, video_title = ?, video_url = ?, tone = ?, status = ?, updated_at = ? WHERE id = ?
  `).run(
    patch.body ?? current.body,
    patch.videoTitle ?? current.videoTitle,
    patch.videoUrl ?? current.videoUrl,
    patch.tone ?? current.tone,
    patch.status ?? current.status,
    now,
    id
  );
  const updated = db.prepare('SELECT * FROM comments WHERE id = ?').get(id) as Record<string, unknown>;
  return mapCommentRow(updated);
}

export function deleteComment(id: string): boolean {
  return db.prepare('DELETE FROM comments WHERE id = ?').run(id).changes > 0;
}

export function listTemplates(): CommentTemplate[] {
  const rows = db.prepare('SELECT * FROM templates ORDER BY created_at DESC').all() as Record<string, unknown>[];
  return rows.map(mapTemplateRow);
}

export function createTemplate(input: { name: string; category: string; body: string }): CommentTemplate {
  const id = newId('tpl');
  const created = nowIso();
  db.prepare('INSERT INTO templates (id, name, category, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    input.name,
    input.category,
    input.body,
    created
  );
  const row = db.prepare('SELECT * FROM templates WHERE id = ?').get(id) as Record<string, unknown>;
  return mapTemplateRow(row);
}

export function deleteTemplate(id: string): boolean {
  return db.prepare('DELETE FROM templates WHERE id = ?').run(id).changes > 0;
}

export function listMetrics(): MetricSnapshot[] {
  const rows = db.prepare('SELECT * FROM metrics ORDER BY date ASC, account_id ASC').all() as Record<string, unknown>[];
  return rows.map(mapMetricRow);
}

export function createMetricSnapshot(input: {
  accountId: string;
  date: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  followers: number;
  uptimeMinutes: number;
}): MetricSnapshot {
  const id = newId('met');
  const created = nowIso();
  const engagementRate = input.views > 0
    ? Number((((input.likes + input.comments + input.shares) / input.views) * 100).toFixed(2))
    : 0;
  db.prepare(`
    INSERT INTO metrics (id, account_id, date, views, likes, comments, shares, followers, engagement_rate, uptime_minutes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.accountId,
    input.date,
    input.views,
    input.likes,
    input.comments,
    input.shares,
    input.followers,
    engagementRate,
    input.uptimeMinutes,
    created
  );
  db.prepare('UPDATE accounts SET followers = ?, avg_engagement_rate = ?, updated_at = ? WHERE id = ?').run(
    input.followers,
    engagementRate,
    created,
    input.accountId
  );
  const row = db.prepare('SELECT * FROM metrics WHERE id = ?').get(id) as Record<string, unknown>;
  return mapMetricRow(row);
}

export function listAuditLogs(limit = 200): AuditLogEntry[] {
  const rows = db
    .prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map(mapAuditRow);
}

export function getDbFileSizeBytes(): number {
  try {
    return fs.statSync(DB_PATH).size;
  } catch {
    return 0;
  }
}

export function getAccountTikTokTokensEnc(id: string): string | null {
  const row = db.prepare('SELECT tiktok_tokens_enc FROM accounts WHERE id = ?').get(id) as
    | { tiktok_tokens_enc: string | null }
    | undefined;
  return row?.tiktok_tokens_enc ?? null;
}

export function saveAccountTikTokConnection(params: {
  id: string;
  openId: string;
  tokensEnc: string;
  expiresAtIso: string;
}): CreatorAccount | null {
  const now = nowIso();
  db.prepare(`
    UPDATE accounts SET
      tiktok_open_id = ?,
      tiktok_tokens_enc = ?,
      connection_status = 'connected',
      configured = 1,
      session_expires_at = ?,
      error_message = NULL,
      last_activity_text = 'Connected via TikTok OAuth',
      last_activity_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(params.openId, params.tokensEnc, params.expiresAtIso, now, now, params.id);
  return getAccount(params.id);
}

export function clearAccountTikTokConnection(id: string): CreatorAccount | null {
  const now = nowIso();
  db.prepare(`
    UPDATE accounts SET
      tiktok_open_id = NULL,
      tiktok_tokens_enc = NULL,
      connection_status = 'disconnected',
      last_activity_text = 'Disconnected TikTok OAuth session',
      last_activity_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(now, now, id);
  db.prepare('DELETE FROM videos WHERE account_id = ?').run(id);
  return getAccount(id);
}

export function applyTikTokSyncedData(params: {
  accountId: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  followers: number;
  totalLikes: number;
  videoCount: number;
  videos: TikTokVideoItem[];
}): { account: CreatorAccount | null; metric: MetricSnapshot | null } {
  const existing = getAccount(params.accountId);
  if (!existing) return { account: null, metric: null };
  const now = nowIso();
  const handle = params.username
    ? (params.username.startsWith('@') ? params.username : `@${params.username}`)
    : existing.handle;
  const profileUrl = params.username
    ? `https://www.tiktok.com/@${params.username.replace(/^@/, '')}`
    : existing.profileUrl;
  const initials = makeInitials(params.displayName, String(existing.slotIndex).padStart(2, '0'));

  const totalViews = params.videos.reduce((s, v) => s + v.views, 0);
  const totalVideoLikes = params.videos.reduce((s, v) => s + v.likes, 0);
  const totalComments = params.videos.reduce((s, v) => s + v.comments, 0);
  const totalShares = params.videos.reduce((s, v) => s + v.shares, 0);
  const engRate =
    totalViews > 0
      ? Number((((totalVideoLikes + totalComments + totalShares) / totalViews) * 100).toFixed(2))
      : existing.avgEngagementRate;

  const upsertVideo = db.prepare(`
    INSERT INTO videos (id, account_id, title, cover_url, share_url, create_time, duration, views, likes, comments, shares)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      cover_url = excluded.cover_url,
      share_url = excluded.share_url,
      views = excluded.views,
      likes = excluded.likes,
      comments = excluded.comments,
      shares = excluded.shares
  `);

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE accounts SET
        display_name = ?,
        handle = ?,
        profile_url = ?,
        avatar_url = ?,
        avatar_initials = ?,
        configured = 1,
        connection_status = 'connected',
        followers = ?,
        total_likes = ?,
        video_count = ?,
        avg_engagement_rate = ?,
        last_synced_at = ?,
        last_activity_text = ?,
        last_activity_at = ?,
        error_message = NULL,
        updated_at = ?
      WHERE id = ?
    `).run(
      params.displayName,
      handle,
      profileUrl,
      params.avatarUrl,
      initials,
      params.followers,
      params.totalLikes,
      params.videoCount,
      engRate,
      now,
      `Synced ${params.followers.toLocaleString()} followers · ${params.videos.length} videos`,
      now,
      now,
      params.accountId
    );

    for (const v of params.videos) {
      upsertVideo.run(
        v.id,
        params.accountId,
        v.title,
        v.coverUrl,
        v.shareUrl,
        v.createTime,
        v.duration,
        v.views,
        v.likes,
        v.comments,
        v.shares
      );
    }
  });
  tx();

  let metric: MetricSnapshot | null = null;
  if (params.videos.length > 0 || params.followers > 0) {
    const today = now.slice(0, 10);
    const existingSnap = db
      .prepare('SELECT id FROM metrics WHERE account_id = ? AND date = ?')
      .get(params.accountId, today) as { id: string } | undefined;
    if (existingSnap) {
      db.prepare(`
        UPDATE metrics SET views = ?, likes = ?, comments = ?, shares = ?, followers = ?, engagement_rate = ?
        WHERE id = ?
      `).run(totalViews, totalVideoLikes, totalComments, totalShares, params.followers, engRate, existingSnap.id);
      const updatedRow = db.prepare('SELECT * FROM metrics WHERE id = ?').get(existingSnap.id) as Record<string, unknown>;
      metric = mapMetricRow(updatedRow);
    } else {
      metric = createMetricSnapshot({
        accountId: params.accountId,
        date: today,
        views: totalViews,
        likes: totalVideoLikes,
        comments: totalComments,
        shares: totalShares,
        followers: params.followers,
        uptimeMinutes: Math.round(existing.elapsedSeconds / 60),
      });
    }
  }

  return { account: getAccount(params.accountId), metric };
}

export function listAccountVideos(accountId: string): TikTokVideoItem[] {
  const rows = db
    .prepare('SELECT * FROM videos WHERE account_id = ? ORDER BY create_time DESC')
    .all(accountId) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    accountId: String(r.account_id),
    title: String(r.title),
    coverUrl: String(r.cover_url ?? ''),
    shareUrl: String(r.share_url ?? ''),
    createTime: Number(r.create_time ?? 0),
    duration: Number(r.duration ?? 0),
    views: Number(r.views ?? 0),
    likes: Number(r.likes ?? 0),
    comments: Number(r.comments ?? 0),
    shares: Number(r.shares ?? 0),
  }));
}
