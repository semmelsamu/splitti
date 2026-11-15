// Types of outbox-core.js, which is plain JavaScript so that the service
// worker can carry it too.

import type { SavedScanDto } from './api-types';

/** A photo of a receipt that waits on this device for the server. */
export interface OutboxEntry {
    /** Handle of the photo, a UUID made on the device; the server knows the photo by it. */
    id: string;
    /** Link code of the group the photo belongs to. */
    token: string;
    /** Name of the group when the photo was taken, for the notification. */
    groupName: string;
    /** Who took the photo: payer and author of the receipt it becomes. */
    memberId: number;
    photo: Blob;
    /** ISO timestamp of the moment the photo was taken. */
    takenAt: string;
    /** The same day as YYYY-MM-DD in the time zone of the device. */
    date: string;
    /** How often the server failed on this photo. */
    failures?: number;
    /**
     * Why the server will not take this photo, in German. Such a photo is no
     * longer sent by itself; the user retries or discards it.
     */
    rejected?: string;
}

export type DeliveryResult =
    | { outcome: 'saved'; receipt: SavedScanDto }
    | { outcome: 'unreachable' }
    | { outcome: 'later'; message: string }
    | { outcome: 'rejected'; message: string };

/** Where the outbox lives: IndexedDB in the browser, a list in memory in tests. */
export interface OutboxStore {
    all(): Promise<OutboxEntry[]>;
    get(id: string): Promise<OutboxEntry | undefined>;
    put(entry: OutboxEntry): Promise<unknown>;
    delete(id: string): Promise<unknown>;
}

export interface FlushOptions {
    /** Defaults to the outbox of the device database. */
    store?: OutboxStore;
    /** Defaults to the global fetch. */
    fetch?: typeof fetch;
    /** Give up at once if another sender is at work, instead of waiting for it. */
    ifAvailable?: boolean;
    /** Called before a photo is sent. */
    onStart?: (entry: OutboxEntry) => void | Promise<void>;
    /** Called when it is known what became of a photo; the outbox is already updated. */
    onResult?: (entry: OutboxEntry, result: DeliveryResult) => void | Promise<void>;
}

export interface FlushResult {
    /** Photos that still wait for the server. */
    waiting: number;
    /** Another sender was at work; nothing was done. */
    busy: boolean;
}

export const DEVICE_DB: string;
export const OUTBOX: string;
export const ANSWERS: string;
export const OUTBOX_TAG: string;
export const MAX_SERVER_FAILURES: number;
export const DELIVERY_TIMEOUT_MS: number;

export function openDeviceDb(): Promise<IDBDatabase>;
export function inStore<T = unknown>(
    db: IDBDatabase,
    name: string,
    mode: IDBTransactionMode,
    // biome-ignore lint/suspicious/noConfusingVoidType: the work may be a statement without a result
    work: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T>;
export function outboxStore(db: IDBDatabase): OutboxStore;
export function newPhotoId(): string;
export function photoAddress(entry: Pick<OutboxEntry, 'token' | 'id' | 'date'>): string;
export function deliverPhoto(entry: OutboxEntry, fetchImpl: typeof fetch): Promise<DeliveryResult>;
export function serverAnswers(fetchImpl: typeof fetch): Promise<boolean>;
export function flushOutbox(options?: FlushOptions): Promise<FlushResult>;
export function splitAddress(token: string, receiptId: number): string;
export function savedScanText(
    receipt: Pick<SavedScanDto, 'merchant' | 'totalCents' | 'itemCount'>,
): string;
export function scanNotification(
    entry: Pick<OutboxEntry, 'token' | 'groupName'>,
    receipt: SavedScanDto,
): {
    title: string;
    options: {
        body: string;
        icon: string;
        badge: string;
        tag: string;
        data: { url: string };
    };
};
