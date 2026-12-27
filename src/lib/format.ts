import type { CreatorAccount } from '../shared/types';

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

export function getLiveElapsedSeconds(account: CreatorAccount, nowMs: number): number {
  if (account.sessionState === 'running' && account.sessionStartedAt) {
    const startMs = Date.parse(account.sessionStartedAt);
    if (Number.isFinite(startMs)) {
      return account.elapsedSeconds + Math.max(0, Math.floor((nowMs - startMs) / 1000));
    }
  }
  return account.elapsedSeconds;
}

export function getDaysUntil(iso: string): number {
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return 0;
  return Math.ceil((target - Date.now()) / (1000 * 60 * 60 * 24));
}

export function formatCompactNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return num.toLocaleString();
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

export function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export function connectionLabel(status: CreatorAccount['connectionStatus']): {
  text: string;
  colorClass: string;
} {
  switch (status) {
    case 'connected':
      return { text: 'Connected', colorClass: 'text-emerald-400' };
    case 'expiring':
      return { text: 'Expiring soon', colorClass: 'text-amber-400' };
    case 'pending':
      return { text: 'Pending auth', colorClass: 'text-sky-400' };
    case 'disconnected':
      return { text: 'Disconnected', colorClass: 'text-red-400' };
  }
}

export function sessionStateLabel(state: CreatorAccount['sessionState']): {
  text: string;
  colorClass: string;
} {
  switch (state) {
    case 'running':
      return { text: 'Active', colorClass: 'text-emerald-400' };
    case 'paused':
      return { text: 'Paused', colorClass: 'text-amber-400' };
    case 'stopped':
      return { text: 'Stopped', colorClass: 'text-red-400' };
    case 'idle':
      return { text: 'Idle', colorClass: 'text-slate-400' };
  }
}
