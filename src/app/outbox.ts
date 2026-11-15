// Photos of receipts that wait on this device until the server is in reach.
// They lie in the device database (IndexedDB) and survive closing the app.
// How they are sent is in src/shared/outbox-core.js, which the service worker
// uses too; this file is the app's view of it.

import { useSyncExternalStore } from 'react';
import type { SavedScanDto } from '../shared/api-types';
import {
    flushOutbox,
    newPhotoId,
    OUTBOX_TAG,
    type OutboxEntry,
    outboxStore,
    scanNotification,
} from '../shared/outbox-core.js';
import { withDeviceDb } from './answers';
import { probeServer, reachability, reportReached, reportUnreachable } from './connection';
import { todayIso } from './format';

export type { OutboxEntry } from '../shared/outbox-core.js';

export interface OutboxState {
    /** The waiting photos of all groups, oldest first. */
    entries: OutboxEntry[];
    /** Handle of the photo that is on its way to the server right now. */
    sending: string | null;
}

/** A photo that became a receipt. */
export interface SavedScan {
    token: string;
    groupName: string;
    receipt: SavedScanDto;
}

let state: OutboxState = { entries: [], sending: null };
const listeners = new Set<() => void>();
const savedListeners = new Set<(saved: SavedScan) => void>();

function update(change: Partial<OutboxState>): void {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

const EMPTY: OutboxState = { entries: [], sending: null };

export function useOutbox(): OutboxState {
    return useSyncExternalStore(
        subscribe,
        () => state,
        () => EMPTY,
    );
}

/** Calls the listener for every photo that became a receipt, whoever sent it. */
export function onScanSaved(listener: (saved: SavedScan) => void): () => void {
    savedListeners.add(listener);
    return () => savedListeners.delete(listener);
}

/**
 * Page and service worker tell each other (and other tabs) what happened to the
 * outbox. Not every browser has the channel; without it each tab sees its own
 * changes only.
 */
type OutboxMessage = { type: 'changed' } | { type: 'saved'; saved: SavedScan };
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(OUTBOX_TAG);

function tell(message: OutboxMessage): void {
    try {
        channel?.postMessage(message);
    } catch {
        // The channel was closed with the page.
    }
}

/** Reads the outbox from the device database. */
export async function loadOutbox(): Promise<void> {
    try {
        const entries = await withDeviceDb((db) => outboxStore(db).all());
        entries.sort((a, b) => a.takenAt.localeCompare(b.takenAt));
        update({ entries });
    } catch {
        // No device database: nothing can wait.
    }
}

/** Hears what the service worker or another tab did to the outbox. */
export function watchOutbox(): () => void {
    if (!channel) return () => undefined;
    const onMessage = (event: MessageEvent<OutboxMessage>) => {
        void loadOutbox();
        if (event.data?.type === 'saved') {
            for (const listener of savedListeners) listener(event.data.saved);
        }
    };
    channel.addEventListener('message', onMessage);
    return () => channel.removeEventListener('message', onMessage);
}

/**
 * Puts a photo into the outbox and starts sending. Throws if the device cannot
 * store it; the caller must say so, because the photo is then lost.
 */
export async function queuePhoto(
    group: { token: string; name: string; memberId: number },
    photo: Blob,
): Promise<OutboxEntry> {
    const entry: OutboxEntry = {
        id: newPhotoId(),
        token: group.token,
        groupName: group.name,
        memberId: group.memberId,
        photo,
        takenAt: new Date().toISOString(),
        date: todayIso(),
    };
    await withDeviceDb((db) => outboxStore(db).put(entry));
    await loadOutbox();
    tell({ type: 'changed' });
    void keepStorage();
    void askBrowserToSend();
    // Known to be out of reach: do not send into the void, ask for a sign of
    // life instead. When the server answers, everything that waits is sent
    // (background.ts).
    if (reachability() === 'offline') void probeServer();
    else void sendWaitingPhotos();
    return entry;
}

/** Throws a waiting photo away. */
export async function discardPhoto(id: string): Promise<void> {
    await withDeviceDb((db) => outboxStore(db).delete(id));
    await loadOutbox();
    tell({ type: 'changed' });
}

/** Throws away all waiting photos of a group (the group leaves this device). */
export async function discardGroupPhotos(token: string): Promise<void> {
    try {
        await withDeviceDb(async (db) => {
            const store = outboxStore(db);
            for (const entry of await store.all()) {
                if (entry.token === token) await store.delete(entry.id);
            }
        });
    } catch {
        // No device database: nothing waited.
    }
    await loadOutbox();
    tell({ type: 'changed' });
}

/** Gives a photo the server refused another chance. */
export async function retryPhoto(id: string): Promise<void> {
    await withDeviceDb(async (db) => {
        const store = outboxStore(db);
        const entry = await store.get(id);
        if (entry) await store.put({ ...entry, rejected: undefined, failures: 0 });
    });
    await loadOutbox();
    void sendWaitingPhotos();
}

let sending: Promise<void> | null = null;
/** Something was queued while photos were being sent: go round once more. */
let again = false;

/** Sends the waiting photos, oldest first, until the outbox is empty or the server out of reach. */
export function sendWaitingPhotos(): Promise<void> {
    if (sending) {
        again = true;
        return sending;
    }
    sending = (async () => {
        try {
            let reached = true;
            do {
                again = false;
                await flushOutbox({
                    onStart: (entry) => update({ sending: entry.id }),
                    onResult: async (entry, result) => {
                        update({ sending: null });
                        reached = result.outcome !== 'unreachable';
                        if (reached) reportReached();
                        else reportUnreachable();
                        await loadOutbox();
                        if (result.outcome === 'saved') announce(entry, result.receipt);
                        else tell({ type: 'changed' });
                    },
                });
            } while (again && reached);
        } catch {
            // No device database, or the lock was taken away: the next occasion tries again.
        } finally {
            sending = null;
            update({ sending: null });
        }
    })();
    return sending;
}

function announce(entry: OutboxEntry, receipt: SavedScanDto): void {
    const saved: SavedScan = { token: entry.token, groupName: entry.groupName, receipt };
    for (const listener of savedListeners) listener(saved);
    tell({ type: 'saved', saved });
    // With the app in front its own notice is enough.
    if (document.visibilityState !== 'visible') void notifyPhone(entry, receipt);
}

/** A notification of the phone; they need HTTPS, the service worker and the user's consent. */
async function notifyPhone(entry: OutboxEntry, receipt: SavedScanDto): Promise<void> {
    try {
        if (!('Notification' in window) || Notification.permission !== 'granted') return;
        const registration = await navigator.serviceWorker?.getRegistration();
        if (!registration) return;
        const { title, options } = scanNotification(entry, receipt);
        await registration.showNotification(title, options);
    } catch {
        // The notice inside the app still tells.
    }
}

/** Whether asking for notifications makes sense: possible here, and not decided yet. */
export function canAskForNotifications(): boolean {
    return (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        'serviceWorker' in navigator &&
        Notification.permission === 'default'
    );
}

export async function askForNotifications(): Promise<boolean> {
    try {
        return (await Notification.requestPermission()) === 'granted';
    } catch {
        return false;
    }
}

/** Asks the browser not to clear the device database when storage runs short. */
async function keepStorage(): Promise<void> {
    try {
        await navigator.storage?.persist?.();
    } catch {
        // Not every browser can promise that.
    }
}

interface SyncRegistration extends ServiceWorkerRegistration {
    sync?: { register(tag: string): Promise<void> };
    periodicSync?: { register(tag: string, options: { minInterval: number }): Promise<void> };
}

/**
 * Asks the browser to wake the service worker later, so that waiting photos
 * can leave even when the app is closed. Only some browsers do that (Chrome on
 * Android), and only when they see fit; opening the app at home always works.
 */
async function askBrowserToSend(): Promise<void> {
    try {
        const registration: SyncRegistration | undefined =
            await navigator.serviceWorker?.getRegistration();
        if (!registration) return;
        await registration.sync?.register(OUTBOX_TAG);
        if (registration.periodicSync) {
            const permission = await navigator.permissions.query({
                name: 'periodic-background-sync' as PermissionName,
            });
            if (permission.state === 'granted') {
                await registration.periodicSync.register(OUTBOX_TAG, {
                    minInterval: 60 * 60 * 1000,
                });
            }
        }
    } catch {
        // Without background sync the photos leave when the app is open.
    }
}

/** How many photos of a group wait, the refused ones included. */
export function waitingCount(outbox: OutboxState, token: string): number {
    return outbox.entries.filter((entry) => entry.token === token).length;
}
