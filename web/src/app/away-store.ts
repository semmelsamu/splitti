// What the device keeps for the time without the server (IndexedDB, database
// `splitti`): the last state of each group, the queued items, and the drafts
// the server recognized from queued photos. The device keeps nothing else, no
// receipts and no history.

import { useEffect, useState } from 'react';

import type { GroupDto, MemberDto, ScanDto } from './api-types';
import { byAge, type Queued, type QueuedChange } from './away-queue';

/** The last answer of GET /groups/:token and when it came. */
export interface StoredState {
    token: string;
    /** ISO timestamp of the answer. */
    storedAt: string;
    data: GroupDto;
}

/** A queued photo that the server recognized. It waits on the device until someone splits and saves it. */
export interface StoredScan {
    /** The id of the queued photo it came from. */
    id: string;
    token: string;
    /** When the photo was queued. */
    createdAt: string;
    scan: ScanDto;
    /**
     * The photo itself. The server deletes the picture of a draft after a day.
     * With the photo, the server can recognize the draft again for a later split.
     */
    photo: Blob;
}

export interface AwayData {
    states: StoredState[];
    /** Oldest first. */
    queue: Queued[];
    /** Oldest first. */
    scans: StoredScan[];
}

const DATABASE = 'splitti';
const VERSION = 1;
const STATES = 'states';
const QUEUE = 'queue';
const SCANS = 'scans';
type StoreName = typeof STATES | typeof QUEUE | typeof SCANS;

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DATABASE, VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            db.createObjectStore(STATES, { keyPath: 'token' });
            db.createObjectStore(QUEUE, { keyPath: 'id' });
            db.createObjectStore(SCANS, { keyPath: 'id' });
        };
        request.onsuccess = () => {
            const db = request.result;
            const reopen = () => {
                opening = null;
            };
            db.onclose = reopen;
            db.onversionchange = () => {
                db.close();
                reopen();
            };
            resolve(db);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('IndexedDB is blocked'));
    });
    // A failed attempt must not stay. The next call tries again.
    opening.catch(() => {
        opening = null;
    });
    return opening;
}

function result<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function finished(transaction: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error('Transaction aborted'));
    });
}

// --- telling the screens that something changed ------------------------------

const listeners = new Set<() => void>();
/** Other tabs of the app on this device. */
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('splitti');
if (channel) {
    channel.onmessage = () => {
        for (const listener of listeners) listener();
    };
}

function changed(): void {
    for (const listener of listeners) listener();
    channel?.postMessage('away');
}

/** Calls the listener whenever a state, a queued item or a recognized photo changed. */
export function onAwayChange(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Runs the changes in one transaction and tells the screens afterwards. */
async function change<T>(
    stores: StoreName[],
    work: (transaction: IDBTransaction) => T | Promise<T>,
): Promise<T> {
    const db = await open();
    const transaction = db.transaction(stores, 'readwrite');
    const done = finished(transaction);
    // The code below awaits it. This line only stops a second report of a failure during `work`.
    done.catch(() => undefined);
    let value: T;
    try {
        value = await work(transaction);
    } catch (error) {
        try {
            transaction.abort();
        } catch {
            // Already finished or aborted.
        }
        throw error;
    }
    await done;
    changed();
    return value;
}

// --- last state ---------------------------------------------------------------

/** Keeps a fresh answer of GET /groups/:token. Failing to keep it is no error for the caller. */
export async function saveState(token: string, data: GroupDto): Promise<void> {
    try {
        const state: StoredState = { token, storedAt: new Date().toISOString(), data };
        await change([STATES], (transaction) => {
            transaction.objectStore(STATES).put(state);
        });
    } catch {
        // No storage on this device. The app works, but not in away mode.
    }
}

/** The active member the device acts as in the last state of a group, if it has one there. */
export function ownMember(
    group: { memberId: number | null },
    state: StoredState | undefined,
): MemberDto | undefined {
    return state?.data.members.find((member) => member.id === group.memberId && member.active);
}

// --- everything at once, for the screens ---------------------------------------

export async function loadAway(): Promise<AwayData> {
    const db = await open();
    const transaction = db.transaction([STATES, QUEUE, SCANS], 'readonly');
    const [states, queue, scans] = await Promise.all([
        result(transaction.objectStore(STATES).getAll() as IDBRequest<StoredState[]>),
        result(transaction.objectStore(QUEUE).getAll() as IDBRequest<Queued[]>),
        result(transaction.objectStore(SCANS).getAll() as IDBRequest<StoredScan[]>),
    ]);
    return { states, queue: queue.sort(byAge), scans: scans.sort(byAge) };
}

const NOTHING: AwayData = { states: [], queue: [], scans: [] };

/** What the device keeps. It loads again after every change. Null until the first load. */
export function useAwayData(): AwayData | null {
    const [data, setData] = useState<AwayData | null>(null);
    useEffect(() => {
        let latest = 0;
        let canceled = false;
        const load = () => {
            latest += 1;
            const mine = latest;
            void loadAway()
                .catch(() => NOTHING)
                .then((loaded) => {
                    if (!canceled && mine === latest) setData(loaded);
                });
        };
        load();
        const stop = onAwayChange(load);
        return () => {
            canceled = true;
            stop();
        };
    }, []);
    return data;
}

// --- the queue ------------------------------------------------------------------

/** The items the app must still send, oldest first. */
export async function listQueue(): Promise<Queued[]> {
    const db = await open();
    const queue = await result(
        db.transaction(QUEUE, 'readonly').objectStore(QUEUE).getAll() as IDBRequest<Queued[]>,
    );
    return queue.sort(byAge);
}

/** The key the device gives a queued item. The server gets it as `Idempotency-Key`. */
export function newQueueId(): string {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    // Pages without HTTPS have no randomUUID. The random source is the same.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function addQueued(item: Queued): Promise<void> {
    await change([QUEUE], (transaction) => {
        transaction.objectStore(QUEUE).add(item);
    });
    // Ask the browser to keep this storage when space is low.
    void navigator.storage?.persist?.().catch(() => false);
}

/** Changes a queued item. False if the item is gone, for example because the app sent it. */
export function updateQueued(id: string, patch: QueuedChange): Promise<boolean> {
    return change([QUEUE], async (transaction) => {
        const store = transaction.objectStore(QUEUE);
        const item = await result(store.get(id) as IDBRequest<Queued | undefined>);
        if (!item) return false;
        const next = { ...item, ...patch } as Queued;
        if (next.status === 'waiting') delete next.error;
        store.put(next);
        return true;
    });
}

export async function removeQueued(id: string): Promise<void> {
    await change([QUEUE], (transaction) => {
        transaction.objectStore(QUEUE).delete(id);
    });
}

// --- recognized photos ------------------------------------------------------------

/**
 * The server recognized a queued photo. In one step, the device keeps its draft
 * and removes the photo from the queue. If someone discarded the photo, nothing happens.
 */
export function completeScan(id: string, scan: ScanDto): Promise<boolean> {
    return change([QUEUE, SCANS], async (transaction) => {
        const queue = transaction.objectStore(QUEUE);
        const item = await result(queue.get(id) as IDBRequest<Queued | undefined>);
        if (item?.kind !== 'photo') return false;
        const stored: StoredScan = {
            id,
            token: item.token,
            createdAt: item.createdAt,
            scan,
            photo: item.photo,
        };
        transaction.objectStore(SCANS).put(stored);
        queue.delete(id);
        return true;
    });
}

/** Replaces the draft of a recognized photo after the server recognized it again. */
export async function replaceScan(id: string, scan: ScanDto): Promise<void> {
    await change([SCANS], async (transaction) => {
        const store = transaction.objectStore(SCANS);
        const stored = await result(store.get(id) as IDBRequest<StoredScan | undefined>);
        if (stored) store.put({ ...stored, scan });
    });
}

/** Call this when someone saved the receipt or discarded the draft. */
export async function removeScan(id: string): Promise<void> {
    await change([SCANS], (transaction) => {
        transaction.objectStore(SCANS).delete(id);
    });
}

// --- a group leaves the device ------------------------------------------------------

/** Deletes everything the device keeps for this group. */
export async function forgetAway(token: string): Promise<void> {
    try {
        await change([STATES, QUEUE, SCANS], async (transaction) => {
            transaction.objectStore(STATES).delete(token);
            for (const name of [QUEUE, SCANS] as const) {
                const store = transaction.objectStore(name);
                const rows = await result(
                    store.getAll() as IDBRequest<Array<{ id: string; token: string }>>,
                );
                for (const row of rows) if (row.token === token) store.delete(row.id);
            }
        });
    } catch {
        // The device kept nothing.
    }
}
