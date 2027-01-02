const CACHE_PREFIX = `mylife-pwa:${self.registration.scope}:`;
const CACHE_NAME = `${CACHE_PREFIX}52`;
const ASSETS_PREFIX = new URL('./assets/', self.registration.scope).href;
const DEV_SCOPE_PREFIX = new URL('./dev/', self.registration.scope).href;
const MAX_CACHED_ASSETS = 80;

function extractAssetUrls(html) {
  const seen = new Set();
  for (const match of html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)) {
    seen.add(new URL(match[1], self.registration.scope).href);
  }
  return Array.from(seen);
}

async function pruneSupersededAssets(cache, oldHtml, newHtml) {
  const newAssets = new Set(extractAssetUrls(newHtml));
  if (oldHtml) {
    const oldAssets = extractAssetUrls(oldHtml);
    await Promise.all(
      oldAssets
        .filter((assetUrl) => !newAssets.has(assetUrl))
        .map((assetUrl) => cache.delete(assetUrl))
    );
  }
  // Keep total cached /assets/* entries bounded across releases (preserves active shell assets)
  const keys = await cache.keys();
  const assetKeys = keys.filter((req) => req.url.startsWith(ASSETS_PREFIX));
  if (assetKeys.length > MAX_CACHED_ASSETS) {
    const removable = assetKeys.filter((req) => !newAssets.has(req.url));
    const excess = assetKeys.length - MAX_CACHED_ASSETS;
    await Promise.all(removable.slice(0, excess).map((req) => cache.delete(req)));
  }
}

async function notifyClientsUpdated() {
  const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
  for (const client of windowClients) {
    client.postMessage({ type: 'MYLIFE_APP_UPDATED' });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const shellUrl = new URL('./index.html', self.registration.scope);
      const shell = await fetch(shellUrl, { cache: 'reload' });
      if (!shell.ok) throw new Error('Impossibile scaricare l’app per l’uso offline.');
      const html = await shell.clone().text();
      const assets = extractAssetUrls(html);
      const manifestMatch = html.match(/href="(\.\/manifest\.webmanifest[^"]*)"/);
      const manifestAsset = manifestMatch ? manifestMatch[1] : './manifest.webmanifest';
      await cache.addAll([manifestAsset, ...assets]);
      await cache.put(shellUrl, shell.clone());
      await cache.put(new URL('./', self.registration.scope), shell);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const oldKeys = keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME);
      await Promise.all(oldKeys.map((k) => caches.delete(k)));
      await self.clients.claim();
      if (oldKeys.length > 0) {
        await notifyClientsUpdated();
      }
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never intercept non-GET, cross-origin, or same-origin OAuth callback URLs
  if (url.origin !== self.location.origin || event.request.method !== 'GET') {
    return;
  }
  if (
    !self.registration.scope.endsWith('/dev/') &&
    url.href.startsWith(DEV_SCOPE_PREFIX)
  ) {
    return;
  }
  if (
    url.searchParams.has('code') ||
    url.searchParams.has('state') ||
    url.searchParams.has('error') ||
    url.searchParams.has('access_token') ||
    url.searchParams.has('id_token')
  ) {
    return;
  }

  // Content-hashed Vite assets under ./assets/ are immutable: serve Cache-First for instant cold start
  if (url.href.startsWith(ASSETS_PREFIX)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const res = await fetch(event.request);
        if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
          event.waitUntil(cache.put(event.request, res.clone()).catch(() => {}));
        }
        return res;
      })
    );
    return;
  }

  const shellKey = new URL('./index.html', self.registration.scope);
  const scopeUrl = new URL('./', self.registration.scope);
  const isShellRoute = url.pathname === scopeUrl.pathname || url.pathname === shellKey.pathname;
  if (isShellRoute && (event.request.mode === 'navigate' ||
      url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'))) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cachedShell = await cache.match(shellKey);
        let servedStale = false;
        const networkUpdate = fetch(event.request.url, {
          cache: 'no-cache',
          credentials: 'same-origin',
        })
          .then((res) => {
            if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors') &&
                !res.redirected && new URL(res.url || event.request.url).pathname === url.pathname &&
                (res.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
              const resForCache = res.clone();
              const resForInspect = res.clone();
              event.waitUntil(
                (async () => {
                  const prevHtml = cachedShell
                    ? await cachedShell.clone().text().catch(() => '')
                    : '';
                  const nextHtml = await resForInspect.text().catch(() => '');
                  // Only the actual app shell may replace the offline entrypoint.
                  if (!nextHtml.includes('id="root"') || !extractAssetUrls(nextHtml).length) return;
                  await cache.put(shellKey, resForCache);
                  if (nextHtml && prevHtml !== nextHtml) {
                    const nextAssets = extractAssetUrls(nextHtml);
                    await Promise.allSettled(
                      nextAssets.map(async (assetUrl) => {
                        const existing = await cache.match(assetUrl);
                        if (!existing) {
                          const aRes = await fetch(assetUrl);
                          if (aRes && aRes.ok) await cache.put(assetUrl, aRes);
                        }
                      })
                    );
                    await pruneSupersededAssets(cache, prevHtml, nextHtml);
                    if (servedStale && prevHtml) {
                      await notifyClientsUpdated();
                    }
                  }
                })()
              );
            }
            return res;
          })
          .catch(() => null);

        if (!cachedShell) {
          const netRes = await networkUpdate;
          return netRes || Response.error();
        }

        // Fast Network-First (800ms cap) for the tiny 0.9KB HTML shell:
        // guarantees every new deploy is live on the very first open while all 1.4MB hashed JS/CSS stay Cache-First,
        // and falls back instantly to cachedShell when offline or on slow subway/airplane networks.
        const racedRes = await Promise.race([
          networkUpdate,
          new Promise((resolve) => setTimeout(() => resolve(null), 800)),
        ]);
        if (racedRes) return racedRes;
        servedStale = true;
        event.waitUntil(networkUpdate);
        return cachedShell;
      })
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
          const clone = res.clone();
          event.waitUntil(
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(event.request, clone))
              .catch(() => {})
          );
        }
        return res;
      })
      .catch(async () => {
        const exact = await caches.match(event.request);
        if (exact) return exact;
        if (url.pathname.endsWith('/manifest.webmanifest')) {
          const manifestCached = await caches.match(event.request, { ignoreSearch: true });
          if (manifestCached) return manifestCached;
        }
        return Response.error();
      })
  );
});
