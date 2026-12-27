import { useState } from 'react';
import { OctagonX, Plus, Trash2 } from 'lucide-react';
import type { CreatorAccount, ScheduleItem, SystemMetrics, WorkflowMode } from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDuration, getDaysUntil } from '../lib/format';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const WORKFLOWS: WorkflowMode[] = [
  'Content Review',
  'Comment Triage',
  'Analytics Sync',
  'Drafting',
  'Schedule Prep',
];

interface SchedulesViewProps {
  accounts: CreatorAccount[];
  schedules: ScheduleItem[];
  system: SystemMetrics | null;
  onScheduleCreated: (s: ScheduleItem) => void;
  onScheduleUpdated: (s: ScheduleItem) => void;
  onScheduleDeleted: (id: string) => void;
  onEmergencyStop: () => void;
  onInspectAccount: (account: CreatorAccount) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function SchedulesView({
  accounts,
  schedules,
  system,
  onScheduleCreated,
  onScheduleUpdated,
  onScheduleDeleted,
  onEmergencyStop,
  onInspectAccount,
  onNotify,
}: SchedulesViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>('Comment Triage');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [selectedDays, setSelectedDays] = useState<string[]>(['Mon', 'Wed', 'Fri']);
  const [saving, setSaving] = useState(false);

  const accountMap = new Map(accounts.map((a) => [a.id, a]));

  const toggleDay = (day: string) => {
    setSelectedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedDays.length === 0) {
      onNotify('Select at least one day for the schedule.', 'error');
      return;
    }
    setSaving(true);
    try {
      const targetAccount = accountId || accounts[0]?.id;
      if (!targetAccount) return;
      const item = await apiRequest<ScheduleItem>('/api/schedules', {
        method: 'POST',
        body: JSON.stringify({
          accountId: targetAccount,
          title,
          workflowMode,
          startTime,
          endTime,
          days: selectedDays,
          enabled: true,
        }),
      });
      onScheduleCreated(item);
      setTitle('');
      setShowForm(false);
      onNotify('Schedule saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create schedule.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (item: ScheduleItem) => {
    try {
      const updated = await apiRequest<ScheduleItem>(`/api/schedules/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      onScheduleUpdated(updated);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update schedule.', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/schedules/${id}`, { method: 'DELETE' });
      onScheduleDeleted(id);
      onNotify('Schedule deleted.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete schedule.', 'error');
    }
  };

  const expiringAccounts = accounts
    .map((acc) => ({ acc, days: getDaysUntil(acc.sessionExpiresAt) }))
    .filter((entry) => entry.days <= 7)
    .sort((a, b) => a.days - b.days);

  const memPct = system && system.memoryTotalBytes > 0
    ? Math.round((system.memoryUsedBytes / system.memoryTotalBytes) * 100)
    : 0;

  return (
    <div className="space-y-8">
      {/* Live Host Resources & Emergency Stop */}
      <section className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <div className="lg:col-span-3 bg-[#11161E] border border-[#222B38] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Server Runtime Utilization</h2>
            <span className="text-xs font-mono text-slate-400">
              {system ? `${system.platform} · Node ${system.nodeVersion}` : 'Connecting...'}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
            <div>
              <p className="text-xs text-slate-400">Memory Usage</p>
              <p className="text-xl font-semibold text-slate-100 font-mono tabular-nums mt-1">
                {memPct}%
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {system ? `${formatBytes(system.memoryUsedBytes)} / ${formatBytes(system.memoryTotalBytes)}` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">CPU Load (1m)</p>
              <p className="text-xl font-semibold text-slate-100 font-mono tabular-nums mt-1">
                {system ? system.cpuLoad1m.toFixed(2) : '—'}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {system ? `${system.cpuCount} cores` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Database Size</p>
              <p className="text-xl font-semibold text-slate-100 font-mono tabular-nums mt-1">
                {system ? formatBytes(system.dbSizeBytes) : '—'}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                SQLite WAL mode
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Live Connections</p>
              <p className="text-xl font-semibold text-slate-100 font-mono tabular-nums mt-1">
                {system ? system.wsClients : '—'}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {system ? `Uptime ${formatDuration(system.uptimeSeconds)}` : '—'}
              </p>
            </div>
          </div>
        </div>

        <div className="bg-[#11161E] border border-[#222B38] rounded-xl p-5 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Emergency Stop</h2>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Immediately halts all running and paused creator work timers across the workspace.
            </p>
          </div>
          <button
            type="button"
            onClick={onEmergencyStop}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-medium whitespace-nowrap transition-colors"
          >
            <OctagonX className="w-4 h-4" />
            Stop All Sessions
          </button>
        </div>
      </section>

      {/* Recurring schedules */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Recurring Schedules</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Plan independent start/stop review windows for each creator account.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {showForm ? 'Close Form' : 'New Schedule'}
          </button>
        </div>

        {showForm && (
          <form
            onSubmit={handleCreate}
            className="bg-[#11161E] border border-[#222B38] rounded-xl p-5 space-y-4"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Account</span>
                <select
                  value={accountId || accounts[0]?.id || ''}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.handle} — {acc.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Schedule Title</span>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Morning reply check"
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Workflow</span>
                <select
                  value={workflowMode}
                  onChange={(e) => setWorkflowMode(e.target.value as WorkflowMode)}
                  className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                >
                  {WORKFLOWS.map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-end gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Start</span>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:border-blue-500 focus:outline-none"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-slate-400">Stop</span>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:border-blue-500 focus:outline-none"
                />
              </label>
              <div className="space-y-1.5">
                <span className="block text-xs text-slate-400">Days</span>
                <div className="flex flex-wrap gap-1">
                  {DAYS.map((day) => {
                    const active = selectedDays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleDay(day)}
                        className={`px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                          active
                            ? 'bg-blue-600 text-white'
                            : 'bg-[#171E29] text-slate-400 hover:text-slate-200 border border-[#222B38]'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="ml-auto px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Schedule'}
              </button>
            </div>
          </form>
        )}

        <div className="bg-[#11161E] border border-[#222B38] rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[680px]">
            <thead>
              <tr className="border-b border-[#222B38] text-xs text-slate-400">
                <th className="py-3 px-4 font-medium">Account</th>
                <th className="py-3 px-4 font-medium">Window</th>
                <th className="py-3 px-4 font-medium">Workflow</th>
                <th className="py-3 px-4 font-medium">Time</th>
                <th className="py-3 px-4 font-medium">Days</th>
                <th className="py-3 px-4 font-medium">State</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222B38] text-sm">
              {schedules.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 px-4 text-center text-xs text-slate-500">
                    No schedules yet. Create a recurring workflow window above.
                  </td>
                </tr>
              ) : (
                schedules.map((s) => {
                  const acc = accountMap.get(s.accountId);
                  return (
                    <tr key={s.id} className="hover:bg-[#171E29]/60 transition-colors">
                      <td className="py-3 px-4 text-xs font-mono text-slate-200 whitespace-nowrap">
                        {acc?.handle ?? s.accountId}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-100 font-medium">{s.title}</td>
                      <td className="py-3 px-4 text-xs text-slate-400">{s.workflowMode}</td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-200 whitespace-nowrap">
                        {s.startTime} – {s.endTime}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                        {s.days.join(', ')}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleToggleEnabled(s)}
                          className={`text-xs font-medium whitespace-nowrap ${
                            s.enabled ? 'text-emerald-400 hover:text-emerald-300' : 'text-slate-500 hover:text-slate-300'
                          }`}
                        >
                          {s.enabled ? 'Enabled' : 'Paused'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDelete(s.id)}
                          aria-label={`Delete schedule ${s.title}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Session expiration monitoring */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-100">Session Expiration Watch</h2>
        <div className="bg-[#11161E] border border-[#222B38] rounded-xl divide-y divide-[#222B38]">
          {expiringAccounts.length === 0 ? (
            <p className="py-5 px-4 text-xs text-slate-400">
              All creator account authorization dates are healthy beyond 7 days.
            </p>
          ) : (
            expiringAccounts.map(({ acc, days }) => (
              <div key={acc.id} className="py-3.5 px-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs space-y-0.5">
                  <p className="text-slate-100 font-medium">
                    {acc.displayName}{' '}
                    <span className="font-mono text-slate-400 font-normal">{acc.handle}</span>
                  </p>
                  <p className={days < 0 ? 'text-red-400 tabular-nums' : 'text-amber-400 tabular-nums'}>
                    {days < 0
                      ? `Expired ${Math.abs(days)} day(s) ago`
                      : `Expires in ${days} day(s)`}
                    <span className="text-slate-500"> · {acc.googleEmail}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectAccount(acc)}
                  className="px-3 py-1.5 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-[#2E3A4B] text-xs text-slate-200 whitespace-nowrap"
                >
                  Update Expiry
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
