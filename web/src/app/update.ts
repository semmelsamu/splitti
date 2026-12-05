// The service worker keeps the app on the device. A new version installs next
// to the running one and waits. The app tells you and switches when you ask.

import { useSyncExternalStore } from 'react';

let waiting: ServiceWorker | null = null;
const listeners = new Set<() => void>();

function setWaiting(worker: ServiceWorker | null): void {
    if (worker === waiting) return;
    waiting = worker;
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Whether a new version is installed and waits to take over. */
export function useUpdateWaiting(): boolean {
    return useSyncExternalStore(
        subscribe,
        () => waiting !== null,
        () => false,
    );
}

/** Lets the waiting version take over and loads the app again with it. */
export function applyUpdate(): void {
    const worker = waiting;
    if (!worker) return;
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
        once: true,
    });
    worker.postMessage({ type: 'SKIP_WAITING' });
}

/**
 * Registers the service worker and watches for a new version. Browsers offer
 * service workers only over HTTPS or on localhost. Without one, Splitti works
 * as an ordinary web page.
 */
export function registerServiceWorker(): void {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
        navigator.serviceWorker
            .register('/sw.js')
            .then((registration) => {
                const look = () => {
                    // On the very first visit nothing controls the page yet: the worker
                    // takes over at once and there is nothing to announce.
                    setWaiting(navigator.serviceWorker.controller ? registration.waiting : null);
                };
                const follow = (worker: ServiceWorker | null) => {
                    worker?.addEventListener('statechange', look);
                };
                look();
                follow(registration.installing);
                registration.addEventListener('updatefound', () => follow(registration.installing));
                // The waiting version took over, here or in another tab.
                navigator.serviceWorker.addEventListener('controllerchange', look);
                // An installed app stays open for days: look for a new version when it comes to the front.
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') {
                        registration.update().catch(() => undefined);
                    }
                });
            })
            .catch(() => undefined);
    });
}
