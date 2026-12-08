/* CareLink application-shell offline support. Clinical/API responses are never cached. */
const CACHE = 'carelink-shell-v37';
const RETIRED_PAGES = self.location.hostname === 'theqwengacfs.github.io';
const CANONICAL_ORIGIN = 'https://care-link-dims-dev-three.vercel.app/';
/* A navigation that the network has not answered within this window falls back
   to the cached shell. A captive portal or a stalled 3G link otherwise leaves a
   caregiver looking at a blank screen in front of a patient. */
const NAV_TIMEOUT_MS = 6000;
const SCOPE_URL = new URL(self.registration.scope);
const APP_URL = new URL('carelink-v6.html', SCOPE_URL).href;
const SHELL_URLS = [
  new URL('.', SCOPE_URL).href,
  APP_URL,
  new URL('manifest.webmanifest', SCOPE_URL).href,
  new URL('icons/carelink-192.png', SCOPE_URL).href,
  new URL('icons/carelink-512.png', SCOPE_URL).href,
];

// Avoid replacing the offline shell with a redirect, partial response or a
// clearly non-HTML error. A same-URL HTML error can still pass: this is not
// content authentication or proof that a build is safe.
function isCacheableAppShell(response) {
  return Boolean(response && response.status === 200 && response.type !== 'opaque' &&
    !response.redirected && response.url === APP_URL &&
    /^text\/html(?:\s*;|\s*$)/i.test(response.headers.get('content-type') || ''));
}

// Only the entry pages can fall back to the app. A failed document download,
// API request or unrelated navigation must never masquerade as the app shell.
function isAppNavigation(url) {
  return url.pathname === SCOPE_URL.pathname ||
    url.pathname === new URL('index.html', SCOPE_URL).pathname ||
    url.pathname === new URL(APP_URL).pathname;
}

async function cachedMatch(url) {
  // Do not search other apps' caches (or an older CareLink cache) for a
  // coincidentally matching URL. The active worker uses only its own cache.
  try { return await (await caches.open(CACHE)).match(url); } catch (_) { return undefined; }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (RETIRED_PAGES) { await self.skipWaiting(); return; }
    const cache = await caches.open(CACHE);
    let shellStored = false;
    for (const url of SHELL_URLS) {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (url === APP_URL ? isCacheableAppShell(response) : response.ok && response.type !== 'opaque') {
          await cache.put(url, response);
          if (url === APP_URL) shellStored = true;
        }
      } catch (_) { /* optional assets may be absent */ }
    }
    // An incomplete update must not activate and delete an older usable shell.
    // Rejecting installation leaves the old worker/cache in control. This does
    // not establish that the fetched shell is clinically or security reviewed.
    if (!shellStored) throw new Error('Application shell was not stored; existing offline shell remains active.');
    await self.skipWaiting();
  })());
});

/* The page asks for this when it offers "Reload" for a new build. */
self.addEventListener('message', (event) => {
  if (event && event.data && event.data.type === 'CARELINK_SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('carelink-shell-') && (RETIRED_PAGES || key !== CACHE)).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (RETIRED_PAGES) {
    if (request.mode === 'navigate') event.respondWith(Response.redirect(CANONICAL_ORIGIN, 302));
    return; // never serve a cached commissioning shell on the retired host
  }
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  /* Bypass API paths and explicit auth/session headers. Cookies and response
     contents are not inspected; this is not a patient-data privacy boundary. */
  if (url.pathname.includes('/api/') || url.pathname.endsWith('/api') || request.headers.has('authorization') || request.headers.has('x-carelink-session')) return;
  if (request.mode === 'navigate') {
    if (!isAppNavigation(url)) return;
    event.respondWith((async () => {
      /* Race the network against a timer so a silent link cannot hang the app. */
      let timer = null, live = null;
      try {
        const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), NAV_TIMEOUT_MS); });
        live = await Promise.race([fetch(request), timeout]);
      } catch (_) { /* offline; try the shell */ }
      finally { if (timer) clearTimeout(timer); }
      if (live && live.ok) {
        if (url.href === APP_URL && isCacheableAppShell(live)) {
          // A full or unavailable cache must not replace a successful live
          // navigation with an older shell; leave any previous copy intact.
          try {
            const cache = await caches.open(CACHE);
            await cache.put(APP_URL, live.clone());
          } catch (_) { /* return the live response even if caching fails */ }
        }
        return live;
      }
      // Do not mask an explicit redirect, authorization denial, or missing
      // route by presenting an old app as though the request succeeded.
      if (live && live.status >= 300 && live.status < 500) return live;
      const shell = await cachedMatch(APP_URL);
      if (shell) return shell;
      if (live) return live;
      return new Response('CareLink is not available offline yet. Open the app once while online to install its application shell.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    })());
    return;
  }
  if (SHELL_URLS.includes(url.href)) {
    event.respondWith((async () => (await cachedMatch(url.href)) || fetch(request))());
  }
});
