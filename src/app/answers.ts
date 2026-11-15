// What the device remembers of the server's answers, so that groups, receipts
// and the history can be shown when the server is out of reach. One entry per
// address of the API: the last answer, and when it came.

import type { GroupSnapshotDto, ReceiptDetailDto, ReceiptSummaryDto } from '../shared/api-types';
import { ANSWERS, inStore, openDeviceDb } from '../shared/outbox-core.js';
import { paths } from './paths';

export interface StoredAnswer<T = unknown> {
    /** Address of the API the answer belongs to. */
    path: string;
    data: T;
    /** ISO timestamp of the moment the device stored the answer. */
    storedAt: string;
}

let opened: Promise<IDBDatabase> | null = null;

/** Runs `work` on the device database; the connection is opened once and kept. */
export async function withDeviceDb<T>(work: (db: IDBDatabase) => Promise<T>): Promise<T> {
    opened ??= openDeviceDb();
    try {
        return await work(await opened);
    } catch (error) {
        // A connection that broke is opened again next time.
        opened = null;
        throw error;
    }
}

/** Stores answers of the server. Never fails: without storage the app works as before. */
export async function rememberAnswers(answers: { path: string; data: unknown }[]): Promise<void> {
    if (answers.length === 0) return;
    const storedAt = new Date().toISOString();
    try {
        await withDeviceDb((db) =>
            inStore(db, ANSWERS, 'readwrite', (store) => {
                for (const answer of answers) store.put({ ...answer, storedAt });
            }),
        );
    } catch {
        // No storage on this device (private window, storage full).
    }
}

export function rememberAnswer(path: string, data: unknown): Promise<void> {
    return rememberAnswers([{ path, data }]);
}

/** The last answer of the server for this address, or null if the device has none. */
export async function recallAnswer<T>(path: string): Promise<StoredAnswer<T> | null> {
    try {
        const answer = await withDeviceDb((db) =>
            inStore<StoredAnswer<T> | undefined>(db, ANSWERS, 'readonly', (store) =>
                store.get(path),
            ),
        );
        return answer ?? null;
    } catch {
        return null;
    }
}

/** Forgets everything the device remembers about a group, its pictures included. */
export async function forgetGroupData(token: string): Promise<void> {
    const group = paths.group(token);
    try {
        await withDeviceDb((db) =>
            inStore(db, ANSWERS, 'readwrite', (store) => {
                store.delete(group);
                store.delete(IDBKeyRange.bound(`${group}/`, `${group}/￿`));
            }),
        );
    } catch {
        // Nothing was stored.
    }
    try {
        // Pictures are kept by the service worker in the browser's cache storage.
        for (const name of await caches.keys()) {
            const cache = await caches.open(name);
            for (const request of await cache.keys()) {
                if (new URL(request.url).pathname.startsWith(`${group}/`)) {
                    await cache.delete(request);
                }
            }
        }
    } catch {
        // No cache storage without HTTPS.
    }
}

/** The line of a receipt in a list, as GET …/receipts answers it. */
function summaryOf(receipt: ReceiptDetailDto): ReceiptSummaryDto {
    const {
        detectedTotalCents: _detectedTotalCents,
        items: _items,
        shares: _shares,
        history: _history,
        ...summary
    } = receipt;
    return summary;
}

/**
 * Splits the one answer with everything about a group into the answers of the
 * single endpoints, each under its address. Offline, a screen then finds what
 * it would have asked the server for.
 */
export function answersFromSnapshot(
    token: string,
    snapshot: GroupSnapshotDto,
): { path: string; data: unknown }[] {
    return [
        { path: paths.group(token), data: snapshot.group },
        { path: paths.receipts(token), data: { receipts: snapshot.receipts.map(summaryOf) } },
        ...snapshot.receipts.map((receipt) => ({
            path: paths.receipt(token, receipt.id),
            data: receipt,
        })),
        { path: paths.changes(token), data: snapshot.history },
        { path: paths.settlement(token), data: { transfers: snapshot.transfers } },
    ];
}
