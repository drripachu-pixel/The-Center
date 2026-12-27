export type ConnectionStatus = 'connected' | 'pending' | 'expiring' | 'disconnected';
export type SessionState = 'idle' | 'running' | 'paused' | 'stopped';
export type WorkflowMode =
  | 'Idle'
  | 'Content Review'
  | 'Comment Triage'
  | 'Analytics Sync'
  | 'Drafting'
  | 'Schedule Prep';

export type CommentStatus = 'draft' | 'pending_approval' | 'approved' | 'posted' | 'archived';

export interface CreatorAccount {
  id: string;
  slotIndex: number;
  displayName: string;
  handle: string;
  niche: string;
  googleEmail: string;
  browserProfile: string;
  profileUrl: string;
  avatarUrl: string | null;
  avatarInitials: string;
  avatarTone: string;
  configured: boolean;
  connectionStatus: ConnectionStatus;
  sessionExpiresAt: string;
  workflowMode: WorkflowMode;
  sessionState: SessionState;
  targetDurationMinutes: number;
  elapsedSeconds: number;
  sessionStartedAt: string | null;
  lastActivityText: string;
  lastActivityAt: string;
  errorMessage: string | null;
  notes: string;
  hasPrivateNote: boolean;
  followers: number;
  videoCount: number;
  totalLikes: number;
  avgEngagementRate: number;
  tiktokConnected: boolean;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TikTokVideoItem {
  id: string;
  accountId: string;
  title: string;
  coverUrl: string;
  shareUrl: string;
  createTime: number;
  duration: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
}

export interface TikTokConfigStatus {
  configured: boolean;
  redirectUri: string;
}

export interface ScheduleItem {
  id: string;
  accountId: string;
  title: string;
  workflowMode: WorkflowMode;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  days: string[]; // ['Mon', 'Tue', ...]
  enabled: boolean;
  createdAt: string;
}

export interface CommentItem {
  id: string;
  accountId: string;
  videoTitle: string;
  videoUrl: string;
  body: string;
  tone: string;
  source: 'manual' | 'template' | 'ai';
  status: CommentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CommentTemplate {
  id: string;
  name: string;
  category: string;
  body: string;
  createdAt: string;
}

export interface MetricSnapshot {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  views: number;
  likes: number;
  comments: number;
  shares: number;
  followers: number;
  engagementRate: number;
  uptimeMinutes: number;
  createdAt: string;
}

export type AuditCategory =
  | 'account'
  | 'session'
  | 'schedule'
  | 'comment'
  | 'analytics'
  | 'security'
  | 'system';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  category: AuditCategory;
  targetId: string | null;
  targetLabel: string;
  action: string;
  details: string;
}

export interface SystemMetrics {
  hostname: string;
  platform: string;
  nodeVersion: string;
  uptimeSeconds: number;
  cpuLoad1m: number;
  cpuCount: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  dbSizeBytes: number;
  wsClients: number;
  activeSessions: number;
  vaultKeyPersistent: boolean;
  sampledAt: string;
}

export interface SecurityStatus {
  passcodeConfigured: boolean;
  envPasscodeActive: boolean;
  isLocked: boolean;
  authenticated: boolean;
  vaultKeySource: 'env' | 'generated_local' | 'ephemeral';
  expiringSoonCount: number;
  expiredCount: number;
}

export interface AppBootstrapPayload {
  accounts: CreatorAccount[];
  schedules: ScheduleItem[];
  comments: CommentItem[];
  templates: CommentTemplate[];
  metrics: MetricSnapshot[];
  auditLogs: AuditLogEntry[];
  system: SystemMetrics;
  security: SecurityStatus;
}

export type WsEvent =
  | { type: 'init'; payload: AppBootstrapPayload }
  | { type: 'account:updated'; payload: CreatorAccount }
  | { type: 'account:created'; payload: CreatorAccount }
  | { type: 'account:deleted'; payload: { id: string } }
  | { type: 'accounts:bulk'; payload: CreatorAccount[] }
  | { type: 'schedule:created'; payload: ScheduleItem }
  | { type: 'schedule:updated'; payload: ScheduleItem }
  | { type: 'schedule:deleted'; payload: { id: string } }
  | { type: 'comment:created'; payload: CommentItem }
  | { type: 'comment:updated'; payload: CommentItem }
  | { type: 'comment:deleted'; payload: { id: string } }
  | { type: 'template:created'; payload: CommentTemplate }
  | { type: 'template:deleted'; payload: { id: string } }
  | { type: 'metric:created'; payload: MetricSnapshot }
  | { type: 'metrics:bulk'; payload: MetricSnapshot[] }
  | { type: 'audit:created'; payload: AuditLogEntry }
  | { type: 'system:metrics'; payload: SystemMetrics }
  | { type: 'security:updated'; payload: SecurityStatus };

export type BrowserSlotStatus = 'stopped' | 'starting' | 'running' | 'error';
export type BrowserAspectRatio = '16:9' | '9:16';

export interface BrowserSlotState {
  accountId: string;
  status: BrowserSlotStatus;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  hasSavedSession: boolean;
  popupCount: number;
  error: string | null;
  aspectRatio: BrowserAspectRatio;
  viewportWidth: number;
  viewportHeight: number;
  updatedAt: string;
}

export type BrowserInputAction =
  | { kind: 'down' | 'up'; x: number; y: number; button: 'left' | 'middle' | 'right'; clickCount: number }
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle' }
  | { kind: 'dblclick'; x: number; y: number }
  | { kind: 'move'; x: number; y: number }
  | { kind: 'wheel'; deltaX: number; deltaY: number }
  | { kind: 'type'; text: string }
  | { kind: 'key'; key: string }
  | { kind: 'navigate'; url: string }
  | { kind: 'back' }
  | { kind: 'forward' }
  | { kind: 'reload' }
  | { kind: 'close_popup' };

export type BrowserWsServerEvent =
  | { type: 'browser:states'; payload: BrowserSlotState[] }
  | { type: 'browser:state'; payload: BrowserSlotState }
  | { type: 'browser:frame'; accountId: string; data: string; ts: number }
  | { type: 'browser:error'; accountId: string; error: string };

export type BrowserWsClientEvent =
  | { type: 'subscribe'; accountId: string; mode: 'thumb' | 'full' }
  | { type: 'unsubscribe'; accountId: string }
  | { type: 'input'; accountId: string; action: BrowserInputAction };

