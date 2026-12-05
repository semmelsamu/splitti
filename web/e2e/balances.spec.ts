// Milestone 6: balances are right after two receipts and one payment.

import { expect, test } from '@playwright/test';

import { createGroup } from './helpers/api';
import { assign, balanceRow, openGroupAs, positions } from './helpers/ui';

test.describe('Balances and settling up', () => {
    test('balances are right after two receipts and one payment', async ({ page, request }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi', 'Toni']);
        await openGroupAs(page, group.token, 'Samu');
        for (const name of ['You', 'Karl', 'Rosi', 'Toni']) {
            await expect(balanceRow(page, name)).toContainText('settled');
        }

        // --- Receipt 1: Karl pays 40,00 for everyone -----------------------------------
        await page.getByRole('button', { name: 'Manual', exact: true }).click();
        await page.getByLabel('Description').fill('Internet');
        await page.getByLabel('Amount in €').fill('40');
        await page.getByRole('button', { name: /^Paid by You/ }).click();
        await page
            .getByRole('dialog', { name: 'Paid by' })
            .getByRole('button', { name: 'Karl' })
            .click();
        await page
            .getByRole('group', { name: 'Split between' })
            .getByRole('button', { name: 'everyone' })
            .click();
        await page.getByRole('button', { name: 'Save' }).click();

        await expect(balanceRow(page, 'Karl')).toContainText('gets 30,00 €');
        await expect(balanceRow(page, 'You')).toContainText('owe 10,00 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('owes 10,00 €');
        await expect(balanceRow(page, 'Toni')).toContainText('owes 10,00 €');

        // --- Receipt 2: Samu pays 15,00, split unevenly, with a rounding cent ---
        await page.getByRole('button', { name: 'Manual', exact: true }).click();
        await page.getByLabel('Description').fill('Hardware store');
        await page.getByRole('button', { name: 'Receipt with items' }).click();
        for (const [label, price] of [
            ['Paint', '9,00'],
            ['Brush', '5,00'],
            ['Tape', '1,00'],
        ]) {
            await page.getByRole('button', { name: '+ Add item' }).click();
            const add = page.getByRole('dialog', { name: 'Add item' });
            await add.getByLabel('Description').fill(label as string);
            await add.getByLabel('Price in €').fill(price as string);
            await add.getByRole('button', { name: 'Apply' }).click();
        }
        await assign(positions(page).nth(0), 'You', 'Karl', 'Rosi'); // 3,00 each
        await assign(positions(page).nth(1), 'Karl', 'Toni'); // 2,50 each
        await assign(positions(page).nth(2), 'You', 'Karl', 'Rosi'); // 0,33… each, one cent left over
        await page.getByRole('button', { name: 'Save' }).click();

        // Shares of receipt 2: Samu 3,33, Karl 5,84 (gets the odd cent), Rosi 3,33, Toni 2,50.
        await expect(balanceRow(page, 'You')).toContainText('get 1,67 €');
        await expect(balanceRow(page, 'Karl')).toContainText('gets 24,16 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('owes 13,33 €');
        await expect(balanceRow(page, 'Toni')).toContainText('owes 12,50 €');

        // --- Settle up: the proposal ----------------------------------------------
        await page.getByRole('button', { name: 'Settle up' }).click();
        await expect(page.getByRole('heading', { name: 'Settle up' })).toBeVisible();
        await expect(page.getByText('These 3 transfers settle all balances.')).toBeVisible();
        const proposals = page.getByRole('article');
        await expect(proposals).toHaveCount(3);
        await expect(proposals.nth(0)).toContainText('Rosi pays Karl');
        await expect(proposals.nth(0)).toContainText('13,33 €');
        await expect(proposals.nth(1)).toContainText('Toni pays Karl');
        await expect(proposals.nth(1)).toContainText('10,83 €');
        await expect(proposals.nth(2)).toContainText('Toni pays you');
        await expect(proposals.nth(2)).toContainText('1,67 €');

        // --- a payment: Rosi transfers to Karl ----------------------------------
        await proposals.nth(0).getByRole('button', { name: 'Mark as paid' }).click();
        await expect(page.getByRole('status')).toHaveText('Payment recorded');
        await expect(page.getByText('These 2 transfers settle all balances.')).toBeVisible();
        await expect(proposals).toHaveCount(2);

        await page.getByRole('button', { name: 'Back' }).click();
        await expect(balanceRow(page, 'You')).toContainText('get 1,67 €');
        await expect(balanceRow(page, 'Karl')).toContainText('gets 10,83 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('settled');
        await expect(balanceRow(page, 'Toni')).toContainText('owes 12,50 €');

        // The server agrees to the cent, and the balances add up to zero.
        const body = await (await request.get(`/api/v1/groups/${group.token}`)).json();
        const cents = new Map<number, number>(
            body.balances.map((b: { memberId: number; cents: number }) => [b.memberId, b.cents]),
        );
        expect(cents.get(group.ids.Samu as number)).toBe(167);
        expect(cents.get(group.ids.Karl as number)).toBe(1083);
        expect(cents.get(group.ids.Rosi as number)).toBe(0);
        expect(cents.get(group.ids.Toni as number)).toBe(-1250);
        expect([...cents.values()].reduce((a, b) => a + b, 0)).toBe(0);

        // The start screen shows your own balance.
        await page.goto('/');
        await expect(page.getByRole('button', { name: /WG/ })).toContainText(
            '4 members · you get 1,67 €',
        );
    });

    test('the payment appears in the history, and the user can delete it there', async ({
        page,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await request.post(`/api/v1/groups/${group.token}/receipts`, {
            data: {
                paidBy: group.ids.Samu,
                date: '2026-11-10',
                merchant: 'REWE',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    {
                        label: 'Groceries',
                        amountCents: 1630,
                        kind: 'item',
                        memberIds: [group.ids.Samu, group.ids.Karl],
                    },
                ],
            },
        });
        await openGroupAs(page, group.token, 'Karl');
        await expect(balanceRow(page, 'You')).toContainText('owe 8,15 €');

        await page.getByRole('button', { name: 'Settle up' }).click();
        await expect(page.getByText('This transfer settles all balances.')).toBeVisible();
        await expect(page.getByRole('article')).toContainText('You pay Samu');
        await page.getByRole('button', { name: 'Mark as paid' }).click();
        await expect(
            page.getByText('All balances are settled. There is nothing to transfer.'),
        ).toBeVisible();

        await page.getByRole('button', { name: 'Back' }).click();
        await expect(balanceRow(page, 'You')).toContainText('settled');
        await page.getByRole('button', { name: 'All receipts and change history' }).click();

        const log = page.getByRole('region', { name: 'Change history' });
        await expect(log.getByRole('listitem').first()).toContainText(
            'You recorded a payment: Karl to Samu, 8,15 €',
        );
        const payments = page.getByRole('region', { name: 'Payments' });
        await expect(payments).toContainText('You to Samu');
        await expect(payments).toContainText('8,15 €');
        await payments.getByRole('button', { name: 'Delete payment You to Samu' }).click();
        await page
            .getByRole('dialog', { name: 'Delete payment?' })
            .getByRole('button', { name: 'Delete' })
            .click();
        await expect(payments).toContainText('deleted');
        await expect(payments.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
        await expect(log.getByRole('listitem').first()).toContainText('deleted');

        await page.getByRole('button', { name: 'Back' }).click();
        await expect(balanceRow(page, 'You')).toContainText('owe 8,15 €');
    });

    test('record another payment, for example part of the amount', async ({ page, request }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi']);
        await request.post(`/api/v1/groups/${group.token}/receipts`, {
            data: {
                paidBy: group.ids.Samu,
                date: '2026-11-10',
                merchant: 'Drinks',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    {
                        label: 'Drinks',
                        amountCents: 3000,
                        kind: 'item',
                        memberIds: Object.values(group.ids),
                    },
                ],
            },
        });
        await openGroupAs(page, group.token, 'Samu');
        await page.getByRole('button', { name: 'Settle up' }).click();
        await page.getByRole('button', { name: 'Record another payment' }).click();

        const dialog = page.getByRole('dialog', { name: 'Record payment' });
        await dialog.getByLabel('From').selectOption({ label: 'Rosi' });
        await dialog.getByLabel('To').selectOption({ label: 'Rosi' });
        await dialog.getByLabel('Amount in €').fill('4');
        await dialog.getByRole('button', { name: 'Record payment' }).click();
        await expect(dialog.getByRole('alert')).toHaveText('Choose two different people.');

        await dialog.getByLabel('To').selectOption({ label: 'You' });
        await dialog.getByLabel('Amount in €').fill('nothing');
        await dialog.getByRole('button', { name: 'Record payment' }).click();
        await expect(dialog.getByRole('alert')).toContainText('Enter an amount above zero');

        await dialog.getByLabel('Amount in €').fill('4,00');
        await dialog.getByLabel('Date').fill('2026-11-11');
        await dialog.getByRole('button', { name: 'Record payment' }).click();
        await expect(dialog).toHaveCount(0);

        // Rosi owed 10,00 and paid 4,00.
        const proposals = page.getByRole('article');
        await expect(proposals).toHaveCount(2);
        await expect(page.getByRole('main')).toContainText('Karl pays you');
        await expect(page.getByRole('main')).toContainText('10,00 €');
        await expect(page.getByRole('main')).toContainText('Rosi pays you');
        await expect(page.getByRole('main')).toContainText('6,00 €');
        await page.getByRole('button', { name: 'Back' }).click();
        await expect(balanceRow(page, 'Rosi')).toContainText('owes 6,00 €');
        await expect(balanceRow(page, 'You')).toContainText('get 16,00 €');
    });

    test('a removed member with an open balance stays visible in balances and settling up', async ({
        page,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi']);
        await request.post(`/api/v1/groups/${group.token}/receipts`, {
            data: {
                paidBy: group.ids.Samu,
                date: '2026-11-10',
                merchant: 'Pizza',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    {
                        label: 'Pizza',
                        amountCents: 2400,
                        kind: 'item',
                        memberIds: Object.values(group.ids),
                    },
                ],
            },
        });
        // Rosi moves out but still owes her share.
        await request.patch(`/api/v1/groups/${group.token}/members/${group.ids.Rosi}`, {
            data: { active: false },
        });

        await openGroupAs(page, group.token, 'Samu');
        await expect(balanceRow(page, 'Rosi (removed)')).toContainText('owes 8,00 €');
        await page.getByRole('button', { name: 'Settle up' }).click();
        await expect(page.getByRole('main')).toContainText('Rosi pays you');

        // Nobody can select her for new entries.
        await page.getByRole('button', { name: 'Back' }).click();
        await page.getByRole('button', { name: 'Manual', exact: true }).click();
        const chips = page.getByRole('group', { name: 'Split between' });
        await expect(chips.getByRole('button', { name: 'Karl' })).toBeVisible();
        await expect(chips.getByRole('button', { name: 'Rosi' })).toHaveCount(0);
    });
});
