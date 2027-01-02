// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error Worker deployment is plain JS.
import worker from '../../../cloudflare-worker/worker.js';

const env = { TOKEN_ENCRYPTION_KEY: 'test-secret-not-a-real-credential', GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-client-secret', GROQ_API_KEY: 'fake-key' };

async function encryptedSession(createdAt: number, rt = 'test-refresh-token') {
  const sha = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.TOKEN_ENCRYPTION_KEY));
  const key = await crypto.subtle.importKey('raw', sha, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify({ rt, createdAt }))));
  return Buffer.concat([iv, cipher]).toString('base64url');
}

function request(session?: string) {
  return new Request('https://worker.example/ai/models?provider=groq', {
    headers: { Origin: 'https://alesplat.github.io', ...(session ? { 'X-MyLife-Session': session } : {}) },
  });
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
afterEach(() => vi.restoreAllMocks());

describe('Shared AI session authorization', () => {
  it('fails closed without OAuth secrets, even if an old bypass flag exists', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const res = await worker.fetch(request(), { ...env, TOKEN_ENCRYPTION_KEY: '', ALLOW_UNAUTHENTICATED_AI: 'true' });
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects expired encrypted sessions without calling Google or AI', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const session = await encryptedSession(Date.now() - 366 * 24 * 60 * 60 * 1000);
    expect((await worker.fetch(request(session), env)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a revoked refresh token and does not call the AI provider', async () => {
    const session = await encryptedSession(Date.now(), 'revoked-test-token');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: 'invalid_grant' }, 400));
    const res = await worker.fetch(request(session), env);
    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://oauth2.googleapis.com/token');
  });

  it('refuses shared AI when Google session validation is unavailable', async () => {
    const session = await encryptedSession(Date.now(), 'test-offline-token');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    expect((await worker.fetch(request(session), env)).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('only invokes the shared provider after Google verifies the token', async () => {
    const session = await encryptedSession(Date.now(), 'valid-test-token');
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ access_token: 'test-access-token' }))
      .mockResolvedValueOnce(json({ data: [] }));
    expect((await worker.fetch(request(session), env)).status).toBe(200);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://oauth2.googleapis.com/token');
    expect(String(fetchMock.mock.calls[1][0])).toContain('api.groq.com');
  });
});
