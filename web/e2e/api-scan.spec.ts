import fs from 'node:fs';
import path from 'node:path';

import { type APIRequestContext, expect, test } from '@playwright/test';
import sharp from 'sharp';

import { as, createGroup, type TestGroup } from './helpers/api';

const photoA = fs.readFileSync(path.resolve('../tests/fixtures/receipts/kaufland-a.png'));

/** A receipt as the UI would send it. Names refer to the members of the group. */
function receipt(group: TestGroup, overrides: Record<string, unknown> = {}) {
    const { Samu, Karl, Rosi } = group.ids as Record<string, number>;
    return {
        paidBy: Samu,
        date: '2026-11-10',
        merchant: 'REWE',
        source: 'manual',
        detectedTotalCents: null,
        items: [
            { label: 'Cheese', amountCents: 249, kind: 'item', memberIds: [Samu, Karl] },
            { label: 'Sweets', amountCents: 199, kind: 'item', memberIds: [Samu, Rosi] },
            { label: 'Deposit', amountCents: 25, kind: 'deposit', memberIds: [Samu] },
        ],
        ...overrides,
    };
}

async function save(request: APIRequestContext, group: TestGroup, data = receipt(group)) {
    const response = await request.post(`/api/v1/groups/${group.token}/receipts`, {
        data,
        headers: as(group.memberId),
    });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()).id as number;
}

test.describe('scan API', () => {
    test('recognizes test receipt A and keeps the image as a draft', async ({ request }) => {
        const group = await createGroup(request);
        const response = await request.post(`/api/v1/groups/${group.token}/scan`, {
            data: photoA,
            headers: { 'Content-Type': 'image/png' },
        });
        expect(response.status(), await response.text()).toBe(200);
        const draft = await response.json();

        expect(draft.usable).toBe(true);
        expect(draft.merchant).toBe('Kaufland');
        expect(draft.detectedTotalCents).toBe(1163);
        expect(draft.items.map((item: { amountCents: number }) => item.amountCents)).toEqual([
            279, 95, 300, 200, 100, 189,
        ]);
        // Quantity lines carry the quantity in their name.
        expect(draft.items[2].label).toBe('Barilla Girandole · 3 × 1,00');
        expect(draft.imageId).toMatch(/^[0-9a-f-]{36}$/);

        // Nothing is saved yet …
        const list = await (await request.get(`/api/v1/groups/${group.token}/receipts`)).json();
        expect(list.receipts).toEqual([]);

        // … but the draft image can be shown.
        const image = await request.get(`/api/v1/groups/${group.token}/scan/${draft.imageId}`);
        expect(image.status()).toBe(200);
        expect(image.headers()['content-type']).toBe('image/jpeg');

        // Saving the receipt adopts the image.
        const id = await save(request, group, {
            paidBy: group.memberId,
            date: '2026-11-12',
            merchant: draft.merchant,
            source: 'scan',
            detectedTotalCents: draft.detectedTotalCents,
            imageId: draft.imageId,
            items: draft.items.map(
                (item: { label: string; amountCents: number; kind: string }) => ({
                    label: item.label,
                    amountCents: item.amountCents,
                    kind: item.kind,
                    memberIds: [group.memberId],
                }),
            ),
        } as never);
        const saved = await request.get(`/api/v1/groups/${group.token}/receipts/${id}/image`);
        expect(saved.status()).toBe(200);
        expect(saved.headers()['content-type']).toBe('image/jpeg');
        expect((await saved.body()).subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

        // Lists get a small version: the same picture at a fraction of the size.
        const small = await request.get(
            `/api/v1/groups/${group.token}/receipts/${id}/image?size=small`,
        );
        expect(small.status()).toBe(200);
        expect(small.headers()['content-type']).toBe('image/jpeg');
        const [savedBody, smallBody] = await Promise.all([saved.body(), small.body()]);
        const [full, thumb] = await Promise.all([
            sharp(savedBody).metadata(),
            sharp(smallBody).metadata(),
        ]);
        expect(thumb.format).toBe('jpeg');
        expect(thumb.width).toBe(160);
        expect(thumb.height / thumb.width).toBeCloseTo(full.height / full.width, 1);
        expect((await small.body()).length).toBeLessThan((await saved.body()).length / 10);
        // The draft is gone once it belongs to a receipt.
        expect(
            (await request.get(`/api/v1/groups/${group.token}/scan/${draft.imageId}`)).status(),
        ).toBe(404);
    });

    test('does not hand out the draft image of another group', async ({ request }) => {
        const mine = await createGroup(request);
        const other = await createGroup(request, 'Andere', ['Eve']);
        const draft = await (
            await request.post(`/api/v1/groups/${mine.token}/scan`, {
                data: photoA,
                headers: { 'Content-Type': 'image/png' },
            })
        ).json();

        expect(
            (await request.get(`/api/v1/groups/${other.token}/scan/${draft.imageId}`)).status(),
        ).toBe(404);
        // Nor can the other group attach it to a receipt of its own.
        const steal = await request.post(`/api/v1/groups/${other.token}/receipts`, {
            data: {
                paidBy: other.memberId,
                date: '2026-11-12',
                merchant: 'x',
                source: 'scan',
                detectedTotalCents: null,
                imageId: draft.imageId,
                items: [{ label: 'x', amountCents: 1, kind: 'item', memberIds: [other.memberId] }],
            },
        });
        expect(steal.status()).toBe(404);
    });

    test('rejects image handles that are not handles', async ({ request }) => {
        const group = await createGroup(request);
        for (const id of ['..%2F..%2Fsplitti.db', 'abc', '%2Fetc%2Fpasswd']) {
            expect((await request.get(`/api/v1/groups/${group.token}/scan/${id}`)).status()).toBe(
                404,
            );
        }
    });

    test('answers a file that is no image with a clear message', async ({ request }) => {
        const group = await createGroup(request);
        const response = await request.post(`/api/v1/groups/${group.token}/scan`, {
            data: Buffer.from('this is not a picture'),
            headers: { 'Content-Type': 'image/jpeg' },
        });
        expect(response.status()).toBe(400);
        expect((await response.json()).message).toContain('cannot read this picture');
    });

    test('opens an empty draft with the image when nothing is recognized', async ({ request }) => {
        const group = await createGroup(request);
        // A valid but blank image: 1×1 white PNG.
        const blank = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            'base64',
        );
        const response = await request.post(`/api/v1/groups/${group.token}/scan`, {
            data: blank,
            headers: { 'Content-Type': 'image/png' },
        });
        expect(response.status(), await response.text()).toBe(200);
        const draft = await response.json();
        expect(draft.usable).toBe(false);
        expect(draft.items).toEqual([]);
        expect(draft.imageId).toMatch(/^[0-9a-f-]{36}$/);
    });
});
