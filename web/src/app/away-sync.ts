// Sends the queued items while the app is open and the server answers. A run
// starts when the app starts, when the server is in reach again, when the app
// is visible again, and right after queueing. It sends one item after the other,
// oldest first, and never runs twice at the same time. Every upload carries the
// key the device gave the item. Thus a second upload creates nothing new.

import { useSyncExternalStore } from 'react';

import { ApiRequestError, api } from './api';
import {
    classifyFailure,
    entryReceiptInput,
    INTERRUPTED_MESSAGE,
    MAX_INTERRUPTIONS,
    nextToSend,
    type Queued,
    uploadedText,
} from './away-queue';
import { completeScan, listQueue, removeQueued, updateQueued } from './away-store';
import { onReachabilityChange, probeServer, reachability } from './connection';
import { formatEuro } from './format';
import { showNotice } from './notice';

// --- what the screens can listen to ------------------------------------------

export interface Uploaded {
    kind: Queued['kind'];
    token: string;
}

const uploadListeners = new Set<(uploaded: Uploaded) => void>();

/** Calls the listener after a queued item reached the server. The group changed. */
export function onUploaded(listener: (uploaded: Uploaded) => void): () => void {
    uploadListeners.add(listener);
    return () => uploadListeners.delete(listener);
}

let sending: string | null = null;
const sendingListeners = new Set<() => void>();

function setSending(id: string | null): void {
    if (id === sending) return;
    sending = id;
    for (const listener of sendingListeners) listener();
}

function subscribeSending(listener: () => void): () => void {
    sendingListeners.add(listener);
    return () => sendingListeners.delete(listener);
}

/** The id of the queued item that the app sends now, or null. */
export function useSendingId(): string | null {
    return useSyncExternalStore(
        subscribeSending,
        () => sending,
        () => null,
    );
}

// --- sending -------------------------------------------------------------------

/** How often the upload of an item stopped while the server was in reach, since the app started. */
const interruptions = new Map<string, number>();

type Outcome = 'done' | 'kept' | 'stop';

async function send(item: Queued): Promise<Outcome> {
    const sent = { key: item.id, memberId: item.memberId };
    try {
        if (item.kind === 'entry') {
            await api.createQueuedReceipt(item.token, entryReceiptInput(item.entry), sent);
            await removeQueued(item.id);
            showNotice(uploadedText(item, formatEuro));
        } else {
            const scan = await api.scanQueued(item.token, item.photo, sent);
            // The device keeps the draft before it removes the photo from the queue.
            const kept = await completeScan(item.id, scan);
            if (kept) showNotice(uploadedText({ kind: 'photo', scan }, formatEuro));
        }
    } catch (error) {
        // The error did not come from the server (for example, from the device storage). Try again later.
        if (!(error instanceof ApiRequestError)) return 'stop';
        const failure = classifyFailure(error.status);
        if (failure === 'rejected') {
            await updateQueued(item.id, { status: 'failed', error: error.message });
            return 'kept';
        }
        if (failure === 'server-error') return 'kept';
        // No answer. If the server is gone, all items wait until it is in reach again.
        if (!(await probeServer())) return 'stop';
        // The server is in reach, but this upload stopped. The next run sends the
        // item again with the same key.
        const count = (interruptions.get(item.id) ?? 0) + 1;
        interruptions.set(item.id, count);
        if (count >= MAX_INTERRUPTIONS) {
            interruptions.delete(item.id);
            await updateQueued(item.id, { status: 'failed', error: INTERRUPTED_MESSAGE });
        }
        return 'kept';
    }
    interruptions.delete(item.id);
    for (const listener of uploadListeners) listener({ kind: item.kind, token: item.token });
    return 'done';
}

/** Sends the queue once. */
async function pass(): Promise<void> {
    const tried = new Set<string>();
    for (;;) {
        if (reachability() === 'offline') return;
        const item = nextToSend(await listQueue(), tried);
        if (!item) return;
        tried.add(item.id);
        setSending(item.id);
        const outcome = await send(item);
        setSending(null);
        if (outcome === 'stop') return;
    }
}

let running = false;
let again = false;

async function run(): Promise<void> {
    if (running) {
        // During the run, someone queued an item or the server was in reach again. Do one more pass.
        again = true;
        return;
    }
    running = true;
    try {
        do {
            again = false;
            await pass();
        } while (again);
    } catch {
        // The device storage failed. The next run tries again.
    } finally {
        running = false;
        setSending(null);
    }
}

/** Sends the queue if the server is in reach. If not, it checks whether the server answers. */
export function requestSync(): void {
    if (reachability() === 'online') void run();
    // The answer of the probe starts the run (see startAwaySync).
    else void probeServer();
}

/** Sends a failed item again. */
export async function retryQueued(id: string): Promise<void> {
    await updateQueued(id, { status: 'waiting' });
    requestSync();
}

/** Sends the queue again and again while the app is open. */
export function startAwaySync(): () => void {
    const reached = () => {
        if (reachability() === 'online') void run();
    };
    const shown = () => {
        if (document.visibilityState === 'visible') reached();
    };
    const stop = onReachabilityChange(reached);
    document.addEventListener('visibilitychange', shown);
    reached();
    return () => {
        stop();
        document.removeEventListener('visibilitychange', shown);
    };
}
