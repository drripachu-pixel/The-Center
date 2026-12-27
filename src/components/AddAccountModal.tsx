import { useState } from 'react';
import { X } from 'lucide-react';
import type { ConnectionStatus, CreatorAccount } from '../shared/types';
import { apiRequest } from '../lib/api';

interface AddAccountModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (account: CreatorAccount) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function AddAccountModal({ open, onClose, onCreated, onNotify }: AddAccountModalProps) {
  const defaultExpiry = () => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  };

  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [niche, setNiche] = useState('General Creator');
  const [googleEmail, setGoogleEmail] = useState('');
  const [browserProfile, setBrowserProfile] = useState('');
  const [targetDurationMinutes, setTargetDurationMinutes] = useState(60);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('pending');
  const [sessionExpiresAt, setSessionExpiresAt] = useState(defaultExpiry);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const created = await apiRequest<CreatorAccount>('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          displayName,
          handle,
          niche,
          googleEmail,
          browserProfile,
          profileUrl: `https://www.tiktok.com/${handle.startsWith('@') ? handle : `@${handle}`}`,
          connectionStatus,
          sessionExpiresAt: new Date(`${sessionExpiresAt}T12:00:00.000Z`).toISOString(),
          targetDurationMinutes: Number(targetDurationMinutes),
          notes,
          followers: 0,
        }),
      });
      onCreated(created);
      onNotify(`Added ${created.handle}.`);
      setDisplayName('');
      setHandle('');
      setGoogleEmail('');
      setBrowserProfile('');
      setNotes('');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add account.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-[2px]">
      <div className="w-full max-w-lg bg-[#11161E] border border-[#222B38] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#222B38] flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">Add Creator Account</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#171E29]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Display Name</span>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g., Alex Rivera"
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">TikTok Handle</span>
              <input
                required
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="@alex.creates"
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:border-blue-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Niche</span>
              <input
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Google Account Email</span>
              <input
                type="email"
                value={googleEmail}
                onChange={(e) => setGoogleEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs text-slate-400">Browser Profile Label</span>
            <input
              value={browserProfile}
              onChange={(e) => setBrowserProfile(e.target.value)}
              placeholder="e.g., Chrome Profile 9"
              className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Initial Status</span>
              <select
                value={connectionStatus}
                onChange={(e) => setConnectionStatus(e.target.value as ConnectionStatus)}
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="pending">Pending auth</option>
                <option value="connected">Connected</option>
                <option value="expiring">Expiring soon</option>
                <option value="disconnected">Disconnected</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Session Expires</span>
              <input
                type="date"
                value={sessionExpiresAt}
                onChange={(e) => setSessionExpiresAt(e.target.value)}
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:border-blue-500 focus:outline-none"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Session (min)</span>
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
            <span className="text-xs text-slate-400">Notes</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional content notes or posting goals"
              className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none resize-none"
            />
          </label>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-[#171E29]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
