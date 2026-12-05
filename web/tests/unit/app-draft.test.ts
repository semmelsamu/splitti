import { describe, expect, it } from 'vite-plus/test';

import { type DraftItem, draftStatus, emptyDraft, type ReceiptDraft } from '../../src/app/draft';

function item(amountCents: number, memberIds: number[]): DraftItem {
    return {
        key: `${amountCents}-${memberIds.join('.')}`,
        label: 'Position',
        amountCents,
        kind: 'item',
        memberIds,
        needsReview: false,
    };
}

function draft(items: DraftItem[], merchant = 'Kaufland'): ReceiptDraft {
    return { ...emptyDraft(1, merchant, '2026-11-13'), items };
}

describe('what is missing before a receipt can be saved', () => {
    it('lets a receipt be saved once everything has a price and someone', () => {
        const status = draftStatus(draft([item(249, [1, 2]), item(25, [1])]));
        expect(status).toMatchObject({
            itemsSumCents: 274,
            unassigned: 0,
            unassignedCents: 0,
            unpriced: 0,
            canSave: true,
        });
    });

    it('counts positions without anyone, but does not lock saving because of them', () => {
        const status = draftStatus(draft([item(249, [1, 2]), item(199, []), item(-25, [])]));
        expect(status).toMatchObject({
            itemsSumCents: 423,
            unassigned: 2,
            unassignedCents: 174,
            canSave: true,
        });
    });

    it('still locks saving without positions, without a price or without a name', () => {
        expect(draftStatus(draft([])).canSave).toBe(false);
        expect(draftStatus(draft([item(0, [1])])).canSave).toBe(false);
        expect(draftStatus(draft([item(249, [1])], '  ')).canSave).toBe(false);
    });

    it('compares the positions with the total printed on the receipt', () => {
        const scanned = { ...draft([item(249, [1]), item(199, [])]), detectedTotalCents: 458 };
        expect(draftStatus(scanned).deviationCents).toBe(-10);
        expect(draftStatus(draft([item(249, [1])])).deviationCents).toBeNull();
    });
});
