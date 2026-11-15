// Photo in, positions out. POST …/scan answers with a draft that the person
// in front of the screen splits and saves. PUT …/scan/:imageId is for a photo
// that waited on a device: it becomes a receipt at once, with all positions
// still open. The recognition itself is in src/ocr and knows nothing about
// groups; this file connects it to the group's storage.

import { formatCents } from '../core/money';
import { type ParsedItem, type Recognition, recognizeReceipt } from '../ocr';
import type { SavedScanDto, ScanDto, ScanItemDto } from '../shared/api-types';
import type { Db } from './db';
import type { Group } from './http';
import {
    readUploadedImage,
    receiptImagePathFor,
    removeOldDrafts,
    removeStoredImage,
    saveDraftImage,
    unreadableImage,
    writeStoredImage,
} from './images';
import { createScannedReceipt, findReceiptByImage, getReceipt } from './receipts';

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

/** Runs the recognition when it is this request's turn. */
function recognizeInTurn(image: Buffer, before?: () => void): Promise<Recognition> {
    return inTurn(async () => {
        before?.();
        try {
            return await recognizeReceipt(image);
        } catch (error) {
            // The file looked like an image but could not be decoded.
            if (isUnreadableImage(error)) throw unreadableImage();
            throw error;
        }
    });
}

export async function scanReceipt(groupId: number, request: Request): Promise<ScanDto> {
    // Is it an image at all? Checked before queueing, so the answer comes at once.
    const image = await readUploadedImage(request);
    const recognition = await recognizeInTurn(image);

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

/** Thrown inside the queue when the photo turned into a receipt while this request waited. */
class AlreadySaved extends Error {
    constructor(readonly receiptId: number) {
        super('already saved');
    }
}

/**
 * Turns a photo that waited on a device into a receipt whose positions are all
 * open. The device chose the handle of the photo, and the handle is the file
 * name of the stored image: sending the same photo again (the answer got lost
 * on the way, or page and service worker both tried) finds the receipt that is
 * already there instead of making a second one.
 *
 * @param payerId Who took the photo: payer and author of the receipt.
 * @param takenOn Day the photo was taken (YYYY-MM-DD), used if the receipt shows no date.
 */
export async function saveScannedReceipt(
    db: Db,
    group: Group,
    imageId: string,
    request: Request,
    payerId: number,
    takenOn: string,
): Promise<SavedScanDto> {
    const imagePath = receiptImagePathFor(group.id, imageId);
    const saved = (receiptId: number, created: boolean): SavedScanDto => {
        const receipt = getReceipt(db, group, receiptId);
        return {
            receiptId,
            created,
            merchant: receipt.merchant,
            totalCents: receipt.totalCents,
            itemCount: receipt.itemCount,
        };
    };

    // The upload is read to its end before any answer: an answer during the
    // upload would reach the device as a broken connection, and it would send
    // the photo again and again.
    const image = await readUploadedImage(request);

    const before = findReceiptByImage(db, group, imagePath);
    if (before !== null) return saved(before, false);

    let recognition: Recognition;
    try {
        recognition = await recognizeInTurn(image, () => {
            // The same photo may have been ahead of this request in the queue.
            const meanwhile = findReceiptByImage(db, group, imagePath);
            if (meanwhile !== null) throw new AlreadySaved(meanwhile);
        });
    } catch (error) {
        if (error instanceof AlreadySaved) return saved(error.receiptId, false);
        throw error;
    }

    // From here to the end nothing waits, so no other request can come between.
    const again = findReceiptByImage(db, group, imagePath);
    if (again !== null) return saved(again, false);

    writeStoredImage(imagePath, recognition.image);
    try {
        const receiptId = createScannedReceipt(
            db,
            group,
            {
                paidBy: payerId,
                date: recognition.receipt.date ?? takenOn,
                merchant: recognition.receipt.merchant,
                detectedTotalCents: recognition.receipt.detectedTotalCents,
                imagePath,
                items: recognition.usable ? recognition.receipt.items.map(draftItem) : [],
            },
            payerId,
        );
        return saved(receiptId, true);
    } catch (error) {
        removeStoredImage(imagePath);
        throw error;
    }
}

function isUnreadableImage(error: unknown): boolean {
    return (
        error instanceof Error &&
        /unsupported image format|Input buffer|bad seek|corrupt|premature end/i.test(error.message)
    );
}
