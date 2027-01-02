import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DriveSyncError,
  LS_GOOGLE_TOKEN,
  clearStoredWebToken,
  ensureFreshGoogleToken,
  getStoredWebSession,
  isAuthExpiredError,
  probeOAuthWorker,
  resetWorkerHealthCacheForTests,
  webCheckRemoteDriveModifiedTime,
  type WebToken,
} from '../webOAuth';

const WORKER_URL = 'https://mylife-oauth-test.workers.dev';
const CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

function seedSession(overrides: Partial<WebToken> = {}): WebToken {
  const token: WebToken = {
    accessToken: 'expired-access-token',
    accountId: 'google-sub-A',
    encryptedSession: 'enc_valid_refresh_session_xyz',
    expiresAt: Date.now() - 60_000, // expired 1 minute ago
    email: 'user@example.com',
    name: 'Test User',
    ...overrides,
  };
  localStorage.setItem(LS_GOOGLE_TOKEN, JSON.stringify(token));
  return token;
}

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function mockGisInteractionRequired() {
  (window as unknown as { google?: unknown }).google = {
    accounts: {
      oauth2: {
        initTokenClient: ({
          callback,
        }: {
          callback: (resp: { error?: string }) => void;
        }) => ({
          requestAccessToken: () => {
            callback({ error: 'interaction_required' });
          },
        }),
      },
    },
  };
}

describe('Google OAuth permanent session & Drive sync resilience', () => {
  beforeEach(() => {
    localStorage.clear();
    resetWorkerHealthCacheForTests();
    delete (window as unknown as { google?: unknown }).google;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearStoredWebToken('google');
    resetWorkerHealthCacheForTests();
  });

  it('silently renews an expired 1h token via Cloudflare Worker and persists it', async () => {
    seedSession();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-A' });
      if (url === `${WORKER_URL}/oauth/refresh`) {
        return jsonRes({
          access_token: 'fresh-access-token-1',
          expires_in: 3600,
          encrypted_session: 'enc_rotated_session_abc',
        });
      }
      if (url.includes('googleapis.com/drive/v3/files')) {
        return jsonRes({ files: [{ id: 'file_1', modifiedTime: '2026-12-24T12:00:00Z' }] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const res = await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    expect(res).toEqual({ fileId: 'file_1', modifiedTime: '2026-12-24T12:00:00Z' });

    const stored = getStoredWebSession('google');
    expect(stored?.accessToken).toBe('fresh-access-token-1');
    expect(stored?.encryptedSession).toBe('enc_rotated_session_abc');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('auto-recovers from a single wake-from-sleep network blip on Worker refresh without erroring', async () => {
    seedSession();
    let refreshAttempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-A' });
      if (url === `${WORKER_URL}/oauth/refresh`) {
        refreshAttempts += 1;
        if (refreshAttempts === 1) {
          throw new TypeError('Failed to fetch');
        }
        return jsonRes({ access_token: 'recovered-after-blip', expires_in: 3600 });
      }
      if (url.includes('googleapis.com/drive/v3/files')) {
        return jsonRes({ files: [{ id: 'file_1', modifiedTime: '2026-12-24T12:05:00Z' }] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const res = await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    expect(refreshAttempts).toBe(2);
    expect(res.fileId).toBe('file_1');
    expect(getStoredWebSession('google')?.accessToken).toBe('recovered-after-blip');
  });

  it('NEVER throws AUTH_EXPIRED when Worker is temporarily down/VPN-blocked and GIS requires interaction (iOS PWA)', async () => {
    seedSession();
    mockGisInteractionRequired();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-A' });
      if (url === `${WORKER_URL}/oauth/refresh`) {
        return jsonRes({ error: 'temporarily_unavailable' }, 503);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    let caught: unknown = null;
    try {
      await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DriveSyncError);
    expect((caught as DriveSyncError).kind).toBe('temporary');
    expect(isAuthExpiredError(caught)).toBe(false);
    // Durable encryptedSession must stay intact in localStorage
    expect(getStoredWebSession('google')?.encryptedSession).toBe('enc_valid_refresh_session_xyz');
  });

  it('NEVER throws AUTH_EXPIRED when Worker is in cooldown after a failed /health probe and GIS fails', async () => {
    seedSession();
    mockGisInteractionRequired();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-A' });
      if (url === `${WORKER_URL}/health`) {
        throw new TypeError('Network offline');
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    // Put worker into cooldown via failed health probe
    const healthy = await probeOAuthWorker(WORKER_URL, true);
    expect(healthy).toBe(false);

    let caught: unknown = null;
    try {
      await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DriveSyncError);
    expect((caught as DriveSyncError).kind).toBe('temporary');
    expect(isAuthExpiredError(caught)).toBe(false);
  });

  it('throws AUTH_EXPIRED only when Google genuinely revokes the refresh token (invalid_grant)', async () => {
    seedSession();
    mockGisInteractionRequired();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-A' });
      if (url === `${WORKER_URL}/oauth/refresh`) {
        return jsonRes({ code: 'invalid_grant', error: 'Token has been expired or revoked.' }, 401);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    let caught: unknown = null;
    try {
      await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    } catch (err) {
      caught = err;
    }

    expect(isAuthExpiredError(caught)).toBe(true);
  });

  it('transparently refreshes token and retries when Drive API returns mid-sync HTTP 401', async () => {
    // Seed a token that looks valid locally but was revoked/rejected by Drive API
    seedSession({
      accessToken: 'stale-accepted-locally',
      expiresAt: Date.now() + 30 * 60 * 1000,
    });

    let driveCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-A' });
      if (url.includes('googleapis.com/drive/v3/files')) {
        driveCalls += 1;
        const auth = new Headers(init?.headers).get('Authorization');
        if (auth === 'Bearer stale-accepted-locally') {
          return jsonRes({ error: { code: 401, message: 'Invalid Credentials' } }, 401);
        }
        if (auth === 'Bearer fresh-after-401') {
          return jsonRes({ files: [{ id: 'file_401_ok', modifiedTime: '2026-12-24T12:10:00Z' }] });
        }
      }
      if (url === `${WORKER_URL}/oauth/refresh`) {
        return jsonRes({ access_token: 'fresh-after-401', expires_in: 3600 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const res = await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    expect(driveCalls).toBe(2);
    expect(res.fileId).toBe('file_401_ok');
  });

  it('reuses a fresher token written by another browser tab on HTTP 401 without calling Worker', async () => {
    seedSession({
      accessToken: 'tab-a-old-token',
      expiresAt: Date.now() + 30 * 60 * 1000,
    });

    let workerCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-A' });
      if (url === `${WORKER_URL}/oauth/refresh`) {
        workerCalls += 1;
        return jsonRes({ access_token: 'should-not-be-needed', expires_in: 3600 });
      }
      if (url.includes('googleapis.com/drive/v3/files')) {
        const auth = new Headers(init?.headers).get('Authorization');
        if (auth === 'Bearer tab-a-old-token') {
          // Simulate Tab B refreshing and saving a new token to localStorage concurrently
          seedSession({
            accessToken: 'tab-b-fresh-token',
            expiresAt: Date.now() + 55 * 60 * 1000,
          });
          return jsonRes({ error: { code: 401 } }, 401);
        }
        if (auth === 'Bearer tab-b-fresh-token') {
          return jsonRes({ files: [{ id: 'file_multitab', modifiedTime: '2026-12-24T12:15:00Z' }] });
        }
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const res = await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    expect(res.fileId).toBe('file_multitab');
    expect(workerCalls).toBe(0);
  });

  it('parses Retry-After on Drive HTTP 429 into temporary DriveSyncError with backoff', async () => {
    seedSession({ accessToken: 'valid-token', expiresAt: Date.now() + 30 * 60 * 1000 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonRes({ error: { code: 429 } }, 429, { 'Retry-After': '12' })
    );

    let caught: unknown = null;
    try {
      await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DriveSyncError);
    expect((caught as DriveSyncError).kind).toBe('temporary');
    expect((caught as DriveSyncError).retryAfterMs).toBe(12_000);
  });

  it('treats Drive HTTP 404 (e.g. concurrent duplicate cleanup) as recoverable temporary error', async () => {
    seedSession({ accessToken: 'valid-token', expiresAt: Date.now() + 30 * 60 * 1000 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonRes({ error: { code: 404, message: 'File not found' } }, 404)
    );

    let caught: unknown = null;
    try {
      await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DriveSyncError);
    expect((caught as DriveSyncError).kind).toBe('temporary');
  });

  it('classifies Drive HTTP 403 insufficientPermissions as permission error (not temporary)', async () => {
    seedSession({ accessToken: 'valid-token', expiresAt: Date.now() + 30 * 60 * 1000 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonRes({ error: { code: 403, message: 'insufficientPermissions' } }, 403)
    );

    let caught: unknown = null;
    try {
      await webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DriveSyncError);
    expect((caught as DriveSyncError).kind).toBe('permission');
  });

  it('deduplicates concurrent refresh calls into a single Cloudflare Worker request (single-flight)', async () => {
    seedSession();
    let workerCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-A' });
      if (url === `${WORKER_URL}/oauth/refresh`) {
        workerCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return jsonRes({ access_token: 'single-flight-token', expires_in: 3600 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const [t1, t2, t3] = await Promise.all([
      ensureFreshGoogleToken(CLIENT_ID, true, WORKER_URL),
      ensureFreshGoogleToken(CLIENT_ID, true, WORKER_URL),
      ensureFreshGoogleToken(CLIENT_ID, true, WORKER_URL),
    ]);

    expect(workerCalls).toBe(1);
    expect(t1?.accessToken).toBe('single-flight-token');
    expect(t2?.accessToken).toBe('single-flight-token');
    expect(t3?.accessToken).toBe('single-flight-token');
  });
  it('refuses a refreshed access token belonging to another Google account', async () => {
    seedSession();
    mockGisInteractionRequired();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === `${WORKER_URL}/oauth/refresh`) return jsonRes({ access_token: 'account-b-token', expires_in: 3600 });
      if (url.includes('/oauth2/v3/userinfo')) return jsonRes({ sub: 'google-sub-B' });
      throw new Error('Drive must not be accessed with the other account');
    });
    await expect(webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL)).rejects.toThrow();
    expect(getStoredWebSession('google')?.accountId).toBe('google-sub-A');
    expect(getStoredWebSession('google')?.accessToken).toBe('expired-access-token');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/drive/v3/'))).toBe(false);
  });

  it('never retries a Drive request with another account after HTTP 401', async () => {
    seedSession({ expiresAt: Date.now() + 3600_000 });
    let calls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      calls++;
      seedSession({ accountId: 'google-sub-B', accessToken: 'other', expiresAt: Date.now() + 3600_000 });
      return jsonRes({ error: { code: 401 } }, 401);
    });
    await expect(webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL)).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it('does not trust an old session without a verified Google subject', () => {
    seedSession({ accountId: undefined });
    expect(getStoredWebSession('google')).toBeNull();
  });

  it('aborts a stalled Drive request and reports a retryable error', async () => {
    seedSession({ expiresAt: Date.now() + 3600_000 });
    const ctrl = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(ctrl.signal);
    let started: (() => void) | undefined;
    const waitForFetch = new Promise<void>((resolve) => { started = resolve; });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')), { once: true });
      started?.();
    }));
    const check = webCheckRemoteDriveModifiedTime(CLIENT_ID, WORKER_URL);
    const outcome = expect(check).rejects.toMatchObject({ kind: 'temporary' });
    await waitForFetch;
    ctrl.abort();
    await outcome;
    expect(timeout).toHaveBeenCalledWith(60_000);
  });

});
