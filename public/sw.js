const CACHE_PREFIX = `mylife-pwa:${self.registration.scope}:`;
const CACHE_NAME = `${CACHE_PREFIX}4`;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const shellUrl = new URL('./index.html', self.registration.scope);
      const shell = await fetch(shellUrl, { cache: 'reload' });
      if (!shell.ok) throw new Error('Impossibile scaricare l’app per l’uso offline.');
      const html = await shell.clone().text();
      const assets = Array.from(html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g), (match) => match[1]);
      await cache.addAll(['./manifest.webmanifest', ...assets]);
      await cache.put(shellUrl, shell.clone());
      await cache.put(new URL('./', self.registration.scope), shell);
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never intercept OAuth or external API calls
  if (url.origin !== self.location.origin || event.request.method !== 'GET') {
    return;
  }

  const isHtmlNav =
    event.request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html');

  event.respondWith(
    fetch(event.request, isHtmlNav ? { cache: 'no-cache' } : undefined)
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(async () => (await caches.match(event.request)) ||
        (isHtmlNav ? await caches.match(new URL('./index.html', self.registration.scope)) : undefined) ||
        Response.error())
  );
});
