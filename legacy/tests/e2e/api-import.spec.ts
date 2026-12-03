import { expect, test } from '@playwright/test';
import { SPLIIT_BALANCES, spliitExport } from './helpers/spliit';

const KARL = SPLIIT_BALANCES.participants.Karl as string;

test.describe('import API', () => {
    test('previews an export of Spliit without creating anything', async ({ request }) => {
        const response = await request.post('/api/import/spliit/preview', {
            data: { export: spliitExport() },
        });
        expect(response.status()).toBe(200);
        expect(await response.json()).toEqual({
            groupName: 'WG Sonnenallee',
            members: [
                {
                    id: SPLIIT_BALANCES.participants.Samu,
                    name: 'Samu',
                    color: '#1d4ed8',
                    balanceCents: -47398,
                },
                { id: KARL, name: 'Karl', color: '#b45309', balanceCents: 98282 },
                {
                    id: SPLIIT_BALANCES.participants.Rosi,
                    name: 'Rosi',
                    color: '#047857',
                    balanceCents: -38290,
                },
                {
                    id: SPLIIT_BALANCES.participants.Toni,
                    name: 'Toni',
                    color: '#ec4899',
                    balanceCents: -12594,
                },
            ],
            receiptCount: 8,
            paymentCount: 2,
            firstDate: '2026-10-01',
            lastDate: '2026-11-08',
            notes: [
                '3 ungleich geteilte Ausgaben werden zu Belegen mit mehreren Positionen: eine Position je Größe des Anteils, die sich alle mit diesem Anteil gleich teilen.',
                'Rundungscent verteilt Splitti nach eigenen Regeln. Die Salden können deshalb um einzelne Cent von Spliit abweichen.',
            ],
        });
    });

    test('creates a group from an export of Spliit', async ({ request }) => {
        const response = await request.post('/api/import/spliit', {
            data: { export: spliitExport(), me: KARL },
        });
        expect(response.status()).toBe(201);
        const { token, memberId } = await response.json();
        expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);

        const group = await (await request.get(`/api/groups/${token}`)).json();
        expect(group.group.name).toBe('WG Sonnenallee');
        const names: string[] = group.members.map((member: { name: string }) => member.name);
        expect(names).toEqual(['Samu', 'Karl', 'Rosi', 'Toni']);
        expect(group.members[1].id).toBe(memberId);

        // Within single cents of what Spliit shows for the same group.
        const balances: number[] = group.balances.map(
            (balance: { cents: number }) => balance.cents,
        );
        expect(balances).toEqual([-47398, 98282, -38290, -12594]);
        names.forEach((name, index) => {
            const inSpliit = SPLIIT_BALANCES.balanceCents[name] as number;
            expect(Math.abs((balances[index] as number) - inSpliit)).toBeLessThanOrEqual(2);
        });

        const { receipts } = await (await request.get(`/api/groups/${token}/receipts`)).json();
        expect(
            receipts.map((receipt: { merchant: string; totalCents: number; source: string }) => [
                receipt.merchant,
                receipt.totalCents,
                receipt.source,
            ]),
        ).toEqual([
            ['Getränkemarkt', 3199, 'manual'],
            ['Pfand zurück', -825, 'manual'],
            ['Restaurant Geburtstag', 9650, 'manual'],
            ['Strom Nachzahlung', 18733, 'manual'],
            ['Ferienhaus Ostsee', 64000, 'manual'],
            ['Pizza', 2500, 'manual'],
            ['Kaufland', 4217, 'manual'],
            ['Miete Oktober', 120000, 'manual'],
        ]);

        const history = await (await request.get(`/api/groups/${token}/changes`)).json();
        expect(
            history.payments.map((payment: { from: number; to: number; amountCents: number }) => [
                payment.from,
                payment.to,
                payment.amountCents,
            ]),
        ).toEqual([
            [group.members[2].id, memberId, 10000],
            [group.members[3].id, memberId, 15000],
        ]);
        expect(history.changes[0]).toMatchObject({
            memberId,
            entity: 'group',
            action: 'imported',
            summary: 'hat die Gruppe aus Spliit importiert: 8 Belege, 2 Zahlungen',
        });

        // The settlement works on the imported balances.
        const { transfers } = await (await request.get(`/api/groups/${token}/settlement`)).json();
        expect(transfers).toHaveLength(3);
        expect(
            transfers.reduce((sum: number, t: { amountCents: number }) => sum + t.amountCents, 0),
        ).toBe(98282);
    });

    test('rejects what is not an export, in German', async ({ request }) => {
        const notAnExport =
            'Das ist keine Exportdatei von Spliit. Gebraucht wird die Datei, die Spliit in der Gruppe unter „Als JSON exportieren“ anbietet.';
        for (const path of ['/api/import/spliit/preview', '/api/import/spliit']) {
            const empty = await request.post(path, { data: { me: KARL } });
            expect(empty.status(), path).toBe(400);
            expect((await empty.json()).message).toBe(notAnExport);

            const other = await request.post(path, {
                data: { export: { name: 'WG', participants: [] }, me: KARL },
            });
            expect(other.status(), path).toBe(400);
            expect((await other.json()).message).toBe(`${notAnExport} (Stelle: expenses)`);

            // The CSV export of Spliit, sent as it is.
            const noJson = await request.post(path, {
                headers: { 'Content-Type': 'application/json' },
                data: Buffer.from('"Date","Description","Category"'),
            });
            expect(noJson.status(), path).toBe(400);
            expect((await noJson.json()).message).toBe('Die Anfrage enthält kein gültiges JSON.');

            // JSON, but not an object with a file in it.
            const noObject = await request.post(path, { data: ['export'] });
            expect(noObject.status(), path).toBe(400);
            expect((await noObject.json()).message).toBe('Die Anfrage enthält keine Exportdatei.');
        }
    });

    test('needs to know who the importing device is', async ({ request }) => {
        const missing = await request.post('/api/import/spliit', {
            data: { export: spliitExport() },
        });
        expect(missing.status()).toBe(400);
        expect((await missing.json()).message).toBe('Wähle aus, wer du in der Gruppe bist.');

        const stranger = await request.post('/api/import/spliit', {
            data: { export: spliitExport(), me: 'nicht-dabei' },
        });
        expect(stranger.status()).toBe(400);
        expect((await stranger.json()).message).toBe('Wähle aus, wer du in der Gruppe bist.');
    });

    test('refuses an export that names people the group does not have', async ({ request }) => {
        const broken = spliitExport();
        broken.expenses[0].paidById = 'gibt-es-nicht';
        const response = await request.post('/api/import/spliit', {
            data: { export: broken, me: KARL },
        });
        expect(response.status()).toBe(400);
        expect((await response.json()).message).toBe(
            'Die Exportdatei ist unvollständig: Die Ausgabe „Miete Oktober“ nennt jemanden, der nicht zu den Teilnehmenden gehört.',
        );
    });

    test('importing twice makes two groups with their own link codes', async ({ request }) => {
        const first = await (
            await request.post('/api/import/spliit', { data: { export: spliitExport(), me: KARL } })
        ).json();
        const second = await (
            await request.post('/api/import/spliit', { data: { export: spliitExport(), me: KARL } })
        ).json();
        expect(second.token).not.toBe(first.token);

        // A receipt of one group does not exist in the other.
        const { receipts } = await (
            await request.get(`/api/groups/${first.token}/receipts`)
        ).json();
        const foreign = await request.get(`/api/groups/${second.token}/receipts/${receipts[0].id}`);
        expect(foreign.status()).toBe(404);
    });
});
