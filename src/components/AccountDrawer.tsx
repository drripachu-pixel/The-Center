import { useEffect, useState } from 'react';
import { ExternalLink, Link2, Lock, RefreshCw, Save, Trash2, Unlink, X } from 'lucide-react';
import type {
  AuditLogEntry,
  CommentItem,
  ConnectionStatus,
  CreatorAccount,
  TikTokVideoItem,
  WorkflowMode,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatCompactNumber, formatDuration, formatRelativeTime, getLiveElapsedSeconds } from '../lib/format';
import { AccountAvatar } from './AccountAvatar';

const WORKFLOW_OPTIONS: WorkflowMode[] = [
  'Idle',
  'Content Review',
  'Comment Triage',
  'Analytics Sync',
  'Drafting',
  'Schedule Prep',
];

const CONNECTION_OPTIONS: { value: ConnectionStatus; label: string }[] = [
  { value: 'connected', label: 'Connected' },
  { value: 'pending', label: 'Pending auth' },
  { value: 'expiring', label: 'Expiring soon' },
  { value: 'disconnected', label: 'Disconnected' },
];

interface AccountDrawerProps {
  account: CreatorAccount | null;
  nowMs: number;
  comments: CommentItem[];
  auditLogs: AuditLogEntry[];
  onClose: () => void;
  onUpdated: (acc: CreatorAccount) => void;
  onDeleted: (id: string) => void;
  onConnectTikTok: (account: CreatorAccount) => void;
  onSyncTikTok: (account: CreatorAccount) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function AccountDrawer({
  account,
  nowMs,
  comments,
  auditLogs,
  onClose,
  onUpdated,
  onDeleted,
  onConnectTikTok,
  onSyncTikTok,
  onNotify,
}: AccountDrawerProps) {
  const [tab, setTab] = useState<'videos' | 'profile' | 'vault' | 'history'>('profile');
  const [videos, setVideos] = useState<TikTokVideoItem[]>([]);
  const [videosLoading, setVideosLoading] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [niche, setNiche] = useState('');
  const [googleEmail, setGoogleEmail] = useState('');
  const [browserProfile, setBrowserProfile] = useState('');
  const [profileUrl, setProfileUrl] = useState('');
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connected');
  const [expiresDate, setExpiresDate] = useState('');
  const [targetDurationMinutes, setTargetDurationMinutes] = useState(60);
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>('Idle');
  const [notes, setNotes] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [saving, setSaving] = useState(false);

  // Encrypted private note state
  const [privateNote, setPrivateNote] = useState('');
  const [vaultLoaded, setVaultLoaded] = useState(false);
  const [vaultKeySource, setVaultKeySource] = useState<'env' | 'ephemeral'>('ephemeral');
  const [vaultSaving, setVaultSaving] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!account) return;
    setDisplayName(account.configured ? account.displayName : '');
    setHandle(account.configured ? account.handle : '');
    setNiche(account.configured ? account.niche : '');
    setGoogleEmail(account.googleEmail);
    setBrowserProfile(account.browserProfile);
    setProfileUrl(account.configured ? account.profileUrl : '');
    setConnectionStatus(account.connectionStatus);
    setExpiresDate(account.sessionExpiresAt.slice(0, 10));
    setTargetDurationMinutes(account.targetDurationMinutes);
    setWorkflowMode(account.workflowMode);
    setNotes(account.notes);
    setErrorMessage(account.errorMessage ?? '');
    setConfirmDelete(false);
    setVaultLoaded(false);
    setPrivateNote('');
  }, [account]);

  useEffect(() => {
    if (!account || tab !== 'vault' || vaultLoaded) return;
    let active = true;
    apiRequest<{ note: string; vaultKeySource: 'env' | 'ephemeral' }>(
      `/api/accounts/${account.id}/private-note`
    )
      .then((res) => {
        if (!active) return;
        setPrivateNote(res.note);
        setVaultKeySource(res.vaultKeySource);
        setVaultLoaded(true);
      })
      .catch((err: Error) => {
        if (!active) return;
        onNotify(err.message, 'error');
      });
    return () => {
      active = false;
    };
  }, [account, tab, vaultLoaded, onNotify]);

  useEffect(() => {
    if (!account || tab !== 'videos') return;
    let active = true;
    setVideosLoading(true);
    apiRequest<{ videos: TikTokVideoItem[] }>(`/api/accounts/${account.id}/videos`)
      .then((res) => {
        if (active) setVideos(res.videos);
      })
      .catch(() => {
        if (active) setVideos([]);
      })
      .finally(() => {
        if (active) setVideosLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account, tab, account?.lastSyncedAt]);

  if (!account) return null;

  const handleDisconnectTikTok = async () => {
    try {
      const updated = await apiRequest<CreatorAccount>(`/api/accounts/${account.id}/disconnect-tiktok`, {
        method: 'POST',
      });
      onUpdated(updated);
      setVideos([]);
      onNotify(`Disconnected ${updated.handle}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to disconnect.', 'error');
    }
  };

  const accountComments = comments.filter((c) => c.accountId === account.id);
  const accountLogs = auditLogs.filter(
    (l) => l.targetId === account.id || l.targetLabel === account.handle
  );

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanHandle = handle.trim().startsWith('@') ? handle.trim() : `@${handle.trim()}`;
      const updated = await apiRequest<CreatorAccount>(`/api/accounts/${account.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim(),
          handle: cleanHandle,
          niche: niche.trim() || 'Creator',
          googleEmail: googleEmail.trim(),
          browserProfile: browserProfile.trim(),
          profileUrl: profileUrl.trim() || `https://www.tiktok.com/${cleanHandle}`,
          configured: true,
          connectionStatus,
          sessionExpiresAt: expiresDate ? new Date(`${expiresDate}T12:00:00.000Z`).toISOString() : account.sessionExpiresAt,
          targetDurationMinutes: Number(targetDurationMinutes),
          workflowMode,
          notes,
          errorMessage: errorMessage.trim() ? errorMessage.trim() : null,
        }),
      });
      onUpdated(updated);
      onNotify(`Saved ${updated.handle}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVault = async () => {
    setVaultSaving(true);
    try {
      await apiRequest(`/api/accounts/${account.id}/private-note`, {
        method: 'PUT',
        body: JSON.stringify({ note: privateNote }),
      });
      onNotify('Encrypted note saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save private note.', 'error');
    } finally {
      setVaultSaving(false);
    }
  };

  const handleDelete = async () => {
    try {
      await apiRequest(`/api/accounts/${account.id}`, { method: 'DELETE' });
      onDeleted(account.id);
      onNotify(`Removed ${account.handle}.`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete account.', 'error');
    }
  };

  const safeProfileHref = /^https?:\/\//i.test(account.profileUrl) ? account.profileUrl : undefined;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative w-full max-w-xl bg-[#0E131B] border-l border-[#222B38] h-full flex flex-col">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#222B38] flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <AccountAvatar account={account} size="lg" />
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-slate-100 truncate">
                {account.displayName}
              </h2>
              <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                <span className="truncate">{account.handle}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>{formatDuration(getLiveElapsedSeconds(account, nowMs))} elapsed</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {safeProfileHref && (
              <a
                href={safeProfileHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171E29] border border-[#222B38] text-xs text-slate-200 hover:border-[#2E3A4B] whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Profile
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close account drawer"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#171E29]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-6 border-b border-[#222B38] flex items-center gap-5 overflow-x-auto">
          {(
            [
              { id: 'videos', label: `Videos (${account.videoCount})` },
              { id: 'profile', label: 'Profile Settings' },
              { id: 'vault', label: 'Encrypted Notes' },
              { id: 'history', label: `History (${accountLogs.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`py-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'border-blue-500 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {tab === 'videos' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#222B38]">
                <div className="text-xs text-slate-400 tabular-nums">
                  {account.tiktokConnected ? (
                    <span>
                      <strong className="text-slate-100 font-mono">{formatCompactNumber(account.followers)}</strong> followers ·{' '}
                      <strong className="text-slate-100 font-mono">{formatCompactNumber(account.totalLikes)}</strong> likes
                    </span>
                  ) : (
                    <span>Connect TikTok OAuth to pull videos & follower counts.</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {account.tiktokConnected ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onSyncTikTok(account)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Sync Now
                      </button>
                      <button
                        type="button"
                        onClick={handleDisconnectTikTok}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-red-500/40 text-red-300 text-xs font-medium"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                        Disconnect
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onConnectTikTok(account)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Connect TikTok
                    </button>
                  )}
                </div>
              </div>

              {videosLoading ? (
                <p className="text-xs text-slate-400">Loading synced videos...</p>
              ) : videos.length === 0 ? (
                <div className="border border-dashed border-[#2E3A4B] rounded-xl p-8 text-center space-y-2">
                  <p className="text-sm text-slate-200 font-medium">No videos synced yet</p>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
                    Connect this slot with TikTok OAuth (with <code className="text-slate-300">video.list</code> and <code className="text-slate-300">user.info.stats</code> enabled) to display real videos and counts here.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[#222B38] border-t border-b border-[#222B38]">
                  {videos.map((v) => (
                    <li key={v.id} className="py-3 flex gap-3 items-start">
                      {v.coverUrl && /^https?:\/\//i.test(v.coverUrl) ? (
                        <img
                          src={v.coverUrl}
                          alt={v.title}
                          referrerPolicy="no-referrer"
                          className="w-16 h-20 object-cover rounded-lg bg-[#171E29] shrink-0 border border-[#222B38]"
                        />
                      ) : (
                        <div className="w-16 h-20 rounded-lg bg-[#171E29] border border-[#222B38] shrink-0" />
                      )}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <p className="text-xs font-medium text-slate-100 line-clamp-2">{v.title}</p>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-400">
                          <span>{formatCompactNumber(v.views)} views</span>
                          <span>{formatCompactNumber(v.likes)} likes</span>
                          <span>{formatCompactNumber(v.comments)} comments</span>
                          <span>{formatCompactNumber(v.shares)} shares</span>
                        </div>
                        {v.shareUrl && /^https?:\/\//i.test(v.shareUrl) && (
                          <a
                            href={v.shareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Open on TikTok
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs text-slate-400">Display Name</span>
                  <input
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-slate-400">TikTok Handle</span>
                  <input
                    required
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:border-blue-500 focus:outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs text-slate-400">Content Niche</span>
                  <input
                    value={niche}
                    onChange={(e) => setNiche(e.target.value)}
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-slate-400">Linked Google Account Email</span>
                  <input
                    type="email"
                    value={googleEmail}
                    onChange={(e) => setGoogleEmail(e.target.value)}
                    placeholder="youraccount@gmail.com"
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Browser Profile Label</span>
                <input
                  value={browserProfile}
                  onChange={(e) => setBrowserProfile(e.target.value)}
                  placeholder="e.g., Chrome Profile 1"
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Profile URL</span>
                <input
                  value={profileUrl}
                  onChange={(e) => setProfileUrl(e.target.value)}
                  placeholder="https://www.tiktok.com/@username"
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:border-blue-500 focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs text-slate-400">Status</span>
                  <select
                    value={connectionStatus}
                    onChange={(e) => setConnectionStatus(e.target.value as ConnectionStatus)}
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    {CONNECTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-slate-400">Session Expires</span>
                  <input
                    type="date"
                    value={expiresDate}
                    onChange={(e) => setExpiresDate(e.target.value)}
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:border-blue-500 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-slate-400">Session Timer (min)</span>
                  <input
                    type="number"
                    min={5}
                    max={480}
                    value={targetDurationMinutes}
                    onChange={(e) => setTargetDurationMinutes(Number(e.target.value))}
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:border-blue-500 focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Default Workflow</span>
                <select
                  value={workflowMode}
                  onChange={(e) => setWorkflowMode(e.target.value as WorkflowMode)}
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                >
                  {WORKFLOW_OPTIONS.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Alert / Reminder Message (Optional)</span>
                <input
                  value={errorMessage}
                  onChange={(e) => setErrorMessage(e.target.value)}
                  placeholder="Flag an auth renewal or posting note on the card"
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Operator Notes</span>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none resize-none"
                />
              </label>

              <div className="pt-3 border-t border-[#222B38] flex items-center justify-between gap-3">
                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs text-red-400 hover:bg-red-500/10 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Account
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDelete}
                      className="px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-500"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          )}

          {tab === 'vault' && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-3.5 rounded-lg bg-[#11161E] border border-[#222B38]">
                <Lock className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <div className="text-xs text-slate-300 leading-relaxed">
                  <p className="font-medium text-slate-100">AES-256-GCM Encrypted Private Notes</p>
                  <p className="text-slate-400 mt-1">
                    Stored encrypted on the server and never sent in bulk workspace updates.
                    {vaultKeySource === 'ephemeral' &&
                      ' Set VAULT_ENCRYPTION_KEY in environment settings to persist encrypted notes across server restarts.'}
                  </p>
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Private Operational Notes</span>
                <textarea
                  rows={8}
                  value={privateNote}
                  onChange={(e) => setPrivateNote(e.target.value)}
                  placeholder="Add recovery checklists, brand contact notes, or internal reminders..."
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2.5 text-sm text-slate-100 font-mono focus:border-blue-500 focus:outline-none resize-y"
                />
              </label>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={vaultSaving}
                  onClick={handleSaveVault}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {vaultSaving ? 'Encrypting...' : 'Save Encrypted Note'}
                </button>
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-xs font-semibold text-slate-300 mb-3">
                  Queued Comments ({accountComments.length})
                </h3>
                {accountComments.length === 0 ? (
                  <p className="text-xs text-slate-500">No comments queued for this account yet.</p>
                ) : (
                  <ul className="divide-y divide-[#222B38] border-t border-b border-[#222B38]">
                    {accountComments.slice(0, 6).map((c) => (
                      <li key={c.id} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between text-xs text-slate-400">
                          <span className="text-slate-200 font-medium truncate">{c.videoTitle}</span>
                          <span className="capitalize shrink-0 ml-2">{c.status.replace('_', ' ')}</span>
                        </div>
                        <p className="text-xs text-slate-300">{c.body}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-300 mb-3">
                  Activity Log
                </h3>
                {accountLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No activity recorded for this account.</p>
                ) : (
                  <ul className="divide-y divide-[#222B38] border-t border-b border-[#222B38]">
                    {accountLogs.slice(0, 20).map((log) => (
                      <li key={log.id} className="py-2.5 text-xs flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-slate-200 font-medium">{log.action}</p>
                          <p className="text-slate-400 mt-0.5">{log.details}</p>
                        </div>
                        <span className="text-slate-500 font-mono tabular-nums shrink-0">
                          {formatRelativeTime(log.timestamp)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
