/// <reference lib="webworker" />
// The service worker: keeps the built app on the device, so it starts without
// the server. It answers only for the files of the app. Requests to the API and
// to /up never pass through a cache, and no receipt or group picture is kept.
import { clientsClaim } from 'workbox-core';
import {
    cleanupOutdatedCaches,
    createHandlerBoundToURL,
    precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Every app path is the same shell, also deep ones like /g/abc/scan and /unterwegs.
registerRoute(
    new NavigationRoute(createHandlerBoundToURL('/index.html'), {
        denylist: [/^\/api\//, /^\/up$/],
    }),
);

// A new version waits until the app asks for it ("Neue Version verfügbar").
self.addEventListener('message', (event) => {
    if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});

// On the first visit there is nothing to wait for: take over the open page.
clientsClaim();
