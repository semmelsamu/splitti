import { describe, expect, it } from 'vite-plus/test';

import type { ScanDto } from '../../src/app/api-types';
import {
    byAge,
    classifyFailure,
    entryReceiptInput,
    nextToSend,
    type Queued,
    queuedStatusText,
    scanCountText,
    scanTotalCents,
    uploadedText,
} from '../../src/app/away-queue';
import { formatEuro, perPersonText } from '../../src/app/format';

const entry = (id: string, createdAt: string, status: Queued['status'] = 'waiting'): Queued => ({
    id,
    kind: 'entry',
    token: 'abc',
    memberId: 1,
    createdAt,
    status,
    entry: { label: 'Bakery', amountCents: 900, date: '2026-11-07', paidBy: 1, memberIds: [1, 2] },
});

const scan = (items: Array<[string, number]>): ScanDto => ({
    imageId: 'img',
    usable: items.length > 0,
    merchant: 'Kaufland',
    date: null,
    detectedTotalCents: 9999,
    items: items.map(([label, amountCents]) => ({
        label,
        amountCents,
        kind: 'item',
        needsReview: false,
    })),
});

describe('order of the queue', () => {
    it('sends the oldest waiting item first', () => {
        const queue = [
            entry('c', '2026-12-03T10:00:00.000Z'),
            entry('a', '2026-12-01T10:00:00.000Z', 'failed'),
            entry('b', '2026-12-02T10:00:00.000Z'),
        ];
        expect(nextToSend(queue, new Set())?.id).toBe('b');
    });

    it('never picks what the server refused', () => {
        const queue = [entry('a', '2026-12-01T10:00:00.000Z', 'failed')];
        expect(nextToSend(queue, new Set())).toBeUndefined();
    });

    it('does not try an item twice in one run', () => {
        const queue = [
            entry('a', '2026-12-01T10:00:00.000Z'),
            entry('b', '2026-12-02T10:00:00.000Z'),
        ];
        expect(nextToSend(queue, new Set(['a']))?.id).toBe('b');
        expect(nextToSend(queue, new Set(['a', 'b']))).toBeUndefined();
    });

    it('keeps a stable order for items queued in the same millisecond', () => {
        const same = '2026-12-01T10:00:00.000Z';
        expect([entry('b', same), entry('a', same)].sort(byAge).map((item) => item.id)).toEqual([
            'a',
            'b',
        ]);
    });
});

describe('what a failed upload means', () => {
    it('no answer and a proxy without its server mean: wait for the server', () => {
        for (const status of [0, 502, 503, 504]) {
            expect(classifyFailure(status)).toBe('unreachable');
        }
    });

    it('other server errors leave the item waiting', () => {
        for (const status of [500, 501, 507]) expect(classifyFailure(status)).toBe('server-error');
    });

    it('a refusal stays with its message', () => {
        for (const status of [400, 404, 413, 422]) expect(classifyFailure(status)).toBe('rejected');
    });
});

describe('a queued entry as a receipt', () => {
    it('is a manual receipt with one item, like "One amount"', () => {
        expect(
            entryReceiptInput({
                label: 'Bakery',
                amountCents: 900,
                date: '2026-11-07',
                paidBy: 1,
                memberIds: [1, 2],
            }),
        ).toEqual({
            paidBy: 1,
            date: '2026-11-07',
            merchant: 'Bakery',
            source: 'manual',
            detectedTotalCents: null,
            items: [{ label: 'Bakery', amountCents: 900, kind: 'item', memberIds: [1, 2] }],
        });
    });
});

describe('texts', () => {
    it('counts and sums the items of a recognized photo', () => {
        const recognized = scan([
            ['Milk', 95],
            ['Bread', 279],
        ]);
        // The items count, not the total printed on the receipt.
        expect(scanTotalCents(recognized)).toBe(374);
        expect(scanCountText(recognized)).toBe('2 items');
        expect(scanCountText(scan([['Milk', 95]]))).toBe('1 item');
        expect(scanCountText(scan([]))).toBe('Nothing recognized');
    });

    it('says what went through', () => {
        const queued = entry('a', '2026-12-01T10:00:00.000Z');
        if (queued.kind !== 'entry') throw new Error('not an entry');
        expect(uploadedText(queued, formatEuro)).toBe('Entry “Bakery” saved');
        expect(uploadedText({ kind: 'photo', scan: scan([['Milk', 1163]]) }, formatEuro)).toBe(
            'Receipt recognized: Kaufland · 11,63 €',
        );
        expect(uploadedText({ kind: 'photo', scan: scan([]) }, formatEuro)).toBe(
            'Receipt uploaded. Nothing recognized.',
        );
    });

    it('says whether an item waits, is sent or was refused', () => {
        const waiting = entry('a', '2026-12-01T10:00:00.000Z');
        expect(queuedStatusText(waiting, false)).toBe('waiting for the home network');
        expect(queuedStatusText(waiting, true)).toBe('sending …');
        const failed = { ...waiting, status: 'failed' as const, error: 'The label is missing.' };
        expect(queuedStatusText(failed, false)).toBe('The label is missing.');
    });

    it('hints at the amount per person', () => {
        expect(perPersonText(4000, 4)).toBe('4 people · 10,00 € each');
        expect(perPersonText(1000, 3)).toBe('3 people · about 3,33 € each');
        expect(perPersonText(null, 1)).toBe('1 person');
        expect(perPersonText(4000, 0)).toBe('Choose who shares the amount.');
    });
});
