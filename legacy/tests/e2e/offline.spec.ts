// Working without the server. The server lives in the home network; on the
// way, the app shows the groups as the device remembers them, and photos of
// receipts wait on the device until the server is in reach again.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
    type APIRequestContext,
    type BrowserContext,
    expect,
    type Page,
    test,
} from '@playwright/test';
import { as, createGroup, type TestGroup } from './helpers/api';
import {
    assign,
    balanceRow,
    deviceKeys,
    expectNoSidewaysScroll,
    expectTouchTargets,
    groupKept,
    openGroupAs,
    pickFromGallery,
    positions,
    SCAN_TIMEOUT,
    serviceWorkerInCharge,
    shellKept,
} from './helpers/ui';

const PHOTO_A = path.resolve('tests/fixtures/receipts/kaufland-a.png');

/** Opens the group on the device and waits until everything is there that it needs without the server. */
async function readyForOffline(page: Page, token: string, name: string): Promise<void> {
    await openGroupAs(page, token, name);
    await serviceWorkerInCharge(page);
    await shellKept(page);
    await groupKept(page, token);
}

async function goOffline(context: BrowserContext, page: Page): Promise<void> {
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('offline-bar')).toBeVisible();
}

async function receiptsOf(request: APIRequestContext, token: string) {
    return (await (await request.get(`/api/groups/${token}/receipts`)).json()).receipts;
}

/** A group with two receipts and a payment, entered through the API. */
async function groupWithEntries(request: APIRequestContext): Promise<TestGroup> {
    const group = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi']);
    const { Samu, Karl, Rosi } = group.ids as Record<string, number>;
    const base = `/api/groups/${group.token}`;
    for (const [merchant, date, amountCents, memberIds] of [
        ['REWE', '2026-11-10', 3000, [Samu, Karl, Rosi]],
        ['Bäcker', '2026-11-11', 600, [Samu, Karl]],
    ] as const) {
        const saved = await request.post(`${base}/receipts`, {
            data: {
                paidBy: Samu,
                date,
                merchant,
                source: 'manual',
                detectedTotalCents: null,
                items: [{ label: 'Einkauf', amountCents, kind: 'item', memberIds }],
            },
            headers: as(Samu as number),
        });
        expect(saved.status()).toBe(201);
    }
    const payment = await request.post(`${base}/payments`, {
        data: { from: Karl, to: Samu, amountCents: 500, date: '2026-11-12' },
        headers: as(Karl as number),
    });
    expect(payment.status()).toBe(201);
    return group;
}

test.describe('ohne Verbindung lesen', () => {
    test('Gruppen, Salden, Belege, Verlauf und Vorschläge sind da, auch was nie geöffnet war', async ({
        page,
        context,
        request,
    }) => {
        const group = await groupWithEntries(request);
        // Only the overview is opened while the server is there.
        await readyForOffline(page, group.token, 'Samu');
        await goOffline(context, page);

        // Overview: balances and the latest receipts.
        // Samu paid 30,00 for three and 6,00 for two; Karl paid him 5,00.
        await expect(balanceRow(page, 'Du')).toContainText('bekommst 18,00 €');
        await expect(balanceRow(page, 'Karl')).toContainText('schuldet 8,00 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('schuldet 10,00 €');
        const latest = page.getByRole('region', { name: 'Letzte Belege' });
        await expect(latest.getByRole('button', { name: /Bäcker/ })).toContainText('6,00 €');
        await expect(latest.getByRole('button', { name: /REWE/ })).toContainText('30,00 €');

        // A receipt that was never opened on this device.
        await latest.getByRole('button', { name: /REWE/ }).click();
        await expect(page.getByRole('heading', { name: 'REWE' })).toBeVisible();
        await expect(page.getByTestId('receipt-total')).toHaveText('30,00 €');
        await expect(page.getByRole('list', { name: 'Positionen' })).toContainText('Einkauf');
        const shares = page.getByRole('region', { name: 'Anteile' });
        await expect(shares).toContainText('Du');
        await expect(shares).toContainText('10,00 €');
        await expect(page.getByRole('region', { name: 'Verlauf' })).toContainText(
            'Du hast den Beleg angelegt',
        );
        await page.getByRole('button', { name: 'Zurück' }).click();

        // All receipts, the payments and the change log.
        await page.getByRole('button', { name: 'Alle Belege und Änderungsverlauf' }).click();
        const all = page.getByRole('region', { name: 'Alle Belege' });
        await expect(all.getByRole('link')).toHaveCount(2);
        await expect(page.getByRole('region', { name: 'Zahlungen' })).toContainText('Karl an dich');
        await expect(page.getByRole('region', { name: 'Änderungsverlauf' })).toContainText(
            'Karl hat eine Zahlung eingetragen',
        );
        await page.getByRole('button', { name: 'Zurück' }).click();

        // Who owes whom.
        await page.getByRole('button', { name: 'Begleichen' }).click();
        await expect(page.getByRole('article')).toHaveCount(2);
        // Changing anything needs the server, and the app says so.
        await page.getByRole('button', { name: 'Als bezahlt eintragen' }).first().click();
        await expect(page.getByRole('alert')).toContainText('Keine Verbindung zum Server');
        await page.getByRole('button', { name: 'Zurück' }).click();

        // The start screen, loaded without the server.
        await page.goto('/');
        await expect(page.getByRole('button', { name: /WG/ })).toContainText(
            '3 Mitglieder · du bekommst 18,00 €',
        );
        await expect(page.getByTestId('offline-bar')).toBeVisible();

        // Nothing was changed on the server by the attempt above.
        const history = await (await request.get(`/api/groups/${group.token}/changes`)).json();
        expect(history.payments).toHaveLength(1);
    });

    test('was sich inzwischen auf dem Server geändert hat, erscheint von selbst, sobald er wieder da ist', async ({
        page,
        context,
        request,
    }) => {
        const group = await groupWithEntries(request);
        await readyForOffline(page, group.token, 'Samu');
        await goOffline(context, page);
        await expect(balanceRow(page, 'Du')).toContainText('bekommst 18,00 €');

        // Karl enters something at home while this device is away.
        const saved = await request.post(`/api/groups/${group.token}/receipts`, {
            data: {
                paidBy: group.ids.Karl,
                date: '2026-11-13',
                merchant: 'Getränkemarkt',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    {
                        label: 'Kasten',
                        amountCents: 2000,
                        kind: 'item',
                        memberIds: [group.ids.Samu, group.ids.Karl],
                    },
                ],
            },
            headers: as(group.ids.Karl as number),
        });
        expect(saved.status()).toBe(201);
        // Without the server the device cannot know.
        await expect(page.getByRole('region', { name: 'Letzte Belege' })).not.toContainText(
            'Getränkemarkt',
        );

        // Back home: no tap, no reload.
        await context.setOffline(false);
        await expect(page.getByTestId('offline-bar')).toHaveCount(0);
        await expect(page.getByRole('region', { name: 'Letzte Belege' })).toContainText(
            'Getränkemarkt',
        );
        // Half of Karl's 20,00 is Samu's.
        await expect(balanceRow(page, 'Du')).toContainText('bekommst 8,00 €');
    });

    test('die Fotos der Belege: die kleinen immer, die großen, wenn sie einmal angesehen wurden', async ({
        page,
        context,
        request,
    }) => {
        test.setTimeout(SCAN_TIMEOUT * 2);
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        const scanned = await request.put(
            `/api/groups/${group.token}/scan/${randomUUID()}?date=2026-11-14`,
            {
                data: fs.readFileSync(PHOTO_A),
                headers: { 'Content-Type': 'image/png', ...as(group.memberId) },
                timeout: SCAN_TIMEOUT,
            },
        );
        expect(scanned.status()).toBe(201);
        const { receiptId } = await scanned.json();
        const thumb = `/api/groups/${group.token}/receipts/${receiptId}/image?size=small`;

        await readyForOffline(page, group.token, 'Samu');
        // The small picture is fetched for keeping along with the data of the group.
        await expect
            .poll(() => page.evaluate(async (address) => !!(await caches.match(address)), thumb))
            .toBe(true);

        await goOffline(context, page);
        const row = page
            .getByRole('region', { name: 'Letzte Belege' })
            .getByRole('button', { name: /Kaufland/ });
        await expect
            .poll(() =>
                row
                    .locator('img')
                    .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
            )
            .toBe(160);

        // The full photo was never looked at: the app says so instead of showing a broken picture.
        await row.click();
        await expect(page.getByRole('region', { name: 'Anteile' })).toBeVisible();
        await expect(
            page.getByRole('img', { name: /ohne Verbindung zum Server nicht verfügbar/ }),
        ).toBeVisible();
        await expect(page.getByRole('button', { name: 'Zettelbild ansehen' })).toHaveCount(0);

        // With the server back the photo is there; looking at it once keeps it.
        await context.setOffline(false);
        await expect(page.getByTestId('offline-bar')).toHaveCount(0);
        await page.getByRole('button', { name: 'Zettelbild ansehen' }).click();
        const full = page.getByRole('img', { name: 'Foto des Kassenzettels' });
        await expect
            .poll(() => full.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
            .toBeGreaterThan(160);
        await page.getByRole('dialog').getByRole('button', { name: 'Schließen' }).click();

        await goOffline(context, page);
        await page.getByRole('button', { name: 'Zettelbild ansehen' }).click();
        await expect
            .poll(() =>
                page
                    .getByRole('img', { name: 'Foto des Kassenzettels' })
                    .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
            )
            .toBeGreaterThan(160);
    });

    test('eine Gruppe vom Gerät entfernen löscht auch, was das Gerät von ihr gemerkt hat', async ({
        page,
        request,
    }) => {
        const group = await groupWithEntries(request);
        const other = await createGroup(request, 'Andere', ['Samu', 'Uli']);
        await readyForOffline(page, other.token, 'Samu');
        await readyForOffline(page, group.token, 'Samu');
        const about = (token: string) => async () =>
            (await deviceKeys(page, 'answers')).filter((key) => key.includes(token)).length;
        expect(await about(group.token)()).toBeGreaterThan(4);

        await page.getByRole('button', { name: 'Gruppeneinstellungen' }).click();
        await page.getByRole('button', { name: 'Gruppe von diesem Gerät entfernen' }).click();
        await page.getByRole('button', { name: 'Von diesem Gerät entfernen', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Splitti' })).toBeVisible();

        await expect.poll(about(group.token)).toBe(0);
        // The other group stays.
        expect(await about(other.token)()).toBeGreaterThan(0);
    });
});

test.describe('ohne Verbindung scannen', () => {
    test.setTimeout(SCAN_TIMEOUT * 2);

    test('das Foto wird vorgemerkt, später von selbst hochgeladen und wartet dann aufs Aufteilen', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await readyForOffline(page, group.token, 'Samu');
        await goOffline(context, page);

        // On the way: take the photo. Nothing is uploaded, nothing is lost.
        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        await expect(page.getByText('Ohne Verbindung wird das Foto vorgemerkt')).toBeVisible();
        await pickFromGallery(page, PHOTO_A);
        const note = page.getByTestId('put-aside');
        await expect(note).toContainText('Foto vorgemerkt.');
        await expect(note).toContainText('1 Foto wartet auf den Server.');
        // The scan screen stays, ready for the next receipt.
        await expect(page.getByRole('heading', { name: 'Zettel scannen' })).toBeVisible();
        expect(await receiptsOf(request, group.token)).toHaveLength(0);

        // What still has to be uploaded is listed in the group …
        await page.getByRole('button', { name: 'Zurück' }).click();
        const pending = page.getByRole('region', { name: 'Vorgemerkte Fotos' });
        await expect(pending).toContainText(/Foto vom \d{2}\.\d{2}\., \d{2}:\d{2}/);
        await expect(pending).toContainText('wartet auf die Verbindung zum Server');
        await expect(pending.locator('img')).toHaveCount(1);
        // … and on the start screen.
        await page.getByRole('button', { name: 'Zur Startseite' }).click();
        await expect(page.getByRole('button', { name: /WG/ })).toContainText(
            '1 Foto wartet auf den Server',
        );

        // The photo survives closing the app.
        await page.reload();
        await expect(page.getByRole('button', { name: /WG/ })).toContainText(
            '1 Foto wartet auf den Server',
        );
        await page.getByRole('button', { name: /WG/ }).click();
        await expect(page.getByRole('region', { name: 'Vorgemerkte Fotos' })).toBeVisible();
        expect(await deviceKeys(page, 'outbox')).toHaveLength(1);

        // Back in the home network: the photo goes by itself.
        await context.setOffline(false);
        const open = page.getByRole('region', { name: 'Noch aufzuteilen' });
        await expect(open.getByRole('button', { name: /Kaufland/ })).toContainText(
            '6 Positionen, noch nichts zugeordnet',
            { timeout: SCAN_TIMEOUT },
        );
        await expect(open.getByRole('button', { name: /Kaufland/ })).toContainText('11,63 €');
        await expect(page.getByRole('region', { name: 'Vorgemerkte Fotos' })).toHaveCount(0);
        await expect(page.getByTestId('offline-bar')).toHaveCount(0);
        expect(await deviceKeys(page, 'outbox')).toEqual([]);
        // Open positions move no balance.
        await expect(balanceRow(page, 'Du')).toContainText('ausgeglichen');
        await expect(balanceRow(page, 'Karl')).toContainText('ausgeglichen');

        // The app tells that the receipt is ready and leads to splitting it.
        const notice = page.getByTestId('scan-notice');
        await expect(notice).toContainText('Zettel erkannt: Kaufland · 11,63 € · 6 Positionen');
        await notice.getByRole('button', { name: 'Aufteilen' }).click();
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await expect(positions(page)).toHaveCount(6);
        await expect(page.getByTestId('total-check')).toContainText('stimmt');
        await expect(page.getByRole('button', { name: 'Zettelbild ansehen' })).toBeVisible();
        for (let index = 0; index < 6; index++) await assign(positions(page).nth(index), 'alle');
        await page.getByRole('button', { name: 'Speichern' }).click();

        // Saved: the receipt is no longer open, and now it counts.
        await expect(page.getByRole('region', { name: 'Anteile' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Verlauf' })).toContainText(
            'Du hast den Beleg aus einem vorgemerkten Foto angelegt',
        );
        await page.getByRole('button', { name: 'Zurück' }).click();
        await expect(page.getByRole('region', { name: 'Noch aufzuteilen' })).toHaveCount(0);
        await expect(balanceRow(page, 'Karl')).toContainText(/schuldet 5,8[12] €/);

        const receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({
            merchant: 'Kaufland',
            source: 'scan',
            paidBy: group.ids.Samu,
            hasImage: true,
            itemCount: 6,
            openCount: 0,
        });
    });

    test('mehrere Fotos warten in der Reihenfolge der Aufnahme, und eines lässt sich verwerfen', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await readyForOffline(page, group.token, 'Samu');
        await goOffline(context, page);

        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        await pickFromGallery(page, PHOTO_A);
        await expect(page.getByTestId('put-aside')).toContainText('1 Foto wartet auf den Server.');
        await pickFromGallery(page, PHOTO_A);
        await expect(page.getByTestId('put-aside')).toContainText('2 Fotos warten auf den Server.');
        await page.getByRole('button', { name: 'Zurück' }).click();

        const pending = page.getByRole('region', { name: 'Vorgemerkte Fotos' });
        await expect(pending.getByRole('button', { name: /verwerfen$/ })).toHaveCount(2);

        // Discarding asks first: the photo exists nowhere else.
        await pending
            .getByRole('button', { name: /verwerfen$/ })
            .first()
            .click();
        const dialog = page.getByRole('dialog', { name: 'Foto verwerfen?' });
        await expect(dialog).toContainText('noch nicht auf dem Server');
        await dialog.getByRole('button', { name: 'Behalten' }).click();
        await expect(pending.getByRole('button', { name: /verwerfen$/ })).toHaveCount(2);
        await pending
            .getByRole('button', { name: /verwerfen$/ })
            .first()
            .click();
        await dialog.getByRole('button', { name: 'Verwerfen' }).click();
        await expect(pending.getByRole('button', { name: /verwerfen$/ })).toHaveCount(1);
        expect(await deviceKeys(page, 'outbox')).toHaveLength(1);

        // Only the photo that was kept becomes a receipt.
        await context.setOffline(false);
        await expect(
            page.getByRole('region', { name: 'Noch aufzuteilen' }).getByRole('button'),
        ).toHaveCount(1, { timeout: SCAN_TIMEOUT });
        await expect(page.getByRole('region', { name: 'Vorgemerkte Fotos' })).toHaveCount(0);
        expect(await receiptsOf(request, group.token)).toHaveLength(1);
    });

    test('ein Foto, das der Server nicht annimmt, bleibt mit der Begründung stehen', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await readyForOffline(page, group.token, 'Samu');
        await goOffline(context, page);

        // Without the server nobody can tell that this is not a picture.
        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        await pickFromGallery(page, {
            name: 'kein-bild.jpg',
            mimeType: 'image/jpeg',
            buffer: Buffer.from('das ist kein Bild'),
        });
        await expect(page.getByTestId('put-aside')).toContainText('Foto vorgemerkt.');
        await page.getByRole('button', { name: 'Zurück' }).click();

        await context.setOffline(false);
        const pending = page.getByRole('region', { name: 'Vorgemerkte Fotos' });
        await expect(pending).toContainText('Das Bild konnte nicht gelesen werden', {
            timeout: SCAN_TIMEOUT,
        });
        // It is not sent again by itself; the user decides.
        await expect(pending.getByRole('button', { name: /erneut hochladen$/ })).toBeVisible();
        expect(await receiptsOf(request, group.token)).toHaveLength(0);
        expect(await deviceKeys(page, 'outbox')).toHaveLength(1);

        await pending.getByRole('button', { name: /verwerfen$/ }).click();
        await page
            .getByRole('dialog', { name: 'Foto verwerfen?' })
            .getByRole('button', { name: 'Verwerfen' })
            .click();
        await expect(pending).toHaveCount(0);
        expect(await deviceKeys(page, 'outbox')).toEqual([]);
    });

    test('bricht die Verbindung beim Hochladen ab, ist das Foto nicht verloren', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, group.token, 'Samu');
        // The upload of the scan screen breaks off on the way; everything else gets through.
        await context.route('**/api/groups/*/scan', (route) =>
            route.request().method() === 'POST' ? route.abort('connectionreset') : route.continue(),
        );

        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        await pickFromGallery(page, PHOTO_A);
        await expect(page.getByTestId('put-aside')).toContainText('Foto vorgemerkt.');

        // The photo goes the way of the waiting photos and arrives.
        await expect(page.getByTestId('scan-notice')).toContainText(
            'Zettel erkannt: Kaufland · 11,63 € · 6 Positionen',
            { timeout: SCAN_TIMEOUT },
        );
        const receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({ itemCount: 6, openCount: 6 });
        expect(await deviceKeys(page, 'outbox')).toEqual([]);
    });

    test('mit Verbindung bleibt alles beim Alten: hochladen, erkennen, aufteilen', async ({
        page,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, group.token, 'Samu');
        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        await expect(
            page.getByText('Danach läuft die Erkennung einige Sekunden auf dem Server.'),
        ).toBeVisible();
        await pickFromGallery(page, PHOTO_A);
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible({
            timeout: SCAN_TIMEOUT,
        });
        // A draft as before: nothing is saved, nothing waits on the device.
        expect(await receiptsOf(request, group.token)).toHaveLength(0);
        expect(await deviceKeys(page, 'outbox')).toEqual([]);
        await expect(page.getByTestId('put-aside')).toHaveCount(0);
    });
});

test.describe('Belege, die noch aufzuteilen sind', () => {
    test('stehen in der Gruppenübersicht und sind in den Listen markiert', async ({
        page,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        const Samu = group.ids.Samu as number;
        const Karl = group.ids.Karl as number;
        const save = async (merchant: string, date: string, members: number[][]) => {
            const response = await request.post(`/api/groups/${group.token}/receipts`, {
                data: {
                    paidBy: Samu,
                    date,
                    merchant,
                    source: 'manual',
                    detectedTotalCents: null,
                    items: members.map((memberIds, index) => ({
                        label: `Position ${index + 1}`,
                        amountCents: 100,
                        kind: 'item',
                        memberIds,
                    })),
                },
                headers: as(Samu as number),
            });
            expect(response.status()).toBe(201);
        };
        await save('Fertig', '2026-11-10', [[Samu, Karl], [Karl]]);
        await save('Halb', '2026-11-11', [[Samu, Karl], [], []]);
        await save('Ganz offen', '2026-11-12', [[], []]);

        await openGroupAs(page, group.token, 'Samu');
        const open = page.getByRole('region', { name: 'Noch aufzuteilen' });
        await expect(open.getByRole('button')).toHaveCount(2);
        await expect(open.getByRole('button', { name: /Ganz offen/ })).toContainText(
            '12.11. · 2 Positionen, noch nichts zugeordnet',
        );
        await expect(open.getByRole('button', { name: /Halb/ })).toContainText(
            '11.11. · 2 von 3 Positionen offen',
        );
        await expect(open).not.toContainText('Fertig');

        // In the list of the latest receipts the open ones carry a mark.
        const latest = page.getByRole('region', { name: 'Letzte Belege' });
        await expect(latest.getByRole('button', { name: /Halb/ })).toContainText('2 offen');
        await expect(latest.getByRole('button', { name: /Fertig/ })).not.toContainText('offen');

        // A tap leads straight to where the positions are assigned.
        await open.getByRole('button', { name: /Halb/ }).click();
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await assign(positions(page).nth(1), 'alle');
        await assign(positions(page).nth(2), 'Karl');
        await page.getByRole('button', { name: 'Speichern' }).click();
        await expect(page.getByRole('region', { name: 'Anteile' })).toBeVisible();
        await page.getByRole('button', { name: 'Zurück' }).click();
        await expect(open.getByRole('button')).toHaveCount(1);
        await expect(open).not.toContainText('Halb');

        // The complete list marks them too.
        await page.getByRole('button', { name: 'Alle Belege und Änderungsverlauf' }).click();
        const all = page.getByRole('region', { name: 'Alle Belege' });
        await expect(all.getByRole('link', { name: /Ganz offen/ })).toContainText('2 offen');
        await expect(all.getByRole('link', { name: /Halb/ })).not.toContainText('offen');
    });
});

test.describe('Bedienung im Handy-Format', () => {
    test.setTimeout(SCAN_TIMEOUT * 2);

    for (const viewport of [
        { width: 390, height: 844 },
        { width: 360, height: 640 },
    ]) {
        test(`ohne Verbindung und mit wartenden Fotos passt alles auf ${viewport.width} × ${viewport.height}`, async ({
            page,
            context,
            request,
        }) => {
            await page.setViewportSize(viewport);
            const check = async (where: string) => {
                await expectNoSidewaysScroll(page, where);
                await expectTouchTargets(page, where);
            };
            // Long names are what breaks layouts.
            const group = await createGroup(request, 'Wohngemeinschaft Sonnenallee 123', [
                'Maximiliane-Sophie',
                'Christoph-Alexander',
            ]);
            await request.post(`/api/groups/${group.token}/receipts`, {
                data: {
                    paidBy: group.memberId,
                    date: '2026-11-12',
                    merchant: 'Getränkemarkt am Hauptbahnhof mit sehr langem Namen',
                    source: 'manual',
                    detectedTotalCents: null,
                    items: [{ label: 'Kasten', amountCents: 123456, kind: 'item', memberIds: [] }],
                },
                headers: as(group.memberId),
            });
            await readyForOffline(page, group.token, 'Maximiliane-Sophie');
            await expect(page.getByRole('region', { name: 'Noch aufzuteilen' })).toBeVisible();
            await check('Gruppenübersicht mit offenem Beleg');

            await goOffline(context, page);
            await check('Gruppenübersicht ohne Verbindung');
            await page.getByRole('button', { name: 'Zettel scannen' }).click();
            await pickFromGallery(page, PHOTO_A);
            await expect(page.getByTestId('put-aside')).toBeVisible();
            await check('Scan mit vorgemerktem Foto');
            await page.getByRole('button', { name: 'Zurück' }).click();
            await expect(page.getByRole('region', { name: 'Vorgemerkte Fotos' })).toBeVisible();
            await check('Gruppenübersicht mit vorgemerktem Foto');
            await page
                .getByRole('region', { name: 'Vorgemerkte Fotos' })
                .getByRole('button', { name: /verwerfen$/ })
                .click();
            await check('Foto verwerfen');
            await page.getByRole('dialog').getByRole('button', { name: 'Behalten' }).click();
            await page.getByRole('button', { name: 'Zur Startseite' }).click();
            await expect(page.getByRole('button', { name: /Wohngemeinschaft/ })).toContainText(
                '1 Foto wartet auf den Server',
            );
            await check('Start ohne Verbindung');

            await page.getByRole('button', { name: /Wohngemeinschaft/ }).click();
            await context.setOffline(false);
            await expect(page.getByTestId('scan-notice')).toBeVisible({ timeout: SCAN_TIMEOUT });
            await check('Hinweis „Zettel erkannt“');
        });
    }
});
