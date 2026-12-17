const CACHE_PREFIX = `mylife-pwa:${self.registration.scope}:`;
const CACHE_NAME = `${CACHE_PREFIX}5`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const shellUrl = new URL('./index.html', self.registration.scope);
      const shell = await fetch(shellUrl, { cache: 'reload' });
      if (!shell.ok) throw new Error('Impossibile scaricare l’app per l’uso offline.');
      const html = await shell.clone().text();
      const assets = Array.from(html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g), (match) => match[1]);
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
    url.searchParams.has('code') ||
    url.searchParams.has('state') ||
    url.searchParams.has('error') ||
    url.searchParams.has('access_token') ||
    url.searchParams.has('id_token')
  ) {
    return;
  }

  const isHtmlNav =
    event.request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html');

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
          const clone = res.clone();
          const cacheKey = isHtmlNav
            ? new URL('./index.html', self.registration.scope)
            : event.request;
          event.waitUntil(
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(cacheKey, clone))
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
