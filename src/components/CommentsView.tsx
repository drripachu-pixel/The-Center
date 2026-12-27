import { useState } from 'react';
import { Check, Copy, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { CommentItem, CommentStatus, CommentTemplate, CreatorAccount } from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatRelativeTime } from '../lib/format';

const STATUS_TABS: { id: 'all' | CommentStatus; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'draft', label: 'Draft' },
  { id: 'pending_approval', label: 'Pending' },
  { id: 'approved', label: 'Approved' },
  { id: 'posted', label: 'Posted' },
  { id: 'archived', label: 'Archived' },
];

const TONES = ['Conversational', 'Warm', 'Direct', 'Technical', 'Playful'];

interface Suggestion {
  text: string;
  angle: string;
}

interface CommentsViewProps {
  accounts: CreatorAccount[];
  comments: CommentItem[];
  templates: CommentTemplate[];
  onCommentCreated: (c: CommentItem) => void;
  onCommentUpdated: (c: CommentItem) => void;
  onCommentDeleted: (id: string) => void;
  onTemplateCreated: (t: CommentTemplate) => void;
  onTemplateDeleted: (id: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export function CommentsView({
  accounts,
  comments,
  templates,
  onCommentCreated,
  onCommentUpdated,
  onCommentDeleted,
  onTemplateCreated,
  onTemplateDeleted,
  onNotify,
}: CommentsViewProps) {
  const [accountFilter, setAccountFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | CommentStatus>('all');

  // Composer state
  const [composerAccountId, setComposerAccountId] = useState(accounts[0]?.id ?? '');
  const [videoTitle, setVideoTitle] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [context, setContext] = useState('');
  const [tone, setTone] = useState('Conversational');
  const [body, setBody] = useState('');
  const [source, setSource] = useState<'manual' | 'template' | 'ai'>('manual');
  const [savingDraft, setSavingDraft] = useState(false);

  // AI suggestions
  const [aiLoading, setAiLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [aiError, setAiError] = useState<string | null>(null);

  // Templates form
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('Community');
  const [tplBody, setTplBody] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const activeAccountId = composerAccountId || accounts[0]?.id || '';

  const filteredComments = comments.filter((c) => {
    if (accountFilter !== 'all' && c.accountId !== accountFilter) return false;
    if (statusFilter !== 'all' && c.status !== statusFilter) return false;
    return true;
  });

  const handleGenerateAi = async () => {
    if (!videoTitle.trim()) {
      setAiError('Enter a video title or topic first.');
      return;
    }
    setAiError(null);
    setAiLoading(true);
    try {
      const res = await apiRequest<{ suggestions: Suggestion[] }>('/api/ai/suggest-comments', {
        method: 'POST',
        body: JSON.stringify({
          accountId: activeAccountId,
          videoTitle,
          context,
          tone,
          count: 3,
        }),
      });
      setSuggestions(res.suggestions);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate suggestions.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSaveComment = async (initialStatus: CommentStatus) => {
    if (!videoTitle.trim() || !body.trim()) {
      onNotify('Add both a video title and comment text.', 'error');
      return;
    }
    setSavingDraft(true);
    try {
      const item = await apiRequest<CommentItem>('/api/comments', {
        method: 'POST',
        body: JSON.stringify({
          accountId: activeAccountId,
          videoTitle,
          videoUrl,
          body,
          tone,
          source,
          status: initialStatus,
        }),
      });
      onCommentCreated(item);
      setBody('');
      setSource('manual');
      onNotify(initialStatus === 'pending_approval' ? 'Submitted for review.' : 'Saved to drafts.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save comment.', 'error');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleUpdateStatus = async (id: string, status: CommentStatus) => {
    try {
      const updated = await apiRequest<CommentItem>(`/api/comments/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onCommentUpdated(updated);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update status.', 'error');
    }
  };

  const handleDeleteComment = async (id: string) => {
    try {
      await apiRequest(`/api/comments/${id}`, { method: 'DELETE' });
      onCommentDeleted(id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete comment.', 'error');
    }
  };

  const handleCopy = async (comment: CommentItem) => {
    try {
      await navigator.clipboard.writeText(comment.body);
      setCopiedId(comment.id);
      setTimeout(() => setCopiedId((prev) => (prev === comment.id ? null : prev)), 1800);
      onNotify('Copied comment text for manual posting.');
    } catch {
      onNotify('Clipboard access was denied by the browser.', 'error');
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const tpl = await apiRequest<CommentTemplate>('/api/templates', {
        method: 'POST',
        body: JSON.stringify({ name: tplName, category: tplCategory, body: tplBody }),
      });
      onTemplateCreated(tpl);
      setTplName('');
      setTplBody('');
      onNotify('Template added.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create template.', 'error');
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await apiRequest(`/api/templates/${id}`, { method: 'DELETE' });
      onTemplateDeleted(id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete template.', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
      {/* Left 2 cols: Composer + Queue */}
      <div className="xl:col-span-2 space-y-6">
        <section className="bg-[#11161E] border border-[#222B38] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Draft & AI Reply Assistant</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Draft replies manually or with AI suggestions, then approve and copy to post directly in TikTok Studio.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Account</span>
              <select
                value={activeAccountId}
                onChange={(e) => setComposerAccountId(e.target.value)}
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>{acc.handle}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-xs text-slate-400">Video Title / Topic</span>
              <input
                value={videoTitle}
                onChange={(e) => setVideoTitle(e.target.value)}
                placeholder="e.g., Overhead camera rig setup walkthrough"
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-xs text-slate-400">Context / Viewer Question (Optional)</span>
              <input
                value={context}
                onChange={(e) => setContext(e.target.value)}
                placeholder="Viewer asked about lens choice and lighting angle"
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">Tone</span>
              <select
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {TONES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={aiLoading}
              onClick={handleGenerateAi}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#171E29] border border-[#2E3A4B] hover:bg-[#1E2736] text-xs font-medium text-slate-100 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5 text-blue-400" />
              {aiLoading ? 'Generating drafts...' : 'Suggest with AI'}
            </button>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {body.length} / 500 chars
            </span>
          </div>

          {aiError && (
            <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
              {aiError}
            </p>
          )}

          {suggestions.length > 0 && (
            <div className="border-t border-[#222B38] pt-3 space-y-2">
              <p className="text-xs text-slate-400">AI Suggestions — click to load into composer:</p>
              <div className="divide-y divide-[#222B38] border-t border-b border-[#222B38]">
                {suggestions.map((s, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setBody(s.text);
                      setSource('ai');
                    }}
                    className="w-full text-left py-2.5 px-2 hover:bg-[#171E29] transition-colors flex items-start justify-between gap-3"
                  >
                    <span className="text-xs text-slate-200 leading-relaxed">{s.text}</span>
                    <span className="text-[11px] text-blue-400 shrink-0">{s.angle}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <label className="block space-y-1.5">
            <span className="text-xs text-slate-400">Comment Text</span>
            <textarea
              rows={3}
              maxLength={500}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write your reply draft here..."
              className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none resize-none"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              placeholder="Optional video URL (https://www.tiktok.com/...)"
              className="flex-1 min-w-[200px] bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:border-blue-500 focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingDraft}
                onClick={() => handleSaveComment('draft')}
                className="px-3.5 py-2 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-[#2E3A4B] text-xs font-medium text-slate-200 whitespace-nowrap"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={savingDraft}
                onClick={() => handleSaveComment('pending_approval')}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
              >
                Queue for Approval
              </button>
            </div>
          </div>
        </section>

        {/* Queue list */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#11161E] border border-[#222B38] rounded-lg overflow-x-auto">
              {STATUS_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setStatusFilter(t.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    statusFilter === t.id
                      ? 'bg-[#1F2937] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <select
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="bg-[#11161E] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">All Accounts</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>{acc.handle}</option>
              ))}
            </select>
          </div>

          <div className="bg-[#11161E] border border-[#222B38] rounded-xl divide-y divide-[#222B38]">
            {filteredComments.length === 0 ? (
              <p className="py-10 px-4 text-center text-xs text-slate-500">
                No comments match the current filters.
              </p>
            ) : (
              filteredComments.map((c) => {
                const acc = accountMap.get(c.accountId);
                return (
                  <div key={c.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-slate-400 min-w-0">
                        <span className="font-mono text-slate-200">{acc?.handle ?? c.accountId}</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="truncate">{c.videoTitle}</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="uppercase text-[11px] tracking-wider text-slate-500">{c.source}</span>
                      </div>
                      <span className="font-mono text-slate-500 tabular-nums shrink-0">
                        {formatRelativeTime(c.updatedAt)}
                      </span>
                    </div>

                    <p className="text-sm text-slate-100 leading-relaxed">{c.body}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-xs font-medium text-slate-400 capitalize">
                        Status: <span className="text-slate-200">{c.status.replace('_', ' ')}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        {c.status === 'draft' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateStatus(c.id, 'pending_approval')}
                            className="px-2.5 py-1.5 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-[#2E3A4B] text-xs text-slate-200"
                          >
                            Submit
                          </button>
                        )}
                        {(c.status === 'pending_approval' || c.status === 'draft') && (
                          <button
                            type="button"
                            onClick={() => handleUpdateStatus(c.id, 'approved')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/30 hover:bg-emerald-600/30 text-xs text-emerald-300"
                          >
                            Approve
                          </button>
                        )}
                        {c.status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateStatus(c.id, 'posted')}
                            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs text-white"
                          >
                            Mark Posted
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopy(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-[#2E3A4B] text-xs text-slate-200"
                        >
                          {copiedId === c.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          {copiedId === c.id ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteComment(c.id)}
                          aria-label="Delete comment"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Right column: Reusable templates */}
      <aside className="bg-[#11161E] border border-[#222B38] rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Template Library</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Click any template to insert it into the composer.
          </p>
        </div>

        <ul className="divide-y divide-[#222B38] border-t border-b border-[#222B38]">
          {templates.map((tpl) => (
            <li key={tpl.id} className="py-3 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBody(tpl.body);
                    setSource('template');
                  }}
                  className="text-left group min-w-0"
                >
                  <p className="text-xs font-medium text-slate-100 group-hover:text-blue-400 transition-colors">
                    {tpl.name}
                    <span className="text-slate-500 font-normal"> · {tpl.category}</span>
                  </p>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">{tpl.body}</p>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteTemplate(tpl.id)}
                  aria-label={`Delete template ${tpl.name}`}
                  className="p-1 text-slate-500 hover:text-red-400 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>

        <form onSubmit={handleSaveTemplate} className="space-y-2.5 pt-1">
          <h3 className="text-xs font-medium text-slate-300">Add Template</h3>
          <input
            required
            value={tplName}
            onChange={(e) => setTplName(e.target.value)}
            placeholder="Template name"
            className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
          />
          <input
            required
            value={tplCategory}
            onChange={(e) => setTplCategory(e.target.value)}
            placeholder="Category"
            className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
          />
          <textarea
            required
            rows={2}
            value={tplBody}
            onChange={(e) => setTplBody(e.target.value)}
            placeholder="Template body..."
            className="w-full bg-[#171E29] border border-[#222B38] rounded-lg px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none resize-none"
          />
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-[#2E3A4B] text-xs font-medium text-slate-100"
          >
            <Plus className="w-3.5 h-3.5" />
            Save Template
          </button>
        </form>
      </aside>
    </div>
  );
}
