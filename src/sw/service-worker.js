// Service worker. Three jobs:
//
//   1. The app shell (HTML, scripts, styles, icons) is kept on the device, so
//      Splitti starts like an installed app, also without a connection.
//   2. Pictures of receipts and groups are kept once they were loaded. They
//      never change, and the app shows them without the server.
//   3. Photos that wait on the device for the server are sent when the browser
//      wakes this worker in the background (only some browsers do). The rules
//      for that are in src/shared/outbox-core.js, which is put in front of this
//      file when it is served (src/pages/sw.js.ts).
//
// Data is not kept here: everything else below /api/ goes to the server. What
// the server says about a group is remembered by the app itself
// (src/app/answers.ts), which knows how old it is.
//
// __VERSION__ is replaced at build time; a new build gets a new shell cache and
// removes the old one.

/* global flushOutbox, OUTBOX_TAG, scanNotification */

const CACHE = 'splitti-__VERSION__';
const SHELL = '/';
// The picture caches outlive a build. Their names must not start with
// "splitti-": by that prefix the shell caches of old builds are removed.
/** Small pictures of receipts, and group pictures: a few kilobytes each, all are kept. */
const THUMBS = 'splitti.thumbs.v1';
/** Photos of receipts in full: several hundred kilobytes each, only the last ones looked at. */
const PHOTOS = 'splitti.photos.v1';
const MAX_PHOTOS = 40;
/** How long a page load waits for the server before the kept shell is shown. */
const SHELL_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches
            .open(CACHE)
            .then((cache) => cache.add(new Request(SHELL, { cache: 'reload' })))
            .then(() => self.skipWaiting()),
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter((key) => key.startsWith('splitti-') && key !== CACHE)
                        .map((key) => caches.delete(key)),
                ),
            )
            .then(() => self.clients.claim()),
    );
});

// The page tells which files it loaded before the service worker was in
// charge, so the very first visit already leaves a complete shell behind.
self.addEventListener('message', (event) => {
    const data = event.data;
    if (data?.type !== 'cache-shell' || !Array.isArray(data.urls)) return;
    const urls = data.urls.filter((url) => typeof url === 'string' && isShellFile(new URL(url)));
    event.waitUntil(
        caches
            .open(CACHE)
            .then((cache) =>
                Promise.all(
                    urls.map((url) =>
                        cache
                            .match(url)
                            .then((hit) => hit ?? cache.add(url).catch(() => undefined)),
                    ),
                ),
            ),
    );
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    if (url.pathname.startsWith('/api/')) {
        // Data: always from the server. Only pictures are kept here.
        const cacheName = pictureCache(url);
        if (cacheName) event.respondWith(picture(request, cacheName));
        return;
    }

    if (request.mode === 'navigate') {
        event.respondWith(shell(request));
    } else if (isShellFile(url)) {
        event.respondWith(shellFile(request));
    }
});

function isShellFile(url) {
    return (
        url.origin === self.location.origin &&
        (url.pathname.startsWith('/_astro/') ||
            url.pathname.startsWith('/icons/') ||
            url.pathname === '/favicon.svg' ||
            url.pathname === '/manifest.webmanifest')
    );
}

/**
 * Pages: fresh from the server when it answers, otherwise the kept shell. In a
 * network that swallows requests the kept shell is shown after a short wait
 * instead of when the request finally fails.
 */
async function shell(request) {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(SHELL);
    const fresh = fetch(request).then((response) => {
        // Every app path is served the same shell, so one copy stands for all.
        if (response.ok && (response.headers.get('content-type') ?? '').includes('text/html')) {
            cache.put(SHELL, response.clone());
        }
        // A proxy that answers for a server that is down: the kept shell is the better page.
        if (kept && response.status >= 500) return kept;
        return response;
    });
    if (!kept) return fresh;
    return Promise.race([
        fresh.catch(() => kept),
        new Promise((resolve) => setTimeout(() => resolve(kept), SHELL_TIMEOUT_MS)),
    ]);
}

/** Scripts, styles and icons: their names change with their content, so a kept copy is always right. */
async function shellFile(request) {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(request);
    if (kept) return kept;
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
}

/** The cache a picture belongs in, or null for everything that is not a picture to keep. */
function pictureCache(url) {
    if (/^\/api\/groups\/[^/]+\/receipts\/\d+\/image$/.test(url.pathname)) {
        return url.searchParams.get('size') === 'small' ? THUMBS : PHOTOS;
    }
    if (/^\/api\/groups\/[^/]+\/image$/.test(url.pathname)) return THUMBS;
    return null;
}

/**
 * Pictures: the kept copy if there is one, otherwise from the server, and kept
 * from then on. Only what the server calls unchangeable is kept: the photo of
 * a receipt, and the group picture under the address with its current handle.
 */
async function picture(request, cacheName) {
    const cache = await caches.open(cacheName);
    const kept = await cache.match(request);
    if (kept) return kept;
    const response = await fetch(request);
    if (response.ok && (response.headers.get('cache-control') ?? '').includes('immutable')) {
        await cache.put(request, response.clone());
        if (cacheName === PHOTOS) await dropOldest(cache, MAX_PHOTOS);
    }
    return response;
}

/** Keeps the newest entries of a cache; its keys come in the order they were added. */
async function dropOldest(cache, keep) {
    const keys = await cache.keys();
    await Promise.all(
        keys.slice(0, Math.max(0, keys.length - keep)).map((key) => cache.delete(key)),
    );
}

// --- waiting photos, sent while the app is closed -----------------------------

// The browser wakes the worker: once the phone has a network again ("sync"),
// or now and then for an installed app ("periodicsync"). Neither knows whether
// the home server is in reach; if it is not, the photos keep waiting.
self.addEventListener('sync', (event) => {
    if (event.tag === OUTBOX_TAG) event.waitUntil(sendWaitingPhotos());
});

self.addEventListener('periodicsync', (event) => {
    if (event.tag === OUTBOX_TAG) event.waitUntil(sendWaitingPhotos().catch(() => undefined));
});

/** Rejects while photos still wait, which makes the browser try a "sync" again later. */
async function sendWaitingPhotos() {
    const channel =
        typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(OUTBOX_TAG);
    try {
        const { waiting } = await flushOutbox({
            // The app is open and sending: leave it to the app.
            ifAvailable: true,
            onResult: async (entry, result) => {
                if (result.outcome !== 'saved') {
                    channel?.postMessage({ type: 'changed' });
                    return;
                }
                const saved = {
                    token: entry.token,
                    groupName: entry.groupName,
                    receipt: result.receipt,
                };
                channel?.postMessage({ type: 'saved', saved });
                await notifyUnlessInFront(entry, result.receipt);
            },
        });
        if (waiting > 0) throw new Error('the server is out of reach');
    } finally {
        channel?.close();
    }
}

/** A notification of the phone, unless the app is in front and tells it itself. */
async function notifyUnlessInFront(entry, receipt) {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.some((client) => client.visibilityState === 'visible')) return;
    if (self.Notification?.permission !== 'granted') return;
    const { title, options } = scanNotification(entry, receipt);
    await self.registration.showNotification(title, options);
}

// A tap on the notification opens the receipt for splitting: in the app if it
// is open, otherwise in a new window.
self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const url = event.notification.data?.url;
    if (typeof url !== 'string') return;
    event.waitUntil(
        (async () => {
            const windows = await self.clients.matchAll({
                type: 'window',
                includeUncontrolled: true,
            });
            const open = windows[0];
            if (!open) {
                await self.clients.openWindow(url);
                return;
            }
            open.postMessage({ type: 'open', url });
            await open.focus().catch(() => undefined);
        })(),
    );
});
