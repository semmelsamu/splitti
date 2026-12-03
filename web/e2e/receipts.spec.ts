// Milestone 5: upload a test receipt, assign, save, change, delete, restore.

import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { createGroup } from './helpers/api';
import {
    assign,
    balanceRow,
    openGroupAs,
    positions,
    SCAN_TIMEOUT,
    scanFromGallery,
} from './helpers/ui';

const PHOTO_A = path.resolve('../tests/fixtures/receipts/kaufland-a.png');

test.describe('Belege', () => {
    test('Testzettel hochladen, zuordnen, speichern, ändern, löschen, wiederherstellen', async ({
        page,
        request,
    }) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi', 'Toni']);
        await openGroupAs(page, token, 'Samu');

        // --- hochladen -----------------------------------------------------------
        await scanFromGallery(page, PHOTO_A);
        await expect(page.getByText('6 Positionen erkannt')).toBeVisible();
        // A scan is not a manual entry: no switch to "Ein Betrag".
        await expect(page.getByRole('button', { name: 'Ein Betrag' })).toHaveCount(0);
        await expect(page.getByText(/^Kaufland · \d{2}\.\d{2}\.\d{4}$/)).toBeVisible();
        await expect(page.getByText('Summe Positionen 11,63 €')).toBeVisible();
        await expect(page.getByTestId('total-check')).toHaveText('Zettelsumme 11,63 € · stimmt');
        // The device's member is preselected as payer.
        await expect(page.getByRole('button', { name: 'Bezahlt von Du' })).toBeVisible();

        const items = positions(page);
        await expect(items).toHaveCount(6);
        await expect(items.nth(0)).toContainText('2,79 €');
        await expect(items.nth(2)).toContainText('Barilla Girandole · 3 × 1,00');
        await expect(items.nth(2)).toContainText('3,00 €');

        // Opt-in: nothing is assigned yet, and the screen says so. It does not lock saving.
        const save = page.getByRole('button', { name: 'Speichern' });
        await expect(save).toBeEnabled();
        await expect(page.getByText('6 Positionen sind noch niemandem zugeordnet')).toBeVisible();
        await expect(items.nth(0).getByText('noch offen')).toBeVisible();

        // --- zuordnen: the worked example from the plan ---------------------------
        await assign(items.nth(0), 'Du', 'Rosi'); // KLC.Nougat Pockets
        await assign(items.nth(1), 'Du'); // KVeg.No Milk
        await assign(items.nth(2), 'alle'); // Barilla Girandole
        await assign(items.nth(3), 'Du', 'Karl'); // Hauchgenuss vegan
        await assign(items.nth(4), 'Karl'); // Salami vegan
        await expect(page.getByText('1 Position ist noch niemandem zugeordnet')).toBeVisible();
        await assign(items.nth(5), 'Du', 'Karl'); // KLC.Käseaufschnitt
        await expect(page.getByText(/noch niemandem zugeordnet/)).toHaveCount(0);
        await expect(items.nth(2).getByRole('button', { name: 'Toni' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );

        // --- speichern -------------------------------------------------------------
        await save.click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        // Samu paid 11,63 and bears 5,04.
        await expect(balanceRow(page, 'Du')).toContainText('bekommst 6,59 €');
        await expect(balanceRow(page, 'Karl')).toContainText('schuldet 3,70 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('schuldet 2,14 €');
        await expect(balanceRow(page, 'Toni')).toContainText('schuldet 0,75 €');

        const latest = page.getByRole('region', { name: 'Letzte Belege' });
        await expect(latest.getByRole('button', { name: /Kaufland/ })).toContainText('11,63 €');
        await expect(latest.getByRole('button', { name: /Kaufland/ })).toContainText(
            'bezahlt von dir · Scan',
        );

        // --- ansehen ---------------------------------------------------------------
        await latest.getByRole('button', { name: /Kaufland/ }).click();
        await expect(page.getByRole('heading', { name: 'Kaufland' })).toBeVisible();
        await expect(page.getByTestId('receipt-total')).toHaveText('11,63 €');
        const shares = page.getByRole('region', { name: 'Anteile' });
        await expect(shares).toContainText('Du5,04 €');
        await expect(shares).toContainText('Karl3,70 €');
        await expect(shares).toContainText('Rosi2,14 €');
        await expect(shares).toContainText('Toni0,75 €');
        const detailItems = page.getByRole('list', { name: 'Positionen' }).getByRole('listitem');
        await expect(detailItems.nth(0)).toContainText('Du, Rosi');
        await expect(detailItems.nth(2)).toContainText('alle');
        await expect(page.getByRole('region', { name: 'Verlauf' })).toContainText(
            'Du hast den Beleg angelegt',
        );

        // The photo stays with the receipt as proof.
        await page.getByRole('button', { name: 'Zettelbild ansehen' }).click();
        const viewer = page.getByRole('dialog', { name: 'Zettelbild' });
        const photo = viewer.getByRole('img', { name: 'Foto des Kassenzettels' });
        await expect(photo).toBeVisible();
        await expect
            .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
            .toBeGreaterThan(500);
        await viewer.getByRole('button', { name: 'Schließen' }).click();

        // --- ändern ----------------------------------------------------------------
        await page.getByRole('button', { name: 'Bearbeiten' }).click();
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await expect(positions(page)).toHaveCount(6);
        // Salami vegan goes from Karl to Rosi.
        await assign(positions(page).nth(4), 'Karl', 'Rosi');
        // The second position gets a readable name.
        await positions(page)
            .nth(1)
            .getByRole('button', { name: /^Position .* bearbeiten$/ })
            .click();
        const edit = page.getByRole('dialog', { name: 'Position bearbeiten' });
        await edit.getByLabel('Bezeichnung').fill('Hafermilch');
        await edit.getByRole('button', { name: 'Übernehmen' }).click();
        await page.getByRole('button', { name: 'Speichern' }).click();

        await expect(page.getByRole('heading', { name: 'Kaufland' })).toBeVisible();
        const history = page.getByRole('region', { name: 'Verlauf' });
        await expect(history).toContainText('in „Hafermilch“ umbenannt');
        await expect(history).toContainText('Du hast „Salami vegan“ neu zugeordnet');
        await expect(page.getByRole('region', { name: 'Anteile' })).toContainText('Karl2,70 €');
        await expect(page.getByRole('region', { name: 'Anteile' })).toContainText('Rosi3,14 €');
        await expect(page.getByTestId('receipt-total')).toHaveText('11,63 €');

        // --- löschen ---------------------------------------------------------------
        await page.getByRole('button', { name: 'Beleg löschen' }).click();
        await page
            .getByRole('dialog', { name: 'Beleg löschen?' })
            .getByRole('button', { name: 'Löschen' })
            .click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(page.getByText('Noch keine Belege.')).toBeVisible();
        for (const name of ['Du', 'Karl', 'Rosi', 'Toni']) {
            await expect(balanceRow(page, name)).toContainText('ausgeglichen');
        }

        // --- wiederherstellen --------------------------------------------------------
        await page.getByRole('button', { name: 'Alle Belege und Änderungsverlauf' }).click();
        const all = page.getByRole('region', { name: 'Alle Belege' });
        await expect(all).toContainText('gelöscht');
        await all.getByRole('button', { name: 'Kaufland wiederherstellen' }).click();
        await expect(all.getByText('gelöscht')).toHaveCount(0);
        const log = page.getByRole('region', { name: 'Änderungsverlauf' });
        await expect(log.getByRole('listitem').first()).toContainText(
            'Du hast den Beleg wiederhergestellt',
        );
        await expect(log).toContainText('Du hast den Beleg gelöscht');

        await page.getByRole('button', { name: 'Zurück' }).click();
        await expect(balanceRow(page, 'Du')).toContainText('bekommst 6,59 €');
        await expect(balanceRow(page, 'Karl')).toContainText('schuldet 2,70 €');
        await expect(page.getByRole('region', { name: 'Letzte Belege' })).toContainText('Kaufland');
    });

    test('ein gelöschter Beleg lässt sich auch in der Detailansicht wiederherstellen', async ({
        page,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        const created = await request.post(`/api/v1/groups/${group.token}/receipts`, {
            data: {
                paidBy: group.ids.Samu,
                date: '2026-11-10',
                merchant: 'REWE',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    { label: 'Käse', amountCents: 249, kind: 'item', memberIds: [group.ids.Karl] },
                ],
            },
        });
        const { id } = await created.json();
        await request.delete(`/api/v1/groups/${group.token}/receipts/${id}`);

        await openGroupAs(page, group.token, 'Samu');
        await page.goto(`/g/${group.token}/beleg/${id}`);
        await expect(page.getByRole('status')).toContainText('Dieser Beleg ist gelöscht');
        await expect(page.getByRole('button', { name: 'Bearbeiten' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Beleg wiederherstellen' }).click();
        await expect(page.getByRole('button', { name: 'Beleg löschen' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Bearbeiten' })).toBeVisible();
    });
});

test.describe('Belegliste der Gruppenübersicht', () => {
    test('zeigt das Zettelfoto als Vorschau und nie einen leeren Rahmen', async ({
        page,
        request,
    }) => {
        test.setTimeout(SCAN_TIMEOUT);
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        const base = `/api/v1/groups/${group.token}`;
        // A scanned receipt …
        const draft = await (
            await request.post(`${base}/scan`, {
                data: fs.readFileSync(PHOTO_A),
                headers: { 'Content-Type': 'image/png' },
                timeout: SCAN_TIMEOUT,
            })
        ).json();
        const item = {
            label: 'Einkauf',
            amountCents: 1163,
            kind: 'item',
            memberIds: [group.ids.Karl],
        };
        const scanned = await request.post(`${base}/receipts`, {
            data: {
                paidBy: group.ids.Samu,
                date: '2026-11-09',
                merchant: 'Kaufland',
                source: 'scan',
                detectedTotalCents: 1163,
                imageId: draft.imageId,
                items: [item],
            },
        });
        expect(scanned.status()).toBe(201);
        // … and an entry without a photo.
        const manual = await request.post(`${base}/receipts`, {
            data: {
                paidBy: group.ids.Samu,
                date: '2026-11-10',
                merchant: 'Internet',
                source: 'manual',
                detectedTotalCents: null,
                items: [item],
            },
        });
        expect(manual.status()).toBe(201);

        await openGroupAs(page, group.token, 'Samu');
        const latest = page.getByRole('region', { name: 'Letzte Belege' });

        // The photo is there and loaded, in the small version.
        const photo = latest.getByRole('button', { name: /Kaufland/ }).locator('img');
        await expect(photo).toHaveAttribute('src', /\/image\?size=small$/);
        await expect
            .poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
            .toBe(160);

        // No photo: a quiet sign, not a frame waiting for a picture.
        const entry = latest.getByRole('button', { name: /Internet/ });
        await expect(entry.locator('img')).toHaveCount(0);
        await expect(entry.locator('svg.lucide-receipt-text')).toBeVisible();
        const dashed = await latest.evaluate(
            (list) =>
                [...list.querySelectorAll('*')].filter((el) =>
                    getComputedStyle(el).borderTopStyle.includes('dashed'),
                ).length,
        );
        expect(dashed).toBe(0);
    });
});

test.describe('Belegansicht', () => {
    test('unter „Anteile“ steht bei jedem Namen die Farbe des Mitglieds', async ({
        page,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi']);
        const created = await request.post(`/api/v1/groups/${group.token}/receipts`, {
            data: {
                paidBy: group.ids.Samu,
                date: '2026-11-10',
                merchant: 'REWE',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    {
                        label: 'Käse',
                        amountCents: 300,
                        kind: 'item',
                        memberIds: [group.ids.Samu, group.ids.Karl],
                    },
                ],
            },
        });
        const { id } = await created.json();

        await openGroupAs(page, group.token, 'Samu');
        await page.goto(`/g/${group.token}/beleg/${id}`);
        const shares = page.getByRole('region', { name: 'Anteile' });
        const dotOf = (name: string) =>
            shares.locator('div').filter({ hasText: name }).locator('[data-member-dot]');
        // The colours the members got when the group was created.
        await expect(dotOf('Du')).toHaveCSS('background-color', 'rgb(29, 78, 216)');
        await expect(dotOf('Karl')).toHaveCSS('background-color', 'rgb(180, 83, 9)');
        // Only those who share the receipt are listed.
        await expect(shares.locator('[data-member-dot]')).toHaveCount(2);

        // A colour chosen in the group settings shows up here.
        await request.patch(`/api/v1/groups/${group.token}/members/${group.ids.Karl}`, {
            data: { color: '#b91c1c' },
        });
        await page.reload();
        await expect(dotOf('Karl')).toHaveCSS('background-color', 'rgb(185, 28, 28)');
    });
});

test.describe('Beleg aufteilen', () => {
    let token: string;

    test.beforeEach(async ({ page, request }) => {
        ({ token } = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi', 'Toni']));
        await openGroupAs(page, token, 'Samu');
        await scanFromGallery(page, PHOTO_A);
    });

    test('offene Positionen: Speichern warnt, und der Beleg lässt sich trotzdem speichern', async ({
        page,
    }) => {
        const save = page.getByRole('button', { name: 'Speichern' });
        const items = positions(page);
        // Five positions for Samu and Karl; the Käseaufschnitt (1,89) stays with nobody.
        for (let index = 0; index < 5; index++) await assign(items.nth(index), 'Du', 'Karl');
        await expect(page.getByText('1 Position ist noch niemandem zugeordnet')).toBeVisible();
        await expect(items.nth(5).getByText('noch offen')).toBeVisible();
        await expect(save).toBeEnabled();

        // Saving asks first. "Weiter zuordnen" leads back, and nothing is lost.
        await save.click();
        const warning = page.getByRole('dialog', { name: 'Ohne Zuordnung speichern?' });
        await expect(warning).toContainText(
            '1 Position (1,89 €) ist niemandem zugeordnet. Sie wird nicht aufgeteilt und zählt nicht für die Salden.',
        );
        await warning.getByRole('button', { name: 'Weiter zuordnen' }).click();
        await expect(warning).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await expect(items).toHaveCount(6);
        await expect(items.nth(0).getByRole('button', { name: 'Du', exact: true })).toHaveAttribute(
            'aria-pressed',
            'true',
        );

        // "Trotzdem speichern" saves the receipt with the open position.
        await save.click();
        await warning.getByRole('button', { name: 'Trotzdem speichern' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();

        // Samu paid 11,63. Only the 9,74 that someone bears count: 4,87 each.
        await expect(balanceRow(page, 'Du')).toContainText('bekommst 4,87 €');
        await expect(balanceRow(page, 'Karl')).toContainText('schuldet 4,87 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('ausgeglichen');
        await expect(balanceRow(page, 'Toni')).toContainText('ausgeglichen');

        // The receipt shows what was paid, who bears what, and what nobody bears.
        await page
            .getByRole('region', { name: 'Letzte Belege' })
            .getByRole('button', { name: /Kaufland/ })
            .click();
        await expect(page.getByTestId('receipt-total')).toHaveText('11,63 €');
        const saved = page.getByRole('list', { name: 'Positionen' }).getByRole('listitem');
        await expect(saved.nth(0)).toContainText('Du, Karl');
        await expect(saved.nth(5)).toContainText('niemand');
        const shares = page.getByRole('region', { name: 'Anteile' });
        await expect(shares).toContainText('Du4,87 €');
        await expect(shares).toContainText('Karl4,87 €');
        await expect(page.getByTestId('unassigned')).toHaveText(
            'Niemandem zugeordnet: 1,89 €. Dieser Teil zählt nicht für die Salden.',
        );

        // Changing the receipt warns again as long as the position is open …
        await page.getByRole('button', { name: 'Bearbeiten' }).click();
        await expect(items.nth(5).getByText('noch offen')).toBeVisible();
        await assign(items.nth(4), 'Rosi');
        await save.click();
        await expect(warning).toBeVisible();
        await warning.getByRole('button', { name: 'Weiter zuordnen' }).click();

        // … and saves without a word once everything has someone.
        await assign(items.nth(5), 'alle');
        await expect(page.getByText(/noch niemandem zugeordnet/)).toHaveCount(0);
        await save.click();
        await expect(page.getByTestId('receipt-total')).toHaveText('11,63 €');
        await expect(page.getByTestId('unassigned')).toHaveCount(0);
        await expect(saved.nth(5)).toContainText('alle');
    });

    test('mehrere offene Positionen nennt die Warnung mit Anzahl und Summe', async ({ page }) => {
        const items = positions(page);
        // Nougat Pockets 2,79 and No Milk 0,95 for everyone; four positions stay open.
        await assign(items.nth(0), 'alle');
        await assign(items.nth(1), 'alle');
        await page.getByRole('button', { name: 'Speichern' }).click();
        await expect(page.getByRole('dialog', { name: 'Ohne Zuordnung speichern?' })).toContainText(
            '4 Positionen (7,89 €) sind niemandem zugeordnet. Sie werden nicht aufgeteilt und zählen nicht für die Salden.',
        );
    });

    test('eine offene Position löschen: Speichern fragt nicht mehr nach', async ({ page }) => {
        const save = page.getByRole('button', { name: 'Speichern' });
        const items = positions(page);
        for (let index = 0; index < 5; index++) await assign(items.nth(index), 'alle');
        await expect(page.getByText('1 Position ist noch niemandem zugeordnet')).toBeVisible();

        await items
            .nth(5)
            .getByRole('button', { name: /^Position .* bearbeiten$/ })
            .click();
        await page.getByRole('dialog').getByRole('button', { name: 'Position löschen' }).click();
        await expect(items).toHaveCount(5);
        await expect(page.getByText(/noch niemandem zugeordnet/)).toHaveCount(0);
        // The positions no longer add up to the receipt total, and that is shown above the button.
        await expect(page.getByTestId('total-check')).toHaveText(
            'Zettelsumme 11,63 € · weicht um 1,89 € ab',
        );

        await save.click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
    });

    test('Bezeichnung und Preis überschreiben, Position hinzufügen', async ({ page }) => {
        const items = positions(page);
        await items
            .nth(4)
            .getByRole('button', { name: /^Position .* bearbeiten$/ })
            .click();
        const dialog = page.getByRole('dialog', { name: 'Position bearbeiten' });
        await expect(dialog.getByLabel('Preis in €')).toHaveValue('1,00');
        await dialog.getByLabel('Bezeichnung').fill('Vegane Salami');
        await dialog.getByLabel('Preis in €').fill('abc');
        await dialog.getByRole('button', { name: 'Übernehmen' }).click();
        await expect(dialog.getByRole('alert')).toContainText('kein Betrag');
        await dialog.getByLabel('Preis in €').fill('1,50');
        await dialog.getByRole('button', { name: 'Übernehmen' }).click();
        await expect(items.nth(4)).toContainText('Vegane Salami');
        await expect(items.nth(4)).toContainText('1,50 €');
        await expect(page.getByText('Summe Positionen 12,13 €')).toBeVisible();

        await page.getByRole('button', { name: '+ Position hinzufügen' }).click();
        const add = page.getByRole('dialog', { name: 'Position hinzufügen' });
        await add.getByLabel('Bezeichnung').fill('Pfand zurück');
        await add.getByLabel('Preis in €').fill('-0,50');
        await add.getByRole('button', { name: 'Übernehmen' }).click();
        await expect(items).toHaveCount(7);
        await expect(items.nth(6)).toContainText('-0,50 €');
        await expect(items.nth(6).getByText('noch offen')).toBeVisible();
        await expect(page.getByTestId('total-check')).toHaveText('Zettelsumme 11,63 € · stimmt');
    });

    test('mehrere Positionen markieren und gemeinsam zuordnen', async ({ page }) => {
        const items = positions(page);
        await page.getByRole('button', { name: 'Mehrere' }).click();
        const bulk = page.getByRole('group', { name: 'Markierte Positionen zuordnen' });
        await expect(bulk.getByRole('button', { name: 'Karl' })).toBeDisabled();

        await items.nth(0).getByRole('checkbox').check();
        await items.nth(1).getByRole('checkbox').check();
        await items.nth(3).getByRole('checkbox').check();
        await expect(bulk).toContainText('3 markiert');
        await bulk.getByRole('button', { name: 'Karl' }).click();
        await bulk.getByRole('button', { name: 'Du', exact: true }).click();

        for (const index of [0, 1, 3]) {
            await expect(items.nth(index).getByRole('button', { name: 'Karl' })).toHaveAttribute(
                'aria-pressed',
                'true',
            );
            await expect(
                items.nth(index).getByRole('button', { name: 'Du', exact: true }),
            ).toHaveAttribute('aria-pressed', 'true');
            await expect(items.nth(index).getByRole('button', { name: 'Rosi' })).toHaveAttribute(
                'aria-pressed',
                'false',
            );
        }
        await expect(items.nth(2).getByRole('button', { name: 'Karl' })).toHaveAttribute(
            'aria-pressed',
            'false',
        );
        await expect(page.getByText('3 Positionen sind noch niemandem zugeordnet')).toBeVisible();

        // Tapping the chip again takes the member off all marked positions.
        await bulk.getByRole('button', { name: 'Karl' }).click();
        await expect(items.nth(0).getByRole('button', { name: 'Karl' })).toHaveAttribute(
            'aria-pressed',
            'false',
        );

        // Mark everything and give it to everyone.
        await bulk.getByRole('button', { name: 'Alle markieren' }).click();
        await expect(bulk).toContainText('6 markiert');
        await bulk.getByRole('button', { name: 'alle', exact: true }).click();
        await page.getByRole('button', { name: 'Fertig' }).click();
        await expect(page.getByRole('button', { name: 'Speichern' })).toBeEnabled();
        await expect(items.nth(5).getByRole('button', { name: 'Toni' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
    });

    test('Zahler, Bezeichnung und Datum lassen sich ändern', async ({ page }) => {
        await page.getByRole('button', { name: 'Bezahlt von Du' }).click();
        await page
            .getByRole('dialog', { name: 'Bezahlt von' })
            .getByRole('button', { name: 'Rosi' })
            .click();
        await expect(page.getByRole('button', { name: 'Bezahlt von Rosi' })).toBeVisible();

        await page.getByRole('button', { name: /^Bezeichnung und Datum ändern/ }).click();
        const head = page.getByRole('dialog', { name: 'Bezeichnung und Datum' });
        await head.getByLabel('Laden oder Bezeichnung').fill('Kaufland Wocheneinkauf');
        await head.getByLabel('Datum').fill('2026-11-08');
        await head.getByRole('button', { name: 'Übernehmen' }).click();
        await expect(page.getByText('Kaufland Wocheneinkauf · 08.11.2026')).toBeVisible();

        for (let index = 0; index < 6; index++) await assign(positions(page).nth(index), 'alle');
        await page.getByRole('button', { name: 'Speichern' }).click();
        const latest = page.getByRole('region', { name: 'Letzte Belege' });
        await expect(latest).toContainText('Kaufland Wocheneinkauf');
        await expect(latest).toContainText('08.11. · bezahlt von Rosi · Scan');
    });

    test('der Entwurf übersteht ein Neuladen, und Zurück fragt vor dem Verwerfen', async ({
        page,
    }) => {
        await assign(positions(page).nth(0), 'Karl');
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await expect(positions(page)).toHaveCount(6);
        await expect(positions(page).nth(0).getByRole('button', { name: 'Karl' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );

        await page.getByRole('button', { name: 'Zurück' }).click();
        const confirm = page.getByRole('dialog', { name: 'Beleg verwerfen?' });
        await confirm.getByRole('button', { name: 'Weiter bearbeiten' }).click();
        await expect(positions(page)).toHaveCount(6);

        await page.getByRole('button', { name: 'Zurück' }).click();
        await page
            .getByRole('dialog', { name: 'Beleg verwerfen?' })
            .getByRole('button', { name: 'Verwerfen' })
            .click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(page.getByText('Noch keine Belege.')).toBeVisible();
    });
});

test.describe('Scan', () => {
    test('wird nichts erkannt, öffnet sich ein leerer Beleg mit dem Bild', async ({
        page,
        request,
    }, testInfo) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');

        // A photo without any text.
        const blank = testInfo.outputPath('leer.png');
        const sharp = (await import('sharp')).default;
        await sharp({ create: { width: 600, height: 800, channels: 3, background: '#d9c9a3' } })
            .png()
            .toFile(blank);

        await scanFromGallery(page, blank);
        await expect(
            page.getByText('Nichts erkannt – trag die Positionen von Hand ein'),
        ).toBeVisible();
        await expect(positions(page)).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Zettelbild ansehen' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled();

        // No positions, but a photo that would be lost: back still asks.
        await page.getByRole('button', { name: 'Zurück' }).click();
        const confirm = page.getByRole('dialog', { name: 'Beleg verwerfen?' });
        await expect(confirm).toBeVisible();
        await confirm.getByRole('button', { name: 'Weiter bearbeiten' }).click();

        await page.getByRole('button', { name: '+ Position hinzufügen' }).click();
        const add = page.getByRole('dialog', { name: 'Position hinzufügen' });
        await add.getByLabel('Bezeichnung').fill('Brot');
        await add.getByLabel('Preis in €').fill('2,29');
        await add.getByRole('button', { name: 'Übernehmen' }).click();
        await assign(positions(page).nth(0), 'alle');
        await page.getByRole('button', { name: 'Speichern' }).click();

        await page
            .getByRole('region', { name: 'Letzte Belege' })
            .getByRole('button', { name: /Kaufland/ })
            .click();
        await expect(page.getByTestId('receipt-total')).toHaveText('2,29 €');
        await expect(page.getByRole('button', { name: 'Zettelbild ansehen' })).toBeVisible();
    });

    test('ohne Kamerabild öffnet der Auslöser die Kamera des Handys', async ({ page, request }) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');
        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        // Headless Chromium has no camera, like a phone without HTTPS or permission.
        await expect(page.getByText('Kein Kamerabild.')).toBeVisible();
        await expect(
            page.getByText(
                'Zettel aufrecht und vollständig fotografieren, von der ersten Position bis zur Summe.',
            ),
        ).toBeVisible();
        // The screen says why, and what to do if the phone shows the gallery instead.
        await expect(page.getByText('Der Browser findet keine Kamera.')).toBeVisible();
        await expect(
            page.getByText(
                'Öffnet der Auslöser die Galerie statt der Kamera, fehlt dem Browser die Kamera-Berechtigung',
            ),
        ).toBeVisible();

        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Foto aufnehmen' }).click();
        // The shutter asks the phone for its camera, not for a file from the gallery.
        const field = (await chooser).element();
        expect(await field.getAttribute('capture')).toBe('environment');
        expect(await field.getAttribute('accept')).toBe('image/*');
        await (await chooser).setFiles(PHOTO_A);
        // Progress of upload and recognition is announced.
        await expect(page.getByRole('status')).toContainText(
            /Foto wird hochgeladen|Positionen werden erkannt/,
        );
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible({
            timeout: SCAN_TIMEOUT,
        });
        await expect(page.getByText('6 Positionen erkannt')).toBeVisible();
    });

    test('ohne HTTPS sagt der Scan-Screen, warum es kein Kamerabild gibt', async ({
        page,
        request,
    }) => {
        // A page served without HTTPS: the browser hides the camera interface from it.
        await page.addInitScript(() => {
            Object.defineProperty(window, 'isSecureContext', { value: false });
            Object.defineProperty(navigator, 'mediaDevices', { value: undefined });
        });
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');
        await page.getByRole('button', { name: 'Zettel scannen' }).click();

        await expect(page.getByText('Kein Kamerabild.')).toBeVisible();
        await expect(
            page.getByText('Ohne HTTPS zeigt der Browser das Kamerabild nicht in der Seite.'),
        ).toBeVisible();
        await expect(page.getByText(/fehlt dem Browser die Kamera-Berechtigung/)).toBeVisible();

        // The shutter still asks for the camera; "Aus Galerie" asks for a picture file.
        const camera = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Foto aufnehmen' }).click();
        expect(await (await camera).element().getAttribute('capture')).toBe('environment');
        const gallery = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Aus Galerie' }).click();
        expect(await (await gallery).element().getAttribute('capture')).toBeNull();
    });

    test('ist die Kamera für die Seite nicht erlaubt, sagt der Scan-Screen das', async ({
        page,
        request,
    }) => {
        await page.addInitScript(() => {
            navigator.mediaDevices.getUserMedia = () =>
                Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
        });
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');
        await page.getByRole('button', { name: 'Zettel scannen' }).click();

        await expect(page.getByText('Kein Kamerabild.')).toBeVisible();
        await expect(page.getByText('Die Kamera ist für diese Seite nicht erlaubt.')).toBeVisible();
    });

    test('eine Datei, die kein Bild ist, wird mit einer Meldung abgelehnt', async ({
        page,
        request,
    }, testInfo) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');
        const notAnImage = testInfo.outputPath('notiz.jpg');
        (await import('node:fs')).writeFileSync(notAnImage, 'kein Bild');

        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Aus Galerie' }).click();
        await (await chooser).setFiles(notAnImage);
        await expect(page.getByRole('alert')).toContainText('konnte nicht gelesen werden');
        await expect(page.getByRole('heading', { name: 'Zettel scannen' })).toBeVisible();
    });
});

test.describe('Manueller Eintrag', () => {
    let token: string;

    test.beforeEach(async ({ page, request }) => {
        ({ token } = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi', 'Toni']));
        await openGroupAs(page, token, 'Samu');
        await page.getByRole('button', { name: 'Manuell', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Manueller Eintrag' })).toBeVisible();
    });

    test('ein Betrag auf bestimmte Leute', async ({ page }) => {
        const save = page.getByRole('button', { name: 'Speichern' });
        await expect(save).toBeDisabled();
        await page.getByLabel('Bezeichnung').fill('Internet');
        await page.getByLabel('Betrag in €').fill('40,00');
        await page.getByLabel('Datum').fill('2026-11-01');
        await page.getByRole('button', { name: /^Bezahlt von Du/ }).click();
        await page
            .getByRole('dialog', { name: 'Bezahlt von' })
            .getByRole('button', { name: 'Karl' })
            .click();

        // Opt-in here, too: nobody is selected until tapped.
        await expect(page.getByTestId('per-person')).toHaveText(
            'Wähle aus, wer sich den Betrag teilt.',
        );
        await expect(save).toBeDisabled();
        const chips = page.getByRole('group', { name: 'Aufteilen auf' });
        await chips.getByRole('button', { name: 'alle' }).click();
        await expect(page.getByTestId('per-person')).toHaveText('4 Personen · je 10,00 €');
        await chips.getByRole('button', { name: 'Toni' }).click();
        await expect(page.getByTestId('per-person')).toHaveText('3 Personen · je etwa 13,33 €');
        await chips.getByRole('button', { name: 'Toni' }).click();
        await save.click();

        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(balanceRow(page, 'Karl')).toContainText('bekommt 30,00 €');
        await expect(balanceRow(page, 'Du')).toContainText('schuldest 10,00 €');
        const latest = page.getByRole('region', { name: 'Letzte Belege' });
        await expect(latest.getByRole('button', { name: /Internet/ })).toContainText('40,00 €');
        await expect(latest.getByRole('button', { name: /Internet/ })).toContainText(
            '01.11. · bezahlt von Karl · manuell',
        );
    });

    test('„Bezahlt von“ zeigt in beiden Ansichten, dass sich eine Auswahl öffnet', async ({
        page,
    }) => {
        const payer = page.getByRole('button', { name: /^Bezahlt von Du/ });
        await expect(payer.locator('svg.lucide-chevron-down')).toBeVisible();

        await page.getByRole('button', { name: 'Beleg mit Positionen' }).click();
        await expect(page.getByText('Der Beleg hat noch keine Positionen')).toBeVisible();
        await expect(payer.locator('svg.lucide-chevron-down')).toBeVisible();
        await payer.click();
        await expect(page.getByRole('dialog', { name: 'Bezahlt von' })).toBeVisible();
    });

    test('ein von Hand angelegter Beleg mit Positionen', async ({ page }) => {
        await page.getByLabel('Bezeichnung').fill('Wochenmarkt');
        await page.getByRole('button', { name: 'Beleg mit Positionen' }).click();
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await expect(page.getByText(/^Wochenmarkt · /)).toBeVisible();
        await expect(page.getByText('Der Beleg hat noch keine Positionen')).toBeVisible();
        // No receipt photo, no printed total to compare with.
        await expect(page.getByRole('button', { name: 'Zettelbild ansehen' })).toHaveCount(0);
        await expect(page.getByTestId('total-check')).toHaveCount(0);

        for (const [label, price] of [
            ['Äpfel', '3,20'],
            ['Honig', '6,50'],
        ]) {
            await page.getByRole('button', { name: '+ Position hinzufügen' }).click();
            const add = page.getByRole('dialog', { name: 'Position hinzufügen' });
            await add.getByLabel('Bezeichnung').fill(label as string);
            await add.getByLabel('Preis in €').fill(price as string);
            await add.getByRole('button', { name: 'Übernehmen' }).click();
        }
        await assign(positions(page).nth(0), 'Du', 'Karl');
        await assign(positions(page).nth(1), 'Rosi');
        await page.getByRole('button', { name: 'Speichern' }).click();

        await expect(balanceRow(page, 'Du')).toContainText('bekommst 8,10 €');
        await expect(balanceRow(page, 'Karl')).toContainText('schuldet 1,60 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('schuldet 6,50 €');
        await expect(page.getByRole('region', { name: 'Letzte Belege' })).toContainText(
            'bezahlt von dir · manuell',
        );
    });

    test('der Umschalter bleibt in beiden Ansichten, und beim Wechsel geht nichts verloren', async ({
        page,
    }) => {
        const toAmount = page.getByRole('button', { name: 'Ein Betrag' });
        const toPositions = page.getByRole('button', { name: 'Beleg mit Positionen' });
        const chips = page.getByRole('group', { name: 'Aufteilen auf' });
        await expect(toAmount).toHaveAttribute('aria-pressed', 'true');
        await expect(toPositions).toHaveAttribute('aria-pressed', 'false');

        // Fill in the view with one amount.
        await page.getByLabel('Bezeichnung').fill('Wochenmarkt');
        await page.getByLabel('Betrag in €').fill('12,50');
        await page.getByLabel('Datum').fill('2026-11-01');
        await page.getByRole('button', { name: /^Bezahlt von Du/ }).click();
        await page
            .getByRole('dialog', { name: 'Bezahlt von' })
            .getByRole('button', { name: 'Karl' })
            .click();
        await chips.getByRole('button', { name: 'Rosi' }).click();

        // Over to the positions: the switch is still there; name, date and payer came along.
        await toPositions.click();
        await expect(page).toHaveURL(/\/beleg\/neu$/);
        await expect(toPositions).toHaveAttribute('aria-pressed', 'true');
        await expect(toAmount).toHaveAttribute('aria-pressed', 'false');
        await expect(page.getByText('Wochenmarkt · 01.11.2026')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Bezahlt von Karl' })).toBeVisible();
        await page.getByRole('button', { name: '+ Position hinzufügen' }).click();
        const add = page.getByRole('dialog', { name: 'Position hinzufügen' });
        await add.getByLabel('Bezeichnung').fill('Äpfel');
        await add.getByLabel('Preis in €').fill('3,20');
        await add.getByRole('button', { name: 'Übernehmen' }).click();
        await assign(positions(page).nth(0), 'Toni');
        // A change made here goes back to the other view as well.
        await page.getByRole('button', { name: 'Bezahlt von Karl' }).click();
        await page
            .getByRole('dialog', { name: 'Bezahlt von' })
            .getByRole('button', { name: 'Rosi' })
            .click();

        // Back to the single amount: what was typed there is still there.
        await toAmount.click();
        await expect(page).toHaveURL(/\/manuell$/);
        await expect(page.getByRole('heading', { name: 'Manueller Eintrag' })).toBeVisible();
        await expect(toAmount).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByLabel('Bezeichnung')).toHaveValue('Wochenmarkt');
        await expect(page.getByLabel('Betrag in €')).toHaveValue('12,50');
        await expect(page.getByLabel('Datum')).toHaveValue('2026-11-01');
        await expect(page.getByRole('button', { name: /^Bezahlt von Rosi/ })).toBeVisible();
        await expect(chips.getByRole('button', { name: 'Rosi' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
        await expect(chips.getByRole('button', { name: 'Karl' })).toHaveAttribute(
            'aria-pressed',
            'false',
        );

        // And the position waits on the other side, with its assignment, even after a reload.
        await toPositions.click();
        await expect(positions(page)).toHaveCount(1);
        await page.reload();
        await expect(positions(page).nth(0)).toContainText('Äpfel');
        await expect(positions(page).nth(0).getByRole('button', { name: 'Toni' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
        await toAmount.click();
        await expect(page.getByLabel('Betrag in €')).toHaveValue('12,50');

        // Leaving from here would drop the position, so the app asks first.
        await page.getByRole('button', { name: 'Zurück' }).click();
        const confirm = page.getByRole('dialog', { name: 'Beleg verwerfen?' });
        await expect(confirm).toBeVisible();
        await confirm.getByRole('button', { name: 'Verwerfen' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();

        // The next manual entry starts empty in both views.
        await page.getByRole('button', { name: 'Manuell', exact: true }).click();
        await expect(page.getByLabel('Bezeichnung')).toHaveValue('');
        await expect(page.getByLabel('Betrag in €')).toHaveValue('');
        await expect(page.getByRole('button', { name: /^Bezahlt von Du/ })).toBeVisible();
        await toPositions.click();
        await expect(page.getByText('Der Beleg hat noch keine Positionen')).toBeVisible();
    });

    test('ein Betrag speichern verwirft die Positionen der anderen Ansicht', async ({ page }) => {
        await page.getByRole('button', { name: 'Beleg mit Positionen' }).click();
        await page.getByRole('button', { name: '+ Position hinzufügen' }).click();
        const add = page.getByRole('dialog', { name: 'Position hinzufügen' });
        await add.getByLabel('Bezeichnung').fill('Brot');
        await add.getByLabel('Preis in €').fill('2,29');
        await add.getByRole('button', { name: 'Übernehmen' }).click();

        await page.getByRole('button', { name: 'Ein Betrag' }).click();
        await page.getByLabel('Bezeichnung').fill('Internet');
        await page.getByLabel('Betrag in €').fill('40,00');
        await page
            .getByRole('group', { name: 'Aufteilen auf' })
            .getByRole('button', { name: 'alle' })
            .click();
        await page.getByRole('button', { name: 'Speichern' }).click();

        // One receipt is saved, and nothing of the entry is left for the next one.
        const latest = page.getByRole('region', { name: 'Letzte Belege' });
        await expect(latest.getByRole('button')).toHaveCount(2); // the receipt and the link below
        await expect(latest.getByRole('button', { name: /Internet/ })).toContainText('40,00 €');
        await page.getByRole('button', { name: 'Manuell', exact: true }).click();
        await page.getByRole('button', { name: 'Beleg mit Positionen' }).click();
        await expect(page.getByText('Der Beleg hat noch keine Positionen')).toBeVisible();
    });

    test('beim Bearbeiten eines gespeicherten Belegs gibt es den Umschalter nicht', async ({
        page,
        request,
    }) => {
        const group = await (await request.get(`/api/v1/groups/${token}`)).json();
        const samu = group.members[0].id as number;
        const created = await request.post(`/api/v1/groups/${token}/receipts`, {
            data: {
                paidBy: samu,
                date: '2026-11-10',
                merchant: 'Markt',
                source: 'manual',
                detectedTotalCents: null,
                items: [{ label: 'Brot', amountCents: 229, kind: 'item', memberIds: [samu] }],
            },
        });
        const { id } = await created.json();
        await page.goto(`/g/${token}/beleg/${id}/bearbeiten`);
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await expect(positions(page)).toHaveCount(1);
        await expect(page.getByRole('button', { name: 'Ein Betrag' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Beleg mit Positionen' })).toHaveCount(0);
    });

    test('ein leerer Beleg lässt sich ohne Nachfrage verlassen, einer mit Positionen nicht', async ({
        page,
    }) => {
        // Nothing entered yet: back leaves at once.
        await page.getByRole('button', { name: 'Beleg mit Positionen' }).click();
        await expect(page.getByText('Der Beleg hat noch keine Positionen')).toBeVisible();
        await page.getByRole('button', { name: 'Zurück' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // With a position there is something to lose, so the question comes.
        await page.getByRole('button', { name: 'Manuell', exact: true }).click();
        await page.getByRole('button', { name: 'Beleg mit Positionen' }).click();
        await page.getByRole('button', { name: '+ Position hinzufügen' }).click();
        const add = page.getByRole('dialog', { name: 'Position hinzufügen' });
        await add.getByLabel('Bezeichnung').fill('Brot');
        await add.getByLabel('Preis in €').fill('2,29');
        await add.getByRole('button', { name: 'Übernehmen' }).click();
        await expect(positions(page)).toHaveCount(1);
        await page.getByRole('button', { name: 'Zurück' }).click();
        const confirm = page.getByRole('dialog', { name: 'Beleg verwerfen?' });
        await expect(confirm).toBeVisible();
        await confirm.getByRole('button', { name: 'Verwerfen' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
    });

    test('ein Betrag, der keiner ist, wird nicht gespeichert', async ({ page }) => {
        await page.getByLabel('Bezeichnung').fill('Strom');
        await page.getByLabel('Betrag in €').fill('viel');
        await page
            .getByRole('group', { name: 'Aufteilen auf' })
            .getByRole('button', { name: 'alle' })
            .click();
        await expect(page.getByRole('alert')).toContainText('kein Betrag über null');
        await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    });
});
