import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';
import sharp from 'sharp';

import { as } from './helpers/api';
import { checkedOperations, expectContract, operations } from './helpers/contract';

// Every JSON answer of the server is checked against docs/api/v1.yaml: one walk
// through all endpoints, with the answers for success and for refusal.

const photoA = fs.readFileSync(path.resolve('../tests/fixtures/receipts/kaufland-a.png'));

test('the answers of the server fit the contract', async ({ request }) => {
    const api = '/api/v1';

    // Groups
    const refused = await request.post(`${api}/groups`, { data: { name: '' } });
    await expectContract('POST /groups', refused, 400);
    const created = (await expectContract(
        'POST /groups',
        await request.post(`${api}/groups`, {
            data: { name: 'Flat', ownName: 'Samu', members: ['Karl', 'Rosi'] },
        }),
        201,
    )) as { token: string; memberId: number };
    const group = `${api}/groups/${created.token}`;
    const me = as(created.memberId);

    const state = (await expectContract('GET /groups/{token}', await request.get(group), 200)) as {
        members: { id: number; name: string }[];
    };
    await expectContract(
        'GET /groups/{token}',
        await request.get(`${api}/groups/does-not-exist`),
        404,
    );
    const [samu, karl, rosi] = state.members.map((member) => member.id) as [number, number, number];

    await expectContract(
        'PATCH /groups/{token}',
        await request.patch(group, { data: { name: 'Villa' }, headers: me }),
        200,
    );
    await expectContract('PATCH /groups/{token}', await request.patch(group, { data: {} }), 400);

    // Group picture
    await expectContract('GET /groups/{token}/image', await request.get(`${group}/image`), 404);
    const picture = await sharp({
        create: { width: 80, height: 60, channels: 3, background: '#2e7d32' },
    })
        .jpeg()
        .toBuffer();
    await expectContract(
        'PUT /groups/{token}/image',
        await request.put(`${group}/image`, {
            data: picture,
            headers: { ...me, 'Content-Type': 'image/jpeg' },
        }),
        200,
    );
    await expectContract(
        'PUT /groups/{token}/image',
        await request.put(`${group}/image`, {
            data: Buffer.from('not a picture'),
            headers: { 'Content-Type': 'image/jpeg' },
        }),
        400,
    );
    const served = await request.get(`${group}/image`);
    await expectContract('GET /groups/{token}/image', served, 200);
    expect(served.headers()['content-type']).toBe('image/jpeg');
    await expectContract(
        'DELETE /groups/{token}/image',
        await request.delete(`${group}/image`, { headers: me }),
        200,
    );

    // Members
    const added = (await expectContract(
        'POST /groups/{token}/members',
        await request.post(`${group}/members`, { data: { name: 'Toni' }, headers: me }),
        201,
    )) as { member: { id: number } };
    await expectContract(
        'POST /groups/{token}/members',
        await request.post(`${group}/members`, { data: { name: 'Toni' }, headers: me }),
        400,
    );
    await expectContract(
        'PATCH /groups/{token}/members/{id}',
        await request.patch(`${group}/members/${karl}`, { data: { name: 'Karla' }, headers: me }),
        200,
    );
    // A member without entries is deleted for good: the answer is null.
    const removed = (await expectContract(
        'PATCH /groups/{token}/members/{id}',
        await request.patch(`${group}/members/${added.member.id}`, {
            data: { active: false },
            headers: me,
        }),
        200,
    )) as { member: unknown };
    expect(removed.member).toBeNull();
    await expectContract(
        'PATCH /groups/{token}/members/{id}',
        await request.patch(`${group}/members/999999`, { data: { name: 'X' } }),
        404,
    );
    await expectContract(
        'PATCH /groups/{token}/members/{id}',
        await request.patch(`${group}/members/${karl}`, { data: { color: 'gruen' } }),
        400,
    );

    // Receipts
    const receipt = {
        paidBy: samu,
        date: '2026-11-07',
        merchant: 'Kaufland',
        source: 'manual',
        detectedTotalCents: null,
        items: [
            { label: 'Bread', amountCents: 199, kind: 'item', memberIds: [samu, karl, rosi] },
            { label: 'Deposit', amountCents: 25, kind: 'deposit', memberIds: [] },
        ],
    };
    const saved = (await expectContract(
        'POST /groups/{token}/receipts',
        await request.post(`${group}/receipts`, { data: receipt, headers: me }),
        201,
    )) as { id: number };
    await expectContract(
        'POST /groups/{token}/receipts',
        await request.post(`${group}/receipts`, { data: { ...receipt, items: [] } }),
        400,
    );
    await expectContract(
        'POST /groups/{token}/receipts',
        await request.post(`${api}/groups/does-not-exist/receipts`, { data: receipt }),
        404,
    );
    await expectContract(
        'GET /groups/{token}/receipts',
        await request.get(`${group}/receipts`),
        200,
    );
    const detail = (await expectContract(
        'GET /groups/{token}/receipts/{id}',
        await request.get(`${group}/receipts/${saved.id}`),
        200,
    )) as { items: { id: number }[] };
    await expectContract(
        'GET /groups/{token}/receipts/{id}',
        await request.get(`${group}/receipts/999999`),
        404,
    );
    const changed = {
        ...receipt,
        merchant: 'Kaufland Mitte',
        items: receipt.items.map((item, index) => ({ ...item, id: detail.items[index]?.id })),
    };
    await expectContract(
        'PUT /groups/{token}/receipts/{id}',
        await request.put(`${group}/receipts/${saved.id}`, { data: changed, headers: me }),
        200,
    );
    await expectContract(
        'PUT /groups/{token}/receipts/{id}',
        await request.put(`${group}/receipts/${saved.id}`, { data: { ...changed, date: 'x' } }),
        400,
    );
    await expectContract(
        'GET /groups/{token}/receipts/{id}/image',
        await request.get(`${group}/receipts/${saved.id}/image`),
        404,
    );
    await expectContract(
        'DELETE /groups/{token}/receipts/{id}',
        await request.delete(`${group}/receipts/${saved.id}`, { headers: me }),
        200,
    );
    await expectContract(
        'PUT /groups/{token}/receipts/{id}',
        await request.put(`${group}/receipts/${saved.id}`, { data: changed, headers: me }),
        409,
    );
    await expectContract(
        'POST /groups/{token}/receipts/{id}/restore',
        await request.post(`${group}/receipts/${saved.id}/restore`, { headers: me }),
        200,
    );
    await expectContract(
        'DELETE /groups/{token}/receipts/{id}',
        await request.delete(`${group}/receipts/999999`),
        404,
    );

    // Scan: the recognition runs for real on test receipt A.
    const scan = (await expectContract(
        'POST /groups/{token}/scan',
        await request.post(`${group}/scan`, {
            data: photoA,
            headers: { ...me, 'Content-Type': 'image/png' },
        }),
        200,
    )) as { imageId: string };
    await expectContract(
        'POST /groups/{token}/scan',
        await request.post(`${group}/scan`, {
            data: Buffer.from('not a picture'),
            headers: { 'Content-Type': 'image/jpeg' },
        }),
        400,
    );
    await expectContract(
        'POST /groups/{token}/scan',
        await request.post(`${api}/groups/does-not-exist/scan`, {
            data: photoA,
            headers: { 'Content-Type': 'image/png' },
        }),
        404,
    );
    const draftImage = await request.get(`${group}/scan/${scan.imageId}`);
    await expectContract('GET /groups/{token}/scan/{imageId}', draftImage, 200);
    expect(draftImage.headers()['content-type']).toBe('image/jpeg');
    await expectContract(
        'GET /groups/{token}/scan/{imageId}',
        await request.get(`${group}/scan/no-picture`),
        404,
    );

    // Settlement and payments
    await expectContract(
        'GET /groups/{token}/settlement',
        await request.get(`${group}/settlement`),
        200,
    );
    const payment = { from: karl, to: samu, amountCents: 66, date: '2026-11-08' };
    const paid = (await expectContract(
        'POST /groups/{token}/payments',
        await request.post(`${group}/payments`, { data: payment, headers: me }),
        201,
    )) as { id: number };
    await expectContract(
        'POST /groups/{token}/payments',
        await request.post(`${group}/payments`, { data: { ...payment, to: karl } }),
        400,
    );
    await expectContract('GET /groups/{token}/changes', await request.get(`${group}/changes`), 200);
    await expectContract(
        'DELETE /groups/{token}/payments/{id}',
        await request.delete(`${group}/payments/${paid.id}`, { headers: me }),
        200,
    );
    await expectContract(
        'DELETE /groups/{token}/payments/{id}',
        await request.delete(`${group}/payments/999999`),
        404,
    );
    // The log now holds every kind of entry.
    await expectContract('GET /groups/{token}/changes', await request.get(`${group}/changes`), 200);

    // Nothing the contract names was left out.
    const open = operations().filter((operation) => !checkedOperations().has(operation));
    expect(open).toEqual([]);
});

test('errors outside the contract keep its shape', async ({ request }) => {
    const unknown = await request.get('/api/v1/does-not-exist');
    expect(unknown.status()).toBe(404);
    expect(Object.keys(await unknown.json()).sort()).toEqual(['error', 'message']);

    const wrongMethod = await request.delete('/api/v1/groups');
    expect(wrongMethod.status()).toBeGreaterThanOrEqual(400);
    expect(Object.keys(await wrongMethod.json()).sort()).toEqual(['error', 'message']);

    const noJson = await request.post('/api/v1/groups', {
        data: Buffer.from('{"name":'),
        headers: { 'Content-Type': 'application/json' },
    });
    expect(noJson.status()).toBe(400);
    expect(await noJson.json()).toEqual({
        error: 'invalid',
        message: 'The request does not contain valid JSON.',
    });
});
