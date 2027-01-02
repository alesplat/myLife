import { googleEventId } from '../utils/googleEventIdentity';
import type {
  CalendarEvent,
  GoogleCalendarInfo,
  Note,
  Section,
  SelectedGoogleCalendar,
  SyncResult,
  UiSettings,
} from '../types';
import { compareCalendarCancellation, type CalendarEventLookup } from '../utils/calendarCancellation';
import { reconcileSyncedNotes } from '../utils/dateBlockSync';

import {
  archivePrefix, createArchiveFile, createDriveAttachmentStore, getArchiveDeviceId, listArchiveFiles,
} from './driveNoteArchive';
import { mergeNoteVersions, recordNoteBase, recoverNoteAfterRemotePurge, type NoteSyncBase } from './noteRevisions';
import { drivePdfArchiveName, mergeDocumentiData } from '../utils/documentiEngine';
export type { NoteSyncBase } from './noteRevisions';

export const LS_GOOGLE_TOKEN = isDevWebChannel()
  ? 'giorno_dev_web_google_token_v2' : 'giorno_web_google_token_v2';

export function isDevWebChannel(): boolean {
  if (typeof window === 'undefined') return false;
  if ('__TAURI_INTERNALS__' in window) return false;
  return /\/dev(\/|$)/i.test(window.location.pathname);
}

// The account context stays fixed for the lifetime of a page. A different login
// must reload before any archive or PDF can be read or synchronized.
let initialAccountStorageUnavailable = false;
const webAccountId = (() => {
  if (typeof window === 'undefined') return null;
  try {
    return getStoredWebSession('google')?.accountId ?? null;
  } catch {
    // Let the login screen render, but never treat an unreadable account as an
    // authorized anonymous archive. The account must be resolved on reload.
    initialAccountStorageUnavailable = true;
    return null;
  }
})();
export const webStoragePrefix = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  ? 'giorno_'
  : `giorno_${isDevWebChannel() ? 'dev_' : ''}v2_${webAccountId ? 'account_' + encodeURIComponent(webAccountId) : 'offline'}_`;
const LS_MS_TOKEN = `${webStoragePrefix}web_ms_token_v2`;

export function hasWebAccountContextChanged(): boolean {
  if (typeof window === 'undefined' || '__TAURI_INTERNALS__' in window) return false;
  try {
    const currentAccountId = getStoredWebSession('google')?.accountId ?? null;
    return initialAccountStorageUnavailable || currentAccountId !== webAccountId;
  } catch {
    // An inaccessible store is not evidence that the account changed.
    return false;
  }
}

export function assertWebAccountContext(): void {
  if (typeof window === 'undefined' || '__TAURI_INTERNALS__' in window) return;
  // Read the stored identity before granting access to the account-specific
  // archive. Unlike optional preferences, storage failures must fail closed.
  const currentAccountId = getStoredWebSession('google')?.accountId ?? null;
  if (initialAccountStorageUnavailable || currentAccountId !== webAccountId) {
    throw createAuthExpiredError('Account Google non verificato o cambiato. Ricarica myLife.');
  }
}

export const DRIVE_SYNC_FILENAME = isDevWebChannel()
  ? 'giorno-sync-dev.json'
  : 'giorno-sync.json';
const DRIVE_ARCHIVE_PREFIX = archivePrefix(isDevWebChannel());
const REVISION_PREFIX = `${DRIVE_ARCHIVE_PREFIX}revision-`;
const DEMO_SEED_IDS = new Set(['progetto-alpha', 'clienti', 'note-welcome-teams']);

export const AUTH_EXPIRED_PREFIX = 'GIORNO_AUTH_EXPIRED:';

export function createAuthExpiredError(message: string): Error {
  return new Error(`${AUTH_EXPIRED_PREFIX} ${message}`);
}

export function isAuthExpiredError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.includes(AUTH_EXPIRED_PREFIX);
}

export class DriveSyncError extends Error {
  constructor(
    public readonly kind: 'temporary' | 'permission' | 'request',
    message: string,
    public readonly retryAfterMs = 0
  ) {
    super(message);
  }
}

function temporaryDriveError(response?: Response): DriveSyncError {
  const retryAfter = response?.headers.get('Retry-After');
  const delay = retryAfter
    ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now())
    : 0;
  return new DriveSyncError(
    'temporary',
    'Google Drive è temporaneamente indisponibile. La sincronizzazione riprenderà automaticamente.',
    Number.isFinite(delay) ? Math.max(0, delay) : 0
  );
}

const DRIVE_REQUEST_TIMEOUT_MS = 60_000;

async function fetchForDrive(url: string, init?: RequestInit): Promise<Response> {
  // Keep the timeout signal active through body consumption (not just until
  // response headers arrive), and respect a caller's shorter timeout/abort.
  const timeoutMs = /\/upload\/|[?&]alt=media(?:&|$)/.test(url) ? 180_000 : DRIVE_REQUEST_TIMEOUT_MS;
  const parentSignal = init?.signal;
  let signal: AbortSignal;
  let cleanup: (() => void) | undefined;
  if (typeof AbortSignal.timeout === 'function' && (!parentSignal || typeof AbortSignal.any === 'function')) {
    const timeout = AbortSignal.timeout(timeoutMs);
    signal = parentSignal ? AbortSignal.any([parentSignal, timeout]) : timeout;
  } else {
    // Older WebViews still support AbortController even without the static helpers.
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeoutMs);
    cleanup = () => { clearTimeout(timer); parentSignal?.removeEventListener('abort', abort); };
    controller.signal.addEventListener('abort', cleanup, { once: true });
    if (parentSignal?.aborted) abort();
    else parentSignal?.addEventListener('abort', abort, { once: true });
    signal = controller.signal;
  }
  try {
    return await fetch(url, { ...init, signal });
  } catch {
    cleanup?.();
    throw temporaryDriveError();
  }
}

async function checkDriveResponse(response: Response, operation: string): Promise<void> {
  if (response.ok) return;
  if (response.status === 401) {
    throw createAuthExpiredError('Sessione Google non valida. Riconnetti Google Drive.');
  }
  if ([408, 429].includes(response.status) || response.status >= 500) {
    throw temporaryDriveError(response);
  }
  const body = await response.text().catch(() => '');
  if (response.status === 403) {
    if (/rateLimitExceeded|userRateLimitExceeded|sharingRateLimitExceeded/i.test(body)) {
      throw temporaryDriveError(response);
    }
    if (
      /ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficientPermissions|insufficientFilePermissions|insufficient authentication scopes|granted scopes do not give access|requested spaces|PERMISSION_DENIED|appNotAuthorizedToFile/i.test(
        body
      )
    ) {
      throw new DriveSyncError(
        'permission',
        'Autorizzazione Google Drive mancante. Consenti l’accesso a Drive per continuare.'
      );
    }
  }
  if (response.status === 404) {
    throw temporaryDriveError(response);
  }
  throw new DriveSyncError('request', `${operation} fallito (HTTP ${response.status}).`);
}

const GOOGLE_SCOPES =
  'openid email profile https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/calendar.readonly';

export interface WebToken {
  accessToken: string;
  accountId?: string;
  refreshToken?: string | null;
  encryptedSession?: string | null;
  expiresAt: number; // unix ms
  email?: string | null;
  name?: string | null;
  avatarUrl?: string | null;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hint?: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GisTokenClient;
        };
      };
    };
  }
}

function safeExpiresAt(rawExpiresIn: unknown): number {
  const numeric = Number(rawExpiresIn);
  const secs = Number.isFinite(numeric) && numeric > 0 ? numeric : 3600;
  return Date.now() + Math.max(60, secs - 60) * 1000;
}

function safeSetLocalStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore quota / restricted storage errors
  }
}

interface GoogleRefreshOutcome {
  ok: true;
  token: WebToken;
}
interface GoogleRefreshFailure {
  ok: false;
  workerError: unknown;
  interactionRequired: boolean;
}
type GoogleRefreshFlightResult = GoogleRefreshOutcome | GoogleRefreshFailure;

let gisScriptPromise: Promise<void> | null = null;
let googleRefreshInFlight: Promise<GoogleRefreshFlightResult> | null = null;
let msRefreshInFlight: Promise<WebToken | null> | null = null;

function loadGisScript(timeoutMs = 8000): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    let settled = false;
    let scriptEl: HTMLScriptElement | null = null;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      gisScriptPromise = null;
      if (scriptEl && !window.google?.accounts?.oauth2) {
        scriptEl.dataset.gisState = 'error';
        scriptEl.remove();
      }
      reject(new Error('Timeout caricamento Google Identity Services'));
    }, timeoutMs);

    const finishOk = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (scriptEl) scriptEl.dataset.gisState = 'loaded';
      resolve();
    };

    const finishErr = (msg: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      gisScriptPromise = null;
      if (scriptEl) {
        scriptEl.dataset.gisState = 'error';
        scriptEl.remove();
      }
      reject(new Error(msg));
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      if (window.google?.accounts?.oauth2) {
        finishOk();
        return;
      }
      if (existing.dataset.gisState === 'loading') {
        scriptEl = existing;
        existing.addEventListener('load', () => finishOk(), { once: true });
        existing.addEventListener('error', () => finishErr('GIS script failed'), { once: true });
        return;
      }
      // Remove stale/failed script tag so a fresh load attempt can fire load/error events
      existing.remove();
    }

    const script = document.createElement('script');
    scriptEl = script;
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.gisState = 'loading';
    script.onload = () => finishOk();
    script.onerror = () => finishErr('Impossibile caricare Google Identity Services');
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

export function preloadGoogleIdentityServices(): void {
  if (typeof window === 'undefined') return;
  loadGisScript().catch(() => {});
}

export function getWebRedirectUri(): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  return url.toString();
}

/**
 * Call once on app startup: if this window is an OAuth popup callback,
 * forward the token/code to window.opener and close immediately.
 */
export function handleOAuthPopupCallbackIfPresent(): boolean {
  if (typeof window === 'undefined' || !window.opener) return false;
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const queryParams = new URLSearchParams(window.location.search);

  if (hashParams.has('access_token') || hashParams.has('error')) {
    const rawExp = Number(hashParams.get('expires_in') || '3600');
    window.opener.postMessage(
      {
        type: 'GIORNO_OAUTH_CALLBACK',
        provider: 'google',
        accessToken: hashParams.get('access_token'),
        expiresIn: Number.isFinite(rawExp) && rawExp > 0 ? rawExp : 3600,
        state: hashParams.get('state'),
        error: hashParams.get('error'),
      },
      window.location.origin
    );
    window.close();
    return true;
  }

  if (queryParams.has('code') || queryParams.has('error')) {
    const st = queryParams.get('state') || '';
    window.opener.postMessage(
      {
        type: 'GIORNO_OAUTH_CALLBACK',
        provider: st.startsWith('g_') ? 'google' : 'microsoft',
        code: queryParams.get('code'),
        state: st,
        error: queryParams.get('error_description') || queryParams.get('error'),
      },
      window.location.origin
    );
    window.close();
    return true;
  }

  return false;
}

function randomBase64Url(bytesLen = 32): string {
  const arr = new Uint8Array(bytesLen);
  crypto.getRandomValues(arr);
  return btoa(String.fromCharCode(...arr))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function openCenteredPopup(url: string, title: string): Window {
  const w = 520;
  const h = 640;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2));
  const popup = window.open(
    url,
    title,
    `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,status=no`
  );
  if (!popup) {
    throw new Error(
      'Il browser ha bloccato la finestra di accesso. Consenti i popup per questo sito e riprova.'
    );
  }
  return popup;
}

/**
 * Returns the stored session metadata even if the short-lived accessToken has expired,
 * so the app does not abruptly log the user out after 1 hour before silent renewal runs.
 */
export function getStoredWebSession(provider: 'google' | 'microsoft'): WebToken | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(provider === 'google' ? LS_GOOGLE_TOKEN : LS_MS_TOKEN);
  } catch {
    throw new Error('Il browser non consente l’accesso alla memoria locale. Abilita la memorizzazione dei dati del sito e ricarica myLife.');
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as WebToken;
    if (!parsed || typeof parsed.accessToken !== 'string') return null;
    if (provider === 'google' && (typeof parsed.accountId !== 'string' || !parsed.accountId)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getStoredWebToken(provider: 'google' | 'microsoft'): WebToken | null {
  const parsed = getStoredWebSession(provider);
  if (!parsed) return null;
  if (!Number.isFinite(parsed.expiresAt) || Date.now() >= parsed.expiresAt) return null;
  return parsed;
}

export function isGoogleTokenNearExpiry(bufferMs = 20 * 60 * 1000): boolean {
  const session = getStoredWebSession('google');
  if (!session) return false;
  return !Number.isFinite(session.expiresAt) || Date.now() >= session.expiresAt - bufferMs;
}

export function clearGoogleCalendarMetaCache(): void {
  googleCalendarMetaCache.clear();
}

export function clearStoredWebToken(provider: 'google' | 'microsoft'): void {
  localStorage.removeItem(provider === 'google' ? LS_GOOGLE_TOKEN : LS_MS_TOKEN);
  if (provider === 'google') {
    googleCalendarMetaCache.clear();
  }
}

function normalizeWorkerUrl(url: string | undefined): string {
  return (url || '').trim().replace(/\/+$/, '');
}

const WORKER_HEALTH_OK_TTL_MS = 60_000;
const WORKER_RETRY_INTERVAL_MS = 5 * 60 * 1000;
const workerHealthCache = new Map<string, { ok: boolean; checkedAt: number }>();

function markWorkerHealth(workerUrl: string, ok: boolean): void {
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) return;
  workerHealthCache.set(base, { ok, checkedAt: Date.now() });
}

function shouldTryWorker(workerUrl: string): boolean {
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) return false;
  const cached = workerHealthCache.get(base);
  if (!cached) return true;
  if (cached.ok) return true;
  // Retry the worker periodically after a block/failure in case VPN or network changed.
  return Date.now() - cached.checkedAt >= WORKER_RETRY_INTERVAL_MS;
}

async function isWorkerHealthy(
  workerUrl: string,
  timeoutMs = 2000,
  force = false
): Promise<boolean> {
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) return false;
  if (!force) {
    const cached = workerHealthCache.get(base);
    if (cached) {
      const ttl = cached.ok ? WORKER_HEALTH_OK_TTL_MS : WORKER_RETRY_INTERVAL_MS;
      if (Date.now() - cached.checkedAt < ttl) {
        return cached.ok;
      }
    }
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/health`, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      markWorkerHealth(base, false);
      return false;
    }
    const data = (await res.json().catch(() => null)) as { ok?: boolean; configured?: boolean } | null;
    const healthy = Boolean(data?.ok && data?.configured);
    markWorkerHealth(base, healthy);
    return healthy;
  } catch {
    markWorkerHealth(base, false);
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Probes the Cloudflare OAuth Worker /health endpoint respecting the retry cooldown
 * (or immediately when force=true, e.g. on network change).
 */
export async function probeOAuthWorker(workerUrl: string, force = false): Promise<boolean> {
  return isWorkerHealthy(workerUrl, 2000, force);
}

/** @internal Exposed for automated unit tests only. */
export function resetWorkerHealthCacheForTests(): void {
  workerHealthCache.clear();
  googleRefreshInFlight = null;
}

async function googleProfile(accessToken: string): Promise<{ sub: string; email?: string; name?: string; picture?: string }> {
  const res = await fetchForDrive('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  await checkDriveResponse(res, 'Verifica account Google');
  const profile = await res.json();
  if (typeof profile?.sub !== 'string' || !profile.sub) {
    throw createAuthExpiredError('Identità Google non verificabile. Riconnetti Google.');
  }
  return profile;
}

function persistGoogleSession(token: WebToken): void {
  // Unlike best-effort preferences, a failed session write must not be reported
  // as a successful login.
  localStorage.setItem(LS_GOOGLE_TOKEN, JSON.stringify(token));
}

async function persistVerifiedRefresh(session: WebToken, token: WebToken): Promise<void> {
  const profile = await googleProfile(token.accessToken);
  const current = getStoredWebSession('google');
  if (profile.sub !== session.accountId || current?.accountId !== session.accountId ||
      current?.accessToken !== session.accessToken) {
    throw createAuthExpiredError('Account Google cambiato durante il rinnovo.');
  }
  persistGoogleSession(token);
}

async function refreshGoogleTokenViaWorkerOnce(
  base: string,
  session: WebToken,
  timeoutMs: number
): Promise<WebToken> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchForDrive(`${base}/oauth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify({
        encrypted_session: session.encryptedSession || undefined,
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      access_token?: string;
      expires_in?: number;
      encrypted_session?: string | null;
      code?: string;
      error?: string;
    } | null;
    if (!res.ok || !data?.access_token) {
      // Older workers return a description with HTTP 401 instead of an OAuth error code.
      const legacyError = data?.error || '';
      // Corporate VPNs / proxies often return 403/407/451/5xx or an HTML block page (data === null).
      const isWorkerBlockedOrDown =
        !data ||
        [403, 407, 408, 429, 451].includes(res.status) ||
        res.status >= 500 ||
        /temporarily_unavailable|server_error|rate.limit/i.test(legacyError);
      if (isWorkerBlockedOrDown) {
        throw temporaryDriveError(res);
      }
      if (
        ['invalid_grant', 'missing_session', 'invalid_session'].includes(data?.code || '') ||
        (res.status === 401 &&
          /invalid_grant|expired or revoked|token has been (expired|revoked)|nessuna sessione salvata|sessione cifrata non valida|refresh token mancante/i.test(
            legacyError
          ))
      ) {
        throw createAuthExpiredError('Sessione Google non valida. Riconnetti Google Drive.');
      }
      if (data?.code === 'invalid_scope') {
        throw new DriveSyncError(
          'permission',
          'Autorizzazione Google Drive mancante. Consenti l’accesso a Drive per sincronizzare.'
        );
      }
      if (res.ok || (res.status === 401 && !data?.code && !/invalid.client/i.test(legacyError))) {
        throw temporaryDriveError(res);
      }
      throw new DriveSyncError('request', 'Il servizio di accesso Google Drive ha rifiutato il rinnovo.');
    }
    markWorkerHealth(base, true);
    const nextToken: WebToken = {
      ...session,
      accessToken: data.access_token,
      expiresAt: safeExpiresAt(data.expires_in),
      encryptedSession: data.encrypted_session ?? session.encryptedSession ?? null,
    };
    await persistVerifiedRefresh(session, nextToken);
    return nextToken;
  } finally {
    window.clearTimeout(timer);
  }
}

async function refreshGoogleTokenViaWorker(
  workerUrl: string,
  session: WebToken,
  timeoutMs = 10_000
): Promise<WebToken> {
  const base = normalizeWorkerUrl(workerUrl);
  try {
    return await refreshGoogleTokenViaWorkerOnce(base, session, timeoutMs);
  } catch (firstErr) {
    // Quick single retry on transient network/5xx/wake-from-sleep blips before marking worker unhealthy
    if (firstErr instanceof DriveSyncError && firstErr.kind === 'temporary' && firstErr.retryAfterMs === 0) {
      await new Promise((r) => window.setTimeout(r, 400));
      try {
        return await refreshGoogleTokenViaWorkerOnce(base, session, timeoutMs);
      } catch (retryErr) {
        if (retryErr instanceof DriveSyncError && retryErr.kind === 'temporary') {
          markWorkerHealth(base, false);
        }
        throw retryErr;
      }
    }
    if (firstErr instanceof DriveSyncError && firstErr.kind === 'temporary') {
      markWorkerHealth(base, false);
    }
    throw firstErr;
  }
}

type GisSilentRefreshResult =
  | { ok: true; token: WebToken }
  | { ok: false; interactionRequired: boolean };

/**
 * Standard Google Identity Services silent token renewal (no Cloudflare Worker required).
 * Preserves any previously stored encryptedSession so worker refresh can resume later.
 */
async function refreshGoogleTokenViaGis(
  clientId: string,
  session: WebToken,
  timeoutMs = 9000
): Promise<GisSilentRefreshResult> {
  const trimmedClientId = clientId.trim();
  if (!trimmedClientId) return { ok: false, interactionRequired: false };

  try {
    await loadGisScript(timeoutMs);
  } catch {
    return { ok: false, interactionRequired: false };
  }
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) return { ok: false, interactionRequired: false };

  const refreshed = await new Promise<
    { accessToken: string; expiresIn: number } | { interactionRequired: boolean }
  >((resolve) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ interactionRequired: false });
      }
    }, timeoutMs);

    const finish = (
      val: { accessToken: string; expiresIn: number } | { interactionRequired: boolean }
    ) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(val);
    };

    const tokenClient = oauth2.initTokenClient({
      client_id: trimmedClientId,
      scope: GOOGLE_SCOPES,
      hint: session.email || undefined,
      callback: (resp) => {
        if (resp && resp.access_token && !resp.error) {
          finish({
            accessToken: resp.access_token,
            expiresIn: Number(resp.expires_in || 3600),
          });
        } else {
          const errCode = (resp?.error || '').toLowerCase();
          const needsInteraction = /interaction_required|login_required|consent_required|access_denied|account_selection_required/.test(
            errCode
          );
          finish({ interactionRequired: needsInteraction });
        }
      },
      error_callback: (err) => {
        const errType = (err?.type || '').toLowerCase();
        const needsInteraction = /popup_closed|popup_failed_to_open/.test(errType);
        finish({ interactionRequired: needsInteraction });
      },
    });

    tokenClient.requestAccessToken({
      prompt: '',
      hint: session.email || undefined,
    });
  });

  if (!('accessToken' in refreshed)) {
    return { ok: false, interactionRequired: refreshed.interactionRequired };
  }

  const nextToken: WebToken = {
    ...session,
    accessToken: refreshed.accessToken,
    expiresAt: safeExpiresAt(refreshed.expiresIn),
  };
  await persistVerifiedRefresh(session, nextToken);
  return { ok: true, token: nextToken };
}

/**
 * Silently renews the Google OAuth access token:
 * 1. If a Cloudflare OAuth Worker URL is configured, we have an encryptedSession,
 *    and the worker is not in failure cooldown, renews via the worker (permanent login).
 * 2. If the worker is blocked/unreachable (e.g. corporate VPN) or fails, automatically
 *    falls back to standard Google Identity Services (prompt: '') using login_hint.
 *    The worker is retried automatically once the cooldown elapses.
 */
async function getGoogleDriveToken(
  clientId: string,
  forceRefresh: boolean,
  workerUrl: string
): Promise<WebToken> {
  const session = getStoredWebSession('google');
  if (!session) throw createAuthExpiredError('Sessione Google mancante. Riconnetti Google Drive.');
  const sessionStillValid = Number.isFinite(session.expiresAt) && Date.now() < session.expiresAt;
  if (!forceRefresh && Number.isFinite(session.expiresAt) && Date.now() < session.expiresAt - 15 * 60 * 1000) {
    return session;
  }

  const normalizedWorker = normalizeWorkerUrl(workerUrl);
  const hasDurableWorkerSession = Boolean(normalizedWorker && session.encryptedSession);
  if (!clientId.trim() && !normalizedWorker) {
    if (!forceRefresh && sessionStillValid) return session;
    throw createAuthExpiredError('Sessione Google non rinnovabile. Riconnetti Google Drive.');
  }

  if (!googleRefreshInFlight) {
    googleRefreshInFlight = (async (): Promise<GoogleRefreshFlightResult> => {
      let workerError: unknown = null;

      if (hasDurableWorkerSession && shouldTryWorker(normalizedWorker)) {
        try {
          const token = await refreshGoogleTokenViaWorker(normalizedWorker, session);
          return { ok: true, token };
        } catch (err) {
          workerError = err;
        }
      }

      let interactionRequired = false;
      if (clientId.trim()) {
        const gisResult = await refreshGoogleTokenViaGis(clientId, session, 9000);
        if (gisResult.ok) return { ok: true, token: gisResult.token };
        interactionRequired = gisResult.interactionRequired;
      }

      return { ok: false, workerError, interactionRequired };
    })().finally(() => {
      googleRefreshInFlight = null;
    });
  }

  const outcome = await googleRefreshInFlight;
  if (getStoredWebSession('google')?.accountId !== session.accountId) {
    throw createAuthExpiredError('Account Google cambiato durante il rinnovo.');
  }
  if (outcome.ok) {
    if (outcome.token.accountId !== session.accountId) throw createAuthExpiredError('Account Google cambiato durante il rinnovo.');
    return outcome.token;
  }

  if (!forceRefresh && sessionStillValid) return session;
  if (outcome.workerError instanceof DriveSyncError && outcome.workerError.kind === 'temporary') {
    throw outcome.workerError;
  }
  if (outcome.workerError && isAuthExpiredError(outcome.workerError)) {
    throw outcome.workerError;
  }
  // If we have a durable encryptedSession on the Worker and the Worker did NOT explicitly
  // revoke it (e.g. it was skipped due to temporary failure cooldown), never falsely log the user out!
  if (hasDurableWorkerSession && !outcome.workerError) {
    throw temporaryDriveError();
  }
  if (outcome.interactionRequired) {
    throw createAuthExpiredError('Sessione Google scaduta. Riconnetti Google Drive.');
  }
  if (outcome.workerError) throw outcome.workerError;
  if (forceRefresh || !sessionStillValid) {
    throw createAuthExpiredError('Sessione Google scaduta. Riconnetti Google Drive.');
  }
  throw temporaryDriveError();
}

// Calendar and proactive refresh callers can continue without a token after a failed renewal.
export async function ensureFreshGoogleToken(
  clientId: string,
  forceRefresh = false,
  workerUrl = ''
): Promise<WebToken | null> {
  return getGoogleDriveToken(clientId, forceRefresh, workerUrl).catch(() => null);
}

async function createDriveRequester(clientId: string, workerUrl: string) {
  const accountId = getStoredWebSession('google')?.accountId;
  let token = await getGoogleDriveToken(clientId, false, workerUrl);
  const assertSameAccount = () => {
    if (!accountId || getStoredWebSession('google')?.accountId !== accountId || token.accountId !== accountId) {
      throw createAuthExpiredError('Account Google cambiato durante la richiesta.');
    }
  };
  return async (url: string, operation: string, init?: RequestInit): Promise<Response> => {
    const send = () => {
      assertSameAccount();
      const headers = new Headers(init?.headers);
      headers.set('Authorization', `Bearer ${token.accessToken}`);
      return fetchForDrive(url, { cache: 'no-store', ...init, headers });
    };
    const sentToken = token.accessToken;
    let response = await send();
    if (response.status === 401) {
      const stored = getStoredWebToken('google');
      token = stored && stored.accessToken !== sentToken
        ? stored
        : await getGoogleDriveToken(clientId, true, workerUrl);
      response = await send();
    }
    assertSameAccount();
    await checkDriveResponse(response, operation);
    return response;
  };
}

export async function ensureFreshMicrosoftToken(
  clientId: string,
  forceRefresh = false
): Promise<WebToken | null> {
  const session = getStoredWebSession('microsoft');
  if (!session) return null;

  if (!forceRefresh && Date.now() < session.expiresAt - 5 * 60 * 1000) {
    return session;
  }

  if (!session.refreshToken || !clientId.trim()) {
    return Date.now() < session.expiresAt ? session : null;
  }

  if (msRefreshInFlight) return msRefreshInFlight;

  msRefreshInFlight = (async (): Promise<WebToken | null> => {
    try {
      const body = new URLSearchParams({
        client_id: clientId.trim(),
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken || '',
        scope: 'openid profile email offline_access User.Read Calendars.Read',
      });
      const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!res.ok) {
        return Date.now() < session.expiresAt ? session : null;
      }
      const parsed = await res.json();
      if (!parsed.access_token) return null;
      const nextToken: WebToken = {
        ...session,
        accessToken: parsed.access_token,
        refreshToken: parsed.refresh_token || session.refreshToken,
        expiresAt: safeExpiresAt(parsed.expires_in),
      };
      safeSetLocalStorage(LS_MS_TOKEN, JSON.stringify(nextToken));
      return nextToken;
    } catch {
      return Date.now() < session.expiresAt ? session : null;
    } finally {
      msRefreshInFlight = null;
    }
  })();

  return msRefreshInFlight;
}

export async function webLoginGoogle(
  clientId: string,
  opts?: { forceAccountSelect?: boolean; loginHint?: string | null; workerUrl?: string; requestConsent?: boolean }
): Promise<WebToken> {
  if (!clientId.trim()) {
    throw new Error(
      'Inserisci il tuo Google OAuth Client ID (tipo Applicazione Web) nelle Impostazioni OAuth.'
    );
  }
  const existingSession = getStoredWebSession('google');
  const hint = opts?.loginHint ?? existingSession?.email ?? null;
  const forceSelect = opts?.forceAccountSelect ?? true;
  const workerBase = normalizeWorkerUrl(opts?.workerUrl);

  // Open the popup synchronously on the user click so an async worker health probe
  // (e.g. timing out on a corporate VPN) never trips the browser's popup blocker.
  const popup = openCenteredPopup('about:blank', 'Accedi con Google — myLife');

  let useAuthCode = false;
  let state = '';
  let redirectUri = '';
  let codeVerifier = '';

  try {
    try {
      useAuthCode = workerBase ? await isWorkerHealthy(workerBase, 3500) : false;
    } catch {
      useAuthCode = false;
    }

    if (popup.closed) {
      throw new Error('Finestra di accesso Google chiusa prima del completamento.');
    }

    state = useAuthCode ? `g_${randomBase64Url(16)}` : randomBase64Url(16);
    redirectUri = getWebRedirectUri();

    const params = new URLSearchParams({
      client_id: clientId.trim(),
      redirect_uri: redirectUri,
      response_type: useAuthCode ? 'code' : 'token',
      scope: GOOGLE_SCOPES,
      include_granted_scopes: 'true',
      state,
    });

    if (useAuthCode) {
      codeVerifier = randomBase64Url(48);
      const codeChallenge = await sha256Base64Url(codeVerifier);
      params.set('access_type', 'offline');
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
      params.set('prompt', forceSelect || !hint ? 'consent select_account' : 'consent');
    } else if (opts?.requestConsent) {
      params.set('prompt', 'consent');
    } else if (forceSelect || !hint) {
      params.set('prompt', 'select_account');
    }

    if (hint && !forceSelect) {
      params.set('login_hint', hint);
    }

    popup.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  } catch (err) {
    try {
      if (!popup.closed) popup.close();
    } catch {
      // ignore
    }
    throw err;
  }

  const callbackData = await new Promise<{
    accessToken?: string;
    expiresIn?: number;
    code?: string;
  }>((resolve, reject) => {
    const timer = window.setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error('Finestra di accesso Google chiusa prima del completamento.'));
      }
    }, 500);

    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data?.type !== 'GIORNO_OAUTH_CALLBACK' || ev.data?.provider !== 'google' || ev.source !== popup) return;
      cleanup();
      if (ev.data.error) return reject(new Error(`Accesso Google negato: ${ev.data.error}`));
      if (ev.data.state !== state) return reject(new Error('Verifica di sicurezza state fallita.'));
      if (useAuthCode) {
        if (!ev.data.code) return reject(new Error('Nessun codice OAuth ricevuto da Google.'));
        resolve({ code: String(ev.data.code) });
      } else {
        if (!ev.data.accessToken) return reject(new Error('Nessun token ricevuto da Google.'));
        resolve({ accessToken: ev.data.accessToken, expiresIn: ev.data.expiresIn || 3600 });
      }
    };

    const cleanup = () => {
      window.clearInterval(timer);
      window.removeEventListener('message', onMsg);
    };
    window.addEventListener('message', onMsg);
  });

  let accessToken = callbackData.accessToken || '';
  let expiresIn = callbackData.expiresIn || 3600;
  let encryptedSession: string | null = null;

  if (useAuthCode && callbackData.code) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    let exchangeFailed = false;
    let exchangeErrorMsg = '';
    try {
      const exRes = await fetch(`${workerBase}/oauth/exchange`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
        body: JSON.stringify({
          code: callbackData.code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        }),
      });
      const exData = (await exRes.json().catch(() => null)) as {
        access_token?: string;
        expires_in?: number;
        encrypted_session?: string | null;
        error?: string;
      } | null;
      if (!exRes.ok || !exData?.access_token) {
        exchangeFailed = true;
        exchangeErrorMsg =
          exData?.error || `Scambio OAuth sul Cloudflare Worker fallito (${exRes.status}).`;
        markWorkerHealth(workerBase, false);
      } else {
        markWorkerHealth(workerBase, true);
        accessToken = exData.access_token;
        expiresIn = Number(exData.expires_in || 3600);
        if (exData.encrypted_session) {
          encryptedSession = exData.encrypted_session;
        }
      }
    } catch {
      exchangeFailed = true;
      exchangeErrorMsg = 'Cloudflare Worker non raggiungibile durante lo scambio OAuth.';
      markWorkerHealth(workerBase, false);
    } finally {
      window.clearTimeout(timer);
    }

    if (exchangeFailed) {
      // Only fall back to silent GIS when re-authenticating the same known account;
      // when forceSelect is true, the user may have picked a different account in the popup.
      if (forceSelect) {
        throw new Error(exchangeErrorMsg);
      }
      if (!existingSession) throw new Error(exchangeErrorMsg);
      const fallbackSession = existingSession;
      const gisFallback = await refreshGoogleTokenViaGis(clientId, fallbackSession, 8000);
      if (gisFallback.ok) {
        accessToken = gisFallback.token.accessToken;
        expiresIn = Math.max(60, Math.round((gisFallback.token.expiresAt - Date.now()) / 1000) + 60);
      } else {
        throw new Error(exchangeErrorMsg);
      }
    }
  }

  const profile = await googleProfile(accessToken);
  const sameAccount = profile.sub === existingSession?.accountId;
  const token: WebToken = {
    accessToken,
    accountId: profile.sub,
    encryptedSession: encryptedSession ?? (sameAccount ? existingSession?.encryptedSession ?? null : null),
    expiresAt: safeExpiresAt(expiresIn),
    email: profile.email ?? null,
    name: profile.name ?? null,
    avatarUrl: profile.picture ?? null,
  };
  if ((getStoredWebSession('google')?.accountId ?? null) !== (existingSession?.accountId ?? null)) {
    throw createAuthExpiredError('Account Google cambiato durante l’accesso. Riprova.');
  }
  persistGoogleSession(token);
  return token;
}

/**
 * Invoked directly from a user click/tap when a previous Google session expired.
 * Tries the Cloudflare Worker refresh first if available, then standard Google GIS,
 * falling back cleanly to the OAuth popup with login_hint (which automatically uses
 * standard Google OAuth if the worker is blocked).
 */
export async function webReconnectGoogleInteractive(
  clientId: string,
  workerUrl = ''
): Promise<WebToken> {
  const session = getStoredWebSession('google');
  const workerBase = normalizeWorkerUrl(workerUrl);

  if (workerBase && session?.encryptedSession && shouldTryWorker(workerBase)) {
    const renewed = await refreshGoogleTokenViaWorker(workerBase, session, 4000).catch(() => null);
    if (renewed) return renewed;
  }

  const workerReachable = workerBase ? await isWorkerHealthy(workerBase, 1500) : false;

  // Only fall back to 60-minute GIS tokens when the OAuth Worker is unavailable/unconfigured.
  // If the Worker is healthy but encryptedSession is missing or invalid, go straight to
  // webLoginGoogle so we obtain a fresh permanent encryptedSession instead of looping hourly.
  if (!workerReachable && clientId.trim() && session) {
    const gisResult = await refreshGoogleTokenViaGis(clientId, session, 2800);
    if (gisResult.ok) return gisResult.token;
  }

  return webLoginGoogle(clientId, {
    forceAccountSelect: false,
    loginHint: session?.email || null,
    workerUrl: workerBase,
  });
}

export async function webLoginMicrosoft(clientId: string): Promise<WebToken> {
  if (!clientId.trim()) {
    throw new Error(
      'Inserisci il tuo Microsoft Azure Client ID (piattaforma SPA) nelle Impostazioni OAuth.'
    );
  }
  const state = randomBase64Url(16);
  const verifier = randomBase64Url(32);
  const challenge = await sha256Base64Url(verifier);
  const redirectUri = getWebRedirectUri();

  const params = new URLSearchParams({
    client_id: clientId.trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    response_mode: 'query',
    scope: 'openid profile email offline_access User.Read Calendars.Read',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  });

  const popup = openCenteredPopup(
    `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`,
    'Accedi con Microsoft Teams — myLife'
  );

  const code = await new Promise<string>((resolve, reject) => {
    const timer = window.setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error('Finestra di accesso Microsoft chiusa prima del completamento.'));
      }
    }, 500);

    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data?.type !== 'GIORNO_OAUTH_CALLBACK' || ev.data?.provider !== 'microsoft') return;
      cleanup();
      if (ev.data.error) return reject(new Error(`Accesso Microsoft negato: ${ev.data.error}`));
      if (ev.data.state !== state) return reject(new Error('Verifica di sicurezza state fallita.'));
      if (!ev.data.code) return reject(new Error('Nessun codice ricevuto da Microsoft.'));
      resolve(ev.data.code);
    };

    const cleanup = () => {
      window.clearInterval(timer);
      window.removeEventListener('message', onMsg);
    };
    window.addEventListener('message', onMsg);
  });

  const body = new URLSearchParams({
    client_id: clientId.trim(),
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    scope: 'openid profile email offline_access User.Read Calendars.Read',
  });

  const tokenRes = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Scambio token Microsoft fallito: ${errText}`);
  }
  const parsed = await tokenRes.json();

  let profile: { displayName?: string; mail?: string; userPrincipalName?: string } = {};
  try {
    const res = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${parsed.access_token}` },
    });
    if (res.ok) profile = await res.json();
  } catch {
    // non-fatal
  }

  const token: WebToken = {
    accessToken: parsed.access_token,
    refreshToken: parsed.refresh_token || null,
    expiresAt: safeExpiresAt(parsed.expires_in),
    email: profile.mail || profile.userPrincipalName || null,
    name: profile.displayName || null,
    avatarUrl: null,
  };
  safeSetLocalStorage(LS_MS_TOKEN, JSON.stringify(token));
  return token;
}

function hasRichContent(item: unknown): number {
  if (item && typeof item === 'object' && 'contentHtml' in item) {
    const html = (item as { contentHtml?: unknown }).contentHtml;
    if (typeof html === 'string') return html.trim().length;
  }
  return 0;
}

export function mergeByUpdatedAt<T extends { id: string; updatedAt: string }>(
  base: T[],
  incoming: T[],
  compare?: (current: T, incoming: T) => number
): T[] {
  const map = new Map<string, T>();
  for (const item of base) map.set(item.id, item);
  for (const item of incoming) {
    const cur = map.get(item.id);
    const priority = cur ? compare?.(cur, item) ?? 0 : 0;
    if (!cur || priority > 0 || (priority === 0 && (
      item.updatedAt > cur.updatedAt ||
      (item.updatedAt === cur.updatedAt && hasRichContent(item) > hasRichContent(cur))
    ))) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

export interface LocalSyncSnapshotInput {
  revision: number;
  hasSyncedBefore: boolean;
  syncedNotes: Record<string, NoteSyncBase>;
  dirtySectionIds: string[];
  dirtyNoteIds: string[];
  dirtyPurgedSectionIds: string[];
  dirtyPurgedNoteIds: string[];
  uiSettingsDirty: boolean;
  sections: Section[];
  notes: Note[];
  purgedSectionIds: string[];
  purgedNoteIds: string[];
  uiSettings: UiSettings;
}

export interface WebDriveSyncOutcome {
  result: SyncResult;
  remoteModifiedTime: string | null;
  uploadedRevision: number;
  syncedNoteBases: Array<{ id: string; base: NoteSyncBase }>;
  sections: Section[];
  notes: Note[];
  purgedSectionIds: string[];
  purgedNoteIds: string[];
  uiSettings: UiSettings;
  dirtyDuringUpload: boolean;
}

export async function webCheckRemoteDriveModifiedTime(
  googleClientId = '',
  workerUrl = ''
): Promise<{ fileId: string | null; modifiedTime: string | null }> {
  const request = await createDriveRequester(googleClientId, workerUrl);
  const names = isDevWebChannel()
    ? `(name contains '${REVISION_PREFIX}' or name = '${DRIVE_SYNC_FILENAME}')`
    : `name = '${DRIVE_SYNC_FILENAME}'`;
  const q = encodeURIComponent(`${names} and trashed = false`);
  const listUrl = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&orderBy=modifiedTime%20desc&pageSize=5&fields=files(id,modifiedTime)&q=${q}`;
  const res = await request(listUrl, 'Controllo Google Drive');
  const data = (await res.json()) as { files?: { id: string; modifiedTime?: string }[] };
  const primary = data.files?.[0];
  return {
    fileId: primary?.id || null,
    modifiedTime: primary?.modifiedTime
      ? isDevWebChannel() ? `${primary.modifiedTime}:${primary.id}` : primary.modifiedTime
      : null,
  };
}

export type DriveSyncMode = 'normal' | 'force-push' | 'force-pull';

export function mergeDriveUiSettings(
  local: UiSettings,
  remote: UiSettings,
  preferLocal = (local.updatedAt || '') > (remote.updatedAt || '')
): UiSettings {
  const preferred = preferLocal ? local : remote;
  const other = preferLocal ? remote : local;
  const ai = local.aiPreferences;
  const remoteAi = remote.aiPreferences;

  // Keep the environment list and its metadata from the winning snapshot.
  // Appearance and typography changes in different environments can merge independently.
  let environments = preferred.environments;
  if (Array.isArray(environments) && Array.isArray(other.environments)) {
    const otherById = new Map(other.environments.map((env) => [env.id, env]));
    const merged = environments.map((env) => {
      const alternate = otherById.get(env.id);
      if (!alternate?.preferences || (env.preferences &&
        (alternate.preferencesUpdatedAt || '') <= (env.preferencesUpdatedAt || ''))) {
        return env;
      }
      return {
        ...env,
        preferences: alternate.preferences,
        preferencesUpdatedAt: alternate.preferencesUpdatedAt,
      };
    });
    if (merged.some((env, index) => env !== environments[index])) environments = merged;
  }
  const localFinanze = local.finanzeData;
  const remoteFinanze = remote.finanzeData;
  const finanzeData =
    localFinanze && (!remoteFinanze || (localFinanze.updatedAt || '') > (remoteFinanze.updatedAt || ''))
      ? localFinanze
      : remoteFinanze;
  const documentiData = mergeDocumentiData(local.documentiData, remote.documentiData);
  return {
    ...preferred,
    environments,
    aiPreferences: ai && (!remoteAi || (ai.updatedAt || '') > (remoteAi.updatedAt || '')) ? ai : remoteAi,
    ...(finanzeData ? { finanzeData } : {}),
    ...(documentiData ? { documentiData } : {}),
  };
}

export async function webSyncGoogleDrive(
  getFreshLocal: () => LocalSyncSnapshotInput,
  googleClientId = '',
  mode: DriveSyncMode = 'normal',
  workerUrl = '',
  beforeUpload?: () => Promise<void>
): Promise<WebDriveSyncOutcome> {
  assertWebAccountContext();
  const request = await createDriveRequester(googleClientId, workerUrl);

  const versioned = isDevWebChannel();
  const attachmentStore = createDriveAttachmentStore(request, DRIVE_ARCHIVE_PREFIX);
  const archives = versioned
    ? await listArchiveFiles(request, `name contains '${REVISION_PREFIX}'`)
    : [];
  const deviceArchives = new Map<string, typeof archives[number]>();
  for (const entry of archives) {
    if (!deviceArchives.has(entry.name)) deviceArchives.set(entry.name, entry);
  }
  // Existing dev installations are copied into the new format on their first sync.
  // The legacy snapshot is left intact so the old dev build can still be recovered.
  const files = archives.length
    ? [...deviceArchives.values()]
    : await listArchiveFiles(request, `name = '${DRIVE_SYNC_FILENAME}'`);
  let fileId = files[0]?.id;
  let latestModifiedTime: string | null = files[0]?.modifiedTime || null;
  const duplicateFileIds = versioned ? [] : files.slice(1).map((f) => f.id);

  let remoteSections: Section[] = [];
  let remoteNotes: Note[] = [];
  const remoteBases = new Map<string, NoteSyncBase>();
  let remoteUiSettings: UiSettings | null = null;
  let remoteMaxSyncedAt = '';
  let resetAt = '';
  let hasNewConflicts = false;
  let validRemoteSnapshots = 0;
  const remotePurgedSecSet = new Set<string>();
  const remotePurgedNoteSet = new Set<string>();

  for (const fileEntry of files) {
    let dlRes: Response;
    try {
      dlRes = await request(
        `https://www.googleapis.com/drive/v3/files/${fileEntry.id}?alt=media`, 'Download Google Drive'
      );
    } catch (err) {
      if (err instanceof DriveSyncError && err.kind === 'request' && /\(HTTP 404\)/.test(err.message)) {
        throw temporaryDriveError();
      }
      throw err;
    }
    const remoteText = await dlRes.text().catch(() => { throw temporaryDriveError(); });
    // Older builds created empty placeholders before uploading. All other invalid snapshots
    // are treated as errors to avoid quietly replacing potentially recoverable data.
    if (!remoteText.trim() && !archives.length) continue;
    let remote: {
      syncedAt?: string;
      resetAt?: string;
      sections?: Section[];
      notes?: Note[];
      noteBases?: Record<string, NoteSyncBase>;
      purgedSectionIds?: string[];
      purgedNoteIds?: string[];
      uiSettings?: UiSettings;
    };
    try {
      remote = JSON.parse(remoteText);
    } catch {
      throw new Error('L’archivio Google Drive non è leggibile. Nessuna nota è stata sostituita.');
    }
    if (!remote || !Array.isArray(remote.sections) || !Array.isArray(remote.notes)) {
      throw new Error('L’archivio Google Drive non è leggibile. Nessuna nota è stata sostituita.');
    }
    validRemoteSnapshots += 1;
    if (archives.length && (remote.resetAt ?? '') < resetAt) continue;
    if (archives.length && (remote.resetAt ?? '') > resetAt) {
      resetAt = remote.resetAt!;
      remoteSections = [];
      remoteNotes = [];
      remoteBases.clear();
      remoteUiSettings = null;
      remotePurgedSecSet.clear();
      remotePurgedNoteSet.clear();
      remoteMaxSyncedAt = '';
      hasNewConflicts = false;
    }
    if (typeof remote.syncedAt === 'string' && remote.syncedAt > remoteMaxSyncedAt) {
      remoteMaxSyncedAt = remote.syncedAt;
    }
    remoteSections = mergeByUpdatedAt(remoteSections, remote.sections);
    if (archives.length) {
      const byId = new Map(remoteNotes.map((note) => [note.id, note]));
      for (const note of await attachmentStore.decode(remote.notes)) {
        const base = remote.noteBases?.[note.id] ?? recordNoteBase(note);
        const previous = byId.get(note.id);
        const previousBase = remoteBases.get(note.id);
        if (!previous || !previousBase) {
          byId.set(note.id, note);
          remoteBases.set(note.id, base);
          continue;
        }
        const merged = mergeNoteVersions(previous, note, previousBase, base);
        byId.set(note.id, merged.note);
        remoteBases.set(note.id, merged.base);
        if (merged.other && !byId.has(merged.other.id)) {
          byId.set(merged.other.id, merged.other);
          remoteBases.set(merged.other.id, recordNoteBase(merged.other));
          hasNewConflicts = true;
        }
      }
      remoteNotes = [...byId.values()];
    } else {
      remoteNotes = mergeByUpdatedAt(remoteNotes, remote.notes, compareCalendarCancellation);
    }
    for (const id of remote.purgedSectionIds ?? []) if (id && id !== 'giornata') remotePurgedSecSet.add(id);
    for (const id of remote.purgedNoteIds ?? []) if (id) remotePurgedNoteSet.add(id);
    if (remote.uiSettings && typeof remote.uiSettings === 'object') {
      remoteUiSettings = remoteUiSettings ? mergeDriveUiSettings(remote.uiSettings, remoteUiSettings) : remote.uiSettings;
    }
  }

  // 3. Read fresh local state & determine strictly dirty local items vs authoritative online state
  const freshBeforeUpload = getFreshLocal();
  const isFirstCloudInit = validRemoteSnapshots === 0;
  const allKnownSectionEnv = new Map<string, string | undefined>();
  for (const s of remoteSections) allKnownSectionEnv.set(s.id, s.environmentId);
  for (const s of freshBeforeUpload.sections) {
    if (!allKnownSectionEnv.has(s.id) || s.environmentId) {
      allKnownSectionEnv.set(s.id, s.environmentId);
    }
  }

  const ensureSafeConflictSection = (conflict: Note, purgedSecs: Set<string>): Note => {
    if (!purgedSecs.has(conflict.sectionId)) return conflict;
    const envId = conflict.environmentId || allKnownSectionEnv.get(conflict.sectionId);
    return {
      ...conflict,
      sectionId: 'giornata',
      ...(envId ? { environmentId: envId } : {}),
    };
  };

  let purgedSecSetBefore: Set<string>;
  let purgedNoteSetBefore: Set<string>;
  let mergedForUploadSections: Section[];
  let mergedForUploadNotes: Note[];
  let mergedUiSettings: UiSettings;
  let needsUpload: boolean;
  const uploadedBases = new Map(remoteBases);

  if (mode === 'force-push') {
    purgedSecSetBefore = new Set<string>(
      freshBeforeUpload.purgedSectionIds.filter((id) => id !== 'giornata')
    );
    purgedNoteSetBefore = new Set<string>(freshBeforeUpload.purgedNoteIds);
    mergedForUploadSections = freshBeforeUpload.sections
      .filter((s) => !purgedSecSetBefore.has(s.id))
      .map((s) =>
        s.isDefault || s.id === 'giornata'
          ? { ...s, isDefault: true, deleted: false, deletedAt: null }
          : s
      );
    mergedForUploadNotes = freshBeforeUpload.notes
      .filter((n) => !purgedNoteSetBefore.has(n.id) && !purgedSecSetBefore.has(n.sectionId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    mergedUiSettings = freshBeforeUpload.uiSettings;
    needsUpload = true;
  } else if (mode === 'force-pull') {
    if (validRemoteSnapshots === 0) {
      throw new Error('Nessuna copia valida trovata su Google Drive.');
    }
    purgedSecSetBefore = new Set<string>(remotePurgedSecSet);
    purgedNoteSetBefore = new Set<string>(remotePurgedNoteSet);
    mergedForUploadSections = remoteSections
      .filter((s) => !purgedSecSetBefore.has(s.id))
      .map((s) =>
        s.isDefault || s.id === 'giornata'
          ? { ...s, isDefault: true, deleted: false, deletedAt: null }
          : s
      );
    mergedForUploadNotes = remoteNotes
      .filter((n) => !purgedNoteSetBefore.has(n.id) && !purgedSecSetBefore.has(n.sectionId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    mergedUiSettings = remoteUiSettings || freshBeforeUpload.uiSettings;
    needsUpload = false;
  } else {
    const dirtySecSet = new Set<string>(freshBeforeUpload.dirtySectionIds);
    const dirtyNoteSet = new Set<string>(freshBeforeUpload.dirtyNoteIds);

    if (isFirstCloudInit) {
      for (const s of freshBeforeUpload.sections) {
        if (!DEMO_SEED_IDS.has(s.id)) dirtySecSet.add(s.id);
      }
      for (const n of freshBeforeUpload.notes) {
        if (!DEMO_SEED_IDS.has(n.id) && !DEMO_SEED_IDS.has(n.sectionId)) dirtyNoteSet.add(n.id);
      }
    } else if (!freshBeforeUpload.hasSyncedBefore && remoteMaxSyncedAt) {
      // One-time migration safety: rescue ONLY genuine local edits created AFTER Drive's last syncedAt
      for (const s of freshBeforeUpload.sections) {
        if (!DEMO_SEED_IDS.has(s.id) && s.updatedAt > remoteMaxSyncedAt) {
          dirtySecSet.add(s.id);
        }
      }
      for (const n of freshBeforeUpload.notes) {
        if (
          !DEMO_SEED_IDS.has(n.id) &&
          !DEMO_SEED_IDS.has(n.sectionId) &&
          n.updatedAt > remoteMaxSyncedAt
        ) {
          dirtyNoteSet.add(n.id);
        }
      }
    }

    purgedSecSetBefore = new Set<string>([
      ...remotePurgedSecSet,
      ...freshBeforeUpload.dirtyPurgedSectionIds.filter((id) => id !== 'giornata'),
    ]);
    purgedNoteSetBefore = new Set<string>([
      ...remotePurgedNoteSet,
      ...freshBeforeUpload.dirtyPurgedNoteIds,
    ]);

    // Online is 100% authoritative for non-dirty items; dirty local edits overlay onto online state
    const dirtyLocalSections = freshBeforeUpload.sections.filter(
      (s) => dirtySecSet.has(s.id) && !purgedSecSetBefore.has(s.id)
    );
    const localNotesToMerge = freshBeforeUpload.notes.flatMap((note) => {
      const dirty = dirtyNoteSet.has(note.id);
      if (!dirty && !note.calendarCancelledAt) return [];
      if (purgedNoteSetBefore.has(note.id) || purgedSecSetBefore.has(note.sectionId)) {
        // Preserve edits from a device that was offline when a different device
        // permanently removed the note or its section.
        const envId = note.environmentId || allKnownSectionEnv.get(note.sectionId);
        return dirty && !note.deleted ? [recoverNoteAfterRemotePurge(note, envId)] : [];
      }
      return [note];
    });

    const secById = new Map<string, Section>();
    for (const rs of remoteSections) {
      if (!purgedSecSetBefore.has(rs.id)) secById.set(rs.id, rs);
    }
    for (const ls of dirtyLocalSections) {
      const existingRemote = secById.get(ls.id);
      if (!existingRemote || ls.updatedAt >= existingRemote.updatedAt) {
        secById.set(ls.id, ls);
      }
    }
    mergedForUploadSections = Array.from(secById.values()).map((s) =>
      s.isDefault || s.id === 'giornata'
        ? { ...s, isDefault: true, deleted: false, deletedAt: null }
        : s
    );

    const noteById = new Map<string, Note>();
    for (const rn of remoteNotes) {
      if (rn.id.startsWith('conflict:') && purgedSecSetBefore.has(rn.sectionId)) {
        noteById.set(rn.id, ensureSafeConflictSection(rn, purgedSecSetBefore));
      } else if (!purgedNoteSetBefore.has(rn.id) && !purgedSecSetBefore.has(rn.sectionId)) {
        noteById.set(rn.id, rn);
      }
    }
    let calendarStateChanged = false;
    for (const ln of localNotesToMerge) {
      const existingRemote = noteById.get(ln.id);
      const priority = existingRemote ? compareCalendarCancellation(existingRemote, ln) : 0;
      const differsFromRemote =
        existingRemote &&
        (existingRemote.updatedAt !== ln.updatedAt ||
          existingRemote.title !== ln.title ||
          existingRemote.contentHtml !== ln.contentHtml ||
          Boolean(existingRemote.deleted) !== Boolean(ln.deleted));
      if (existingRemote && priority === 0 && dirtyNoteSet.has(ln.id) && differsFromRemote) {
        const prior = freshBeforeUpload.syncedNotes[ln.id];
        const remoteBase = remoteBases.get(ln.id) ?? recordNoteBase(existingRemote);
        if (versioned || prior) {
          const merged = mergeNoteVersions(ln, existingRemote, recordNoteBase(ln, prior), remoteBase);
          noteById.set(ln.id, merged.note);
          uploadedBases.set(ln.id, merged.base);
          if (merged.other && !noteById.has(merged.other.id)) {
            const safeConflict = ensureSafeConflictSection(merged.other, purgedSecSetBefore);
            noteById.set(safeConflict.id, safeConflict);
            uploadedBases.set(safeConflict.id, recordNoteBase(safeConflict));
          }
          continue;
        }
      }
      if (ln.calendarCancelledAt && (!existingRemote || priority > 0)) calendarStateChanged = true;
      if (!existingRemote || priority > 0 || (priority === 0 && dirtyNoteSet.has(ln.id) && (
        ln.updatedAt >= existingRemote.updatedAt
      ))) {
        noteById.set(ln.id, ln);
      }
    }
    mergedForUploadNotes = Array.from(noteById.values()).sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
    );
    const reconciledBeforeUpload = reconcileSyncedNotes(mergedForUploadNotes);
    mergedForUploadNotes = reconciledBeforeUpload.notes;

    // Keep independently edited AI defaults when a newer snapshot changes general preferences.
    const localUi = freshBeforeUpload.uiSettings;
    const preferLocal = freshBeforeUpload.uiSettingsDirty &&
      localUi.updatedAt > (remoteUiSettings?.updatedAt || '');
    mergedUiSettings = remoteUiSettings
      ? mergeDriveUiSettings(localUi, remoteUiSettings, preferLocal)
      : localUi;
    const documentiChangedForUpload =
      Boolean(mergedUiSettings.documentiData || remoteUiSettings?.documentiData) &&
      JSON.stringify(mergedUiSettings.documentiData ?? null) !==
        JSON.stringify(remoteUiSettings?.documentiData ?? null);
    const uiSettingsChangedForUpload = !remoteUiSettings || preferLocal ||
      mergedUiSettings.aiPreferences !== remoteUiSettings.aiPreferences ||
      mergedUiSettings.finanzeData !== remoteUiSettings.finanzeData ||
      documentiChangedForUpload ||
      mergedUiSettings.environments !== remoteUiSettings.environments;

    needsUpload =
      !fileId ||
      isFirstCloudInit ||
      (versioned && (!archives.length || hasNewConflicts)) ||
      duplicateFileIds.length > 0 ||
      dirtySecSet.size > 0 ||
      dirtyNoteSet.size > 0 ||
      calendarStateChanged ||
      reconciledBeforeUpload.changedIds.length > 0 ||
      freshBeforeUpload.dirtyPurgedSectionIds.length > 0 ||
      freshBeforeUpload.dirtyPurgedNoteIds.length > 0 ||
      uiSettingsChangedForUpload;
  }

  const syncedAt = new Date().toISOString();

  // The dev channel appends immutable snapshots. A second device can commit at
  // the same time without overwriting the first device's copy.
  for (const note of mergedForUploadNotes) {
    const previous = uploadedBases.get(note.id) ?? freshBeforeUpload.syncedNotes[note.id];
    uploadedBases.set(note.id, recordNoteBase(note, previous));
  }
  if (needsUpload) {
    await beforeUpload?.();
    const data = {
      version: versioned ? 4 : 3,
      syncedAt,
      sections: mergedForUploadSections,
      notes: versioned ? await attachmentStore.encode(mergedForUploadNotes) : mergedForUploadNotes,
      purgedSectionIds: Array.from(purgedSecSetBefore),
      purgedNoteIds: Array.from(purgedNoteSetBefore),
      uiSettings: mergedUiSettings,
      ...(versioned ? {
        resetAt: mode === 'force-push' ? syncedAt : resetAt,
        noteBases: Object.fromEntries(mergedForUploadNotes.map((note) => [note.id, uploadedBases.get(note.id)])),
      } : {}),
    };
    const snapshot = JSON.stringify(data);
    if (versioned) {
      const file = await createArchiveFile(
        request, `${REVISION_PREFIX}${getArchiveDeviceId()}`,
        new Blob([snapshot], { type: 'application/json' }), 'Caricamento revisione myLife'
      );
      fileId = file.id;
      latestModifiedTime = file.modifiedTime ?? null;
      void pruneOldDriveRevisions(request, REVISION_PREFIX, file.id);
    } else {
      // Keep the shared snapshot readable by Windows and older web clients. The
      // web history is a separate archive with attachments stored once.
      const previousNotes = new Map(remoteNotes.map((note) => [note.id, note]));
      const nextVersions = new Map(mergedForUploadNotes.map((note) => [note.id, note.updatedAt]));
      const revisions = [
        ...mergedForUploadNotes.filter((note) => previousNotes.get(note.id)?.updatedAt !== note.updatedAt),
        ...remoteNotes.filter((note) => nextVersions.get(note.id) !== note.updatedAt),
      ];
      if (revisions.length) {
        const content = JSON.stringify({ notes: await attachmentStore.encode(revisions) });
        const revFile = await createArchiveFile(
          request, `${REVISION_PREFIX}production`,
          new Blob([content], { type: 'application/json' }), 'Salvataggio cronologia myLife'
        );
        void pruneOldDriveRevisions(request, REVISION_PREFIX, revFile.id);
      }

      if (!fileId) {
        const createRes = await request('https://www.googleapis.com/drive/v3/files', 'Creazione file su Google Drive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: DRIVE_SYNC_FILENAME,
            parents: ['appDataFolder'],
            mimeType: 'application/json',
          }),
        });
        const created = (await createRes.json()) as { id: string; modifiedTime?: string };
        fileId = created.id;
      }

      const upRes = await request(
        `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media&fields=id,modifiedTime`,
        'Caricamento su Google Drive',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: snapshot,
        }
      );
      try {
        const upMeta = (await upRes.json()) as { id?: string; modifiedTime?: string };
        if (upMeta.modifiedTime) latestModifiedTime = upMeta.modifiedTime;
      } catch {
        // ignore metadata parse error
      }

      // Clean up any historical duplicate sync files in appDataFolder
      if (duplicateFileIds.length > 0) {
        await Promise.allSettled(
          duplicateFileIds.map((dupId) =>
            request(`https://www.googleapis.com/drive/v3/files/${dupId}`, 'Pulizia duplicati su Google Drive', {
              method: 'DELETE',
            }).catch(() => {})
          )
        );
      }
    }
  }

  // 5. Check if user typed/edited while the network request was in flight
  const freshAfterUpload = getFreshLocal();
  const dirtyDuringUpload = freshAfterUpload.revision !== freshBeforeUpload.revision;

  const finalPurgedSecSet = new Set<string>([
    ...purgedSecSetBefore,
    ...freshAfterUpload.dirtyPurgedSectionIds.filter((id) => id !== 'giornata'),
  ]);
  const finalPurgedNoteSet = new Set<string>([
    ...purgedNoteSetBefore,
    ...freshAfterUpload.dirtyPurgedNoteIds,
  ]);

  let finalSections = mergedForUploadSections.filter((s) => !finalPurgedSecSet.has(s.id));
  let finalNotes = mergedForUploadNotes.filter(
    (n) => !finalPurgedNoteSet.has(n.id) && !finalPurgedSecSet.has(n.sectionId)
  );
  let finalUiSettings = mergedUiSettings;

  if (dirtyDuringUpload) {
    const newDirtySecSet = new Set(freshAfterUpload.dirtySectionIds);
    const newDirtyNoteSet = new Set(freshAfterUpload.dirtyNoteIds);
    finalSections = mergeByUpdatedAt(
      finalSections,
      freshAfterUpload.sections.filter((s) => newDirtySecSet.has(s.id) && !finalPurgedSecSet.has(s.id))
    );
    finalNotes = mergeByUpdatedAt(
      finalNotes,
      freshAfterUpload.notes.filter(
        (n) =>
          newDirtyNoteSet.has(n.id) &&
          !finalPurgedNoteSet.has(n.id) &&
          !finalPurgedSecSet.has(n.sectionId)
      ),
      compareCalendarCancellation
    );
    if (freshAfterUpload.uiSettingsDirty) {
      const afterUi = freshAfterUpload.uiSettings;
      finalUiSettings = mergeDriveUiSettings(afterUi, mergedUiSettings);
    }
  }

  finalSections = finalSections.map((s) =>
    s.isDefault || s.id === 'giornata'
      ? { ...s, isDefault: true, deleted: false, deletedAt: null }
      : s
  );
  finalNotes = reconcileSyncedNotes(finalNotes).notes.sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
  );

  return {
    result: {
      syncedAt: remoteMaxSyncedAt && !needsUpload ? remoteMaxSyncedAt : syncedAt,
      sectionsCount: finalSections.filter((s) => !s.deleted).length,
      notesCount: finalNotes.filter((n) => !n.deleted).length,
      driveFileId: fileId || '',
    },
    remoteModifiedTime: versioned && latestModifiedTime && fileId
      ? `${latestModifiedTime}:${fileId}`
      : latestModifiedTime,
    uploadedRevision: freshBeforeUpload.revision,
    syncedNoteBases: mergedForUploadNotes.map((note) => ({ id: note.id, base: uploadedBases.get(note.id)! })),
    sections: finalSections,
    notes: finalNotes,
    purgedSectionIds: Array.from(finalPurgedSecSet),
    purgedNoteIds: Array.from(finalPurgedNoteSet),
    uiSettings: finalUiSettings,
    dirtyDuringUpload,
  };
}

const MAX_DRIVE_REVISIONS = 30;
const MAX_PRUNE_DELETES_PER_SYNC = 15;

async function pruneOldDriveRevisions(
  request: (url: string, operation: string, init?: RequestInit) => Promise<Response>,
  prefix: string,
  keepFileId?: string | null
): Promise<void> {
  try {
    const existing = await listArchiveFiles(request, `name contains '${prefix}'`);
    const revisions = existing.filter((f) => f.name.startsWith(prefix));
    if (revisions.length <= MAX_DRIVE_REVISIONS) return;
    const toDelete = revisions
      .slice(MAX_DRIVE_REVISIONS)
      .filter((f) => f.id !== keepFileId)
      .slice(0, MAX_PRUNE_DELETES_PER_SYNC);
    if (!toDelete.length) return;
    await Promise.allSettled(
      toDelete.map((f) =>
        request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}`, 'Pulizia vecchie revisioni Drive', {
          method: 'DELETE',
        }).catch(() => {})
      )
    );
  } catch {
    // Best-effort retention cleanup; never fail sync
  }
}

export async function webListNoteHistory(noteId: string, clientId: string, workerUrl: string) {
  const request = await createDriveRequester(clientId, workerUrl);
  const files = await listArchiveFiles(request, `name contains '${REVISION_PREFIX}' or name = '${DRIVE_SYNC_FILENAME}'`);
  const seen = new Set<string>();
  const history: Array<{ noteId: string; fileId: string; title: string; updatedAt: string; deleted: boolean }> = [];
  // Prefer immutable copies when a version is also present in the shared snapshot, bounded to recent revisions.
  const revFiles = files.filter((file) => file.name.startsWith(REVISION_PREFIX)).slice(0, MAX_DRIVE_REVISIONS);
  const snapFiles = files.filter((file) => !file.name.startsWith(REVISION_PREFIX)).slice(0, 3);
  const sorted = [...revFiles, ...snapFiles];

  const CONCURRENCY = 6;
  const fetched: Array<{ fileId: string; notes: Note[] }> = new Array(sorted.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < sorted.length) {
      const idx = cursor++;
      const file = sorted[idx];
      try {
        const response = await request(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`, 'Cronologia nota');
        const text = await response.text();
        if (!text.trim()) continue;
        const snapshot = JSON.parse(text) as { notes?: Note[] };
        fetched[idx] = { fileId: file.id, notes: snapshot.notes ?? [] };
      } catch {
        // skip unreadable revision file
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, sorted.length) }, worker));

  for (const item of fetched) {
    if (!item) continue;
    for (const note of item.notes) {
      if (noteId && note.id !== noteId) continue;
      const key = `${note.id}:${note.updatedAt}`;
      if (seen.has(key)) continue;
      seen.add(key);
      history.push({ noteId: note.id, fileId: item.fileId, title: note.title, updatedAt: note.updatedAt, deleted: Boolean(note.deleted) });
    }
  }
  history.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (noteId) return history;
  const listed = new Set<string>();
  return history.filter((entry) => {
    if (listed.has(entry.noteId)) return false;
    listed.add(entry.noteId);
    return true;
  });
}

export async function webReadHistoryNote(
  noteId: string, fileId: string, clientId: string, workerUrl: string, updatedAt?: string
) {
  const request = await createDriveRequester(clientId, workerUrl);
  const response = await request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, 'Ripristino revisione nota');
  const snapshot = await response.json() as { notes?: Note[] };
  const entry = snapshot.notes?.find((note) => note.id === noteId && (!updatedAt || note.updatedAt === updatedAt));
  if (!entry) throw new Error('Versione della nota non disponibile. Riapri la cronologia per aggiornarla.');
  return (await createDriveAttachmentStore(request, DRIVE_ARCHIVE_PREFIX).decode([entry]))[0];
}

const googleCalendarMetaCache = new Map<string, GoogleCalendarInfo>();

export async function webListGoogleCalendars(
  googleClientId = '',
  workerUrl = ''
): Promise<GoogleCalendarInfo[]> {
  let gTok = await ensureFreshGoogleToken(googleClientId, false, workerUrl);
  if (!gTok) return [];

  try {
    const url = 'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader';
    let res = await fetch(url, {
      headers: { Authorization: `Bearer ${gTok.accessToken}` },
      cache: 'no-store',
    });
    if (res.status === 401 && (googleClientId || workerUrl)) {
      const renewed = await ensureFreshGoogleToken(googleClientId, true, workerUrl);
      if (renewed) {
        gTok = renewed;
        res = await fetch(url, {
          headers: { Authorization: `Bearer ${gTok.accessToken}` },
          cache: 'no-store',
        });
      }
    }
    if (!res.ok) return [];
    const data = await res.json();
    const list: GoogleCalendarInfo[] = [];
    for (const item of data.items || []) {
      if (!item?.id || item.deleted) continue;
      const info: GoogleCalendarInfo = {
        id: item.primary ? 'primary' : String(item.id),
        summary: String(item.summaryOverride || item.summary || item.id),
        primary: Boolean(item.primary),
        backgroundColor: typeof item.backgroundColor === 'string' ? item.backgroundColor : undefined,
      };
      list.push(info);
      googleCalendarMetaCache.set(info.id, info);
    }
    list.sort((a, b) => {
      if (a.primary && !b.primary) return -1;
      if (!a.primary && b.primary) return 1;
      return a.summary.localeCompare(b.summary, 'it', { sensitivity: 'base' });
    });
    return list;
  } catch {
    return [];
  }
}

function formatGcalDateTimeLocal(raw: string): { dateIso: string; time: string } {
  if (!raw) return { dateIso: '', time: '' };
  if (raw.length === 10) {
    return { dateIso: raw, time: 'Tutto il giorno' };
  }
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return { dateIso: `${yyyy}-${mm}-${dd}`, time: `${hh}:${min}` };
  }
  return {
    dateIso: raw.slice(0, 10),
    time: raw.length >= 16 ? raw.slice(11, 16) : 'Tutto il giorno',
  };
}

function parsePeopleFromDescription(rawDesc?: string | null): {
  organizer: string | null;
  attendees: string[];
  optionalAttendees: string[];
} {
  if (!rawDesc || typeof rawDesc !== 'string') {
    return { organizer: null, attendees: [], optionalAttendees: [] };
  }
  // Convert HTML breaks/tags from Power Automate or Outlook into plain lines
  const plain = rawDesc
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');

  let organizer: string | null = null;
  const attendees: string[] = [];
  const optionalAttendees: string[] = [];

  for (const rawLine of plain.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const orgMatch = line.match(/^(?:organizzatore|organizer)\s*[:\-]\s*(.+)$/i);
    if (orgMatch) {
      const val = orgMatch[1].trim().replace(/[;,]+$/, '').trim();
      if (val && !organizer) organizer = val;
      continue;
    }

    const optMatch = line.match(
      /^(?:opzionali|facoltativi|invitati\s+(?:opzionali|facoltativi)|optional\s+attendees)\s*[:\-]\s*(.+)$/i
    );
    if (optMatch) {
      const parts = optMatch[1]
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parts) {
        optionalAttendees.push(p);
      }
      continue;
    }

    const attMatch = line.match(
      /^(?:invitati(?:\s+obbligatori)?|partecipanti|attendees|required\s+attendees)\s*[:\-]\s*(.+)$/i
    );
    if (attMatch) {
      const parts = attMatch[1]
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parts) {
        attendees.push(p);
      }
    }
  }

  return { organizer, attendees, optionalAttendees };
}

function dedupePeople(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return d.toISOString().slice(0, 10);
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export async function webCheckCalendarCancellations(
  lookups: CalendarEventLookup[], googleClientId: string, microsoftClientId: string, workerUrl: string
): Promise<string[]> {
  let [google, teams] = await Promise.all([
    lookups.some((lookup) => lookup.provider === 'google')
      ? ensureFreshGoogleToken(googleClientId, false, workerUrl) : null,
    lookups.some((lookup) => lookup.provider === 'teams')
      ? ensureFreshMicrosoftToken(microsoftClientId, false) : null,
  ]);

  const confirmed: string[] = [];
  for (let offset = 0; offset < lookups.length; offset += 6) {
    await Promise.all(lookups.slice(offset, offset + 6).map(async (lookup) => {
      const isGoogle = lookup.provider === 'google';
      const token = isGoogle ? google : teams;
      if (!token) return;
      const eventId = encodeURIComponent(lookup.eventId);
      const url = isGoogle
        ? `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(lookup.calendarId || 'primary')}/events/${eventId}`
        : `https://graph.microsoft.com/v1.0/me/events/${eventId}?$select=isCancelled`;
      try {
        let response = await fetchWithTimeout(url, {
          headers: { Authorization: `Bearer ${token.accessToken}` },
          cache: 'no-store',
        }, 10000);
        if (response.status === 401) {
          const renewed = isGoogle
            ? (googleClientId || workerUrl ? await ensureFreshGoogleToken(googleClientId, true, workerUrl) : null)
            : (microsoftClientId ? await ensureFreshMicrosoftToken(microsoftClientId, true) : null);
          if (renewed) {
            if (isGoogle) google = renewed;
            else teams = renewed;
            response = await fetchWithTimeout(url, {
              headers: { Authorization: `Bearer ${renewed.accessToken}` },
              cache: 'no-store',
            }, 10000);
          }
        }
        if (response.status === 404 || response.status === 410) {
          confirmed.push(lookup.id);
        } else if (response.ok) {
          const event = await response.json();
          if (isGoogle ? event.status === 'cancelled' : event.isCancelled === true) {
            confirmed.push(lookup.id);
          }
        }
      } catch {
        // The next calendar refresh can check an uncertain result again.
      }
    }));
  }
  return confirmed;
}

export interface CalendarFetchResult {
  events: CalendarEvent[];
  succeededGoogleCalendarIds: string[];
  succeededTeams: boolean;
}

export async function webFetchCalendarEventsWithMeta(
  startIso: string,
  endIso: string,
  googleClientId = '',
  microsoftClientId = '',
  workerUrl = '',
  selectedGoogleCalendars?: SelectedGoogleCalendar[]
): Promise<CalendarFetchResult> {
  const all: CalendarEvent[] = [];
  const succeededGoogleCalendarIds: string[] = [];
  let succeededTeams = false;
  const localTimeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';
  const queryStartIso = shiftIsoDate(startIso, -1);
  const queryEndIso = shiftIsoDate(endIso, 1);

  let gTok = await ensureFreshGoogleToken(googleClientId, false, workerUrl);
  const calendarsToFetch: SelectedGoogleCalendar[] = Array.isArray(selectedGoogleCalendars)
    ? selectedGoogleCalendars
    : [{ id: 'primary', provider: 'google' }];

  if (gTok && calendarsToFetch.length > 0) {
    try {
      const baseParams = new URLSearchParams({
        timeMin: `${queryStartIso}T00:00:00Z`,
        timeMax: `${queryEndIso}T23:59:59Z`,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '2500',
        timeZone: localTimeZone,
      });

      if (googleCalendarMetaCache.size === 0) {
        await webListGoogleCalendars(googleClientId, workerUrl).catch(() => {});
      }

      const fetchSingleCalendar = async (
        cal: SelectedGoogleCalendar
      ): Promise<{ calId: string; ok: boolean; items: CalendarEvent[] }> => {
        const calMeta = googleCalendarMetaCache.get(cal.id);
        const items: CalendarEvent[] = [];
        let pageToken: string | undefined;
        let pageCount = 0;
        let allPagesOk = true;

        try {
          do {
            const pageParams = new URLSearchParams(baseParams);
            if (pageToken) {
              pageParams.set('pageToken', pageToken);
            }
            const gcalUrl = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
              cal.id
            )}/events?${pageParams.toString()}`;
            let res = await fetch(gcalUrl, {
              headers: { Authorization: `Bearer ${gTok!.accessToken}` },
              cache: 'no-store',
            });
            if (res.status === 401 && (googleClientId || workerUrl)) {
              const renewed = await ensureFreshGoogleToken(googleClientId, true, workerUrl);
              if (renewed) {
                gTok = renewed;
                res = await fetch(gcalUrl, {
                  headers: { Authorization: `Bearer ${gTok.accessToken}` },
                  cache: 'no-store',
                });
              }
            }

            if (!res.ok) {
              allPagesOk = false;
              break;
            }
            const data = await res.json();
            const resolvedCalName =
              calMeta?.summary ||
              (typeof data.summary === 'string' && data.summary.trim() ? data.summary.trim() : '') ||
              (cal.id === 'primary' ? 'Calendario principale' : cal.id);
            const resolvedCalColor = calMeta?.backgroundColor;
            for (const item of data.items || []) {
              if (item.status === 'cancelled') continue;
              const startRaw: string = item.start?.dateTime || item.start?.date || '';
              const endRaw: string = item.end?.dateTime || item.end?.date || '';
              const startParsed = formatGcalDateTimeLocal(startRaw);
              if (!startParsed.dateIso || startParsed.dateIso < startIso || startParsed.dateIso > endIso) continue;
              const endParsed = formatGcalDateTimeLocal(endRaw);
              const isAllDay = startRaw.length === 10;
              const eventId = googleEventId(cal.id, item.id);
              const fromDesc = parsePeopleFromDescription(item.description);
              const rawGcalAtt: Array<{ displayName?: string; email?: string; optional?: boolean }> =
                item.attendees || [];
              const nativeReqAttendees: string[] = rawGcalAtt
                .filter((a) => !a.optional)
                .map((a) => a.displayName || a.email || '');
              const nativeOptAttendees: string[] = rawGcalAtt
                .filter((a) => Boolean(a.optional))
                .map((a) => a.displayName || a.email || '');
              const nativeOrganizer: string | null =
                item.organizer?.displayName || item.organizer?.email || null;
              const reqList = dedupePeople([...nativeReqAttendees, ...fromDesc.attendees]);
              const reqSet = new Set(reqList.map((x) => x.toLowerCase()));
              const optList = dedupePeople([...nativeOptAttendees, ...fromDesc.optionalAttendees]).filter(
                (x) => !reqSet.has(x.toLowerCase())
              );
              items.push({
                id: eventId,
                provider: cal.provider === 'teams' ? 'teams' : 'google',
                title: item.summary || '(Senza titolo)',
                dateIso: startParsed.dateIso,
                startTime: isAllDay ? 'Tutto il giorno' : startParsed.time,
                endTime: isAllDay ? '' : endParsed.time,
                joinUrl: item.hangoutLink || null,
                organizer: fromDesc.organizer || nativeOrganizer,
                attendees: reqList,
                optionalAttendees: optList,
                calendarId: cal.id,
                calendarName: resolvedCalName,
                calendarColor: resolvedCalColor,
              });
            }
            pageToken = typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : undefined;
            pageCount += 1;
          } while (pageToken && pageCount < 20);
        } catch {
          allPagesOk = false;
        }

        if (pageToken) allPagesOk = false;

        return { calId: cal.id, ok: allPagesOk, items };
      };

      const perCalResults = await Promise.all(calendarsToFetch.map(fetchSingleCalendar));
      for (const r of perCalResults) {
        all.push(...r.items);
        if (r.ok) succeededGoogleCalendarIds.push(r.calId);
      }
    } catch {
      // ignore network error
    }
  }

  let mTok = await ensureFreshMicrosoftToken(microsoftClientId, false);
  if (mTok) {
    try {
      const params = new URLSearchParams({
        startDateTime: `${queryStartIso}T00:00:00Z`,
        endDateTime: `${queryEndIso}T23:59:59Z`,
        $top: '250',
        $orderby: 'start/dateTime',
      });
      let nextUrl: string | undefined = `https://graph.microsoft.com/v1.0/me/calendarView?${params.toString()}`;
      let msPageCount = 0;
      let msAllPagesOk = true;
      const safeTz = localTimeZone.replace(/"/g, '');
      while (nextUrl && msPageCount < 20) {
        let res: Response = await fetch(nextUrl, {
          headers: {
            Authorization: `Bearer ${mTok.accessToken}`,
            Prefer: `outlook.timezone="${safeTz}"`,
          },
          cache: 'no-store',
        });
        if (res.status === 401 && microsoftClientId) {
          const renewed = await ensureFreshMicrosoftToken(microsoftClientId, true);
          if (renewed) {
            mTok = renewed;
            res = await fetch(nextUrl, {
              headers: {
                Authorization: `Bearer ${mTok.accessToken}`,
                Prefer: `outlook.timezone="${safeTz}"`,
              },
              cache: 'no-store',
            });
          }
        }
        if (!res.ok) {
          msAllPagesOk = false;
          break;
        }
        const data: { value?: any[]; '@odata.nextLink'?: string } = await res.json();
        for (const item of data.value || []) {
          if (item.isCancelled === true) continue;
          const startStr: string = item.start?.dateTime || '';
          const endStr: string = item.end?.dateTime || '';
          const dateIso = startStr.slice(0, 10);
          if (!dateIso || dateIso < startIso || dateIso > endIso) continue;
          const isAllDay = Boolean(item.isAllDay);
          const msOrganizer: string | null =
            item.organizer?.emailAddress?.name || item.organizer?.emailAddress?.address || null;
          const rawMsAtt: Array<{
            type?: string;
            emailAddress?: { name?: string; address?: string };
          }> = item.attendees || [];
          const msReq = dedupePeople(
            rawMsAtt
              .filter((a) => a.type !== 'optional')
              .map((a) => a.emailAddress?.name || a.emailAddress?.address || '')
          );
          const msReqSet = new Set(msReq.map((x) => x.toLowerCase()));
          const msOpt = dedupePeople(
            rawMsAtt
              .filter((a) => a.type === 'optional')
              .map((a) => a.emailAddress?.name || a.emailAddress?.address || '')
          ).filter((x) => !msReqSet.has(x.toLowerCase()));
          all.push({
            id: `teams_${item.id}`,
            provider: 'teams',
            title: item.subject || '(Senza titolo)',
            dateIso,
            startTime: isAllDay ? 'Tutto il giorno' : (startStr.slice(11, 16) || '09:00'),
            endTime: isAllDay ? '' : (endStr.slice(11, 16) || '10:00'),
            joinUrl: item.onlineMeeting?.joinUrl || null,
            organizer: msOrganizer,
            attendees: msReq,
            optionalAttendees: msOpt,
            calendarId: 'ms_teams',
            calendarName: 'Microsoft Teams',
            calendarColor: '#6264A7',
          });
        }
        nextUrl = typeof data['@odata.nextLink'] === 'string' && data['@odata.nextLink'] ? data['@odata.nextLink'] : undefined;
        msPageCount += 1;
      }
      if (nextUrl) msAllPagesOk = false;
      succeededTeams = msAllPagesOk;
    } catch {
      // ignore network error
    }
  }

  all.sort((a, b) => {
    const d = a.dateIso.localeCompare(b.dateIso);
    if (d !== 0) return d;
    const aAllDay = a.startTime === 'Tutto il giorno';
    const bAllDay = b.startTime === 'Tutto il giorno';
    if (aAllDay !== bAllDay) return aAllDay ? -1 : 1;
    return a.startTime.localeCompare(b.startTime);
  });
  return { events: all, succeededGoogleCalendarIds, succeededTeams };
}

export async function webFetchCalendarEvents(
  startIso: string,
  endIso: string,
  googleClientId = '',
  microsoftClientId = '',
  workerUrl = '',
  selectedGoogleCalendars?: SelectedGoogleCalendar[]
): Promise<CalendarEvent[]> {
  const res = await webFetchCalendarEventsWithMeta(
    startIso,
    endIso,
    googleClientId,
    microsoftClientId,
    workerUrl,
    selectedGoogleCalendars
  );
  return res.events;
}

/* ==================== GOOGLE DRIVE FOLDERS & PDF UPLOAD ==================== */

export interface GoogleDriveFolder {
  id: string;
  name: string;
  parents?: string[];
  modifiedTime?: string;
}

export interface GoogleDriveUploadResult {
  id: string;
  name: string;
  webViewLink?: string;
}

function escapeDriveQueryString(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function webListGoogleDriveFolders(
  googleClientId = '',
  workerUrl = '',
  parentId = 'root',
  searchQuery = ''
): Promise<GoogleDriveFolder[]> {
  const request = await createDriveRequester(googleClientId, workerUrl);
  const trimmedSearch = searchQuery.trim();
  const qParts = [
    "mimeType = 'application/vnd.google-apps.folder'",
    'trashed = false',
  ];
  if (trimmedSearch) {
    qParts.push(`name contains '${escapeDriveQueryString(trimmedSearch)}'`);
  } else {
    qParts.push(`'${escapeDriveQueryString(parentId || 'root')}' in parents`);
  }

  const folders: GoogleDriveFolder[] = [];
  let pageToken = '';
  let pageCount = 0;
  do {
    const query = new URLSearchParams({
      q: qParts.join(' and '),
      spaces: 'drive',
      orderBy: 'name_natural',
      pageSize: '100',
      fields: 'nextPageToken,files(id,name,parents,modifiedTime)',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    if (pageToken) query.set('pageToken', pageToken);
    const res = await request(
      `https://www.googleapis.com/drive/v3/files?${query.toString()}`,
      'Elenco cartelle Google Drive'
    );
    const data = (await res.json()) as {
      files?: GoogleDriveFolder[];
      nextPageToken?: string;
    };
    folders.push(...(data.files ?? []));
    pageToken = data.nextPageToken ?? '';
    pageCount += 1;
  } while (pageToken && pageCount < 5);

  return folders;
}

export async function webCreateGoogleDriveFolder(
  googleClientId = '',
  workerUrl = '',
  name: string,
  parentId = 'root'
): Promise<GoogleDriveFolder> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('Inserisci un nome valido per la cartella.');
  }
  const request = await createDriveRequester(googleClientId, workerUrl);
  const res = await request(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,parents,modifiedTime&supportsAllDrives=true',
    'Creazione cartella su Google Drive',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId || 'root'],
      }),
    }
  );
  return (await res.json()) as GoogleDriveFolder;
}

export async function webUploadPdfToGoogleDrive(
  googleClientId = '',
  workerUrl = '',
  name: string,
  parentId = 'root',
  pdfBytes: Uint8Array
): Promise<GoogleDriveUploadResult> {
  const request = await createDriveRequester(googleClientId, workerUrl);
  const boundary = `mylife-pdf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const metadata = JSON.stringify({
    name,
    mimeType: 'application/pdf',
    parents: [parentId || 'root'],
  });
  const safeCopy = new Uint8Array(pdfBytes.byteLength);
  safeCopy.set(pdfBytes);
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`,
    safeCopy,
    `\r\n--${boundary}--\r\n`,
  ]);
  const res = await request(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true',
    'Caricamento PDF su Google Drive',
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    }
  );
  return (await res.json()) as GoogleDriveUploadResult;
}

/* ==================== APPDATA SYNC FOR SAVED PDF BINARIES ==================== */

export async function webUploadAppDataPdf(
  googleClientId = '',
  workerUrl = '',
  docId: string,
  pdfBytes: Uint8Array
): Promise<void> {
  const request = await createDriveRequester(googleClientId, workerUrl);
  const fileName = drivePdfArchiveName(docId, isDevWebChannel());
  const existing = await listArchiveFiles(
    request,
    `name = '${escapeDriveQueryString(fileName)}'`
  );
  const safeCopy = new Uint8Array(pdfBytes.byteLength);
  safeCopy.set(pdfBytes);
  const blob = new Blob([safeCopy], { type: 'application/pdf' });

  if (existing.length > 0) {
    await request(
      `https://www.googleapis.com/upload/drive/v3/files/${existing[0].id}?uploadType=media&fields=id,modifiedTime`,
      'Aggiornamento PDF sincronizzato',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/pdf' },
        body: blob,
      }
    );
    return;
  }

  await createArchiveFile(request, fileName, blob, 'Sincronizzazione PDF in memoria');
}

export async function webDownloadAppDataPdf(
  googleClientId = '',
  workerUrl = '',
  docId: string
): Promise<Uint8Array | null> {
  const request = await createDriveRequester(googleClientId, workerUrl);
  const fileName = drivePdfArchiveName(docId, isDevWebChannel());
  const existing = await listArchiveFiles(
    request,
    `name = '${escapeDriveQueryString(fileName)}'`
  );
  if (existing.length === 0) return null;
  const res = await request(
    `https://www.googleapis.com/drive/v3/files/${existing[0].id}?alt=media`,
    'Download PDF sincronizzato'
  );
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function webDeleteAppDataPdf(
  googleClientId = '',
  workerUrl = '',
  docId: string
): Promise<void> {
  const request = await createDriveRequester(googleClientId, workerUrl);
  const fileName = drivePdfArchiveName(docId, isDevWebChannel());
  const existing = await listArchiveFiles(
    request,
    `name = '${escapeDriveQueryString(fileName)}'`
  );
  for (const entry of existing) {
    await request(
      `https://www.googleapis.com/drive/v3/files/${entry.id}`,
      'Rimozione PDF sincronizzato',
      { method: 'DELETE' }
    );
  }
}

