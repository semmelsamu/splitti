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

test.describe('Receipts', () => {
    test('upload a test receipt, assign, save, change, delete, restore', async ({
        page,
        request,
    }) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi', 'Toni']);
        await openGroupAs(page, token, 'Samu');

        // --- upload -----------------------------------------------------------
        await scanFromGallery(page, PHOTO_A);
        await expect(page.getByText('6 items recognized')).toBeVisible();
        // A scan is not a manual entry: no switch to "One amount".
        await expect(page.getByRole('button', { name: 'One amount' })).toHaveCount(0);
        await expect(page.getByText(/^Kaufland · \d{2}\.\d{2}\.\d{4}$/)).toBeVisible();
        await expect(page.getByText('Items total 11,63 €')).toBeVisible();
        await expect(page.getByTestId('total-check')).toHaveText('Receipt total 11,63 € · matches');
        // The device's member is preselected as payer.
        await expect(page.getByRole('button', { name: 'Paid by You' })).toBeVisible();

        const items = positions(page);
        await expect(items).toHaveCount(6);
        await expect(items.nth(0)).toContainText('2,79 €');
        await expect(items.nth(2)).toContainText('Barilla Girandole · 3 × 1,00');
        await expect(items.nth(2)).toContainText('3,00 €');

        // Opt-in: nothing is assigned yet, and the screen says so. It does not lock saving.
        const save = page.getByRole('button', { name: 'Save' });
        await expect(save).toBeEnabled();
        await expect(page.getByText('6 items are not assigned to anyone yet')).toBeVisible();
        await expect(items.nth(0).getByText('unassigned')).toBeVisible();

        // --- assign: the worked example from the plan ---------------------------
        await assign(items.nth(0), 'You', 'Rosi'); // KLC.Nougat Pockets
        await assign(items.nth(1), 'You'); // KVeg.No Milk
        await assign(items.nth(2), 'everyone'); // Barilla Girandole
        await assign(items.nth(3), 'You', 'Karl'); // Hauchgenuss vegan
        await assign(items.nth(4), 'Karl'); // Salami vegan
        await expect(page.getByText('1 item is not assigned to anyone yet')).toBeVisible();
        await assign(items.nth(5), 'You', 'Karl'); // KLC.Käseaufschnitt
        await expect(page.getByText(/not assigned to anyone yet/)).toHaveCount(0);
        await expect(items.nth(2).getByRole('button', { name: 'Toni' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );

        // --- save -------------------------------------------------------------
        await save.click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        // Samu paid 11,63 and bears 5,04.
        await expect(balanceRow(page, 'You')).toContainText('get 6,59 €');
        await expect(balanceRow(page, 'Karl')).toContainText('owes 3,70 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('owes 2,14 €');
        await expect(balanceRow(page, 'Toni')).toContainText('owes 0,75 €');

        const latest = page.getByRole('region', { name: 'Latest receipts' });
        await expect(latest.getByRole('button', { name: /Kaufland/ })).toContainText('11,63 €');
        await expect(latest.getByRole('button', { name: /Kaufland/ })).toContainText(
            'paid by you · scan',
        );

        // --- view ---------------------------------------------------------------
        await latest.getByRole('button', { name: /Kaufland/ }).click();
        await expect(page.getByRole('heading', { name: 'Kaufland' })).toBeVisible();
        await expect(page.getByTestId('receipt-total')).toHaveText('11,63 €');
        const shares = page.getByRole('region', { name: 'Shares' });
        await expect(shares).toContainText('You5,04 €');
        await expect(shares).toContainText('Karl3,70 €');
        await expect(shares).toContainText('Rosi2,14 €');
        await expect(shares).toContainText('Toni0,75 €');
        const detailItems = page.getByRole('list', { name: 'Items' }).getByRole('listitem');
        await expect(detailItems.nth(0)).toContainText('You, Rosi');
        await expect(detailItems.nth(2)).toContainText('everyone');
        await expect(page.getByRole('region', { name: 'History' })).toContainText(
            'You added the receipt',
        );

        // The photo stays with the receipt as proof.
        await page.getByRole('button', { name: 'View receipt photo' }).click();
        const viewer = page.getByRole('dialog', { name: 'Receipt photo' });
        const photo = viewer.getByRole('img', { name: 'Scanned receipt' });
        await expect(photo).toBeVisible();
        await expect
            .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
            .toBeGreaterThan(500);
        await viewer.getByRole('button', { name: 'Close' }).click();

        // --- change ----------------------------------------------------------------
        await page.getByRole('button', { name: 'Edit' }).click();
        await expect(page.getByRole('heading', { name: 'Split receipt' })).toBeVisible();
        await expect(positions(page)).toHaveCount(6);
        // Salami vegan goes from Karl to Rosi.
        await assign(positions(page).nth(4), 'Karl', 'Rosi');
        // The second item gets a readable name.
        await positions(page)
            .nth(1)
            .getByRole('button', { name: /^Edit item / })
            .click();
        const edit = page.getByRole('dialog', { name: 'Edit item' });
        await edit.getByLabel('Description').fill('Oat milk');
        await edit.getByRole('button', { name: 'Apply' }).click();
        await page.getByRole('button', { name: 'Save' }).click();

        await expect(page.getByRole('heading', { name: 'Kaufland' })).toBeVisible();
        const history = page.getByRole('region', { name: 'History' });
        await expect(history).toContainText(/renamed “.*” to “Oat milk”/);
        await expect(history).toContainText('You reassigned “Salami vegan”');
        await expect(page.getByRole('region', { name: 'Shares' })).toContainText('Karl2,70 €');
        await expect(page.getByRole('region', { name: 'Shares' })).toContainText('Rosi3,14 €');
        await expect(page.getByTestId('receipt-total')).toHaveText('11,63 €');

        // --- delete ---------------------------------------------------------------
        await page.getByRole('button', { name: 'Delete receipt' }).click();
        await page
            .getByRole('dialog', { name: 'Delete receipt?' })
            .getByRole('button', { name: 'Delete' })
            .click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(page.getByText('No receipts yet.')).toBeVisible();
        for (const name of ['You', 'Karl', 'Rosi', 'Toni']) {
            await expect(balanceRow(page, name)).toContainText('settled');
        }

        // --- restore --------------------------------------------------------
        await page.getByRole('button', { name: 'All receipts and change history' }).click();
        const all = page.getByRole('region', { name: 'All receipts' });
        await expect(all).toContainText('deleted');
        await all.getByRole('button', { name: 'Restore Kaufland' }).click();
        await expect(all.getByText('deleted')).toHaveCount(0);
        const log = page.getByRole('region', { name: 'Change history' });
        await expect(log.getByRole('listitem').first()).toContainText('You restored the receipt');
        await expect(log).toContainText('You deleted the receipt');

        await page.getByRole('button', { name: 'Back' }).click();
        await expect(balanceRow(page, 'You')).toContainText('get 6,59 €');
        await expect(balanceRow(page, 'Karl')).toContainText('owes 2,70 €');
        await expect(page.getByRole('region', { name: 'Latest receipts' })).toContainText(
            'Kaufland',
        );
    });

    test('a deleted receipt can also be restored in the detail view', async ({ page, request }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        const created = await request.post(`/api/v1/groups/${group.token}/receipts`, {
            data: {
                paidBy: group.ids.Samu,
                date: '2026-11-10',
                merchant: 'REWE',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    {
                        label: 'Cheese',
                        amountCents: 249,
                        kind: 'item',
                        memberIds: [group.ids.Karl],
                    },
                ],
            },
        });
        const { id } = await created.json();
        await request.delete(`/api/v1/groups/${group.token}/receipts/${id}`);

        await openGroupAs(page, group.token, 'Samu');
        await page.goto(`/g/${group.token}/receipt/${id}`);
        await expect(page.getByRole('status')).toContainText('This receipt is deleted');
        await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Restore receipt' }).click();
        await expect(page.getByRole('button', { name: 'Delete receipt' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
    });
});

test.describe('Receipt list of the group overview', () => {
    test('shows the receipt photo as a preview and never an empty frame', async ({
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
            label: 'Groceries',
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
        const latest = page.getByRole('region', { name: 'Latest receipts' });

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

test.describe('Receipt view', () => {
    test('under “Shares” every name shows the color of the member', async ({ page, request }) => {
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
                        label: 'Cheese',
                        amountCents: 300,
                        kind: 'item',
                        memberIds: [group.ids.Samu, group.ids.Karl],
                    },
                ],
            },
        });
        const { id } = await created.json();

        await openGroupAs(page, group.token, 'Samu');
        await page.goto(`/g/${group.token}/receipt/${id}`);
        const shares = page.getByRole('region', { name: 'Shares' });
        const dotOf = (name: string) =>
            shares.locator('div').filter({ hasText: name }).locator('[data-member-dot]');
        // The colors the members got when the group was created.
        await expect(dotOf('You')).toHaveCSS('background-color', 'rgb(29, 78, 216)');
        await expect(dotOf('Karl')).toHaveCSS('background-color', 'rgb(180, 83, 9)');
        // Only those who share the receipt are listed.
        await expect(shares.locator('[data-member-dot]')).toHaveCount(2);

        // A color chosen in the group settings appears here.
        await request.patch(`/api/v1/groups/${group.token}/members/${group.ids.Karl}`, {
            data: { color: '#b91c1c' },
        });
        await page.reload();
        await expect(dotOf('Karl')).toHaveCSS('background-color', 'rgb(185, 28, 28)');
    });
});

test.describe('Split receipt', () => {
    let token: string;

    test.beforeEach(async ({ page, request }) => {
        ({ token } = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi', 'Toni']));
        await openGroupAs(page, token, 'Samu');
        await scanFromGallery(page, PHOTO_A);
    });

    test('open items: saving warns, and the receipt can still be saved', async ({ page }) => {
        const save = page.getByRole('button', { name: 'Save' });
        const items = positions(page);
        // Five items for Samu and Karl. The Käseaufschnitt (1,89) stays with nobody.
        for (let index = 0; index < 5; index++) await assign(items.nth(index), 'You', 'Karl');
        await expect(page.getByText('1 item is not assigned to anyone yet')).toBeVisible();
        await expect(items.nth(5).getByText('unassigned')).toBeVisible();
        await expect(save).toBeEnabled();

        // Saving asks first. "Keep assigning" returns to the receipt, and nothing is lost.
        await save.click();
        const warning = page.getByRole('dialog', { name: 'Save without assigning?' });
        await expect(warning).toContainText(
            '1 item (1,89 €) is not assigned to anyone. It is not split and does not count towards the balances.',
        );
        await warning.getByRole('button', { name: 'Keep assigning' }).click();
        await expect(warning).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'Split receipt' })).toBeVisible();
        await expect(items).toHaveCount(6);
        await expect(
            items.nth(0).getByRole('button', { name: 'You', exact: true }),
        ).toHaveAttribute('aria-pressed', 'true');

        // "Save anyway" saves the receipt with the open item.
        await save.click();
        await warning.getByRole('button', { name: 'Save anyway' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();

        // Samu paid 11,63. Only the 9,74 that someone bears count: 4,87 each.
        await expect(balanceRow(page, 'You')).toContainText('get 4,87 €');
        await expect(balanceRow(page, 'Karl')).toContainText('owes 4,87 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('settled');
        await expect(balanceRow(page, 'Toni')).toContainText('settled');

        // The receipt shows what was paid, who bears what, and what nobody bears.
        await page
            .getByRole('region', { name: 'Latest receipts' })
            .getByRole('button', { name: /Kaufland/ })
            .click();
        await expect(page.getByTestId('receipt-total')).toHaveText('11,63 €');
        const saved = page.getByRole('list', { name: 'Items' }).getByRole('listitem');
        await expect(saved.nth(0)).toContainText('You, Karl');
        await expect(saved.nth(5)).toContainText('nobody');
        const shares = page.getByRole('region', { name: 'Shares' });
        await expect(shares).toContainText('You4,87 €');
        await expect(shares).toContainText('Karl4,87 €');
        await expect(page.getByTestId('unassigned')).toHaveText(
            'Not assigned to anyone: 1,89 €. This part does not count towards the balances.',
        );

        // A change to the receipt warns again while the item is open …
        await page.getByRole('button', { name: 'Edit' }).click();
        await expect(items.nth(5).getByText('unassigned')).toBeVisible();
        await assign(items.nth(4), 'Rosi');
        await save.click();
        await expect(warning).toBeVisible();
        await warning.getByRole('button', { name: 'Keep assigning' }).click();

        // … and saves without a question when every item has a person.
        await assign(items.nth(5), 'everyone');
        await expect(page.getByText(/not assigned to anyone yet/)).toHaveCount(0);
        await save.click();
        await expect(page.getByTestId('receipt-total')).toHaveText('11,63 €');
        await expect(page.getByTestId('unassigned')).toHaveCount(0);
        await expect(saved.nth(5)).toContainText('everyone');
    });

    test('the warning names several open items with their count and sum', async ({ page }) => {
        const items = positions(page);
        // Nougat Pockets 2,79 and No Milk 0,95 for everyone. Four items stay open.
        await assign(items.nth(0), 'everyone');
        await assign(items.nth(1), 'everyone');
        await page.getByRole('button', { name: 'Save' }).click();
        await expect(page.getByRole('dialog', { name: 'Save without assigning?' })).toContainText(
            '4 items (7,89 €) are not assigned to anyone. They are not split and do not count towards the balances.',
        );
    });

    test('deleting an open item: saving no longer asks', async ({ page }) => {
        const save = page.getByRole('button', { name: 'Save' });
        const items = positions(page);
        for (let index = 0; index < 5; index++) await assign(items.nth(index), 'everyone');
        await expect(page.getByText('1 item is not assigned to anyone yet')).toBeVisible();

        await items
            .nth(5)
            .getByRole('button', { name: /^Edit item / })
            .click();
        await page.getByRole('dialog').getByRole('button', { name: 'Delete item' }).click();
        await expect(items).toHaveCount(5);
        await expect(page.getByText(/not assigned to anyone yet/)).toHaveCount(0);
        // The items no longer add up to the receipt total. The screen shows this above the button.
        await expect(page.getByTestId('total-check')).toHaveText(
            'Receipt total 11,63 € · off by 1,89 €',
        );

        await save.click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
    });

    test('overwrite description and price, add an item', async ({ page }) => {
        const items = positions(page);
        await items
            .nth(4)
            .getByRole('button', { name: /^Edit item / })
            .click();
        const dialog = page.getByRole('dialog', { name: 'Edit item' });
        await expect(dialog.getByLabel('Price in €')).toHaveValue('1,00');
        await dialog.getByLabel('Description').fill('Vegan salami');
        await dialog.getByLabel('Price in €').fill('abc');
        await dialog.getByRole('button', { name: 'Apply' }).click();
        await expect(dialog.getByRole('alert')).toContainText('not a valid amount');
        await dialog.getByLabel('Price in €').fill('1,50');
        await dialog.getByRole('button', { name: 'Apply' }).click();
        await expect(items.nth(4)).toContainText('Vegan salami');
        await expect(items.nth(4)).toContainText('1,50 €');
        await expect(page.getByText('Items total 12,13 €')).toBeVisible();

        await page.getByRole('button', { name: '+ Add item' }).click();
        const add = page.getByRole('dialog', { name: 'Add item' });
        await add.getByLabel('Description').fill('Pfand zurück');
        await add.getByLabel('Price in €').fill('-0,50');
        await add.getByRole('button', { name: 'Apply' }).click();
        await expect(items).toHaveCount(7);
        await expect(items.nth(6)).toContainText('-0,50 €');
        await expect(items.nth(6).getByText('unassigned')).toBeVisible();
        await expect(page.getByTestId('total-check')).toHaveText('Receipt total 11,63 € · matches');
    });

    test('mark several items and assign them together', async ({ page }) => {
        const items = positions(page);
        await page.getByRole('button', { name: 'Select' }).click();
        const bulk = page.getByRole('group', { name: 'Assign marked items' });
        await expect(bulk.getByRole('button', { name: 'Karl' })).toBeDisabled();

        await items.nth(0).getByRole('checkbox').check();
        await items.nth(1).getByRole('checkbox').check();
        await items.nth(3).getByRole('checkbox').check();
        await expect(bulk).toContainText('3 marked');
        await bulk.getByRole('button', { name: 'Karl' }).click();
        await bulk.getByRole('button', { name: 'You', exact: true }).click();

        for (const index of [0, 1, 3]) {
            await expect(items.nth(index).getByRole('button', { name: 'Karl' })).toHaveAttribute(
                'aria-pressed',
                'true',
            );
            await expect(
                items.nth(index).getByRole('button', { name: 'You', exact: true }),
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
        await expect(page.getByText('3 items are not assigned to anyone yet')).toBeVisible();

        // A second tap on the chip removes the member from all marked items.
        await bulk.getByRole('button', { name: 'Karl' }).click();
        await expect(items.nth(0).getByRole('button', { name: 'Karl' })).toHaveAttribute(
            'aria-pressed',
            'false',
        );

        // Mark everything and give it to everyone.
        await bulk.getByRole('button', { name: 'Mark all' }).click();
        await expect(bulk).toContainText('6 marked');
        await bulk.getByRole('button', { name: 'everyone', exact: true }).click();
        await page.getByRole('button', { name: 'Done' }).click();
        await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
        await expect(items.nth(5).getByRole('button', { name: 'Toni' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
    });

    test('payer, description and date can be changed', async ({ page }) => {
        await page.getByRole('button', { name: 'Paid by You' }).click();
        await page
            .getByRole('dialog', { name: 'Paid by' })
            .getByRole('button', { name: 'Rosi' })
            .click();
        await expect(page.getByRole('button', { name: 'Paid by Rosi' })).toBeVisible();

        await page.getByRole('button', { name: /^Change description and date/ }).click();
        const head = page.getByRole('dialog', { name: 'Description and date' });
        await head.getByLabel('Shop or description').fill('Kaufland weekly shop');
        await head.getByLabel('Date').fill('2026-11-08');
        await head.getByRole('button', { name: 'Apply' }).click();
        await expect(page.getByText('Kaufland weekly shop · 08.11.2026')).toBeVisible();

        for (let index = 0; index < 6; index++)
            await assign(positions(page).nth(index), 'everyone');
        await page.getByRole('button', { name: 'Save' }).click();
        const latest = page.getByRole('region', { name: 'Latest receipts' });
        await expect(latest).toContainText('Kaufland weekly shop');
        await expect(latest).toContainText('08.11. · paid by Rosi · scan');
    });

    test('the draft survives a reload, and Back asks before discarding', async ({ page }) => {
        await assign(positions(page).nth(0), 'Karl');
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Split receipt' })).toBeVisible();
        await expect(positions(page)).toHaveCount(6);
        await expect(positions(page).nth(0).getByRole('button', { name: 'Karl' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );

        await page.getByRole('button', { name: 'Back' }).click();
        const confirm = page.getByRole('dialog', { name: 'Discard receipt?' });
        await confirm.getByRole('button', { name: 'Keep editing' }).click();
        await expect(positions(page)).toHaveCount(6);

        await page.getByRole('button', { name: 'Back' }).click();
        await page
            .getByRole('dialog', { name: 'Discard receipt?' })
            .getByRole('button', { name: 'Discard' })
            .click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(page.getByText('No receipts yet.')).toBeVisible();
    });
});

test.describe('Scan', () => {
    test('if nothing is recognized, an empty receipt opens with the photo', async ({
        page,
        request,
    }, testInfo) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');

        // A photo without any text.
        const blank = testInfo.outputPath('blank.png');
        const sharp = (await import('sharp')).default;
        await sharp({ create: { width: 600, height: 800, channels: 3, background: '#d9c9a3' } })
            .png()
            .toFile(blank);

        await scanFromGallery(page, blank);
        await expect(page.getByText('Nothing recognized. Enter the items by hand')).toBeVisible();
        await expect(positions(page)).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'View receipt photo' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();

        // No items, but the user would lose a photo: Back still asks.
        await page.getByRole('button', { name: 'Back' }).click();
        const confirm = page.getByRole('dialog', { name: 'Discard receipt?' });
        await expect(confirm).toBeVisible();
        await confirm.getByRole('button', { name: 'Keep editing' }).click();

        await page.getByRole('button', { name: '+ Add item' }).click();
        const add = page.getByRole('dialog', { name: 'Add item' });
        await add.getByLabel('Description').fill('Bread');
        await add.getByLabel('Price in €').fill('2,29');
        await add.getByRole('button', { name: 'Apply' }).click();
        await assign(positions(page).nth(0), 'everyone');
        await page.getByRole('button', { name: 'Save' }).click();

        await page
            .getByRole('region', { name: 'Latest receipts' })
            .getByRole('button', { name: /Kaufland/ })
            .click();
        await expect(page.getByTestId('receipt-total')).toHaveText('2,29 €');
        await expect(page.getByRole('button', { name: 'View receipt photo' })).toBeVisible();
    });

    test('without a camera picture the shutter opens the camera of the phone', async ({
        page,
        request,
    }) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');
        await page.getByRole('button', { name: 'Scan receipt' }).click();
        // Headless Chromium has no camera, like a phone without HTTPS or permission.
        await expect(page.getByText('No camera picture.')).toBeVisible();
        await expect(
            page.getByText(
                'Photograph the receipt upright and in full, from the first item to the total.',
            ),
        ).toBeVisible();
        // The screen says why, and what to do if the phone shows the gallery instead.
        await expect(page.getByText('The browser cannot find a camera.')).toBeVisible();
        await expect(
            page.getByText(
                'If the shutter opens the gallery instead of the camera, the browser does not have the camera permission',
            ),
        ).toBeVisible();

        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Take photo' }).click();
        // The shutter asks the phone for its camera, not for a file from the gallery.
        const field = (await chooser).element();
        expect(await field.getAttribute('capture')).toBe('environment');
        expect(await field.getAttribute('accept')).toBe('image/*');
        await (await chooser).setFiles(PHOTO_A);
        // The screen announces the progress of upload and recognition.
        await expect(page.getByRole('status')).toContainText(/Uploading photo|Recognizing items/);
        await expect(page.getByRole('heading', { name: 'Split receipt' })).toBeVisible({
            timeout: SCAN_TIMEOUT,
        });
        await expect(page.getByText('6 items recognized')).toBeVisible();
    });

    test('without HTTPS the scan screen says why there is no camera picture', async ({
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
        await page.getByRole('button', { name: 'Scan receipt' }).click();

        await expect(page.getByText('No camera picture.')).toBeVisible();
        await expect(
            page.getByText(
                'Without HTTPS the browser does not show the camera picture in the page.',
            ),
        ).toBeVisible();
        await expect(
            page.getByText(/the browser does not have the camera permission/),
        ).toBeVisible();

        // The shutter still asks for the camera. "From gallery" asks for a picture file.
        const camera = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Take photo' }).click();
        expect(await (await camera).element().getAttribute('capture')).toBe('environment');
        const gallery = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'From gallery' }).click();
        expect(await (await gallery).element().getAttribute('capture')).toBeNull();
    });

    test('if the page has no camera permission, the scan screen says so', async ({
        page,
        request,
    }) => {
        await page.addInitScript(() => {
            navigator.mediaDevices.getUserMedia = () =>
                Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
        });
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');
        await page.getByRole('button', { name: 'Scan receipt' }).click();

        await expect(page.getByText('No camera picture.')).toBeVisible();
        await expect(
            page.getByText('This page does not have permission to use the camera.'),
        ).toBeVisible();
    });

    test('the app refuses a file that is not a picture and shows a message', async ({
        page,
        request,
    }, testInfo) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');
        const notAnImage = testInfo.outputPath('note.jpg');
        (await import('node:fs')).writeFileSync(notAnImage, 'not a picture');

        await page.getByRole('button', { name: 'Scan receipt' }).click();
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'From gallery' }).click();
        await (await chooser).setFiles(notAnImage);
        await expect(page.getByRole('alert')).toContainText('cannot read this picture');
        await expect(page.getByRole('heading', { name: 'Scan receipt' })).toBeVisible();
    });
});

test.describe('Manual entry', () => {
    let token: string;

    test.beforeEach(async ({ page, request }) => {
        ({ token } = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi', 'Toni']));
        await openGroupAs(page, token, 'Samu');
        await page.getByRole('button', { name: 'Manual', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Manual entry' })).toBeVisible();
    });

    test('one amount for certain people', async ({ page }) => {
        const save = page.getByRole('button', { name: 'Save' });
        await expect(save).toBeDisabled();
        await page.getByLabel('Description').fill('Internet');
        await page.getByLabel('Amount in €').fill('40,00');
        await page.getByLabel('Date').fill('2026-11-01');
        await page.getByRole('button', { name: /^Paid by You/ }).click();
        await page
            .getByRole('dialog', { name: 'Paid by' })
            .getByRole('button', { name: 'Karl' })
            .click();

        // Opt-in here, too: nobody is selected until the user taps.
        await expect(page.getByTestId('per-person')).toHaveText('Choose who shares the amount.');
        await expect(save).toBeDisabled();
        const chips = page.getByRole('group', { name: 'Split between' });
        await chips.getByRole('button', { name: 'everyone' }).click();
        await expect(page.getByTestId('per-person')).toHaveText('4 people · 10,00 € each');
        await chips.getByRole('button', { name: 'Toni' }).click();
        await expect(page.getByTestId('per-person')).toHaveText('3 people · about 13,33 € each');
        await chips.getByRole('button', { name: 'Toni' }).click();
        await save.click();

        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(balanceRow(page, 'Karl')).toContainText('gets 30,00 €');
        await expect(balanceRow(page, 'You')).toContainText('owe 10,00 €');
        const latest = page.getByRole('region', { name: 'Latest receipts' });
        await expect(latest.getByRole('button', { name: /Internet/ })).toContainText('40,00 €');
        await expect(latest.getByRole('button', { name: /Internet/ })).toContainText(
            '01.11. · paid by Karl · manual',
        );
    });

    test('“Paid by” shows in both views that a choice opens', async ({ page }) => {
        const payer = page.getByRole('button', { name: /^Paid by You/ });
        await expect(payer.locator('svg.lucide-chevron-down')).toBeVisible();

        await page.getByRole('button', { name: 'Receipt with items' }).click();
        await expect(page.getByText('The receipt has no items yet')).toBeVisible();
        await expect(payer.locator('svg.lucide-chevron-down')).toBeVisible();
        await payer.click();
        await expect(page.getByRole('dialog', { name: 'Paid by' })).toBeVisible();
    });

    test('a receipt with items entered by hand', async ({ page }) => {
        await page.getByLabel('Description').fill('Farmers market');
        await page.getByRole('button', { name: 'Receipt with items' }).click();
        await expect(page.getByRole('heading', { name: 'Split receipt' })).toBeVisible();
        await expect(page.getByText(/^Farmers market · /)).toBeVisible();
        await expect(page.getByText('The receipt has no items yet')).toBeVisible();
        // No receipt photo, no printed total to compare with.
        await expect(page.getByRole('button', { name: 'View receipt photo' })).toHaveCount(0);
        await expect(page.getByTestId('total-check')).toHaveCount(0);

        for (const [label, price] of [
            ['Apples', '3,20'],
            ['Honey', '6,50'],
        ]) {
            await page.getByRole('button', { name: '+ Add item' }).click();
            const add = page.getByRole('dialog', { name: 'Add item' });
            await add.getByLabel('Description').fill(label as string);
            await add.getByLabel('Price in €').fill(price as string);
            await add.getByRole('button', { name: 'Apply' }).click();
        }
        await assign(positions(page).nth(0), 'You', 'Karl');
        await assign(positions(page).nth(1), 'Rosi');
        await page.getByRole('button', { name: 'Save' }).click();

        await expect(balanceRow(page, 'You')).toContainText('get 8,10 €');
        await expect(balanceRow(page, 'Karl')).toContainText('owes 1,60 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('owes 6,50 €');
        await expect(page.getByRole('region', { name: 'Latest receipts' })).toContainText(
            'paid by you · manual',
        );
    });

    test('the switch stays in both views, and nothing is lost when switching', async ({ page }) => {
        const toAmount = page.getByRole('button', { name: 'One amount' });
        const toPositions = page.getByRole('button', { name: 'Receipt with items' });
        const chips = page.getByRole('group', { name: 'Split between' });
        await expect(toAmount).toHaveAttribute('aria-pressed', 'true');
        await expect(toPositions).toHaveAttribute('aria-pressed', 'false');

        // Fill in the view with one amount.
        await page.getByLabel('Description').fill('Farmers market');
        await page.getByLabel('Amount in €').fill('12,50');
        await page.getByLabel('Date').fill('2026-11-01');
        await page.getByRole('button', { name: /^Paid by You/ }).click();
        await page
            .getByRole('dialog', { name: 'Paid by' })
            .getByRole('button', { name: 'Karl' })
            .click();
        await chips.getByRole('button', { name: 'Rosi' }).click();

        // Switch to the items: the switch is still there. Name, date and payer are the same.
        await toPositions.click();
        await expect(page).toHaveURL(/\/receipt\/new$/);
        await expect(toPositions).toHaveAttribute('aria-pressed', 'true');
        await expect(toAmount).toHaveAttribute('aria-pressed', 'false');
        await expect(page.getByText('Farmers market · 01.11.2026')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Paid by Karl' })).toBeVisible();
        await page.getByRole('button', { name: '+ Add item' }).click();
        const add = page.getByRole('dialog', { name: 'Add item' });
        await add.getByLabel('Description').fill('Apples');
        await add.getByLabel('Price in €').fill('3,20');
        await add.getByRole('button', { name: 'Apply' }).click();
        await assign(positions(page).nth(0), 'Toni');
        // A change made here also goes to the other view.
        await page.getByRole('button', { name: 'Paid by Karl' }).click();
        await page
            .getByRole('dialog', { name: 'Paid by' })
            .getByRole('button', { name: 'Rosi' })
            .click();

        // Back to the single amount: what was typed there is still there.
        await toAmount.click();
        await expect(page).toHaveURL(/\/manual$/);
        await expect(page.getByRole('heading', { name: 'Manual entry' })).toBeVisible();
        await expect(toAmount).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByLabel('Description')).toHaveValue('Farmers market');
        await expect(page.getByLabel('Amount in €')).toHaveValue('12,50');
        await expect(page.getByLabel('Date')).toHaveValue('2026-11-01');
        await expect(page.getByRole('button', { name: /^Paid by Rosi/ })).toBeVisible();
        await expect(chips.getByRole('button', { name: 'Rosi' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
        await expect(chips.getByRole('button', { name: 'Karl' })).toHaveAttribute(
            'aria-pressed',
            'false',
        );

        // And the item waits on the other side, with its assignment, also after a reload.
        await toPositions.click();
        await expect(positions(page)).toHaveCount(1);
        await page.reload();
        await expect(positions(page).nth(0)).toContainText('Apples');
        await expect(positions(page).nth(0).getByRole('button', { name: 'Toni' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
        await toAmount.click();
        await expect(page.getByLabel('Amount in €')).toHaveValue('12,50');

        // Leaving from here would delete the item, so the app asks first.
        await page.getByRole('button', { name: 'Back' }).click();
        const confirm = page.getByRole('dialog', { name: 'Discard receipt?' });
        await expect(confirm).toBeVisible();
        await confirm.getByRole('button', { name: 'Discard' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();

        // The next manual entry starts empty in both views.
        await page.getByRole('button', { name: 'Manual', exact: true }).click();
        await expect(page.getByLabel('Description')).toHaveValue('');
        await expect(page.getByLabel('Amount in €')).toHaveValue('');
        await expect(page.getByRole('button', { name: /^Paid by You/ })).toBeVisible();
        await toPositions.click();
        await expect(page.getByText('The receipt has no items yet')).toBeVisible();
    });

    test('saving one amount discards the items of the other view', async ({ page }) => {
        await page.getByRole('button', { name: 'Receipt with items' }).click();
        await page.getByRole('button', { name: '+ Add item' }).click();
        const add = page.getByRole('dialog', { name: 'Add item' });
        await add.getByLabel('Description').fill('Bread');
        await add.getByLabel('Price in €').fill('2,29');
        await add.getByRole('button', { name: 'Apply' }).click();

        await page.getByRole('button', { name: 'One amount' }).click();
        await page.getByLabel('Description').fill('Internet');
        await page.getByLabel('Amount in €').fill('40,00');
        await page
            .getByRole('group', { name: 'Split between' })
            .getByRole('button', { name: 'everyone' })
            .click();
        await page.getByRole('button', { name: 'Save' }).click();

        // One receipt is saved, and nothing of the entry is left for the next one.
        const latest = page.getByRole('region', { name: 'Latest receipts' });
        await expect(latest.getByRole('button')).toHaveCount(2); // the receipt and the link below
        await expect(latest.getByRole('button', { name: /Internet/ })).toContainText('40,00 €');
        await page.getByRole('button', { name: 'Manual', exact: true }).click();
        await page.getByRole('button', { name: 'Receipt with items' }).click();
        await expect(page.getByText('The receipt has no items yet')).toBeVisible();
    });

    test('editing a saved receipt has no switch', async ({ page, request }) => {
        const group = await (await request.get(`/api/v1/groups/${token}`)).json();
        const samu = group.members[0].id as number;
        const created = await request.post(`/api/v1/groups/${token}/receipts`, {
            data: {
                paidBy: samu,
                date: '2026-11-10',
                merchant: 'Market',
                source: 'manual',
                detectedTotalCents: null,
                items: [{ label: 'Bread', amountCents: 229, kind: 'item', memberIds: [samu] }],
            },
        });
        const { id } = await created.json();
        await page.goto(`/g/${token}/receipt/${id}/edit`);
        await expect(page.getByRole('heading', { name: 'Split receipt' })).toBeVisible();
        await expect(positions(page)).toHaveCount(1);
        await expect(page.getByRole('button', { name: 'One amount' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Receipt with items' })).toHaveCount(0);
    });

    test('Back leaves an empty receipt without a question, but asks for a receipt with items', async ({
        page,
    }) => {
        // Nothing entered yet: back leaves at once.
        await page.getByRole('button', { name: 'Receipt with items' }).click();
        await expect(page.getByText('The receipt has no items yet')).toBeVisible();
        await page.getByRole('button', { name: 'Back' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // With an item there is something to lose, so the app asks.
        await page.getByRole('button', { name: 'Manual', exact: true }).click();
        await page.getByRole('button', { name: 'Receipt with items' }).click();
        await page.getByRole('button', { name: '+ Add item' }).click();
        const add = page.getByRole('dialog', { name: 'Add item' });
        await add.getByLabel('Description').fill('Bread');
        await add.getByLabel('Price in €').fill('2,29');
        await add.getByRole('button', { name: 'Apply' }).click();
        await expect(positions(page)).toHaveCount(1);
        await page.getByRole('button', { name: 'Back' }).click();
        const confirm = page.getByRole('dialog', { name: 'Discard receipt?' });
        await expect(confirm).toBeVisible();
        await confirm.getByRole('button', { name: 'Discard' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
    });

    test('the app does not save text that is not an amount', async ({ page }) => {
        await page.getByLabel('Description').fill('Electricity');
        await page.getByLabel('Amount in €').fill('lots');
        await page
            .getByRole('group', { name: 'Split between' })
            .getByRole('button', { name: 'everyone' })
            .click();
        await expect(page.getByRole('alert')).toContainText('Enter an amount above zero');
        await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
});
