import type { BrowserAspectRatio } from '../shared/types';

// The Pages deployment can run without any browser service. The full Node
// deployment still uses its own browser manager.
export const pagesBuild = import.meta.env.VITE_CENTER_WEB === '1';
export const direct =
  pagesBuild &&
  !sessionStorage.getItem('center.session.v1') &&
  sessionStorage.getItem('center.mode') !== 'cloud';

export function destination(value: string) {
  const raw = value.trim();
  if (!raw) return 'https://duckduckgo.com/';
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw) && !/^[^/\s]+\.\w+:\d+/.test(raw))
    return;
  if (!/^https?:\/\//i.test(raw) && (/\s/.test(raw) || !raw.split('/')[0].includes('.'))) {
    return 'https://duckduckgo.com/?q=' + encodeURIComponent(raw);
  }
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
}

// Only retain references to windows this dashboard opened. Never access
// their documents once a site is loaded. COOP can release a window handle.
const windows = new Map<string, Window>();
export function currentWindow(id: string) {
  const win = windows.get(id);
  return win && !win.closed ? win : undefined;
}
export function openWindow(id: string, url: string, ratio: BrowserAspectRatio, slot: number) {
  const active = currentWindow(id);
  if (active) {
    try {
      active.location.href = url;
      active.focus();
      return true;
    } catch {
      windows.delete(id);
    }
  }
  const portrait = ratio === '9:16';
  const width = Math.min(screen.availWidth, portrait ? 460 : 1152);
  const height = Math.min(screen.availHeight, portrait ? 818 : 648);
  const offset = ((slot - 1) % 8) * 28;
  const win = window.open(
    'about:blank',
    '_blank',
    `popup,width=${width},height=${height},left=${offset},top=${offset}`,
  );
  if (!win) return false;
  win.opener = null;
  win.location.replace(url);
  windows.set(id, win);
  return true;
}
export function closeWindows() {
  for (const win of windows.values()) if (!win.closed) win.close();
  windows.clear();
}

// Only a server explicitly selected in this tab can receive a Linux session.
// Never derive an endpoint from a URL parameter, account field or website.
export function linuxAddress(value: string) {
  try {
    const url = new URL('https://' + value.trim().replace(/^https:\/\//i, ''));
    if (
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      !url.hostname.includes('.') ||
      /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)
    )
      return;
    return url.host;
  } catch {}
}
export const linuxHost =
  pagesBuild && sessionStorage.getItem('center.mode') === 'cloud'
    ? linuxAddress(sessionStorage.getItem('center.linuxHost') || '')
    : undefined;
