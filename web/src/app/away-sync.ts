// Sends what was queued on the way, while the app is open and the server
// answers: at the start, when the server comes back, when the app comes to the
// front, and right after queueing. One item after the other, oldest first,
// never two runs at once. Every upload carries the key the device gave the
// item, so sending it again creates nothing twice.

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

/** Calls the listener after a queued item reached the server; the group has changed. */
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

/** The id of the queued item that is being sent right now, or null. */
export function useSendingId(): string | null {
    return useSyncExternalStore(
        subscribeSending,
        () => sending,
        () => null,
    );
}

// --- sending -------------------------------------------------------------------

/** How often the upload of an item broke off although the server was in reach, since the app started. */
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
            // The draft is on the device before the photo leaves the queue.
            const kept = await completeScan(item.id, scan);
            if (kept) showNotice(uploadedText({ kind: 'photo', scan }, formatEuro));
        }
    } catch (error) {
        // Not an answer of the server (the device storage, for example): try again later.
        if (!(error instanceof ApiRequestError)) return 'stop';
        const failure = classifyFailure(error.status);
        if (failure === 'rejected') {
            await updateQueued(item.id, { status: 'failed', error: error.message });
            return 'kept';
        }
        if (failure === 'server-error') return 'kept';
        // No answer. If the server is gone, everything waits for its return.
        if (!(await probeServer())) return 'stop';
        // The server is there, only this upload broke off. Its return starts the
        // next run, which sends the item again under the same key.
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

/** Goes through the queue once. */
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
        // Something was queued or the server came back during the run: go through once more.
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
        // The device storage failed; the next occasion tries again.
    } finally {
        running = false;
        setSending(null);
    }
}

/** Sends the queue if the server is in reach; otherwise asks the server for a sign of life. */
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

/** Keeps the queue going for as long as the app is open. */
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
