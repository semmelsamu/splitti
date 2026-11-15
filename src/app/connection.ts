// Whether the server can be reached right now. The server lives in the home
// network, so "the phone is online" says nothing: only an answer of the server
// itself counts. Every request reports what it saw, and a small probe asks
// again while the server is out of reach.

import { createContext, useSyncExternalStore } from 'react';

/** `unknown` until the first answer or the first failure. */
export type Reachability = 'unknown' | 'online' | 'offline';

/** How long the probe waits for the server. In the home network it answers in milliseconds. */
const PROBE_TIMEOUT_MS = 4000;
/** How often the probe asks while the server is out of reach and the app is in front. */
const PROBE_EVERY_MS = 8000;

let state: Reachability = 'unknown';
const listeners = new Set<() => void>();
const reachedListeners = new Set<() => void>();

function set(next: Reachability): void {
    if (next === state) return;
    const reached = next === 'online';
    state = next;
    for (const listener of listeners) listener();
    if (reached) for (const listener of reachedListeners) listener();
}

export function reachability(): Reachability {
    return state;
}

/** A request got an answer from the server. */
export function reportReached(): void {
    set('online');
}

/** A request did not get through to the server. */
export function reportUnreachable(): void {
    set('offline');
}

/** Calls the listener whenever the server is reached after it was not (also the first time). */
export function onServerReached(listener: () => void): () => void {
    reachedListeners.add(listener);
    return () => reachedListeners.delete(listener);
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useReachability(): Reachability {
    return useSyncExternalStore(subscribe, reachability, () => 'unknown' as const);
}

/** fetch that gives up after a while instead of hanging in a network that swallows requests. */
export async function fetchWithTimeout(
    input: string,
    init: RequestInit,
    timeoutMs: number,
): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(input, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/** Answers of a proxy whose server is down count as no connection. */
export function serverIsDown(status: number): boolean {
    return status === 502 || status === 503 || status === 504;
}

let probing: Promise<boolean> | null = null;

/** Asks the server for a sign of life and records the result. */
export function probeServer(): Promise<boolean> {
    probing ??= (async () => {
        try {
            const response = await fetchWithTimeout(
                '/api/health',
                { cache: 'no-store' },
                PROBE_TIMEOUT_MS,
            );
            const reached = response.ok;
            set(reached ? 'online' : 'offline');
            return reached;
        } catch {
            set('offline');
            return false;
        } finally {
            probing = null;
        }
    })();
    return probing;
}

/**
 * Keeps the state current for as long as the app runs: asks at the start, when
 * the phone changes its network, when the app comes back to the front, and
 * every few seconds while the server is out of reach.
 */
export function watchConnection(): () => void {
    const ask = () => void probeServer();
    const lost = () => set('offline');
    const shown = () => {
        if (document.visibilityState === 'visible') ask();
    };
    const timer = window.setInterval(() => {
        if (state !== 'online' && document.visibilityState === 'visible') ask();
    }, PROBE_EVERY_MS);
    window.addEventListener('online', ask);
    window.addEventListener('offline', lost);
    document.addEventListener('visibilitychange', shown);

    // Without any network there is no point in waiting for a request to fail.
    if (navigator.onLine === false) lost();
    ask();

    return () => {
        window.clearInterval(timer);
        window.removeEventListener('online', ask);
        window.removeEventListener('offline', lost);
        document.removeEventListener('visibilitychange', shown);
    };
}

/**
 * When the device stored the data a group screen shows (ISO timestamp), or
 * null while the data is fresh from the server. Read by the offline bar.
 */
export const StoredAtContext = createContext<string | null>(null);
