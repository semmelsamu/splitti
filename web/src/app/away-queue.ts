// What is queued on the way and the rules for sending it, as plain functions
// without storage and without the network.

import type { ReceiptInput, ScanDto } from './api-types';

/** A queued entry: the fields of "Manueller Eintrag · Ein Betrag". */
export interface QueuedEntry {
    label: string;
    amountCents: number;
    /** YYYY-MM-DD */
    date: string;
    paidBy: number;
    memberIds: number[];
}

interface QueuedBase {
    /** Given by the device when queueing; also the `Idempotency-Key` of the upload. */
    id: string;
    token: string;
    /** The member the device acted as when queueing; sent as `X-Splitti-Member`. */
    memberId: number | null;
    /** ISO timestamp. */
    createdAt: string;
    /** `failed`: the server refused it; it is not sent again until someone decides. */
    status: 'waiting' | 'failed';
    /** The German sentence of the server, for `failed`. */
    error?: string;
}

export type QueuedPhoto = QueuedBase & { kind: 'photo'; photo: Blob };
export type QueuedEntryItem = QueuedBase & { kind: 'entry'; entry: QueuedEntry };
export type Queued = QueuedPhoto | QueuedEntryItem;

/** What may change on a queued item. */
export interface QueuedChange {
    status?: Queued['status'];
    error?: string;
    entry?: QueuedEntry;
}

/** Oldest first; the id settles a tie so the order is stable. */
export function byAge(
    a: { createdAt: string; id: string },
    b: { createdAt: string; id: string },
): number {
    return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/** The next item to send: the oldest that waits and was not tried in this run. */
export function nextToSend(
    queue: readonly Queued[],
    tried: ReadonlySet<string>,
): Queued | undefined {
    return [...queue].sort(byAge).find((item) => item.status === 'waiting' && !tried.has(item.id));
}

/**
 * What a failed upload means.
 * - `unreachable`: no answer, or a proxy answering for a server that is down. The item waits.
 * - `server-error`: the server broke on it (5xx). The item waits and is tried again later.
 * - `rejected`: the server refused it (4xx). The item stays with the message until someone decides.
 */
export type Failure = 'unreachable' | 'server-error' | 'rejected';

export function classifyFailure(status: number): Failure {
    if (status === 0 || status === 502 || status === 503 || status === 504) return 'unreachable';
    if (status >= 500) return 'server-error';
    return 'rejected';
}

/** How often an upload may break off, with the server in reach, before it stops trying by itself. */
export const MAX_INTERRUPTIONS = 3;

export const INTERRUPTED_MESSAGE =
    'Das Senden ist mehrmals abgebrochen. Prüfe die Verbindung und sende es erneut.';

/** A queued entry as the receipt it becomes: one position, like the manual entry with one amount. */
export function entryReceiptInput(entry: QueuedEntry): ReceiptInput {
    return {
        paidBy: entry.paidBy,
        date: entry.date,
        merchant: entry.label,
        source: 'manual',
        detectedTotalCents: null,
        items: [
            {
                label: entry.label,
                amountCents: entry.amountCents,
                kind: 'item',
                memberIds: entry.memberIds,
            },
        ],
    };
}

/** Sum of the positions of a recognised photo; it counts, not the total printed on the receipt. */
export function scanTotalCents(scan: ScanDto): number {
    return scan.items.reduce((sum, item) => sum + item.amountCents, 0);
}

/** "6 Positionen", "1 Position" or "Nichts erkannt". */
export function scanCountText(scan: ScanDto): string {
    if (scan.items.length === 0) return 'Nichts erkannt';
    return scan.items.length === 1 ? '1 Position' : `${scan.items.length} Positionen`;
}

/** What the app says after an upload went through. */
export function uploadedText(
    done: { kind: 'entry'; entry: QueuedEntry } | { kind: 'photo'; scan: ScanDto },
    euro: (cents: number) => string,
): string {
    if (done.kind === 'entry') return `Eintrag „${done.entry.label}“ gespeichert`;
    if (done.scan.items.length === 0) return 'Zettel hochgeladen, nichts erkannt';
    return `Zettel erkannt: ${done.scan.merchant} · ${euro(scanTotalCents(done.scan))}`;
}

/** "wird gesendet …", "wartet auf das Heimnetz" or the message of the server. */
export function queuedStatusText(item: Queued, sending: boolean): string {
    if (item.status === 'failed') return item.error ?? 'Das Senden hat nicht geklappt.';
    return sending ? 'wird gesendet …' : 'wartet auf das Heimnetz';
}
