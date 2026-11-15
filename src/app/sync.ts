// Keeps on the device what a group looks like, for times without the server:
// one request fetches everything about the group, and the small pictures of
// the receipts are handed to the service worker to keep.

import type { GroupSnapshotDto } from '../shared/api-types';
import { answersFromSnapshot, recallAnswer, rememberAnswers } from './answers';
import { fetchWithTimeout, reportReached, reportUnreachable, serverIsDown } from './connection';
import { knownGroups } from './device';
import { paths } from './paths';

/** Everything about a large group is a few hundred kilobytes; the home network is fast. */
const SNAPSHOT_TIMEOUT_MS = 20_000;
/** Several changes in a row lead to one sync. */
const SETTLE_MS = 1500;

const running = new Map<string, Promise<void>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Fetches everything about the group and remembers it. The server sends a
 * fingerprint along; with it the next request is answered with "unchanged"
 * unless something happened in the group.
 */
export function syncGroup(token: string): Promise<void> {
    const current = running.get(token);
    if (current) return current;
    const run = fetchSnapshot(token).finally(() => running.delete(token));
    running.set(token, run);
    return run;
}

async function fetchSnapshot(token: string): Promise<void> {
    const address = paths.snapshot(token);
    const last = await recallAnswer<{ tag: string }>(address);
    let response: Response;
    try {
        response = await fetchWithTimeout(
            address,
            { headers: last ? { 'If-None-Match': last.data.tag } : {} },
            SNAPSHOT_TIMEOUT_MS,
        );
    } catch {
        reportUnreachable();
        return;
    }
    if (serverIsDown(response.status)) {
        reportUnreachable();
        return;
    }
    reportReached();
    // Unchanged (304), or the group is gone: what the device has stays as it is.
    if (!response.ok) return;

    let snapshot: GroupSnapshotDto;
    try {
        snapshot = (await response.json()) as GroupSnapshotDto;
    } catch {
        return;
    }
    const tag = response.headers.get('etag');
    await rememberAnswers([
        ...answersFromSnapshot(token, snapshot),
        // The fingerprint goes in with the data it describes, or not at all.
        ...(tag ? [{ path: address, data: { tag } }] : []),
    ]);
    await keepPictures(token, snapshot);
}

/**
 * Asks for the group picture and the small picture of every receipt once, so
 * that the service worker keeps them. Pictures it already has cost nothing.
 * The full photos are kept only once someone has looked at them: at several
 * hundred kilobytes each, all of them would fill the phone.
 */
async function keepPictures(token: string, snapshot: GroupSnapshotDto): Promise<void> {
    // Without a service worker (no HTTPS) nothing would keep them.
    if (!(await workerInCharge())) return;
    const addresses = snapshot.receipts
        .filter((receipt) => receipt.hasImage && !receipt.deletedAt)
        .map((receipt) => paths.receiptThumb(token, receipt.id));
    if (snapshot.group.group.image) {
        addresses.push(paths.groupImage(token, snapshot.group.group.image));
    }
    try {
        for (const address of addresses) {
            if (await caches.match(address)) continue;
            const response = await fetch(address);
            if (serverIsDown(response.status)) return;
        }
    } catch {
        // The server went out of reach; the next sync carries on.
    }
}

/**
 * Whether the service worker answers the requests of this page. On the very
 * first visit it is still being installed; then this waits a little for it.
 */
function workerInCharge(): Promise<boolean> {
    if (!('serviceWorker' in navigator)) return Promise.resolve(false);
    const worker = navigator.serviceWorker;
    if (worker.controller) return Promise.resolve(true);
    return new Promise((resolve) => {
        const done = (inCharge: boolean) => {
            clearTimeout(timer);
            worker.removeEventListener('controllerchange', taken);
            resolve(inCharge);
        };
        const taken = () => done(true);
        const timer = setTimeout(() => done(false), 10_000);
        worker.addEventListener('controllerchange', taken);
    });
}

/** Syncs the group soon; calls in quick succession are answered by one sync. */
export function scheduleSync(token: string, delayMs = SETTLE_MS): void {
    const pending = timers.get(token);
    if (pending) clearTimeout(pending);
    timers.set(
        token,
        setTimeout(() => {
            timers.delete(token);
            void syncGroup(token);
        }, delayMs),
    );
}

/** Syncs every group this device knows. */
export function syncKnownGroups(): void {
    for (const group of knownGroups()) scheduleSync(group.token, 0);
}
