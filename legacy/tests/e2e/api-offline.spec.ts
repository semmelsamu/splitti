// The two endpoints behind working without the server: a photo that waited on
// a device becomes a receipt with open positions, and everything about a
// group comes in one answer.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type APIRequestContext, expect, test } from '@playwright/test';
import sharp from 'sharp';
import { as, createGroup, type TestGroup } from './helpers/api';
import { SCAN_TIMEOUT } from './helpers/ui';

const photoA = fs.readFileSync(path.resolve('tests/fixtures/receipts/kaufland-a.png'));

/** Sends a waiting photo the way a device does. */
function putPhoto(
    request: APIRequestContext,
    group: TestGroup,
    imageId: string,
    options: { data?: Buffer; memberId?: number | null; date?: string; type?: string } = {},
) {
    const memberId = options.memberId === undefined ? group.memberId : options.memberId;
    return request.put(
        `/api/groups/${group.token}/scan/${imageId}?date=${options.date ?? '2026-11-14'}`,
        {
            data: options.data ?? photoA,
            headers: {
                'Content-Type': options.type ?? 'image/png',
                ...(memberId === null ? {} : as(memberId)),
            },
            timeout: SCAN_TIMEOUT,
        },
    );
}

async function receiptsOf(request: APIRequestContext, group: TestGroup) {
    return (await (await request.get(`/api/groups/${group.token}/receipts`)).json()).receipts;
}

test.describe('PUT …/scan/:imageId: a waiting photo', () => {
    test.setTimeout(SCAN_TIMEOUT * 2);

    test('becomes a receipt with all positions open, which moves no balance', async ({
        request,
    }) => {
        const group = await createGroup(request);
        const imageId = randomUUID();
        const response = await putPhoto(request, group, imageId, { memberId: group.ids.Karl });
        expect(response.status(), await response.text()).toBe(201);
        const saved = await response.json();
        expect(saved).toMatchObject({
            created: true,
            merchant: 'Kaufland',
            totalCents: 1163,
            itemCount: 6,
        });

        const detail = await (
            await request.get(`/api/groups/${group.token}/receipts/${saved.receiptId}`)
        ).json();
        expect(detail).toMatchObject({
            id: saved.receiptId,
            merchant: 'Kaufland',
            source: 'scan',
            // Whoever took the photo is the payer until someone says otherwise.
            paidBy: group.ids.Karl,
            // Photo A shows no date: the day the photo was taken stands in.
            date: '2026-11-14',
            totalCents: 1163,
            detectedTotalCents: 1163,
            hasImage: true,
            itemCount: 6,
            openCount: 6,
            deletedAt: null,
            shares: [],
        });
        expect(detail.items.map((item: { memberIds: number[] }) => item.memberIds)).toEqual(
            Array(6).fill([]),
        );
        expect(detail.items.map((item: { amountCents: number }) => item.amountCents)).toEqual([
            279, 95, 300, 200, 100, 189,
        ]);
        expect(detail.history).toHaveLength(1);
        expect(detail.history[0]).toMatchObject({
            memberId: group.ids.Karl,
            action: 'created',
            summary: 'hat den Beleg aus einem vorgemerkten Foto angelegt',
        });

        const { balances } = await (await request.get(`/api/groups/${group.token}`)).json();
        expect(balances.every((balance: { cents: number }) => balance.cents === 0)).toBe(true);

        // The photo is stored upright as a JPEG, like that of any scan.
        const image = await request.get(
            `/api/groups/${group.token}/receipts/${saved.receiptId}/image`,
        );
        expect(image.status()).toBe(200);
        expect(image.headers()['content-type']).toBe('image/jpeg');
        expect((await sharp(await image.body()).metadata()).format).toBe('jpeg');
    });

    test('can then be split like any receipt', async ({ request }) => {
        const group = await createGroup(request);
        const { Samu, Karl } = group.ids as Record<string, number>;
        const saved = await (await putPhoto(request, group, randomUUID())).json();
        const base = `/api/groups/${group.token}/receipts/${saved.receiptId}`;
        const before = await (await request.get(base)).json();

        const response = await request.put(base, {
            data: {
                paidBy: before.paidBy,
                date: before.date,
                merchant: before.merchant,
                source: 'scan',
                detectedTotalCents: before.detectedTotalCents,
                items: before.items.map(
                    (item: { id: number; label: string; amountCents: number; kind: string }) => ({
                        id: item.id,
                        label: item.label,
                        amountCents: item.amountCents,
                        kind: item.kind,
                        memberIds: [Samu, Karl],
                    }),
                ),
            },
            headers: as(Karl as number),
        });
        expect(response.status(), await response.text()).toBe(200);
        const after = await response.json();
        expect(after.openCount).toBe(0);
        expect(after.items.every((item: { needsReview: boolean }) => !item.needsReview)).toBe(true);

        const { balances } = await (await request.get(`/api/groups/${group.token}`)).json();
        const cents = Object.fromEntries(
            balances.map((balance: { memberId: number; cents: number }) => [
                balance.memberId,
                balance.cents,
            ]),
        );
        // Samu paid 11,63 and bears half of it.
        expect(cents[Samu as number] + cents[Karl as number]).toBe(0);
        expect([581, 582]).toContain(cents[Samu as number]);
    });

    test('sent again answers with the receipt that is already there', async ({ request }) => {
        const group = await createGroup(request);
        const imageId = randomUUID();
        const first = await putPhoto(request, group, imageId);
        expect(first.status()).toBe(201);
        const { receiptId } = await first.json();

        // The answer got lost on the way; the device sends the photo again.
        const second = await putPhoto(request, group, imageId);
        expect(second.status()).toBe(200);
        expect(await second.json()).toMatchObject({
            receiptId,
            created: false,
            merchant: 'Kaufland',
            totalCents: 1163,
            itemCount: 6,
        });
        expect(await receiptsOf(request, group)).toHaveLength(1);

        // Also when the receipt was deleted in the meantime: no second one appears.
        await request.delete(`/api/groups/${group.token}/receipts/${receiptId}`);
        const third = await putPhoto(request, group, imageId);
        expect(await third.json()).toMatchObject({ receiptId, created: false });
        expect(await receiptsOf(request, group)).toHaveLength(1);
    });

    test('sent twice at the same time makes one receipt', async ({ request }) => {
        const group = await createGroup(request);
        const imageId = randomUUID();
        // Page and service worker both try, or the upload is repeated while the first still runs.
        const answers = await Promise.all([
            putPhoto(request, group, imageId),
            putPhoto(request, group, imageId),
            putPhoto(request, group, imageId),
        ]);
        const saved = await Promise.all(answers.map((answer) => answer.json()));
        expect(new Set(saved.map((item) => item.receiptId)).size).toBe(1);
        expect(saved.filter((item) => item.created)).toHaveLength(1);
        expect(await receiptsOf(request, group)).toHaveLength(1);
    });

    test('with the same handle in another group is another receipt there', async ({ request }) => {
        const one = await createGroup(request, 'Eins', ['Samu', 'Karl']);
        const two = await createGroup(request, 'Zwei', ['Rosi', 'Toni']);
        const imageId = randomUUID();
        const first = await (await putPhoto(request, one, imageId)).json();
        const second = await (await putPhoto(request, two, imageId)).json();
        expect(first.created).toBe(true);
        expect(second.created).toBe(true);
        expect(await receiptsOf(request, one)).toHaveLength(1);
        expect(await receiptsOf(request, two)).toHaveLength(1);
        // The receipt of one group is not reachable through the other.
        expect(second.receiptId).not.toBe(first.receiptId);
        const foreign = await request.get(
            `/api/groups/${two.token}/receipts/${first.receiptId}/image`,
        );
        expect(foreign.status()).toBe(404);
    });

    test('on which nothing is recognised becomes an empty receipt with the photo', async ({
        request,
    }) => {
        const group = await createGroup(request);
        const blank = await sharp({
            create: { width: 600, height: 900, channels: 3, background: '#ffffff' },
        })
            .jpeg()
            .toBuffer();
        const response = await putPhoto(request, group, randomUUID(), {
            data: blank,
            type: 'image/jpeg',
        });
        expect(response.status(), await response.text()).toBe(201);
        const saved = await response.json();
        expect(saved).toMatchObject({ created: true, itemCount: 0, totalCents: 0 });

        const [receipt] = await receiptsOf(request, group);
        expect(receipt).toMatchObject({
            id: saved.receiptId,
            hasImage: true,
            itemCount: 0,
            openCount: 0,
        });
    });

    test('needs to know who took it, and that must be a member of the group', async ({
        request,
    }) => {
        const group = await createGroup(request);
        const other = await createGroup(request, 'Andere', ['Uli']);

        const nobody = await putPhoto(request, group, randomUUID(), { memberId: null });
        expect(nobody.status()).toBe(400);
        expect((await nobody.json()).message).toBe('Es fehlt, wer das Foto aufgenommen hat.');

        const stranger = await putPhoto(request, group, randomUUID(), {
            memberId: other.memberId,
        });
        expect(stranger.status()).toBe(400);
        expect(await receiptsOf(request, group)).toHaveLength(0);
    });

    test('is refused with a message when the handle or the file is no good', async ({
        request,
    }) => {
        const group = await createGroup(request);

        const badHandle = await putPhoto(request, group, 'kein-uuid');
        expect(badHandle.status()).toBe(400);
        expect((await badHandle.json()).message).toBe('Die Kennung des Fotos ist ungültig.');

        const noImage = await putPhoto(request, group, randomUUID(), {
            data: Buffer.from('das ist kein Bild'),
            type: 'image/jpeg',
        });
        expect(noImage.status()).toBe(400);
        expect((await noImage.json()).message).toContain('Das Bild konnte nicht gelesen werden');

        const empty = await putPhoto(request, group, randomUUID(), { data: Buffer.alloc(0) });
        expect(empty.status()).toBe(400);

        const unknown = await request.put(`/api/groups/gibt-es-nicht/scan/${randomUUID()}`, {
            data: photoA,
            headers: { 'Content-Type': 'image/png', ...as(1) },
        });
        expect(unknown.status()).toBe(404);
        expect(await receiptsOf(request, group)).toHaveLength(0);
    });
});

test.describe('GET …/snapshot: everything about a group', () => {
    async function filled(request: APIRequestContext): Promise<TestGroup> {
        const group = await createGroup(request);
        const Samu = group.ids.Samu as number;
        const Karl = group.ids.Karl as number;
        const Rosi = group.ids.Rosi as number;
        const base = `/api/groups/${group.token}`;
        const receipt = (merchant: string, memberIds: number[]) => ({
            paidBy: Samu,
            date: '2026-11-10',
            merchant,
            source: 'manual',
            detectedTotalCents: null,
            items: [
                { label: 'Einkauf', amountCents: 1000, kind: 'item', memberIds },
                { label: 'Offen', amountCents: 199, kind: 'item', memberIds: [] },
            ],
        });
        for (const [merchant, members] of [
            ['REWE', [Samu, Karl, Rosi]],
            ['Bäcker', [Karl]],
        ] as const) {
            const saved = await request.post(`${base}/receipts`, {
                data: receipt(merchant, [...members]),
                headers: as(Samu),
            });
            expect(saved.status()).toBe(201);
        }
        const [first] = await receiptsOf(request, group);
        await request.delete(`${base}/receipts/${first.id}`, { headers: as(Karl) });
        const payment = await request.post(`${base}/payments`, {
            data: { from: Karl, to: Samu, amountCents: 250, date: '2026-11-12' },
            headers: as(Karl),
        });
        expect(payment.status()).toBe(201);
        return group;
    }

    test('answers what the single endpoints answer', async ({ request }) => {
        const group = await filled(request);
        const base = `/api/groups/${group.token}`;
        const get = async (address: string) => (await request.get(address)).json();

        const response = await request.get(`${base}/snapshot`);
        expect(response.status()).toBe(200);
        expect(response.headers()['content-type']).toContain('application/json');
        const snapshot = await response.json();

        expect(snapshot.group).toEqual(await get(base));
        expect(snapshot.history).toEqual(await get(`${base}/changes`));
        expect({ transfers: snapshot.transfers }).toEqual(await get(`${base}/settlement`));
        const list = await receiptsOf(request, group);
        expect(list).toHaveLength(2);
        expect(snapshot.receipts.map((receipt: { id: number }) => receipt.id)).toEqual(
            list.map((receipt: { id: number }) => receipt.id),
        );
        for (const receipt of snapshot.receipts) {
            expect(receipt).toEqual(await get(`${base}/receipts/${receipt.id}`));
        }
        // The list is the same receipts without their positions.
        for (const [index, summary] of list.entries()) {
            expect(snapshot.receipts[index]).toMatchObject(summary);
        }
    });

    test('says "unchanged" to a device that already has the current state', async ({ request }) => {
        const group = await filled(request);
        const address = `/api/groups/${group.token}/snapshot`;
        const first = await request.get(address);
        const tag = first.headers().etag as string;
        expect(tag).toMatch(/^"[\w-]+"$/);
        // Must be asked for every time; nothing in between may answer for the server.
        expect(first.headers()['cache-control']).toBe('no-cache');

        const unchanged = await request.get(address, { headers: { 'If-None-Match': tag } });
        expect(unchanged.status()).toBe(304);
        expect(await unchanged.text()).toBe('');
        expect(unchanged.headers().etag).toBe(tag);

        await request.patch(`/api/groups/${group.token}`, { data: { name: 'Neuer Name' } });
        const changed = await request.get(address, { headers: { 'If-None-Match': tag } });
        expect(changed.status()).toBe(200);
        expect(changed.headers().etag).not.toBe(tag);
        expect((await changed.json()).group.group.name).toBe('Neuer Name');
    });

    test('hangs on the link code like everything else', async ({ request }) => {
        const response = await request.get('/api/groups/gibt-es-nicht/snapshot');
        expect(response.status()).toBe(404);
        expect((await response.json()).error).toBe('not_found');
    });
});
