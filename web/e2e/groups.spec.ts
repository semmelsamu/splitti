// Milestone 4: create a group, open the link on another device, choose a member.

import { type Browser, expect, type Page, test } from '@playwright/test';
import sharp from 'sharp';

import { createGroup } from './helpers/api';

/** A second device: its own browser storage, same phone format. */
async function otherDevice(browser: Browser, baseURL: string | undefined): Promise<Page> {
    const context = await browser.newContext({
        baseURL,
        viewport: { width: 390, height: 844 },
        locale: 'de-DE',
    });
    return context.newPage();
}

async function invitationLink(page: Page): Promise<string> {
    await page.getByRole('button', { name: 'Group settings' }).click();
    const link = (await page.getByTestId('invitation-link').textContent()) ?? '';
    expect(link).toMatch(/\/g\/[A-Za-z0-9_-]{32}$/);
    return link;
}

test.describe('Groups', () => {
    test('create a group, open the link, choose a member', async ({ page, browser, baseURL }) => {
        // --- Device 1: create the group ---------------------------------------
        await page.goto('/');
        await expect(page.getByRole('heading', { name: 'Splitti' })).toBeVisible();
        await expect(page.getByText('No group on this device yet.')).toBeVisible();
        await page.getByRole('button', { name: 'Create group' }).click();

        await expect(page.getByRole('heading', { name: 'Create group' })).toBeVisible();
        const create = page.getByRole('button', { name: 'Create group' });
        await expect(create).toBeDisabled();
        await page.getByLabel('Group name').fill('WG');
        await page.getByLabel('Your name').fill('Samu');
        await page.getByLabel('Name of the new member').fill('Karl');
        await page.getByRole('button', { name: 'Add' }).click();
        await page.getByLabel('Name of the new member').fill('Rosi');
        await page.getByRole('button', { name: 'Add' }).click();
        await page.getByLabel('Name of the new member').fill('Typo');
        await page.getByRole('button', { name: 'Add' }).click();
        await page.getByRole('button', { name: 'Remove Typo' }).click();
        await expect(page.getByText('Typo')).toHaveCount(0);
        await create.click();

        // The group opens. This device is the creator and sees itself as "You".
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(page).toHaveURL(/\/g\/[A-Za-z0-9_-]{32}$/);
        const balances = page.getByRole('region', { name: 'Balances' });
        await expect(balances.getByText('You', { exact: true })).toBeVisible();
        await expect(balances.getByText('Karl')).toBeVisible();
        await expect(balances.getByText('Rosi')).toBeVisible();
        await expect(balances.getByText('settled')).toHaveCount(3);

        const link = await invitationLink(page);

        // --- Device 2: open the link and pick a member -------------------------
        const phone = await otherDevice(browser, baseURL);
        await phone.goto(link);
        await expect(phone.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
        await expect(phone.getByRole('button', { name: 'Samu' })).toBeVisible();
        await expect(phone.getByRole('button', { name: 'Rosi' })).toBeVisible();
        await phone.getByRole('button', { name: 'Karl' }).click();

        await expect(phone.getByRole('heading', { name: 'WG' })).toBeVisible();
        const phoneBalances = phone.getByRole('region', { name: 'Balances' });
        await expect(phoneBalances.getByText('You', { exact: true })).toBeVisible();
        await expect(phoneBalances.getByText('Samu')).toBeVisible();
        await expect(phoneBalances.getByText('Karl')).toHaveCount(0);

        // The device remembers the choice …
        await phone.reload();
        await expect(phone.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(phone.getByRole('heading', { name: 'Who are you?' })).toHaveCount(0);

        // … and lists the group on its start screen.
        await phone.goto('/');
        const entry = phone.getByRole('button', { name: /WG/ });
        await expect(entry).toContainText('3 members · settled');
        await entry.click();
        await expect(phone.getByRole('heading', { name: 'WG' })).toBeVisible();
        await phone.context().close();
    });

    test('a newcomer adds themselves through the link', async ({
        page,
        request,
        browser,
        baseURL,
    }) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);

        await page.goto(`/g/${token}`);
        await page.getByRole('button', { name: "+ I'm new to the group" }).click();
        const dialog = page.getByRole('dialog', { name: "I'm new to the group" });
        await dialog.getByLabel('Your name').fill('Toni');
        await dialog.getByRole('button', { name: 'Join' }).click();

        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(
            page.getByRole('region', { name: 'Balances' }).getByText('You', { exact: true }),
        ).toBeVisible();

        // The others see the new member.
        const other = await otherDevice(browser, baseURL);
        await other.goto(`/g/${token}`);
        await expect(other.getByRole('button', { name: 'Toni' })).toBeVisible();
        await other.context().close();
    });

    test('joining with a name that already exists is refused', async ({ page, request }) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await page.goto(`/g/${token}`);
        await page.getByRole('button', { name: "+ I'm new to the group" }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('Your name').fill('Karl');
        await dialog.getByRole('button', { name: 'Join' }).click();
        await expect(dialog.getByRole('alert')).toHaveText('“Karl” is already in the group.');
    });

    test('an unknown link leads to an explanation, not into a group', async ({ page }) => {
        await page.goto('/g/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
        await expect(page.getByRole('heading', { name: 'Group not found' })).toBeVisible();
        await page.getByRole('button', { name: 'To the start page' }).click();
        await expect(page.getByText('No group on this device yet.')).toBeVisible();
    });

    test('a pasted invite link opens the group', async ({ page, request, baseURL }) => {
        const { token } = await createGroup(request, 'Holiday', ['Samu']);
        await page.goto('/');
        await page.getByRole('button', { name: 'Paste invite link' }).click();
        const dialog = page.getByRole('dialog', { name: 'Paste invite link' });
        await dialog.getByLabel('Invite link').fill('not a link');
        await dialog.getByRole('button', { name: 'Open group' }).click();
        await expect(dialog.getByRole('alert')).toHaveText('That is not a Splitti invite link.');
        await dialog.getByLabel('Invite link').fill(`${baseURL}/g/${token}`);
        await dialog.getByRole('button', { name: 'Open group' }).click();
        await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
        await expect(page.getByText('Holiday')).toBeVisible();
    });
});

test.describe('Group settings', () => {
    let token: string;

    test.beforeEach(async ({ page, request }) => {
        ({ token } = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi']));
        await page.goto(`/g/${token}`);
        await page.getByRole('button', { name: 'Samu' }).click();
        await page.getByRole('button', { name: 'Group settings' }).click();
        await expect(page.getByRole('heading', { name: 'Group settings' })).toBeVisible();
    });

    test('rename the group', async ({ page }) => {
        await page.getByLabel('Group name').fill('Villa Kunterbunt');
        await page.getByRole('button', { name: 'Save' }).click();
        await expect(page.getByRole('status')).toHaveText('Name saved');
        await page.getByRole('button', { name: 'Back' }).click();
        await expect(page.getByRole('heading', { name: 'Villa Kunterbunt' })).toBeVisible();
    });

    test('choose, change and remove the group picture', async ({ page }, testInfo) => {
        const green = testInfo.outputPath('green.jpg');
        const blue = testInfo.outputPath('blue.png');
        await sharp({ create: { width: 800, height: 600, channels: 3, background: '#2e7d32' } })
            .jpeg()
            .toFile(green);
        await sharp({ create: { width: 300, height: 500, channels: 3, background: '#1565c0' } })
            .png()
            .toFile(blue);
        const picture = page.getByRole('img', { name: 'Group picture' });
        const section = page.getByRole('region', { name: 'Group picture' });

        // Without a picture the first letter of the name stands in.
        await expect(picture).toHaveCount(0);
        await expect(section.locator('[data-group-avatar]')).toHaveText('W');

        const choose = async (file: string, button: string) => {
            const chooser = page.waitForEvent('filechooser');
            await section.getByRole('button', { name: button }).click();
            await (await chooser).setFiles(file);
            await expect(page.getByRole('status')).toHaveText('Group picture saved');
        };
        await choose(green, 'Choose picture');
        await expect(picture).toBeVisible();
        // The server cut it to a square, and it really loaded.
        await expect
            .poll(() =>
                picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
            )
            .toEqual([512, 512]);
        const first = await picture.getAttribute('src');

        // It shows in the title bar of the group and in the list of the start page.
        await page.getByRole('button', { name: 'Back' }).click();
        const heading = page.getByRole('heading', { name: 'WG' });
        await expect(heading.locator('img[data-group-avatar]')).toHaveAttribute(
            'src',
            first as string,
        );
        await page.getByRole('button', { name: 'To the start page' }).click();
        const entry = page.getByRole('button', { name: /^WG/ });
        await expect(entry.locator('img[data-group-avatar]')).toHaveAttribute(
            'src',
            first as string,
        );

        // A new picture gets a new address, so no device keeps showing the old one.
        await entry.click();
        await page.getByRole('button', { name: 'Group settings' }).click();
        await choose(blue, 'Change picture');
        await expect(picture).not.toHaveAttribute('src', first as string);

        await section.getByRole('button', { name: 'Remove picture' }).click();
        await expect(page.getByRole('status')).toHaveText('Group picture removed');
        await expect(picture).toHaveCount(0);
        await expect(section.getByRole('button', { name: 'Choose picture' })).toBeVisible();
        await page.getByRole('button', { name: 'Back' }).click();
        await expect(heading.locator('[data-group-avatar]')).toHaveCount(0);

        await page.getByRole('button', { name: 'All receipts and change history' }).click();
        const log = page.getByRole('region', { name: 'Change history' });
        await expect(log).toContainText('You removed the group picture');
        await expect(log).toContainText('You changed the group picture');
    });

    test('a file that is not a picture is refused as the group picture', async ({
        page,
    }, testInfo) => {
        const notAnImage = testInfo.outputPath('note.jpg');
        (await import('node:fs')).writeFileSync(notAnImage, 'not a picture');
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Choose picture' }).click();
        await (await chooser).setFiles(notAnImage);
        await expect(page.getByRole('alert')).toContainText('cannot read this picture');
        await expect(page.getByRole('img', { name: 'Group picture' })).toHaveCount(0);
    });

    test('add, rename and remove a member', async ({ page }) => {
        await page.getByLabel('Name of the new member').fill('Toni');
        await page.getByRole('button', { name: 'Add' }).click();
        await expect(page.getByRole('button', { name: 'Rename Toni' })).toBeVisible();

        await page.getByRole('button', { name: 'Rename Toni' }).click();
        const rename = page.getByRole('dialog', { name: 'Rename Toni' });
        await rename.getByLabel('Name').fill('Antonia');
        await rename.getByRole('button', { name: 'Save' }).click();
        await expect(page.getByRole('button', { name: 'Rename Antonia' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Rename Toni' })).toHaveCount(0);

        await page.getByRole('button', { name: 'Remove Antonia' }).click();
        const confirm = page.getByRole('dialog', { name: 'Remove Antonia?' });
        await confirm.getByRole('button', { name: 'Remove' }).click();
        await expect(page.getByRole('button', { name: 'Rename Antonia' })).toHaveCount(0);
        // Without any entries the member is gone for good, not just hidden.
        await expect(page.getByText('Removed members')).toHaveCount(0);
    });

    test('choose a member color from the palette', async ({ page }) => {
        const dot = page
            .getByRole('button', { name: 'Choose color for Karl' })
            .locator('[data-member-dot]');
        await expect(dot).toHaveCSS('background-color', 'rgb(180, 83, 9)');

        await page.getByRole('button', { name: 'Choose color for Karl' }).click();
        const palette = page.getByRole('dialog', { name: 'Color for Karl' });
        // A fixed set of named colors, the current one marked.
        await expect(palette.getByRole('button')).toHaveCount(13); // 12 colors and "Close"
        await expect(palette.getByRole('button', { name: 'Orange' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
        await palette.getByRole('button', { name: 'Red' }).click();
        await expect(palette).toHaveCount(0);
        await expect(dot).toHaveCSS('background-color', 'rgb(185, 28, 28)');

        // Saved on the server, not just on this screen.
        await page.reload();
        await expect(dot).toHaveCSS('background-color', 'rgb(185, 28, 28)');
        await page.getByRole('button', { name: 'Choose color for Karl' }).click();
        await expect(
            page
                .getByRole('dialog', { name: 'Color for Karl' })
                .getByRole('button', { name: 'Red' }),
        ).toHaveAttribute('aria-pressed', 'true');
    });

    test('you cannot remove yourself', async ({ page }) => {
        await expect(page.getByText('Samu (you)')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Remove Samu' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Remove Karl' })).toBeVisible();
    });

    test('change who this device is', async ({ page }) => {
        await expect(page.getByText('You are Samu')).toBeVisible();
        await page.getByRole('button', { name: 'Change' }).click();
        await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
        await page.getByRole('button', { name: 'Rosi' }).click();
        await expect(page.getByText('You are Rosi')).toBeVisible();
        await page.reload();
        await expect(page.getByText('You are Rosi')).toBeVisible();
    });

    test('remove the group from this device', async ({ page }) => {
        await page.getByRole('button', { name: 'Remove group from this device' }).click();
        const confirm = page.getByRole('dialog', { name: 'Remove group from this device?' });
        await confirm.getByRole('button', { name: 'Remove from this device' }).click();
        await expect(page.getByText('No group on this device yet.')).toBeVisible();
        // The group itself still exists.
        await page.goto(`/g/${token}`);
        await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
    });

    test('“Share link” copies the invite link where there is no share sheet', async ({
        page,
        context,
    }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.getByRole('button', { name: 'Share link' }).click();
        await expect(page.getByRole('status')).toHaveText('Link copied');
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toMatch(new RegExp(`/g/${token}$`));
    });

    test('“Share link” opens the share sheet of the device', async ({ page }) => {
        // Headless Chromium has no share sheet. Replace it and record the call.
        await page.evaluate(() => {
            const w = window as unknown as { shared?: unknown };
            navigator.share = async (data) => {
                w.shared = data;
            };
        });
        await page.getByRole('button', { name: 'Share link' }).click();
        const shared = await page.evaluate(
            () => (window as unknown as { shared?: ShareData }).shared,
        );
        expect(shared?.url).toMatch(new RegExp(`/g/${token}$`));
        expect(shared?.title).toBe('Splitti – WG');
    });
});

test.describe('Title bar of the group overview', () => {
    let token: string;

    test.beforeEach(async ({ page, request }) => {
        ({ token } = await createGroup(request, 'WG', ['Samu', 'Karl']));
        await page.goto(`/g/${token}`);
        await page.getByRole('button', { name: 'Samu' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
    });

    test('the arrow leads back to the start page with the groups of the device', async ({
        page,
    }) => {
        await page.getByRole('button', { name: 'To the start page' }).click();
        await expect(page).toHaveURL(/\/$/);
        await expect(page.getByRole('heading', { name: 'Splitti' })).toBeVisible();
        // The group is in the list and one tap away again.
        await page.getByRole('button', { name: /^WG/ }).click();
        await expect(page.getByRole('region', { name: 'Balances' })).toBeVisible();
    });

    test('a cog leads to the group settings', async ({ page }) => {
        const settings = page.getByRole('button', { name: 'Group settings' });
        await expect(settings.locator('svg.lucide-settings')).toBeVisible();
        await settings.click();
        await expect(page.getByRole('heading', { name: 'Group settings' })).toBeVisible();
    });
});
