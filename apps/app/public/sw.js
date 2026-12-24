// LifeOS's service worker: the app's files and the last answer to each API read, so the current month opens offline.
// Writes made offline wait in the app's outbox (src/lib/outbox.ts), not here. `scripts/build-sw.mjs` fills in BUILD and
// SHELL after `expo export`; left as they are, nothing is precached.
const BUILD = '__LIFEOS_BUILD__';
const SHELL = [] /* __LIFEOS_SHELL__ */;

const SHELL_CACHE = `shell-${BUILD}`;
/** API answers (GET), keyed by URL. */
const DATA_CACHE = 'data-v1';
/** How long to wait for the network before using a saved copy. */
const TIMEOUT_MS = 6000;
/** Marks an answer that came from a saved copy, so the app knows the server is out of reach. */
const OFFLINE_HEADER = 'x-lifeos-offline';
/** Never saved: export is a download, health and auth are for online use, release lists go stale in minutes. */
const UNSAVED = /\/api\/(events|auth|push|models)(\/|$|\?)/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (SHELL.length) {
        const cache = await caches.open(SHELL_CACHE);
        await Promise.all(
          SHELL.map(async (path) => {
            try {
              const res = await fetch(path, { cache: 'reload' });
              if (res.ok) await cache.put(path, await plain(res));
              else if (path === '/') throw new Error(`/ answered ${res.status}`);
            } catch (e) {
              if (path === '/') throw e;
            }
          }),
        );
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('shell-') && name !== SHELL_CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (UNSAVED.test(url.pathname) || !req.headers.has('authorization')) return;
    event.respondWith(networkFirst(req, req.url));
    return;
  }
  // Short-lived file links go straight to the server: never the app shell, never saved.
  if (url.pathname.startsWith('/a/')) return;
  if (!SHELL.length) return;
  if (req.mode === 'navigate') {
    event.respondWith(page(req));
    return;
  }
  event.respondWith(fromShell(req, url));
});

self.addEventListener('push', (event) => {
  let data = { title: 'LifeOS', body: '' };
  try {
    data = event.data ? event.data.json() : data;
  } catch (e) {
    data.body = event.data ? event.data.text() : '';
  }
  event.waitUntil(self.registration.showNotification(data.title || 'LifeOS', { body: data.body, icon: '/icon-180.png', data: { url: data.url || '/' } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of all) {
        if ('focus' in c) {
          c.navigate(target).catch(() => {});
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});

/** API reads: the network when it answers in time; otherwise the last good copy, marked as offline on a real failure. */
async function networkFirst(req, key) {
  const cache = await caches.open(DATA_CACHE);
  const network = fetch(req).then(async (res) => {
    if (res.ok && res.status === 200) await cache.put(key, res.clone()).catch(() => {});
    return res;
  });
  network.catch(() => {});
  const copy = () => cache.match(key, { ignoreVary: true });
  let slow = false;
  try {
    const res = await Promise.race([
      network,
      new Promise((_, reject) =>
        setTimeout(() => {
          slow = true;
          reject(new Error('timeout'));
        }, TIMEOUT_MS),
      ),
    ]);
    if (res.status === 502 || res.status === 504 || res.status >= 520) {
      const saved = await copy();
      return saved ? marked(saved) : res;
    }
    return res;
  } catch (e) {
    const saved = await copy();
    if (saved) return slow ? saved : marked(saved);
    return network;
  }
}

async function fromShell(req, url) {
  const cache = await caches.open(SHELL_CACHE);
  const saved = await cache.match(url.pathname);
  if (saved) return saved;
  const res = await fetch(req);
  if (res.ok && /^\/(_expo|assets|vendor)\//.test(url.pathname)) await cache.put(url.pathname, res.clone());
  return res;
}

/** Pages: the network when it answers in time (an online launch gets the newest app), else this build's page. */
async function page(req) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    return await Promise.race([fetch(req), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS))]);
  } catch (e) {
    const saved = await cache.match('/');
    if (saved) return saved;
    return fetch(req);
  }
}

async function marked(res) {
  const headers = new Headers(res.headers);
  headers.set(OFFLINE_HEADER, '1');
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers });
}

/** Safari refuses redirected responses for pages; store a plain copy. */
async function plain(res) {
  return new Response(await res.blob(), { status: res.status, headers: res.headers });
}
