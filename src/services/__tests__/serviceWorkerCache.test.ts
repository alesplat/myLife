// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const scope = 'https://example.test/myLife/dev/';
const shell = new URL('index.html', scope).href;
const source = readFileSync(new URL('../../../public/sw.js', import.meta.url), 'utf8');

function harness(body: string, pathname: string) {
  const callbacks = new Map<string, (event: any) => void>();
  const cachePut = vi.fn(async (_key: unknown, _value: unknown) => {});
  const cache = {
    match: vi.fn(async () => undefined),
    put: cachePut,
    keys: vi.fn(async () => []),
    delete: vi.fn(async () => true),
  };
  const makeResponse = () => {
    const res = new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' } });
    Object.defineProperty(res, 'type', { value: 'basic' });
    Object.defineProperty(res, 'url', { value: pathname });
    return res;
  };
  const fetchMock = vi.fn(async () => makeResponse());
  const self = { registration: { scope }, location: { origin: 'https://example.test' }, addEventListener: (key: string, handler: (event: any) => void) => callbacks.set(key, handler) };
  runInNewContext(source, { self, URL, Response, caches: { open: async () => cache, match: cache.match }, fetch: fetchMock, setTimeout, Promise });
  return { cachePut, async navigate() {
    let response: Promise<Response> | undefined;
    const background: Promise<unknown>[] = [];
    callbacks.get('fetch')!({
      request: { url: pathname, mode: 'navigate', method: 'GET' },
      respondWith: (p: Promise<Response>) => { response = p; },
      waitUntil: (p: Promise<unknown>) => background.push(p),
    });
    await response;
    await Promise.all(background);
  }};
}

describe('Offline PWA shell cache', () => {
  it('does not store unrelated HTML navigation as the app shell', async () => {
    const url = new URL('privacy.html', scope).href;
    const { cachePut, navigate } = harness('<h1>Privacy</h1>', url);
    await navigate();
    expect(cachePut.mock.calls.some(([key]) => String(key) === shell)).toBe(false);
  });

  it('rejects unrelated HTML even when the network responds 200 at index.html', async () => {
    const { cachePut, navigate } = harness('<h1>Error page</h1>', shell);
    await navigate();
    expect(cachePut).not.toHaveBeenCalled();
  });

  it('caches a valid app shell', async () => {
    const { cachePut, navigate } = harness('<html><div id="root"></div><script src="./assets/index-x.js"></script></html>', shell);
    await navigate();
    expect(cachePut.mock.calls.some(([key]) => String(key) === shell)).toBe(true);
  });
});
