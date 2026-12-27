import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Plus, X } from 'lucide-react';
import type { CreatorAccount, MetricSnapshot } from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatCompactNumber } from '../lib/format';

interface AnalyticsViewProps {
  accounts: CreatorAccount[];
  metrics: MetricSnapshot[];
  onMetricCreated: (snap: MetricSnapshot) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function AnalyticsView({
  accounts,
  metrics,
  onMetricCreated,
  onNotify,
}: AnalyticsViewProps) {
  const [selectedAccountId, setSelectedAccountId] = useState('all');
  const [showLogModal, setShowLogModal] = useState(false);

  const [formAccountId, setFormAccountId] = useState(accounts[0]?.id ?? '');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [views, setViews] = useState('15000');
  const [likes, setLikes] = useState('980');
  const [comments, setComments] = useState('110');
  const [shares, setShares] = useState('75');
  const [followers, setFollowers] = useState('48500');
  const [uptimeMinutes, setUptimeMinutes] = useState('60');
  const [submitting, setSubmitting] = useState(false);

  const filtered = useMemo(
    () =>
      selectedAccountId === 'all'
        ? metrics
        : metrics.filter((m) => m.accountId === selectedAccountId),
    [metrics, selectedAccountId]
  );

  const totals = useMemo(() => {
    const viewSum = filtered.reduce((acc, m) => acc + m.views, 0);
    const likeSum = filtered.reduce((acc, m) => acc + m.likes, 0);
    const commentSum = filtered.reduce((acc, m) => acc + m.comments, 0);
    const shareSum = filtered.reduce((acc, m) => acc + m.shares, 0);
    const uptimeSum = filtered.reduce((acc, m) => acc + m.uptimeMinutes, 0);
    const followerSum =
      selectedAccountId === 'all'
        ? accounts.reduce((acc, a) => acc + a.followers, 0)
        : accounts.find((a) => a.id === selectedAccountId)?.followers ?? 0;
    const avgEng =
      viewSum > 0 ? ((likeSum + commentSum + shareSum) / viewSum) * 100 : 0;
    return { viewSum, likeSum, commentSum, followerSum, avgEng, uptimeSum };
  }, [filtered, accounts, selectedAccountId]);

  const timeSeries = useMemo(() => {
    const byDate = new Map<string, { date: string; views: number; likes: number; comments: number }>();
    for (const m of filtered) {
      const existing = byDate.get(m.date) ?? { date: m.date.slice(5), views: 0, likes: 0, comments: 0 };
      existing.views += m.views;
      existing.likes += m.likes;
      existing.comments += m.comments;
      byDate.set(m.date, existing);
    }
    return Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, val]) => val);
  }, [filtered]);

  const perAccountBars = useMemo(() => {
    return accounts.map((acc) => {
      const rows = metrics.filter((m) => m.accountId === acc.id);
      const totalViews = rows.reduce((s, r) => s + r.views, 0);
      const totalLikes = rows.reduce((s, r) => s + r.likes, 0);
      const totalComments = rows.reduce((s, r) => s + r.comments, 0);
      const totalShares = rows.reduce((s, r) => s + r.shares, 0);
      const eng =
        totalViews > 0
          ? Number((((totalLikes + totalComments + totalShares) / totalViews) * 100).toFixed(2))
          : acc.avgEngagementRate;
      const uptimeHours = Number((rows.reduce((s, r) => s + r.uptimeMinutes, 0) / 60).toFixed(1));
      return {
        id: acc.id,
        label: acc.handle.replace(/^@/, '').slice(0, 12),
        handle: acc.handle,
        views: totalViews,
        likes: totalLikes,
        comments: totalComments,
        followers: acc.followers,
        eng,
        uptimeHours,
      };
    });
  }, [accounts, metrics]);

  const handleLogMetric = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const snap = await apiRequest<MetricSnapshot>('/api/metrics', {
        method: 'POST',
        body: JSON.stringify({
          accountId: formAccountId || accounts[0]?.id,
          date,
          views: Number(views) || 0,
          likes: Number(likes) || 0,
          comments: Number(comments) || 0,
          shares: Number(shares) || 0,
          followers: Number(followers) || 0,
          uptimeMinutes: Number(uptimeMinutes) || 0,
        }),
      });
      onMetricCreated(snap);
      setShowLogModal(false);
      onNotify('Metrics snapshot recorded.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save metrics.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <select
            value={selectedAccountId}
            onChange={(e) => setSelectedAccountId(e.target.value)}
            className="bg-[#11161E] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All Accounts ({accounts.length})</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.handle} — {acc.displayName}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500">14-day editable creator snapshot</span>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/api/metrics/export"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#11161E] border border-[#222B38] hover:border-[#2E3A4B] text-xs font-medium text-slate-200 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </a>
          <button
            type="button"
            onClick={() => setShowLogModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Metrics
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total Views', value: formatCompactNumber(totals.viewSum) },
          { label: 'Followers', value: formatCompactNumber(totals.followerSum) },
          { label: 'Likes', value: formatCompactNumber(totals.likeSum) },
          { label: 'Comments', value: formatCompactNumber(totals.commentSum) },
          { label: 'Engagement Rate', value: `${totals.avgEng.toFixed(2)}%` },
          { label: 'Session Uptime', value: `${(totals.uptimeSum / 60).toFixed(1)}h` },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-[#11161E] border border-[#222B38] rounded-xl p-4">
            <p className="text-xs text-slate-400">{kpi.label}</p>
            <p className="text-xl font-semibold text-slate-100 font-mono tabular-nums mt-1.5">
              {kpi.value}
            </p>
          </div>
        ))}
      </section>

      {/* Charts */}
      {metrics.length === 0 ? (
        <section className="bg-[#11161E] border border-dashed border-[#2E3A4B] rounded-xl py-12 px-6 text-center space-y-3">
          <h2 className="text-sm font-semibold text-slate-100">No analytics snapshots logged yet</h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            Once you configure your TikTok accounts, log your real views, likes, comments, and follower counts here to track growth over time.
          </p>
          <button
            type="button"
            onClick={() => setShowLogModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            Log First Snapshot
          </button>
        </section>
      ) : (
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#11161E] border border-[#222B38] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Views & Likes Over Time</h2>
            <span className="text-xs text-slate-500">Daily totals</span>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeSeries} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="viewsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#1E2736" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} tickFormatter={formatCompactNumber} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0E131B',
                    borderColor: '#222B38',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Area type="monotone" dataKey="views" stroke="#3B82F6" strokeWidth={2} fill="url(#viewsFill)" />
                <Area type="monotone" dataKey="likes" stroke="#10B981" strokeWidth={1.5} fill="transparent" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#11161E] border border-[#222B38] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Engagement Rate by Account</h2>
            <span className="text-xs text-slate-500">Percent (%)</span>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={perAccountBars} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#1E2736" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" stroke="#64748B" fontSize={10} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} unit="%" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0E131B',
                    borderColor: '#222B38',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="eng" name="Engagement %" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
      )}

      {/* Account performance table */}
      <section className="bg-[#11161E] border border-[#222B38] rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[680px]">
          <thead>
            <tr className="border-b border-[#222B38] text-xs text-slate-400">
              <th className="py-3 px-4 font-medium">Account</th>
              <th className="py-3 px-4 font-medium text-right">Followers</th>
              <th className="py-3 px-4 font-medium text-right">Views</th>
              <th className="py-3 px-4 font-medium text-right">Likes</th>
              <th className="py-3 px-4 font-medium text-right">Comments</th>
              <th className="py-3 px-4 font-medium text-right">Eng. Rate</th>
              <th className="py-3 px-4 font-medium text-right">Uptime</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#222B38] text-xs">
            {perAccountBars.map((row) => (
              <tr key={row.id} className="hover:bg-[#171E29]/60 transition-colors">
                <td className="py-3 px-4 font-mono text-slate-200">{row.handle}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">{row.followers.toLocaleString()}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">{row.views.toLocaleString()}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">{row.likes.toLocaleString()}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">{row.comments.toLocaleString()}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400">{row.eng.toFixed(2)}%</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400">{row.uptimeHours}h</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Log snapshot modal */}
      {showLogModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-[2px]">
          <div className="w-full max-w-md bg-[#11161E] border border-[#222B38] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#222B38] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">Log Metrics Snapshot</h2>
              <button
                type="button"
                onClick={() => setShowLogModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleLogMetric} className="p-5 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">Account</span>
                  <select
                    value={formAccountId || accounts[0]?.id || ''}
                    onChange={(e) => setFormAccountId(e.target.value)}
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-2.5 py-2 text-xs text-slate-100"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.handle}</option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">Date</span>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">Views</span>
                  <input type="number" min={0} required value={views} onChange={(e) => setViews(e.target.value)} className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono tabular-nums" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">Likes</span>
                  <input type="number" min={0} required value={likes} onChange={(e) => setLikes(e.target.value)} className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono tabular-nums" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">Comments</span>
                  <input type="number" min={0} required value={comments} onChange={(e) => setComments(e.target.value)} className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono tabular-nums" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">Shares</span>
                  <input type="number" min={0} required value={shares} onChange={(e) => setShares(e.target.value)} className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono tabular-nums" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">Followers</span>
                  <input type="number" min={0} required value={followers} onChange={(e) => setFollowers(e.target.value)} className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono tabular-nums" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">Uptime (min)</span>
                  <input type="number" min={0} max={1440} required value={uptimeMinutes} onChange={(e) => setUptimeMinutes(e.target.value)} className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-2.5 py-2 text-xs text-slate-100 font-mono tabular-nums" />
                </label>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setShowLogModal(false)} className="px-3.5 py-2 text-xs text-slate-300 hover:bg-[#171E29] rounded-lg">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg disabled:opacity-50">
                  {submitting ? 'Saving...' : 'Save Snapshot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
