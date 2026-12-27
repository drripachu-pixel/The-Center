import { currentWindow, destination, direct, openWindow } from '../lib/browsing';
import { useState } from 'react';
import {
  Globe,
  ExternalLink,
  Loader2,
  Maximize2,
  Monitor,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Square,
} from 'lucide-react';
import type {
  BrowserAspectRatio,
  BrowserSlotState,
  CreatorAccount,
  WorkflowMode,
} from '../shared/types';
import type { BrowserStreamState } from '../lib/useBrowserStream';
import { formatDuration, getLiveElapsedSeconds, sessionStateLabel } from '../lib/format';
import { LiveFrameCanvas } from './LiveFrameCanvas';

interface AccountCardProps {
  account: CreatorAccount;
  browserState: BrowserSlotState | undefined;
  stream: BrowserStreamState;
  nowMs: number;
  busy: boolean;
  aspectRatio: BrowserAspectRatio;
  onToggleAspectRatio: (accountId: string, ratio: BrowserAspectRatio) => void;
  onStartBrowser: (accountId: string, url?: string, ratio?: BrowserAspectRatio) => void;
  onStopBrowser: (accountId: string) => void;
  onExpandBrowser: (account: CreatorAccount) => void;
  onSessionAction: (
    id: string,
    action: 'start' | 'pause' | 'stop' | 'reset',
    workflowMode?: WorkflowMode
  ) => void;
  onInspect: (account: CreatorAccount) => void;
}

function formatHost(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

export function AccountCard({
  account,
  browserState,
  stream,
  nowMs,
  busy,
  aspectRatio,
  onToggleAspectRatio,
  onStartBrowser,
  onStopBrowser,
  onExpandBrowser,
  onSessionAction,
  onInspect,
}: AccountCardProps) {
  const defaultUrl =
    account.configured && account.profileUrl
      ? account.profileUrl
      : 'https://duckduckgo.com';
  const [draft, setUrlDraft] = useState<string>();
  const urlDraft = draft ?? (direct && !account.profileUrl ? '' : defaultUrl);
  const [error, setError] = useState('');
  const native = direct ? currentWindow(account.id) : undefined;

  const status = browserState?.status ?? 'stopped';
  const isRunning = status === 'running';
  const isStarting = status === 'starting';
  const isVertical = aspectRatio === '9:16';

  const elapsed = getLiveElapsedSeconds(account, nowMs);
  const targetSec = Math.max(60, account.targetDurationMinutes * 60);
  const remainingSec = Math.max(0, targetSec - elapsed);
  const sess = sessionStateLabel(account.sessionState);
  const isTimerRunning = account.sessionState === 'running';
  const hostLabel = formatHost(browserState?.url);
  const directUrl = destination(urlDraft);
  const launch = () => {
    if (!directUrl) return setError('Use a web address or search words.');
    setError('');
    if (direct) {
      if (!openWindow(account.id, directUrl, aspectRatio, account.slotIndex))
        setError('Window blocked. Use Open in new tab below.');
    } else onStartBrowser(account.id, directUrl, aspectRatio);
  };

  return (
    <article className="bg-[#11161E] border border-[#222B38] hover:border-[#2E3A4B] rounded-xl overflow-hidden flex flex-col transition-colors duration-150">
      {/* Browser chrome header */}
      <div className="px-3 py-2 bg-[#0E131B] border-b border-[#222B38] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isRunning || native
                ? 'bg-emerald-400'
                : isStarting
                  ? 'bg-amber-400 animate-pulse'
                  : status === 'error'
                    ? 'bg-red-400'
                    : 'bg-slate-600'
            }`}
          />
          <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
            {String(account.slotIndex).padStart(2, '0')}
          </span>
          <h3 className="text-xs font-semibold text-slate-100 truncate">
            {account.displayName}
          </h3>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {hostLabel && !isVertical && (
            <span className="hidden xl:inline text-[10px] font-mono text-slate-500 truncate max-w-[74px] mr-1">
              {hostLabel}
            </span>
          )}
          <button
            type="button"
            onClick={() => onToggleAspectRatio(account.id, isVertical ? '16:9' : '9:16')}
            title={isVertical ? 'Switch to 16:9 desktop view' : 'Switch to 9:16 vertical view'}
            aria-label={`Toggle ${account.displayName} aspect ratio`}
            className={`p-1.5 rounded-md transition-colors ${
              isVertical
                ? 'text-blue-400 bg-blue-500/10 hover:bg-blue-500/20'
                : 'text-slate-400 hover:text-white hover:bg-[#1A2332]'
            }`}
          >
            {isVertical ? <Smartphone className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
          </button>
          {!direct && <button
            type="button"
            onClick={() => onExpandBrowser(account)}
            title="Expand interactive browser"
            aria-label={`Expand ${account.displayName} browser`}
            className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-[#1A2332] transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>}
          {isRunning ? (
            <button
              type="button"
              onClick={() => onStopBrowser(account.id)}
              title="Stop browser"
              aria-label={`Stop ${account.displayName} browser`}
              className="p-1.5 rounded-md text-slate-300 hover:text-red-300 hover:bg-[#1A2332] transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isStarting}
              onClick={() => native ? native.focus() : launch()}
              title={native ? "Show window" : direct ? "Open window" : "Launch cloud browser"}
              aria-label={native ? `Show ${account.displayName} window` : `Launch ${account.displayName} browser`}
              className="p-1.5 rounded-md text-blue-400 hover:text-blue-300 hover:bg-[#1A2332] disabled:opacity-40 transition-colors"
            >
              {native ? <ExternalLink className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* Live Browser Viewport (16:9 or 9:16) */}
      <div className="bg-[#06080C] border-b border-[#222B38] flex items-center justify-center overflow-hidden">
        <div
          className={`relative overflow-hidden group ${
            isVertical ? 'w-full max-w-[250px] aspect-[9/16]' : 'w-full aspect-video min-h-[178px]'
          }`}
        >
          {isRunning ? (
            <button
              type="button"
              onClick={() => onExpandBrowser(account)}
              className="w-full h-full block focus:outline-none cursor-pointer relative bg-[#0A0D12]"
              title="Click to open interactive browser window"
            >
              <LiveFrameCanvas
                accountId={account.id}
                stream={stream}
                ariaLabel={`Live browser screen for ${account.displayName}`}
                className="w-full h-full object-cover object-top block"
              />
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0A0D12]/90 border border-[#2E3A4B] text-[11px] font-medium text-slate-100">
                  <Maximize2 className="w-3 h-3" />
                  Interact
                </span>
              </div>
            </button>
          ) : isStarting ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-300">
              <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
              <span className="text-[11px]">Launching Chromium...</span>
            </div>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 p-3">
              {native ? (
                <button className="text-emerald-300 text-xs hover:underline" type="button" onClick={() => native.focus()}>
                  Show window
                </button>
              ) : <Globe className="w-6 h-6 text-slate-600" />}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  launch();
                }}
                className="w-full max-w-[220px] flex flex-col gap-2"
              >
                <input
                  value={urlDraft}
                  aria-label={`Address or search for ${account.displayName}`}
                  autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  onChange={(e) => { setUrlDraft(e.target.value); setError(''); }}
                  placeholder={direct ? "Search or enter address" : "https://duckduckgo.com"}
                  className="w-full bg-[#11161E] border border-[#222B38] focus:border-blue-500 rounded-md px-2.5 py-1.5 text-[11px] font-mono text-slate-200 focus:outline-none"
                />
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
                >
                  <Play className="w-3 h-3" />
                  {direct ? native ? 'Open another window' : 'Open window' : `Launch cloud (${aspectRatio})`}
                </button>
              </form>
              {error && <span role="alert" className="text-center text-[11px] text-amber-300">{error}</span>}
              {browserState?.hasSavedSession && (
                <span className="text-[10px] text-emerald-400/90">Saved session ready</span>
              )}
              {browserState?.error && (
                <span className="text-[10px] text-red-400 truncate max-w-full px-2">
                  {browserState.error}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <a className="flex items-center justify-center gap-1.5 text-xs px-3 py-2.5 text-white bg-blue-600 hover:bg-blue-500 border-b border-[#222B38]" href={destination(browserState?.url || '') && /^https?:\/\//i.test(browserState?.url || '') ? destination(browserState?.url || '') : directUrl || 'https://duckduckgo.com/'} target="_blank" rel="noopener noreferrer" title="Uses your device browser, existing sign-ins and native input; no cloud browser required">
        <ExternalLink className="w-3.5 h-3.5" /> Open local browser (no cloud limit)
      </a>
      {/* Compact session & profile footer */}
      <div className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          {isTimerRunning ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSessionAction(account.id, 'pause')}
              title="Pause timer"
              className="p-1.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 disabled:opacity-40"
            >
              <Pause className="w-3 h-3" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSessionAction(account.id, 'start')}
              title="Start timer"
              className="p-1.5 rounded-md bg-[#171E29] text-slate-200 border border-[#222B38] hover:border-blue-500/40 disabled:opacity-40"
            >
              <Play className="w-3 h-3 text-emerald-400" />
            </button>
          )}
          <button
            type="button"
            disabled={busy || elapsed === 0}
            onClick={() => onSessionAction(account.id, 'reset')}
            title="Reset timer"
            className="p-1.5 rounded-md bg-[#171E29] text-slate-400 border border-[#222B38] hover:text-slate-100 disabled:opacity-40"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
          <span className={`font-mono text-[11px] tabular-nums ml-1 ${sess.colorClass}`}>
            {formatDuration(remainingSec)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onInspect(account)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#171E29] border border-[#222B38] hover:border-[#2E3A4B] text-[11px] font-medium text-slate-200 whitespace-nowrap"
        >
          <SlidersHorizontal className="w-3 h-3" />
          Manage
        </button>
      </div>
    </article>
  );
}
