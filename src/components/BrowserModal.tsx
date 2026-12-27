import { bindRemotePointer } from '../lib/remotePointer';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Loader2,
  Monitor,
  Play,
  RotateCw,
  Smartphone,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BrowserAspectRatio,
  BrowserInputAction,
  BrowserSlotState,
  CreatorAccount,
} from '../shared/types';
import type { BrowserStreamState } from '../lib/useBrowserStream';
import { LiveFrameCanvas } from './LiveFrameCanvas';

interface BrowserModalProps {
  account: CreatorAccount | null;
  browserState: BrowserSlotState | undefined;
  stream: BrowserStreamState;
  aspectRatio: BrowserAspectRatio;
  onToggleAspectRatio: (accountId: string, ratio: BrowserAspectRatio) => void;
  onClose: () => void;
  onStart: (accountId: string, url?: string, ratio?: BrowserAspectRatio) => Promise<void>;
  onStop: (accountId: string) => Promise<void>;
  onNavigate: (accountId: string, url: string) => Promise<void>;
  onAction: (
    accountId: string,
    action: 'back' | 'forward' | 'reload' | 'clear_session'
  ) => Promise<void>;
  onInput: (accountId: string, action: BrowserInputAction) => void;
}

const QUICK_SITES = [
  { label: 'DuckDuckGo', url: 'https://duckduckgo.com' },
  { label: 'Bing', url: 'https://www.bing.com' },
  { label: 'TikTok', url: 'https://www.tiktok.com/login' },
  { label: 'YouTube', url: 'https://www.youtube.com' },
  { label: 'GitHub', url: 'https://github.com/login' },
];

const SPECIAL_KEYS = new Set([
  'Enter',
  'Backspace',
  'Delete',
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

export function BrowserModal({
  account,
  browserState,
  stream,
  aspectRatio,
  onToggleAspectRatio,
  onClose,
  onStart,
  onStop,
  onNavigate,
  onAction,
  onInput,
}: BrowserModalProps) {
  const [urlInput, setUrlInput] = useState('https://duckduckgo.com');
  const editingUrl = useRef(false);
  const typingRef = useRef<HTMLInputElement>(null);
  const [viewportFocused, setViewportFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const wheelAccumRef = useRef<{ dx: number; dy: number; raf: number | null }>({
    dx: 0,
    dy: 0,
    raf: null,
  });

  const isRunning = browserState?.status === 'running';
  const isStarting = browserState?.status === 'starting';
  const isVertical = aspectRatio === '9:16';

  const accountId = account?.id ?? null;
  const subscribe = stream.subscribe;
  useEffect(() => {
    if (!accountId) return;
    subscribe(accountId, 'full');
    return () => {
      subscribe(accountId, 'thumb');
    };
  }, [accountId, subscribe]);

  useEffect(() => {
    if (!editingUrl.current && browserState?.url && browserState.url!=='about:blank') {
      setUrlInput(browserState.url);
    }
  }, [browserState?.url, accountId]);

  useEffect(() => {
    if (!account) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !viewportFocused) onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [account, viewportFocused, onClose]);

  // Native non-passive wheel listener with rAF batching for smooth responsive scrolling
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !account || !isRunning) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const acc = wheelAccumRef.current;
      acc.dx += e.deltaX;
      acc.dy += e.deltaY;
      if (acc.raf === null) {
        acc.raf = window.requestAnimationFrame(() => {
          const { dx, dy } = acc;
          acc.dx = 0;
          acc.dy = 0;
          acc.raf = null;
          if (dx || dy) {
            onInput(account.id, { kind: 'wheel', deltaX: dx, deltaY: dy });
          }
        });
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
      if (wheelAccumRef.current.raf !== null) {
        window.cancelAnimationFrame(wheelAccumRef.current.raf);
        wheelAccumRef.current.raf = null;
      }
    };
  }, [account, isRunning, onInput]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !accountId || !isRunning) return;
    return bindRemotePointer(el, action => onInput(accountId, action));
  }, [accountId, isRunning, onInput]);

  useEffect(() => {
    if (isRunning && !editingUrl.current) viewportRef.current?.focus({preventScroll:true});
  }, [isRunning, accountId, browserState?.popupCount]);

  if (!account) return null;

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    editingUrl.current = false;
    setBusy(true);
    try {
      if (isRunning) {
        await onNavigate(account.id, urlInput);
      } else {
        await onStart(account.id, urlInput, aspectRatio);
      }
      viewportRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const handleQuickGo = async (url: string) => {
    setUrlInput(url);
    setBusy(true);
    try {
      if (isRunning) {
        await onNavigate(account.id, url);
      } else {
        await onStart(account.id, url, aspectRatio);
      }
      viewportRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isRunning) return;
    if ((e.ctrlKey || e.metaKey) && ['a', 'c', 'x', 'v'].includes(e.key.toLowerCase())) {
      if (e.key.toLowerCase() === 'v') return;
      e.preventDefault();
      const mod = 'Control';
      onInput(account.id, { kind: 'key', key: `${mod}+${e.key.toLowerCase()}` });
      return;
    }
    if (SPECIAL_KEYS.has(e.key)) {
      e.preventDefault();
      onInput(account.id, { kind: 'key', key: e.shiftKey ? 'Shift+' + e.key : e.key });
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      onInput(account.id, { kind: 'key', key: 'Space' });
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      onInput(account.id, { kind: 'type', text: e.key });
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (!isRunning) return;
    const text = e.clipboardData.getData('text');
    if (text) {
      e.preventDefault();
      onInput(account.id, { kind: 'type', text });
    }
  };

  const safeExternalUrl =
    browserState?.url && /^https?:\/\//i.test(browserState.url) ? browserState.url : undefined;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm overflow-hidden">
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div
        className={`relative w-full max-h-[96vh] bg-[#0E131B] border border-[#222B38] rounded-xl flex flex-col overflow-hidden shadow-2xl ${
          isVertical ? 'max-w-[min(640px,96vw)]' : 'max-w-[min(1200px,96vw)]'
        }`}
      >
        {/* Title bar */}
        <div className="px-4 py-2.5 bg-[#0A0D12] border-b border-[#222B38] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isRunning
                  ? 'bg-emerald-400'
                  : isStarting
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-slate-600'
              }`}
            />
            <span className="text-xs font-mono text-slate-500 shrink-0">
              Slot {String(account.slotIndex).padStart(2, '0')}
            </span>
            <span className="text-sm font-semibold text-slate-100 truncate">
              {account.displayName}
            </span>
            {browserState?.title && !isVertical && (
              <span className="hidden md:inline text-xs text-slate-400 truncate max-w-md">
                — {browserState.title}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* 16:9 / 9:16 switcher */}
            <div className="inline-flex rounded-lg bg-[#11161E] border border-[#222B38] p-0.5">
              <button
                type="button"
                onClick={() => onToggleAspectRatio(account.id, '16:9')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  !isVertical
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Monitor className="w-3 h-3" />
                16:9
              </button>
              <button
                type="button"
                onClick={() => onToggleAspectRatio(account.id, '9:16')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  isVertical
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Smartphone className="w-3 h-3" />
                9:16
              </button>
            </div>

            {isRunning ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onStop(account.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-red-500/40 text-red-300 text-xs font-medium"
              >
                <Square className="w-3 h-3" />
                <span className="hidden sm:inline">Stop</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || isStarting}
                onClick={() => onStart(account.id, urlInput, aspectRatio)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
              >
                <Play className="w-3 h-3" />
                {isStarting ? 'Starting...' : 'Start'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close browser window"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#171E29]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation toolbar */}
        <div className="px-3 py-2 bg-[#11161E] border-b border-[#222B38] flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={!isRunning || !browserState?.canGoBack}
              onClick={() => onAction(account.id, 'back')}
              aria-label="Back"
              className="p-1.5 rounded-lg text-slate-300 hover:bg-[#171E29] disabled:opacity-30"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!isRunning || !browserState?.canGoForward}
              onClick={() => onAction(account.id, 'forward')}
              aria-label="Forward"
              className="p-1.5 rounded-lg text-slate-300 hover:bg-[#171E29] disabled:opacity-30"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!isRunning}
              onClick={() => onAction(account.id, 'reload')}
              aria-label="Reload"
              className="p-1.5 rounded-lg text-slate-300 hover:bg-[#171E29] disabled:opacity-30"
            >
              {browserState?.loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
              ) : (
                <RotateCw className="w-4 h-4" />
              )}
            </button>
          </div>

          <form onSubmit={handleUrlSubmit} className="flex-1 min-w-[180px] flex items-center gap-2">
            <div className="relative flex-1">
              <Globe className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={urlInput}
                onFocus={() => { editingUrl.current = true; }}
                onBlur={() => { editingUrl.current = false; }}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Enter URL or search (e.g. google.com)"
                className="w-full bg-[#0A0D12] border border-[#222B38] focus:border-blue-500 rounded-lg pl-8 pr-3 py-1.5 text-xs font-mono text-slate-100 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-[#171E29] border border-[#222B38] hover:border-blue-500/40 text-xs font-medium text-slate-200 whitespace-nowrap"
            >
              Go
            </button>
          </form>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onAction(account.id, 'clear_session')}
              title="Clear cookies & saved session"
              className="p-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-[#171E29]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open current URL in new tab"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#171E29]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        {/* Quick site bar */}
        <div className="px-3 py-1.5 bg-[#0E131B] border-b border-[#222B38] flex items-center gap-1.5 overflow-x-auto">
          {QUICK_SITES.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => handleQuickGo(s.url)}
              className="px-2.5 py-1 rounded text-[11px] text-slate-300 hover:text-white bg-[#171E29] hover:bg-[#1F2937] border border-[#222B38] whitespace-nowrap shrink-0 transition-colors"
            >
              {s.label}
            </button>
          ))}
          {isRunning && <button type="button" className="px-2.5 py-1 rounded text-blue-200 bg-[#171E29] text-[11px] whitespace-nowrap" onClick={() => typingRef.current?.focus()}>Keyboard</button>}
          <span className="ml-auto text-[11px] text-slate-500 whitespace-nowrap pl-3 hidden sm:inline">
            {viewportFocused
              ? 'Keyboard & mouse active'
              : 'Click screen to interact'}
          </span>
        </div>

        {/* Clear notice when Google rate-limits the cloud server IP */}
        {browserState?.url?.includes('google.com/sorry') && (
          <div className="px-4 py-1.5 bg-amber-500/10 border-b border-amber-500/25 flex items-center justify-between gap-2 text-xs">
            <span className="text-amber-200 truncate">
              Google is limiting access from this cloud browser. Try signing in through your regular browser.
            </span>
            <button
              type="button"
              onClick={() => handleQuickGo('https://duckduckgo.com')}
              className="px-2.5 py-1 rounded bg-[#171E29] border border-amber-500/30 text-amber-200 text-[11px] font-medium whitespace-nowrap"
            >
              Open DuckDuckGo
            </button>
          </div>
        )}

        {/* Active popup window notice */}
        {(browserState?.popupCount ?? 0) > 0 && (
          <div className="px-4 py-1.5 bg-blue-500/10 border-b border-blue-500/25 flex items-center justify-between gap-2 text-xs">
            <span className="text-blue-200 truncate">
              Popup window active ({browserState?.popupCount}). Closing returns to the main page.
            </span>
            <button
              type="button"
              onClick={() => onInput(account.id, { kind: 'close_popup' })}
              className="px-2.5 py-1 rounded bg-[#171E29] border border-blue-500/30 hover:border-blue-400 text-blue-200 text-[11px] font-medium whitespace-nowrap"
            >
              Close Popup
            </button>
          </div>
        )}

        {isRunning && <input ref={typingRef} aria-label="Remote keyboard" type="password" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} className="sr-only"
          onKeyDown={e=>{
            if (SPECIAL_KEYS.has(e.key)) {
              e.preventDefault();
              onInput(account.id,{kind:'key',key:e.key});
            }
          }}
          onInput={e=>{
            const field=e.currentTarget;
            if(field.value)onInput(account.id,{kind:'type',text:field.value});
            field.value='';
          }}
        />}
        {/* Live browser viewport */}
        <div className="flex-1 min-h-0 bg-[#05070A] flex items-center justify-center p-2 overflow-hidden">
          <div
            ref={viewportRef}
            tabIndex={0}
            onFocus={() => setViewportFocused(true)}
            onBlur={() => setViewportFocused(false)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            style={{ touchAction: isRunning ? 'none' : 'auto' }}
            className={`relative bg-[#0A0D12] rounded-lg overflow-hidden outline-none select-none ${
              isVertical
                ? 'h-[min(72dvh,calc(94dvh-200px))] max-h-[780px] aspect-[9/16] max-w-full'
                : 'w-full max-w-[1180px] aspect-video max-h-[max(110px,calc(94dvh-185px))]'
            } ${viewportFocused ? 'ring-2 ring-blue-500/70' : 'ring-1 ring-[#222B38]'}`}
          >
            {isRunning ? (
              <LiveFrameCanvas
                accountId={account.id}
                stream={stream}
                ariaLabel={`Live browser view for ${account.displayName}`}
                className="w-full h-full object-contain cursor-default block"
              />
            ) : isStarting ? (
              <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-slate-300">
                <Loader2 className="w-7 h-7 animate-spin text-blue-400" />
                <p className="text-sm font-medium">Launching isolated Chromium browser...</p>
              </div>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-4 text-center px-6">
                <Globe className="w-10 h-10 text-slate-600" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-200">
                    {account.displayName} ({aspectRatio}) is stopped
                  </p>
                  <p className="text-xs text-slate-400">
                    {browserState?.hasSavedSession
                      ? 'Saved cookies and login session will restore automatically.'
                      : 'Launch to start a fresh isolated browser profile.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onStart(account.id, urlInput, aspectRatio)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                >
                  <Play className="w-3.5 h-3.5" />
                  Launch Browser
                </button>
              </div>
            )}

            {browserState?.error && (
              <div className="absolute bottom-3 left-3 right-3 px-3 py-2 rounded-lg bg-[#2A1416]/95 border border-red-500/40 text-xs text-red-200">
                {browserState.error}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
