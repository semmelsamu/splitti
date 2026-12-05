// A receipt during the split: the data the split screen works on. It is the same
// for a new scan, a new manual receipt and a change to a saved receipt.
// A new receipt stays in the session storage until you save it. Thus a reload of
// the page or a look at the receipt image does not lose the work.

import type { ItemKind, ReceiptDetailDto, ReceiptInput, ReceiptSource, ScanDto } from './api-types';
import { todayIso } from './format';

export interface DraftItem {
    /** Stable handle for the UI. The app does not send it to the server. */
    key: string;
    /** Id of the saved position when changing a receipt. */
    id?: number;
    label: string;
    amountCents: number;
    kind: ItemKind;
    /** Opt-in: empty until someone is tapped. */
    memberIds: number[];
    /** The recognition was unsure about this line. */
    needsReview: boolean;
}

export interface ReceiptDraft {
    /** Id of the saved receipt that you change, or null for a new one. */
    receiptId: number | null;
    source: ReceiptSource;
    /** Handle of the uploaded photo of a new scan. */
    imageId: string | null;
    /**
     * Set when the scan came from a photo queued on the way: its id on the
     * device (away-store.ts). Saving the receipt removes it there.
     */
    queuedScanId?: string;
    merchant: string;
    /** YYYY-MM-DD */
    date: string;
    paidBy: number;
    detectedTotalCents: number | null;
    /** How many positions the recognition found, or null if this is not a fresh scan. */
    recognized: number | null;
    items: DraftItem[];
}

let counter = 0;
/** crypto.randomUUID needs HTTPS. A counter is enough for keys within one draft. */
export function newKey(): string {
    counter += 1;
    return `${Date.now().toString(36)}-${counter}`;
}

export function draftFromScan(scan: ScanDto, paidBy: number): ReceiptDraft {
    return {
        receiptId: null,
        source: 'scan',
        imageId: scan.imageId,
        merchant: scan.merchant,
        date: scan.date ?? todayIso(),
        paidBy,
        detectedTotalCents: scan.detectedTotalCents,
        recognized: scan.items.length,
        items: scan.items.map((item) => ({
            key: newKey(),
            label: item.label,
            amountCents: item.amountCents,
            kind: item.kind,
            memberIds: [],
            needsReview: item.needsReview,
        })),
    };
}

/** Name of a receipt typed in by hand until it gets one. */
export const DEFAULT_MERCHANT = 'Receipt';

/** A new receipt typed in by hand, as opposed to a scan or a saved receipt being changed. */
export function isNewManualDraft(draft: ReceiptDraft): boolean {
    return draft.receiptId === null && draft.source === 'manual';
}

export function emptyDraft(paidBy: number, merchant: string, date: string): ReceiptDraft {
    return {
        receiptId: null,
        source: 'manual',
        imageId: null,
        merchant,
        date,
        paidBy,
        detectedTotalCents: null,
        recognized: null,
        items: [],
    };
}

export function draftFromReceipt(receipt: ReceiptDetailDto): ReceiptDraft {
    return {
        receiptId: receipt.id,
        source: receipt.source,
        imageId: null,
        merchant: receipt.merchant,
        date: receipt.date,
        paidBy: receipt.paidBy,
        detectedTotalCents: receipt.detectedTotalCents,
        recognized: null,
        items: receipt.items.map((item) => ({
            key: newKey(),
            id: item.id,
            label: item.label,
            amountCents: item.amountCents,
            kind: item.kind,
            memberIds: [...item.memberIds],
            // Set on a photo that became a receipt without anyone looking at it.
            needsReview: item.needsReview,
        })),
    };
}

export function toReceiptInput(draft: ReceiptDraft): ReceiptInput {
    return {
        paidBy: draft.paidBy,
        date: draft.date,
        merchant: draft.merchant.trim(),
        source: draft.source,
        detectedTotalCents: draft.detectedTotalCents,
        imageId: draft.imageId,
        items: draft.items.map((item) => ({
            ...(item.id === undefined ? {} : { id: item.id }),
            label: item.label.trim(),
            amountCents: item.amountCents,
            kind: item.kind,
            memberIds: item.memberIds,
        })),
    };
}

// Kind of a position from what the user typed.
export { kindFor } from './item-kind';

// --- the new receipt in progress, per group ---------------------------------

const storageKey = (token: string) => `splitti.draft.${token}`;

export function loadDraft(token: string): ReceiptDraft | null {
    try {
        const raw = window.sessionStorage.getItem(storageKey(token));
        return raw ? (JSON.parse(raw) as ReceiptDraft) : null;
    } catch {
        return null;
    }
}

export function storeDraft(token: string, draft: ReceiptDraft): void {
    try {
        window.sessionStorage.setItem(storageKey(token), JSON.stringify(draft));
    } catch {
        // Without session storage the draft only lives in memory.
    }
}

export function clearDraft(token: string): void {
    try {
        window.sessionStorage.removeItem(storageKey(token));
    } catch {
        // Nothing to clear.
    }
}

// --- the manual entry in progress, per group ---------------------------------
//
// The manual entry has two views: one amount, or a receipt with positions.
// The fields of the amount view live here, the positions in the receipt draft
// above. Both stay in the session storage, so switching between the views
// loses nothing.

export interface ManualForm {
    label: string;
    /** As typed, e.g. "40,00". */
    amount: string;
    /** YYYY-MM-DD */
    date: string;
    paidBy: number;
    memberIds: number[];
}

const manualKey = (token: string) => `splitti.manual.${token}`;

export function loadManualForm(token: string): ManualForm | null {
    try {
        const raw = window.sessionStorage.getItem(manualKey(token));
        return raw ? (JSON.parse(raw) as ManualForm) : null;
    } catch {
        return null;
    }
}

export function storeManualForm(token: string, form: ManualForm): void {
    try {
        window.sessionStorage.setItem(manualKey(token), JSON.stringify(form));
    } catch {
        // Without session storage the entry only lives in memory.
    }
}

/** Forgets the manual entry in progress: the amount view and the receipt typed in by hand. */
export function clearManualEntry(token: string): void {
    try {
        window.sessionStorage.removeItem(manualKey(token));
    } catch {
        // Nothing to clear.
    }
    const draft = loadDraft(token);
    if (draft && isNewManualDraft(draft)) clearDraft(token);
}

// --- what is still missing before the receipt can be saved -------------------

export interface DraftStatus {
    itemsSumCents: number;
    /** Positions with nobody selected. They do not block saving. The screen shows a warning. */
    unassigned: number;
    /** Sum of those positions. */
    unassignedCents: number;
    /** Positions with a price of zero. */
    unpriced: number;
    /** Difference to the total printed on the receipt, or null if there is no total. */
    deviationCents: number | null;
    canSave: boolean;
}

export function draftStatus(draft: ReceiptDraft): DraftStatus {
    const itemsSumCents = draft.items.reduce((sum, item) => sum + item.amountCents, 0);
    const open = draft.items.filter((item) => item.memberIds.length === 0);
    const unpriced = draft.items.filter((item) => item.amountCents === 0).length;
    return {
        itemsSumCents,
        unassigned: open.length,
        unassignedCents: open.reduce((sum, item) => sum + item.amountCents, 0),
        unpriced,
        deviationCents:
            draft.detectedTotalCents === null ? null : itemsSumCents - draft.detectedTotalCents,
        canSave: draft.items.length > 0 && unpriced === 0 && draft.merchant.trim() !== '',
    };
}
