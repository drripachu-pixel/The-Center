import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  Download,
  LayoutGrid,
  Menu,
  MessageSquareText,
  Monitor,
  OctagonX,
  Pause,
  Play,
  Plus,
  Search,
  Shield,
  Smartphone,
  X,
} from 'lucide-react';
import type {
  AppBootstrapPayload,
  AuditLogEntry,
  BrowserAspectRatio,
  BrowserSlotState,
  CommentItem,
  CommentTemplate,
  ConnectionStatus,
  CreatorAccount,
  MetricSnapshot,
  ScheduleItem,
  SecurityStatus,
  SystemMetrics,
  TikTokConfigStatus,
  WorkflowMode,
  WsEvent,
} from './shared/types';
import { apiRequest } from './lib/api';
import { useBrowserStream } from './lib/useBrowserStream';
import { AccountCard } from './components/AccountCard';
import { AccountDrawer } from './components/AccountDrawer';
import { BrowserModal } from './components/BrowserModal';
import { AddAccountModal } from './components/AddAccountModal';
import { SchedulesView } from './components/SchedulesView';
import { CommentsView } from './components/CommentsView';
import { AnalyticsView } from './components/AnalyticsView';
import { SecurityView } from './components/SecurityView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

type ViewId = 'command' | 'schedules' | 'comments' | 'analytics' | 'security';

const NAV_ITEMS: { id: ViewId; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'command', label: 'Command Center', icon: LayoutGrid },
  { id: 'schedules', label: 'Schedules', icon: CalendarClock },
  { id: 'comments', label: 'Comments', icon: MessageSquareText },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'security', label: 'Security', icon: Shield },
];

const VIEW_TITLES: Record<ViewId, string> = {
  command: 'Command Center',
  schedules: 'Runtime & Schedules',
  comments: 'Comment Workspace',
  analytics: 'Analytics',
  security: 'Security & Audit Logs',
};

function upsertById<T extends { id: string }>(items: T[], next: T, prepend = false): T[] {
  const exists = items.some((item) => item.id === next.id);
  if (exists) {
    return items.map((item) => (item.id === next.id ? next : item));
  }
  return prepend ? [next, ...items] : [...items, next];
}

export default function App() {
  const [view, setView] = useState<ViewId>('command');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const [accounts, setAccounts] = useState<CreatorAccount[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [templates, setTemplates] = useState<CommentTemplate[]>([]);
  const [metrics, setMetrics] = useState<MetricSnapshot[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [system, setSystem] = useState<SystemMetrics | null>(null);
  const [security, setSecurity] = useState<SecurityStatus>({
    passcodeConfigured: false,
    envPasscodeActive: false,
    isLocked: false,
    authenticated: true,
    vaultKeySource: 'ephemeral',
    expiringSoonCount: 0,
    expiredCount: 0,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ConnectionStatus>('all');
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [expandedBrowserId, setExpandedBrowserId] = useState<string | null>(null);
  const [browserBulkBusy, setBrowserBulkBusy] = useState(false);
  const [defaultAspectRatio, setDefaultAspectRatio] = useState<BrowserAspectRatio>(() => {
    try {
      return window.localStorage.getItem('pulsedeck_default_ratio') === '9:16' ? '9:16' : '16:9';
    } catch {
      return '16:9';
    }
  });
  const [slotRatios, setSlotRatios] = useState<Record<string, BrowserAspectRatio>>(() => {
    try {
      const raw = window.localStorage.getItem('pulsedeck_slot_ratios');
      return raw ? (JSON.parse(raw) as Record<string, BrowserAspectRatio>) : {};
    } catch {
      return {};
    }
  });
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [tiktokConfig, setTiktokConfig] = useState<TikTokConfigStatus | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string, tone: 'info' | 'error' = 'info') => {
    setToast({ msg, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  const browserStream = useBrowserStream(useCallback((msg: string) => notify(msg, 'error'), [notify]));

  const applyBootstrap = useCallback((data: AppBootstrapPayload) => {
    setAccounts(data.accounts);
    setSchedules(data.schedules);
    setComments(data.comments);
    setTemplates(data.templates);
    setMetrics(data.metrics);
    setAuditLogs(data.auditLogs);
    setSystem(data.system);
    setSecurity(data.security);
    setLoading(false);
    setLoadError(null);
  }, []);

  // Subscribe all slots for thumbnail live frames
  const accountIdsKey = useMemo(() => accounts.map((a) => a.id).join(','), [accounts]);
  useEffect(() => {
    if (!accountIdsKey) return;
    const ids = accountIdsKey.split(',').filter(Boolean);
    for (const id of ids) {
      browserStream.subscribe(id, 'thumb');
    }
    return () => {
      for (const id of ids) {
        browserStream.unsubscribe(id);
      }
    };
  }, [accountIdsKey, browserStream.subscribe, browserStream.unsubscribe]);

  // Initial HTTP fetch for reliable boot + optional TikTok OAuth config check
  useEffect(() => {
    let cancelled = false;
    apiRequest<AppBootstrapPayload>('/api/bootstrap')
      .then((data) => {
        if (!cancelled) applyBootstrap(data);
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setLoadError(err.message);
          setLoading(false);
        }
      });
    apiRequest<TikTokConfigStatus>('/api/tiktok/config')
      .then((cfg) => {
        if (!cancelled) setTiktokConfig(cfg);
      })
      .catch(() => {
        // leave null
      });
    return () => {
      cancelled = true;
    };
  }, [applyBootstrap]);

  const getSlotRatio = useCallback(
    (accountId: string): BrowserAspectRatio =>
      browserStream.states[accountId]?.status === 'running'
        ? browserStream.states[accountId].aspectRatio
        : (slotRatios[accountId] ?? browserStream.states[accountId]?.aspectRatio ?? defaultAspectRatio),
    [browserStream.states, slotRatios, defaultAspectRatio]
  );

  const handleToggleAspectRatio = useCallback(
    async (accountId: string, ratio: BrowserAspectRatio) => {
      setSlotRatios((prev) => {
        const next = { ...prev, [accountId]: ratio };
        try {
          window.localStorage.setItem('pulsedeck_slot_ratios', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      try {
        const state = await apiRequest<BrowserSlotState>(
          `/api/accounts/${accountId}/browser/viewport`,
          {
            method: 'POST',
            body: JSON.stringify({ aspectRatio: ratio }),
          }
        );
        browserStream.upsertState(state);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to switch view mode.', 'error');
      }
    },
    [browserStream, notify]
  );

  const handleSetAllAspectRatio = useCallback(
    async (ratio: BrowserAspectRatio) => {
      setDefaultAspectRatio(ratio);
      const next: Record<string, BrowserAspectRatio> = {};
      for (const acc of accounts) next[acc.id] = ratio;
      setSlotRatios(next);
      try {
        window.localStorage.setItem('pulsedeck_default_ratio', ratio);
        window.localStorage.setItem('pulsedeck_slot_ratios', JSON.stringify(next));
      } catch {
        // ignore
      }
      try {
        const res = await apiRequest<{ browsers: BrowserSlotState[] }>('/api/browsers/viewport', {
          method: 'POST',
          body: JSON.stringify({ aspectRatio: ratio }),
        });
        for (const s of res.browsers) browserStream.upsertState(s);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to switch all views.', 'error');
      }
    },
    [accounts, browserStream, notify]
  );

  // Browser control handlers
  const handleStartBrowser = useCallback(
    async (accountId: string, url?: string, ratio?: BrowserAspectRatio) => {
      const targetRatio = ratio ?? slotRatios[accountId] ?? defaultAspectRatio;
      try {
        const state = await apiRequest<BrowserSlotState>(
          `/api/accounts/${accountId}/browser/start`,
          {
            method: 'POST',
            body: JSON.stringify({ url, aspectRatio: targetRatio }),
          }
        );
        browserStream.upsertState(state);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to start browser.', 'error');
      }
    },
    [browserStream, notify, slotRatios, defaultAspectRatio]
  );

  const handleStopBrowser = useCallback(
    async (accountId: string) => {
      try {
        const state = await apiRequest<BrowserSlotState>(
          `/api/accounts/${accountId}/browser/stop`,
          { method: 'POST' }
        );
        browserStream.upsertState(state);
        browserStream.clearFrame(accountId);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to stop browser.', 'error');
      }
    },
    [browserStream, notify]
  );

  const handleNavigateBrowser = useCallback(
    async (accountId: string, url: string) => {
      try {
        const state = await apiRequest<BrowserSlotState>(
          `/api/accounts/${accountId}/browser/navigate`,
          {
            method: 'POST',
            body: JSON.stringify({ url }),
          }
        );
        browserStream.upsertState(state);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to navigate browser.', 'error');
      }
    },
    [browserStream, notify]
  );

  const handleBrowserAction = useCallback(
    async (
      accountId: string,
      action: 'back' | 'forward' | 'reload' | 'clear_session'
    ) => {
      try {
        const state = await apiRequest<BrowserSlotState>(
          `/api/accounts/${accountId}/browser/action`,
          {
            method: 'POST',
            body: JSON.stringify({ action }),
          }
        );
        browserStream.upsertState(state);
        if (action === 'clear_session') {
          notify('Cleared saved cookies and storage for this browser.');
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Browser action failed.', 'error');
      }
    },
    [browserStream, notify]
  );

  const handleBulkBrowsers = useCallback(
    async (action: 'start_all' | 'stop_all') => {
      setBrowserBulkBusy(true);
      try {
        const res = await apiRequest<{ browsers: BrowserSlotState[] }>(
          '/api/browsers/bulk',
          {
            method: 'POST',
            body: JSON.stringify({ action, aspectRatio: defaultAspectRatio }),
          }
        );
        for (const s of res.browsers) {
          browserStream.upsertState(s);
          if (action === 'stop_all') browserStream.clearFrame(s.accountId);
        }
        notify(action === 'start_all' ? 'Launching all browsers...' : 'Stopped all browsers.');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Bulk browser action failed.', 'error');
      } finally {
        setBrowserBulkBusy(false);
      }
    },
    [browserStream, notify, defaultAspectRatio]
  );

  // Strict same-origin OAuth popup completion listener (optional, accessible inside Manage drawer)
  useEffect(() => {
    const stopPolling = () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        notify('TikTok account connected and synced.');
        apiRequest<AppBootstrapPayload>('/api/bootstrap')
          .then(applyBootstrap)
          .catch(() => {});
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        notify(event.data?.error || 'TikTok connection failed.', 'error');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [applyBootstrap, notify]);

  const handleConnectTikTok = useCallback(
    async (account: CreatorAccount) => {
      if (!tiktokConfig?.configured) {
        notify(
          'Add TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET in Settings > Secrets first.',
          'error'
        );
        return;
      }
      try {
        const res = await fetch(`/api/auth/url?accountId=${encodeURIComponent(account.id)}`, {
          credentials: 'include',
        });
        const data = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !data.url) {
          throw new Error(data.error || 'Could not start TikTok OAuth flow.');
        }
        const popup = window.open(data.url, 'tiktok_oauth_popup', 'width=600,height=720');
        if (!popup) {
          notify('Popup blocked. Allow popups for this site.', 'error');
          return;
        }
        popupRef.current = popup;
        if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = window.setInterval(() => {
          if (!popup.closed) return;
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          popupRef.current = null;
          apiRequest<AppBootstrapPayload>('/api/bootstrap')
            .then(applyBootstrap)
            .catch(() => {});
        }, 500);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to start TikTok sign-in.', 'error');
      }
    },
    [tiktokConfig, applyBootstrap, notify]
  );

  const handleSyncTikTok = useCallback(
    async (account: CreatorAccount) => {
      try {
        const res = await apiRequest<{
          account: CreatorAccount | null;
          videos: unknown[];
          warnings: string[];
        }>(`/api/accounts/${account.id}/sync-tiktok`, { method: 'POST' });
        if (res.account) {
          setAccounts((prev) => upsertById(prev, res.account!));
        }
        if (res.warnings?.length) {
          notify(`Synced with notice: ${res.warnings[0]}`);
        } else {
          notify(`Synced ${res.videos.length} videos from ${res.account?.handle ?? account.handle}.`);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'TikTok sync failed.', 'error');
      }
    },
    [notify]
  );

  // Real-time WebSocket sync with auto-reconnect
  useEffect(() => {
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws`;
      socket = new WebSocket(url);

      socket.onopen = () => {
        if (!closed) setWsConnected(true);
      };

      socket.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as WsEvent;
          switch (msg.type) {
            case 'init':
              applyBootstrap(msg.payload);
              break;
            case 'account:created':
            case 'account:updated':
              setAccounts((prev) => upsertById(prev, msg.payload));
              break;
            case 'account:deleted':
              setAccounts((prev) => prev.filter((a) => a.id !== msg.payload.id));
              break;
            case 'accounts:bulk':
              setAccounts(msg.payload);
              break;
            case 'schedule:created':
            case 'schedule:updated':
              setSchedules((prev) => upsertById(prev, msg.payload, msg.type === 'schedule:created'));
              break;
            case 'schedule:deleted':
              setSchedules((prev) => prev.filter((s) => s.id !== msg.payload.id));
              break;
            case 'comment:created':
            case 'comment:updated':
              setComments((prev) => upsertById(prev, msg.payload, msg.type === 'comment:created'));
              break;
            case 'comment:deleted':
              setComments((prev) => prev.filter((c) => c.id !== msg.payload.id));
              break;
            case 'template:created':
              setTemplates((prev) => upsertById(prev, msg.payload, true));
              break;
            case 'template:deleted':
              setTemplates((prev) => prev.filter((t) => t.id !== msg.payload.id));
              break;
            case 'metric:created':
              setMetrics((prev) => upsertById(prev, msg.payload));
              break;
            case 'metrics:bulk':
              setMetrics(msg.payload);
              break;
            case 'audit:created':
              setAuditLogs((prev) => upsertById(prev, msg.payload, true).slice(0, 200));
              break;
            case 'system:metrics':
              setSystem(msg.payload);
              break;
            case 'security:updated':
              setSecurity((prev) => ({
                ...msg.payload,
                authenticated: prev.authenticated && !msg.payload.isLocked ? true : msg.payload.authenticated,
              }));
              break;
          }
        } catch {
          // ignore malformed frames
        }
      };

      socket.onclose = () => {
        if (!closed) {
          setWsConnected(false);
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [applyBootstrap]);

  // Smooth display tick derived from server timestamps
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const handleSessionAction = async (
    id: string,
    action: 'start' | 'pause' | 'stop' | 'reset',
    workflowMode?: WorkflowMode
  ) => {
    setBusyAccountId(id);
    try {
      const updated = await apiRequest<CreatorAccount>(`/api/accounts/${id}/session`, {
        method: 'POST',
        body: JSON.stringify({ action, workflowMode }),
      });
      setAccounts((prev) => upsertById(prev, updated));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Session action failed.', 'error');
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleBulkAction = async (action: 'start_all' | 'pause_all' | 'stop_all') => {
    setBulkBusy(true);
    try {
      const updated = await apiRequest<CreatorAccount[]>('/api/accounts/bulk-session', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setAccounts(updated);
      const label =
        action === 'start_all'
          ? 'Started all available sessions.'
          : action === 'pause_all'
            ? 'Paused all active sessions.'
            : 'Stopped all sessions.';
      notify(label);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Master action failed.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const pendingCommentsByAccount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of comments) {
      if (c.status === 'pending_approval' || c.status === 'draft') {
        counts.set(c.accountId, (counts.get(c.accountId) ?? 0) + 1);
      }
    }
    return counts;
  }, [comments]);

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (statusFilter !== 'all' && acc.connectionStatus !== statusFilter) return false;
      if (
        q &&
        !`${acc.displayName} ${acc.handle} ${acc.niche} ${acc.googleEmail} ${acc.browserProfile}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [accounts, searchQuery, statusFilter]);

  const configuredCount = accounts.filter((a) => a.configured).length;
  const activeCount = accounts.filter((a) => a.sessionState === 'running').length;
  const runningBrowsersCount = useMemo(
    () => accounts.filter((a) => browserStream.states[a.id]?.status === 'running').length,
    [accounts, browserStream.states]
  );
  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) ?? null;
  const expandedBrowserAccount = accounts.find((a) => a.id === expandedBrowserId) ?? null;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0E131B] border-r border-[#222B38] w-60 shrink-0">
      <div className="h-16 px-5 border-b border-[#222B38] flex items-center justify-between">
        <span className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap">
          PulseDeck
        </span>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-100"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setView(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#171E29] text-slate-100'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#141A24]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-[#222B38] space-y-1.5 text-xs">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`w-1.5 h-1.5 rounded-full ${wsConnected ? 'bg-emerald-400' : 'bg-amber-400'}`}
          />
          <span className="text-slate-300">
            {wsConnected ? 'Live sync connected' : 'Reconnecting...'}
          </span>
        </div>
        <p className="text-slate-500 font-mono tabular-nums">
          {accounts.length} profiles · {activeCount} active
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block sticky top-0 h-screen">{sidebarContent}</aside>

      {/* Mobile sidebar drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileNavOpen(false)} />
          <div className="relative h-full">{sidebarContent}</div>
        </div>
      )}

      {/* Main viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar */}
        <header className="h-16 px-4 sm:px-6 border-b border-[#222B38] bg-[#0A0D12]/95 sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:bg-[#171E29]"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-semibold text-slate-100 truncate">
              {VIEW_TITLES[view]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <a
              href="/api/download-app"
              download="pulsedeck-desktop.zip"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#11161E] border border-[#222B38] hover:border-blue-500/40 text-slate-200 hover:text-white text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Download App</span>
            </a>
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Account
            </button>
          </div>
        </header>

        {/* Inline lock notice if locked */}
        {security.isLocked && !security.authenticated && view !== 'security' && (
          <div className="px-4 sm:px-6 py-2.5 bg-amber-500/10 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-amber-300">
              Console is locked. Enter your administrator passcode to modify accounts or sessions.
            </span>
            <button
              type="button"
              onClick={() => setView('security')}
              className="text-amber-200 underline hover:text-white font-medium whitespace-nowrap"
            >
              Unlock in Security
            </button>
          </div>
        )}

        {/* Content */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-72 bg-[#11161E] border border-[#222B38] rounded-xl animate-pulse"
                />
              ))}
            </div>
          ) : loadError ? (
            <div className="bg-[#11161E] border border-red-500/30 rounded-xl p-6 text-sm text-red-300">
              Failed to load workspace: {loadError}
            </div>
          ) : view === 'command' ? (
            <div className="space-y-6">
              {/* Browser controls & overview */}
              <div className="space-y-3 pb-4 border-b border-[#222B38]">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 tabular-nums">
                    <span>
                      <strong className="text-emerald-400 font-mono">{runningBrowsersCount} / {accounts.length}</strong> browsers live
                    </span>
                    <span aria-hidden="true" className="text-slate-700">·</span>
                    <span>
                      <strong className="text-slate-100 font-mono">{configuredCount}</strong> labeled slots
                    </span>
                    <span aria-hidden="true" className="text-slate-700">·</span>
                    <span>
                      <strong className="text-blue-400 font-mono">{activeCount}</strong> timers running
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 sm:flex-none sm:w-52">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter slots..."
                        className="w-full bg-[#11161E] border border-[#222B38] rounded-lg pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as 'all' | ConnectionStatus)}
                      className="bg-[#11161E] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="all">All Statuses</option>
                      <option value="connected">Connected</option>
                      <option value="pending">Pending</option>
                      <option value="expiring">Expiring soon</option>
                      <option value="disconnected">Disconnected</option>
                    </select>

                    <div className="flex flex-wrap items-center gap-1.5 pl-1">
                      <div className="inline-flex rounded-lg bg-[#11161E] border border-[#222B38] p-0.5">
                        <button
                          type="button"
                          onClick={() => handleSetAllAspectRatio('16:9')}
                          title="Switch all browsers to 16:9 desktop view"
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                            defaultAspectRatio === '16:9'
                              ? 'bg-[#1F2937] text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <Monitor className="w-3.5 h-3.5" />
                          16:9
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetAllAspectRatio('9:16')}
                          title="Switch all browsers to 9:16 vertical mobile view"
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                            defaultAspectRatio === '9:16'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          9:16
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={browserBulkBusy}
                        onClick={() => handleBulkBrowsers('start_all')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Launch All
                      </button>
                      <button
                        type="button"
                        disabled={browserBulkBusy || runningBrowsersCount === 0}
                        onClick={() => handleBulkBrowsers('stop_all')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#11161E] border border-[#222B38] hover:border-red-500/40 text-xs font-medium text-red-300 whitespace-nowrap disabled:opacity-50"
                      >
                        <OctagonX className="w-3.5 h-3.5" />
                        Stop All
                      </button>
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => handleBulkAction('pause_all')}
                        className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#11161E] border border-[#222B38] hover:border-amber-500/40 text-xs font-medium text-slate-300 whitespace-nowrap disabled:opacity-50"
                        title="Pause all session timers"
                      >
                        <Pause className="w-3.5 h-3.5 text-amber-400" />
                        Pause Timers
                      </button>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-400">
                  Switch any browser or the entire grid between 16:9 desktop and 9:16 vertical views. Click any live screen to interact full-size.
                </p>
              </div>

              {/* 8-Panel Live Browser Grid */}
              {filteredAccounts.length === 0 ? (
                <div className="bg-[#11161E] border border-[#222B38] rounded-xl py-16 px-4 text-center space-y-3">
                  <p className="text-sm text-slate-300">No browser slots match your filter.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setStatusFilter('all');
                    }}
                    className="px-4 py-2 rounded-lg bg-[#171E29] border border-[#222B38] text-xs text-slate-200 hover:border-[#2E3A4B]"
                  >
                    Clear Filters
                  </button>
                </div>
              ) : (
                <div
                  className={`grid gap-4 ${
                    defaultAspectRatio === '9:16'
                      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                      : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'
                  }`}
                >
                  {filteredAccounts.map((acc) => (
                    <AccountCard
                      key={acc.id}
                      account={acc}
                      browserState={browserStream.states[acc.id]}
                      stream={browserStream}
                      nowMs={nowMs}
                      busy={bulkBusy || busyAccountId === acc.id}
                      aspectRatio={getSlotRatio(acc.id)}
                      onToggleAspectRatio={handleToggleAspectRatio}
                      onStartBrowser={handleStartBrowser}
                      onStopBrowser={handleStopBrowser}
                      onExpandBrowser={(account) => setExpandedBrowserId(account.id)}
                      onSessionAction={handleSessionAction}
                      onInspect={(account) => setSelectedAccountId(account.id)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : view === 'schedules' ? (
            <SchedulesView
              accounts={accounts}
              schedules={schedules}
              system={system}
              onScheduleCreated={(item) => setSchedules((prev) => upsertById(prev, item, true))}
              onScheduleUpdated={(item) => setSchedules((prev) => upsertById(prev, item))}
              onScheduleDeleted={(id) => setSchedules((prev) => prev.filter((s) => s.id !== id))}
              onEmergencyStop={() => handleBulkAction('stop_all')}
              onInspectAccount={(account) => setSelectedAccountId(account.id)}
              onNotify={notify}
            />
          ) : view === 'comments' ? (
            <CommentsView
              accounts={accounts}
              comments={comments}
              templates={templates}
              onCommentCreated={(item) => setComments((prev) => upsertById(prev, item, true))}
              onCommentUpdated={(item) => setComments((prev) => upsertById(prev, item))}
              onCommentDeleted={(id) => setComments((prev) => prev.filter((c) => c.id !== id))}
              onTemplateCreated={(tpl) => setTemplates((prev) => upsertById(prev, tpl, true))}
              onTemplateDeleted={(id) => setTemplates((prev) => prev.filter((t) => t.id !== id))}
              onNotify={notify}
            />
          ) : view === 'analytics' ? (
            <AnalyticsView
              accounts={accounts}
              metrics={metrics}
              onMetricCreated={(snap) => setMetrics((prev) => upsertById(prev, snap))}
              onNotify={notify}
            />
          ) : (
            <SecurityView
              security={security}
              auditLogs={auditLogs}
              onSecurityUpdated={setSecurity}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Drawers & Modals */}
      <AccountDrawer
        account={selectedAccount}
        nowMs={nowMs}
        comments={comments}
        auditLogs={auditLogs}
        onClose={() => setSelectedAccountId(null)}
        onUpdated={(updated) => setAccounts((prev) => upsertById(prev, updated))}
        onDeleted={(id) => setAccounts((prev) => prev.filter((a) => a.id !== id))}
        onConnectTikTok={handleConnectTikTok}
        onSyncTikTok={handleSyncTikTok}
        onNotify={notify}
      />

      <BrowserModal
        account={expandedBrowserAccount}
        browserState={expandedBrowserAccount ? browserStream.states[expandedBrowserAccount.id] : undefined}
        stream={browserStream}
        aspectRatio={expandedBrowserAccount ? getSlotRatio(expandedBrowserAccount.id) : defaultAspectRatio}
        onToggleAspectRatio={handleToggleAspectRatio}
        onClose={() => setExpandedBrowserId(null)}
        onStart={handleStartBrowser}
        onStop={handleStopBrowser}
        onNavigate={handleNavigateBrowser}
        onAction={handleBrowserAction}
        onInput={browserStream.sendInput}
      />

      <AddAccountModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onCreated={(created) => setAccounts((prev) => upsertById(prev, created))}
        onNotify={notify}
      />

      {/* Toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg border text-xs font-medium transition-opacity ${
            toast.tone === 'error'
              ? 'bg-[#2A1416] border-red-500/40 text-red-200'
              : 'bg-[#141C28] border-[#2E3A4B] text-slate-100'
          }`}
        >
          {toast.msg}
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
}
