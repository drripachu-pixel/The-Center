import { useMemo, useState } from 'react';
import { Download, Lock, ShieldCheck, Unlock } from 'lucide-react';
import type { AuditCategory, AuditLogEntry, SecurityStatus } from '../shared/types';
import { apiRequest, setAdminToken } from '../lib/api';

const CATEGORIES: ('all' | AuditCategory)[] = [
  'all',
  'account',
  'session',
  'schedule',
  'comment',
  'analytics',
  'security',
  'system',
];

interface SecurityViewProps {
  security: SecurityStatus;
  auditLogs: AuditLogEntry[];
  onSecurityUpdated: (status: SecurityStatus) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function SecurityView({
  security,
  auditLogs,
  onSecurityUpdated,
  onNotify,
}: SecurityViewProps) {
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | AuditCategory>('all');
  const [query, setQuery] = useState('');

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (categoryFilter !== 'all' && l.category !== categoryFilter) return false;
      if (
        q &&
        !`${l.action} ${l.targetLabel} ${l.details} ${l.actor}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [auditLogs, categoryFilter, query]);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{ token: string; security: SecurityStatus }>('/api/security/setup', {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      });
      setAdminToken(res.token);
      onSecurityUpdated(res.security);
      setPasscode('');
      onNotify('Administrator passcode enabled.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to enable passcode.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{ token: string; security: SecurityStatus }>('/api/security/unlock', {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      });
      setAdminToken(res.token);
      onSecurityUpdated(res.security);
      setPasscode('');
      onNotify('Console unlocked.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Incorrect passcode.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLock = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{ security: SecurityStatus }>('/api/security/lock', {
        method: 'POST',
      });
      setAdminToken(null);
      onSecurityUpdated(res.security);
      onNotify('Console locked.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to lock console.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Status overview */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-[#11161E] border border-[#222B38] rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Administrator Access</span>
          </div>
          <p className="text-base font-semibold text-slate-100">
            {security.isLocked
              ? security.authenticated
                ? 'Protected (Unlocked)'
                : 'Protected (Locked)'
              : 'Open Preview Mode'}
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            {security.envPasscodeActive
              ? 'Passcode is enforced via server environment settings.'
              : security.passcodeConfigured
                ? 'Passcode hash is saved securely on the server.'
                : 'Set an administrator passcode below before deploying or sharing.'}
          </p>
        </div>

        <div className="bg-[#11161E] border border-[#222B38] rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Lock className="w-4 h-4 text-blue-400" />
            <span>Encrypted Notes Vault</span>
          </div>
          <p className="text-base font-semibold text-slate-100">
            AES-256-GCM {security.vaultKeySource === 'env' ? 'Persistent Key' : 'Session Key'}
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            {security.vaultKeySource === 'env'
              ? 'Using VAULT_ENCRYPTION_KEY from server environment.'
              : 'Configure VAULT_ENCRYPTION_KEY in deployment env vars to persist encrypted notes across restarts.'}
          </p>
        </div>

        <div className="bg-[#11161E] border border-[#222B38] rounded-xl p-5 space-y-2">
          <div className="text-xs text-slate-400">Authorization Alerts</div>
          <p className="text-base font-semibold text-slate-100 font-mono tabular-nums">
            {security.expiredCount} expired · {security.expiringSoonCount} expiring
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            Review accounts nearing authorization expiration inside the Schedules tab.
          </p>
        </div>
      </section>

      {/* Passcode controls */}
      <section className="bg-[#11161E] border border-[#222B38] rounded-xl p-5">
        {!security.passcodeConfigured ? (
          <form onSubmit={handleSetup} className="flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-[240px] space-y-1.5">
              <span className="text-xs text-slate-300 font-medium">
                Set Administrator Passcode (min 6 characters)
              </span>
              <input
                type="password"
                minLength={6}
                required
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Choose a strong passcode"
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap disabled:opacity-50"
            >
              <Lock className="w-3.5 h-3.5" />
              Enable Lock
            </button>
          </form>
        ) : !security.authenticated ? (
          <form onSubmit={handleUnlock} className="flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-[240px] space-y-1.5">
              <span className="text-xs text-slate-300 font-medium">
                Console Locked — Enter Administrator Passcode
              </span>
              <input
                type="password"
                required
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode to unlock actions"
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap disabled:opacity-50"
            >
              <Unlock className="w-3.5 h-3.5" />
              Unlock Console
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Administrator Session Active</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Locking revokes your active in-memory token and requires the passcode for all changes.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleLock}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-amber-500/40 text-xs font-medium text-slate-200 whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              Lock Console
            </button>
          </div>
        )}
      </section>

      {/* Audit log */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | AuditCategory)}
              className="bg-[#11161E] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none capitalize"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'all' ? 'All Categories' : cat}
                </option>
              ))}
            </select>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter audit logs..."
              className="bg-[#11161E] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <a
            href="/api/audit-logs/export"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#11161E] border border-[#222B38] hover:border-[#2E3A4B] text-xs font-medium text-slate-200 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Audit CSV
          </a>
        </div>

        <div className="bg-[#11161E] border border-[#222B38] rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[700px]">
            <thead>
              <tr className="border-b border-[#222B38] text-xs text-slate-400">
                <th className="py-3 px-4 font-medium">Timestamp</th>
                <th className="py-3 px-4 font-medium">Category</th>
                <th className="py-3 px-4 font-medium">Target</th>
                <th className="py-3 px-4 font-medium">Action</th>
                <th className="py-3 px-4 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222B38] text-xs">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No matching audit entries.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#171E29]/60 transition-colors">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 capitalize text-slate-300 whitespace-nowrap">
                      {log.category}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-200 whitespace-nowrap">
                      {log.targetLabel}
                    </td>
                    <td className="py-2.5 px-4 text-slate-100 font-medium whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-4 text-slate-400">{log.details}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
