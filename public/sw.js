const CACHE_PREFIX = `mylife-pwa:${self.registration.scope}:`;
const CACHE_NAME = `${CACHE_PREFIX}7`;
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
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k))
      );
      await self.clients.claim();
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

  const isHtmlNav =
    event.request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html');

  event.respondWith(
    (isHtmlNav
      ? fetch(event.request.url, { cache: 'no-cache', credentials: 'same-origin' })
      : fetch(event.request)
    )
      .then((res) => {
        if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
          const clone = res.clone();
          const cacheKey = isHtmlNav
            ? new URL('./index.html', self.registration.scope)
            : event.request;
          event.waitUntil(
            caches
              .open(CACHE_NAME)
              .then(async (cache) => {
                if (isHtmlNav) {
                  const prevShell = await cache.match(cacheKey);
                  const prevHtml = prevShell ? await prevShell.text().catch(() => '') : '';
                  const nextHtml = await clone.clone().text().catch(() => '');
                  await cache.put(cacheKey, clone);
                  if (nextHtml && prevHtml !== nextHtml) {
                    await pruneSupersededAssets(cache, prevHtml, nextHtml);
                  }
                } else {
                  await cache.put(cacheKey, clone);
                }
              })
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
        if (isHtmlNav) {
          const shell = await caches.match(new URL('./index.html', self.registration.scope));
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});
