// POST …/scan: photo in, draft out. The recognition itself is in src/ocr and
// knows nothing about groups; this file connects it to the group's storage.

import { formatCents } from '../core/money';
import { type ParsedItem, recognizeReceipt } from '../ocr';
import type { ScanDto, ScanItemDto } from '../shared/api-types';
import { readUploadedImage, removeOldDrafts, saveDraftImage, unreadableImage } from './images';

// One recognition at a time: it keeps a small home server responsive when two
// people scan at once. Later requests wait their turn.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
}

/**
 * Name of a position in the draft. Quantity and weight have no column of their
 * own in the data model, so they become part of the name, as in the wireframe
 * ("Barilla Girandole · 3 × 1,00").
 */
export function draftLabel(item: ParsedItem): string {
    if (item.quantity !== undefined && item.unitPriceCents !== undefined) {
        return `${item.label} · ${item.quantity} × ${formatCents(item.unitPriceCents)}`;
    }
    if (item.weightKg !== undefined) {
        return `${item.label} · ${item.weightKg.toFixed(3).replace('.', ',')} kg`;
    }
    return item.label;
}

function draftItem(item: ParsedItem): ScanItemDto {
    return {
        label: draftLabel(item).slice(0, 80),
        amountCents: item.amountCents,
        kind: item.kind,
        needsReview: item.needsReview === true,
    };
}

export async function scanReceipt(groupId: number, request: Request): Promise<ScanDto> {
    // Is it an image at all? Checked before queueing, so the answer comes at once.
    const image = await readUploadedImage(request);

    const recognition = await inTurn(async () => {
        try {
            return await recognizeReceipt(image);
        } catch (error) {
            // The file looked like an image but could not be decoded.
            if (isUnreadableImage(error)) throw unreadableImage();
            throw error;
        }
    });

    removeOldDrafts();
    const imageId = saveDraftImage(groupId, recognition.image);

    return {
        imageId,
        usable: recognition.usable,
        merchant: recognition.receipt.merchant,
        date: recognition.receipt.date,
        detectedTotalCents: recognition.receipt.detectedTotalCents,
        items: recognition.usable ? recognition.receipt.items.map(draftItem) : [],
    };
}

function isUnreadableImage(error: unknown): boolean {
    return (
        error instanceof Error &&
        /unsupported image format|Input buffer|bad seek|corrupt|premature end/i.test(error.message)
    );
}
