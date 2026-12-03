import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { as, createGroup } from './helpers/api';

// A device that queued an entry on the way sends it with a key of its own.
// Sent again (the answer got lost, the upload broke off), nothing is created twice.

const receipt = (paidBy: number, memberIds: number[]) => ({
    paidBy,
    date: '2026-11-07',
    merchant: 'Bäcker',
    source: 'manual',
    detectedTotalCents: null,
    items: [{ label: 'Bäcker', amountCents: 900, kind: 'item', memberIds }],
});

const photoA = fs.readFileSync(path.resolve('../tests/fixtures/receipts/kaufland-a.png'));

test.describe('Idempotency-Key', () => {
    test('a photo sent twice under one key is recognised once and answers the same draft', async ({
        request,
    }) => {
        const group = await createGroup(request);
        const url = `/api/v1/groups/${group.token}/scan`;
        const headers = { 'Content-Type': 'image/png', 'Idempotency-Key': 'photo-1' };

        // Both at once, as when an upload broke off and is repeated while the first still runs.
        const [first, again] = await Promise.all([
            request.post(url, { data: photoA, headers }),
            request.post(url, { data: photoA, headers }),
        ]);
        expect(first.status()).toBe(200);
        expect(again.status()).toBe(200);
        const draft = await first.json();
        expect(await again.json()).toEqual(draft);
        expect(draft.items).toHaveLength(6);

        const later = await request.post(url, { data: photoA, headers });
        expect(later.status()).toBe(200);
        expect(later.headers()['idempotent-replayed']).toBe('true');
        expect((await later.json()).imageId).toBe(draft.imageId);

        // Without the key the same photo is a new draft.
        const other = await request.post(url, {
            data: photoA,
            headers: { 'Content-Type': 'image/png' },
        });
        expect((await other.json()).imageId).not.toBe(draft.imageId);
    });

    test('a receipt sent twice under one key is saved once', async ({ request }) => {
        const group = await createGroup(request);
        const url = `/api/v1/groups/${group.token}/receipts`;
        const data = receipt(group.memberId, Object.values(group.ids));
        const headers = { ...as(group.memberId), 'Idempotency-Key': 'entry-1' };

        const first = await request.post(url, { data, headers });
        expect(first.status()).toBe(201);
        expect(first.headers()['idempotent-replayed']).toBeUndefined();
        const again = await request.post(url, { data, headers });
        expect(again.status()).toBe(201);
        expect(again.headers()['idempotent-replayed']).toBe('true');
        expect(await again.json()).toEqual(await first.json());

        const list = await (await request.get(url)).json();
        expect(list.receipts).toHaveLength(1);
        const changes = await (await request.get(`/api/v1/groups/${group.token}/changes`)).json();
        expect(
            changes.changes.filter((change: { entity: string }) => change.entity === 'receipt'),
        ).toHaveLength(1);
    });

    test('the same key sent at the same time makes one receipt', async ({ request }) => {
        const group = await createGroup(request);
        const url = `/api/v1/groups/${group.token}/receipts`;
        const data = receipt(group.memberId, Object.values(group.ids));
        const headers = { ...as(group.memberId), 'Idempotency-Key': 'entry-parallel' };

        const answers = await Promise.all(
            Array.from({ length: 6 }, () => request.post(url, { data, headers })),
        );
        const ids = await Promise.all(answers.map(async (answer) => (await answer.json()).id));
        expect(answers.every((answer) => answer.status() === 201)).toBe(true);
        expect(new Set(ids).size).toBe(1);
        expect((await (await request.get(url)).json()).receipts).toHaveLength(1);
    });

    test('another key, or no key, makes another receipt', async ({ request }) => {
        const group = await createGroup(request);
        const url = `/api/v1/groups/${group.token}/receipts`;
        const data = receipt(group.memberId, Object.values(group.ids));

        await request.post(url, { data, headers: { 'Idempotency-Key': 'a' } });
        await request.post(url, { data, headers: { 'Idempotency-Key': 'b' } });
        await request.post(url, { data });
        await request.post(url, { data });
        expect((await (await request.get(url)).json()).receipts).toHaveLength(4);
    });

    test('the same key in another group is another receipt there', async ({ request }) => {
        const mine = await createGroup(request);
        const other = await createGroup(request);
        const headers = { 'Idempotency-Key': 'shared-key' };

        const first = await request.post(`/api/v1/groups/${mine.token}/receipts`, {
            data: receipt(mine.memberId, Object.values(mine.ids)),
            headers,
        });
        const second = await request.post(`/api/v1/groups/${other.token}/receipts`, {
            data: receipt(other.memberId, Object.values(other.ids)),
            headers,
        });
        expect(first.status()).toBe(201);
        expect(second.status()).toBe(201);
        expect(second.headers()['idempotent-replayed']).toBeUndefined();
        for (const group of [mine, other]) {
            const list = await (await request.get(`/api/v1/groups/${group.token}/receipts`)).json();
            expect(list.receipts).toHaveLength(1);
        }
    });

    test('a refused entry is not kept: corrected, it goes through under its key', async ({
        request,
    }) => {
        const group = await createGroup(request);
        const url = `/api/v1/groups/${group.token}/receipts`;
        const headers = { 'Idempotency-Key': 'entry-fix' };

        const refused = await request.post(url, {
            data: receipt(999_999, Object.values(group.ids)),
            headers,
        });
        expect(refused.status()).toBe(400);
        const corrected = await request.post(url, {
            data: receipt(group.memberId, Object.values(group.ids)),
            headers,
        });
        expect(corrected.status()).toBe(201);
        expect((await (await request.get(url)).json()).receipts).toHaveLength(1);
    });

    test('a payment sent twice under one key is entered once and moves the balances once', async ({
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        const url = `/api/v1/groups/${group.token}/payments`;
        const data = {
            from: group.ids.Karl,
            to: group.ids.Samu,
            amountCents: 500,
            date: '2026-11-08',
        };
        const headers = { ...as(group.memberId), 'Idempotency-Key': 'payment-1' };

        const first = await request.post(url, { data, headers });
        const again = await request.post(url, { data, headers });
        expect(first.status()).toBe(201);
        expect(await again.json()).toEqual(await first.json());

        const state = await (await request.get(`/api/v1/groups/${group.token}`)).json();
        expect(state.balances).toEqual([
            { memberId: group.ids.Samu, cents: -500 },
            { memberId: group.ids.Karl, cents: 500 },
        ]);
        const history = await (await request.get(`/api/v1/groups/${group.token}/changes`)).json();
        expect(history.payments).toHaveLength(1);
    });

    test('a key that is no key is refused in German', async ({ request }) => {
        const group = await createGroup(request);
        const response = await request.post(`/api/v1/groups/${group.token}/receipts`, {
            data: receipt(group.memberId, Object.values(group.ids)),
            headers: { 'Idempotency-Key': 'x'.repeat(201) },
        });
        expect(response.status()).toBe(400);
        expect(await response.json()).toEqual({
            error: 'invalid',
            message: 'Der Schlüssel der Anfrage ist ungültig.',
        });
    });
});
