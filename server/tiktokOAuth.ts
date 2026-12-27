import crypto from 'node:crypto';
import type { TikTokVideoItem } from '../src/shared/types.ts';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
const TIKTOK_AUTHORIZE_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const TIKTOK_USER_INFO_URL = 'https://open.tiktokapis.com/v2/user/info/';
const TIKTOK_VIDEO_LIST_URL = 'https://open.tiktokapis.com/v2/video/list/';

export const TIKTOK_SCOPES = 'user.info.basic,user.info.profile,user.info.stats,video.list';

interface PendingStateEntry {
  nonceHash: string;
  accountId: string;
  expiresAt: number;
}

export interface TikTokTokenBundle {
  accessToken: string;
  refreshToken: string;
  openId: string;
  scope: string;
  expiresAt: number; // unix ms
  refreshExpiresAt: number; // unix ms
}

export interface TikTokSyncedProfile {
  openId: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  followers: number;
  totalLikes: number;
  videoCount: number;
}

const globalStore = globalThis as typeof globalThis & {
  __tiktokOAuthPendingStates?: Map<string, PendingStateEntry>;
};

const pendingStates = (globalStore.__tiktokOAuthPendingStates ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function isTikTokOAuthConfigured(): boolean {
  return Boolean(
    process.env['TIKTOK_CLIENT_KEY']?.trim() && process.env['TIKTOK_CLIENT_SECRET']?.trim()
  );
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(accountId: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    accountId,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: true; accountId: string } | { valid: false } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { valid: false };
  }
  return { valid: true, accountId: entry.accountId };
}

export function buildTikTokAuthorizeUrl(state: string): string {
  const clientKey = process.env['TIKTOK_CLIENT_KEY']?.trim() ?? '';
  const params = new URLSearchParams({
    client_key: clientKey,
    response_type: 'code',
    scope: TIKTOK_SCOPES,
    redirect_uri: getRedirectUri('/auth/callback'),
    state,
    disable_auto_auth: '1',
  });
  return `${TIKTOK_AUTHORIZE_URL}?${params.toString()}`;
}

interface TikTokTokenResponse {
  access_token?: string;
  refresh_token?: string;
  open_id?: string;
  scope?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  error?: string;
  error_description?: string;
}

export async function exchangeCodeForTokens(code: string): Promise<TikTokTokenBundle> {
  const clientKey = process.env['TIKTOK_CLIENT_KEY']?.trim() ?? '';
  const clientSecret = process.env['TIKTOK_CLIENT_SECRET']?.trim() ?? '';

  const resp = await fetch(TIKTOK_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: getRedirectUri('/auth/callback'),
    }),
  });

  const data = (await resp.json()) as TikTokTokenResponse;
  if (!resp.ok || !data.access_token || !data.open_id) {
    throw new Error(data.error_description || data.error || 'TikTok token exchange failed.');
  }

  const now = Date.now();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? '',
    openId: data.open_id,
    scope: data.scope ?? TIKTOK_SCOPES,
    expiresAt: now + (data.expires_in ?? 86400) * 1000,
    refreshExpiresAt: now + (data.refresh_expires_in ?? 365 * 86400) * 1000,
  };
}

export async function refreshTikTokTokens(refreshToken: string): Promise<TikTokTokenBundle> {
  const clientKey = process.env['TIKTOK_CLIENT_KEY']?.trim() ?? '';
  const clientSecret = process.env['TIKTOK_CLIENT_SECRET']?.trim() ?? '';

  const resp = await fetch(TIKTOK_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });

  const data = (await resp.json()) as TikTokTokenResponse;
  if (!resp.ok || !data.access_token || !data.open_id) {
    throw new Error(data.error_description || data.error || 'TikTok token refresh failed.');
  }

  const now = Date.now();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? refreshToken,
    openId: data.open_id,
    scope: data.scope ?? TIKTOK_SCOPES,
    expiresAt: now + (data.expires_in ?? 86400) * 1000,
    refreshExpiresAt: now + (data.refresh_expires_in ?? 365 * 86400) * 1000,
  };
}

export async function fetchTikTokProfileAndVideos(
  accessToken: string,
  accountId: string
): Promise<{ profile: TikTokSyncedProfile; videos: TikTokVideoItem[]; warnings: string[] }> {
  const warnings: string[] = [];

  // 1. User info + stats (fall back to basic fields if stats scope wasn't granted)
  const fullFields =
    'open_id,union_id,avatar_url,display_name,username,follower_count,following_count,likes_count,video_count';
  let userResp = await fetch(`${TIKTOK_USER_INFO_URL}?fields=${encodeURIComponent(fullFields)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  let userJson = (await userResp.json()) as {
    data?: {
      user?: {
        open_id?: string;
        display_name?: string;
        username?: string;
        avatar_url?: string;
        follower_count?: number;
        likes_count?: number;
        video_count?: number;
      };
    };
    error?: { code?: string; message?: string };
  };

  if (!userResp.ok || (userJson.error?.code && userJson.error.code !== 'ok')) {
    warnings.push(
      userJson.error?.message || 'Extended stats scope unavailable; loading basic profile only.'
    );
    const basicFields = 'open_id,avatar_url,display_name';
    userResp = await fetch(`${TIKTOK_USER_INFO_URL}?fields=${encodeURIComponent(basicFields)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    userJson = (await userResp.json()) as typeof userJson;
    if (!userResp.ok || (userJson.error?.code && userJson.error.code !== 'ok')) {
      throw new Error(userJson.error?.message || 'Failed to read TikTok profile.');
    }
  }

  const u = userJson.data?.user ?? {};
  const profile: TikTokSyncedProfile = {
    openId: u.open_id ?? '',
    displayName: u.display_name || u.username || 'TikTok Creator',
    username: u.username ?? '',
    avatarUrl: u.avatar_url ?? null,
    followers: Number(u.follower_count ?? 0),
    totalLikes: Number(u.likes_count ?? 0),
    videoCount: Number(u.video_count ?? 0),
  };

  // 2. Recent public videos
  const videos: TikTokVideoItem[] = [];
  try {
    const vidFields =
      'id,title,cover_image_url,share_url,create_time,duration,view_count,like_count,comment_count,share_count';
    const vidResp = await fetch(`${TIKTOK_VIDEO_LIST_URL}?fields=${encodeURIComponent(vidFields)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({ max_count: 20 }),
    });
    const vidJson = (await vidResp.json()) as {
      data?: {
        videos?: Array<{
          id?: string;
          title?: string;
          cover_image_url?: string;
          share_url?: string;
          create_time?: number;
          duration?: number;
          view_count?: number;
          like_count?: number;
          comment_count?: number;
          share_count?: number;
        }>;
      };
      error?: { code?: string; message?: string };
    };
    if (!vidResp.ok || (vidJson.error?.code && vidJson.error.code !== 'ok')) {
      warnings.push(
        vidJson.error?.message ||
          'Video list scope not granted on this TikTok app yet (enable video.list in TikTok Developers).'
      );
    } else if (Array.isArray(vidJson.data?.videos)) {
      for (const v of vidJson.data.videos) {
        if (!v.id) continue;
        videos.push({
          id: String(v.id),
          accountId,
          title: String(v.title || 'Untitled video'),
          coverUrl: String(v.cover_image_url ?? ''),
          shareUrl: String(v.share_url ?? ''),
          createTime: Number(v.create_time ?? 0),
          duration: Number(v.duration ?? 0),
          views: Number(v.view_count ?? 0),
          likes: Number(v.like_count ?? 0),
          comments: Number(v.comment_count ?? 0),
          shares: Number(v.share_count ?? 0),
        });
      }
    }
  } catch (err) {
    warnings.push(err instanceof Error ? err.message : 'Unable to fetch video list.');
  }

  return { profile, videos, warnings };
}

export function renderOAuthCallbackHtml(
  success: boolean,
  accountId?: string,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', accountId: accountId ?? null }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'TikTok account connected. This window will close automatically.'
    : 'TikTok connection failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>TikTok OAuth Callback</title></head>
  <body style="background:#0A0D12;color:#F1F5F9;font-family:system-ui,sans-serif;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
