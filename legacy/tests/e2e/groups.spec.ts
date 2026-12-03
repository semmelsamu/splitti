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
    await page.getByRole('button', { name: 'Gruppeneinstellungen' }).click();
    const link = (await page.getByTestId('invitation-link').textContent()) ?? '';
    expect(link).toMatch(/\/g\/[A-Za-z0-9_-]{32}$/);
    return link;
}

test.describe('Gruppen', () => {
    test('Gruppe anlegen, Link öffnen, Mitglied wählen', async ({ page, browser, baseURL }) => {
        // --- Device 1: create the group ---------------------------------------
        await page.goto('/');
        await expect(page.getByRole('heading', { name: 'Splitti' })).toBeVisible();
        await expect(page.getByText('Noch keine Gruppe auf diesem Gerät.')).toBeVisible();
        await page.getByRole('button', { name: 'Gruppe erstellen' }).click();

        await expect(page.getByRole('heading', { name: 'Gruppe erstellen' })).toBeVisible();
        const create = page.getByRole('button', { name: 'Gruppe erstellen' });
        await expect(create).toBeDisabled();
        await page.getByLabel('Name der Gruppe').fill('WG');
        await page.getByLabel('Dein Name').fill('Samu');
        await page.getByLabel('Name des neuen Mitglieds').fill('Karl');
        await page.getByRole('button', { name: 'Hinzufügen' }).click();
        await page.getByLabel('Name des neuen Mitglieds').fill('Rosi');
        await page.getByRole('button', { name: 'Hinzufügen' }).click();
        await page.getByLabel('Name des neuen Mitglieds').fill('Verschrieben');
        await page.getByRole('button', { name: 'Hinzufügen' }).click();
        await page.getByRole('button', { name: 'Verschrieben entfernen' }).click();
        await expect(page.getByText('Verschrieben')).toHaveCount(0);
        await create.click();

        // The group opens; this device is the creator and sees itself as "Du".
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(page).toHaveURL(/\/g\/[A-Za-z0-9_-]{32}$/);
        const balances = page.getByRole('region', { name: 'Salden' });
        await expect(balances.getByText('Du', { exact: true })).toBeVisible();
        await expect(balances.getByText('Karl')).toBeVisible();
        await expect(balances.getByText('Rosi')).toBeVisible();
        await expect(balances.getByText('ausgeglichen')).toHaveCount(3);

        const link = await invitationLink(page);

        // --- Device 2: open the link and pick a member -------------------------
        const phone = await otherDevice(browser, baseURL);
        await phone.goto(link);
        await expect(phone.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
        await expect(phone.getByRole('button', { name: 'Samu' })).toBeVisible();
        await expect(phone.getByRole('button', { name: 'Rosi' })).toBeVisible();
        await phone.getByRole('button', { name: 'Karl' }).click();

        await expect(phone.getByRole('heading', { name: 'WG' })).toBeVisible();
        const phoneBalances = phone.getByRole('region', { name: 'Salden' });
        await expect(phoneBalances.getByText('Du', { exact: true })).toBeVisible();
        await expect(phoneBalances.getByText('Samu')).toBeVisible();
        await expect(phoneBalances.getByText('Karl')).toHaveCount(0);

        // The device remembers the choice …
        await phone.reload();
        await expect(phone.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(phone.getByRole('heading', { name: 'Wer bist du?' })).toHaveCount(0);

        // … and lists the group on its start screen.
        await phone.goto('/');
        const entry = phone.getByRole('button', { name: /WG/ });
        await expect(entry).toContainText('3 Mitglieder · ausgeglichen');
        await entry.click();
        await expect(phone.getByRole('heading', { name: 'WG' })).toBeVisible();
        await phone.context().close();
    });

    test('wer neu ist, legt sich über den Link selbst an', async ({
        page,
        request,
        browser,
        baseURL,
    }) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);

        await page.goto(`/g/${token}`);
        await page.getByRole('button', { name: '+ Ich bin neu in der Gruppe' }).click();
        const dialog = page.getByRole('dialog', { name: 'Ich bin neu in der Gruppe' });
        await dialog.getByLabel('Dein Name').fill('Toni');
        await dialog.getByRole('button', { name: 'Beitreten' }).click();

        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
        await expect(
            page.getByRole('region', { name: 'Salden' }).getByText('Du', { exact: true }),
        ).toBeVisible();

        // The others see the new member.
        const other = await otherDevice(browser, baseURL);
        await other.goto(`/g/${token}`);
        await expect(other.getByRole('button', { name: 'Toni' })).toBeVisible();
        await other.context().close();
    });

    test('ein Name, den es schon gibt, wird beim Beitreten abgelehnt', async ({
        page,
        request,
    }) => {
        const { token } = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await page.goto(`/g/${token}`);
        await page.getByRole('button', { name: '+ Ich bin neu in der Gruppe' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('Dein Name').fill('Karl');
        await dialog.getByRole('button', { name: 'Beitreten' }).click();
        await expect(dialog.getByRole('alert')).toHaveText('„Karl“ gibt es in der Gruppe schon.');
    });

    test('ein unbekannter Link führt zu einer Erklärung, nicht in eine Gruppe', async ({
        page,
    }) => {
        await page.goto('/g/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
        await expect(page.getByRole('heading', { name: 'Gruppe nicht gefunden' })).toBeVisible();
        await page.getByRole('button', { name: 'Zur Startseite' }).click();
        await expect(page.getByText('Noch keine Gruppe auf diesem Gerät.')).toBeVisible();
    });

    test('ein eingefügter Einladungslink öffnet die Gruppe', async ({ page, request, baseURL }) => {
        const { token } = await createGroup(request, 'Urlaub', ['Samu']);
        await page.goto('/');
        await page.getByRole('button', { name: 'Einladungslink einfügen' }).click();
        const dialog = page.getByRole('dialog', { name: 'Einladungslink einfügen' });
        await dialog.getByLabel('Einladungslink').fill('kein link');
        await dialog.getByRole('button', { name: 'Gruppe öffnen' }).click();
        await expect(dialog.getByRole('alert')).toHaveText(
            'Das ist kein Einladungslink von Splitti.',
        );
        await dialog.getByLabel('Einladungslink').fill(`${baseURL}/g/${token}`);
        await dialog.getByRole('button', { name: 'Gruppe öffnen' }).click();
        await expect(page.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
        await expect(page.getByText('Urlaub')).toBeVisible();
    });
});

test.describe('Gruppeneinstellungen', () => {
    let token: string;

    test.beforeEach(async ({ page, request }) => {
        ({ token } = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi']));
        await page.goto(`/g/${token}`);
        await page.getByRole('button', { name: 'Samu' }).click();
        await page.getByRole('button', { name: 'Gruppeneinstellungen' }).click();
        await expect(page.getByRole('heading', { name: 'Gruppeneinstellungen' })).toBeVisible();
    });

    test('Gruppe umbenennen', async ({ page }) => {
        await page.getByLabel('Name der Gruppe').fill('Villa Kunterbunt');
        await page.getByRole('button', { name: 'Speichern' }).click();
        await expect(page.getByRole('status')).toHaveText('Name gespeichert');
        await page.getByRole('button', { name: 'Zurück' }).click();
        await expect(page.getByRole('heading', { name: 'Villa Kunterbunt' })).toBeVisible();
    });

    test('Gruppenbild wählen, ändern und entfernen', async ({ page }, testInfo) => {
        const green = testInfo.outputPath('gruen.jpg');
        const blue = testInfo.outputPath('blau.png');
        await sharp({ create: { width: 800, height: 600, channels: 3, background: '#2e7d32' } })
            .jpeg()
            .toFile(green);
        await sharp({ create: { width: 300, height: 500, channels: 3, background: '#1565c0' } })
            .png()
            .toFile(blue);
        const picture = page.getByRole('img', { name: 'Gruppenbild' });
        const section = page.getByRole('region', { name: 'Gruppenbild' });

        // Without a picture the first letter of the name stands in.
        await expect(picture).toHaveCount(0);
        await expect(section.locator('[data-group-avatar]')).toHaveText('W');

        const choose = async (file: string, button: string) => {
            const chooser = page.waitForEvent('filechooser');
            await section.getByRole('button', { name: button }).click();
            await (await chooser).setFiles(file);
            await expect(page.getByRole('status')).toHaveText('Gruppenbild gespeichert');
        };
        await choose(green, 'Bild wählen');
        await expect(picture).toBeVisible();
        // The server cut it to a square, and it really loaded.
        await expect
            .poll(() =>
                picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
            )
            .toEqual([512, 512]);
        const first = await picture.getAttribute('src');

        // It shows in the title bar of the group and in the list of the start page.
        await page.getByRole('button', { name: 'Zurück' }).click();
        const heading = page.getByRole('heading', { name: 'WG' });
        await expect(heading.locator('img[data-group-avatar]')).toHaveAttribute(
            'src',
            first as string,
        );
        await page.getByRole('button', { name: 'Zur Startseite' }).click();
        const entry = page.getByRole('button', { name: /^WG/ });
        await expect(entry.locator('img[data-group-avatar]')).toHaveAttribute(
            'src',
            first as string,
        );

        // A new picture gets a new address, so no device keeps showing the old one.
        await entry.click();
        await page.getByRole('button', { name: 'Gruppeneinstellungen' }).click();
        await choose(blue, 'Bild ändern');
        await expect(picture).not.toHaveAttribute('src', first as string);

        await section.getByRole('button', { name: 'Bild entfernen' }).click();
        await expect(page.getByRole('status')).toHaveText('Gruppenbild entfernt');
        await expect(picture).toHaveCount(0);
        await expect(section.getByRole('button', { name: 'Bild wählen' })).toBeVisible();
        await page.getByRole('button', { name: 'Zurück' }).click();
        await expect(heading.locator('[data-group-avatar]')).toHaveCount(0);

        await page.getByRole('button', { name: 'Alle Belege und Änderungsverlauf' }).click();
        const log = page.getByRole('region', { name: 'Änderungsverlauf' });
        await expect(log).toContainText('Du hast das Gruppenbild entfernt');
        await expect(log).toContainText('Du hast das Gruppenbild geändert');
    });

    test('eine Datei, die kein Bild ist, wird als Gruppenbild abgelehnt', async ({
        page,
    }, testInfo) => {
        const notAnImage = testInfo.outputPath('notiz.jpg');
        (await import('node:fs')).writeFileSync(notAnImage, 'kein Bild');
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Bild wählen' }).click();
        await (await chooser).setFiles(notAnImage);
        await expect(page.getByRole('alert')).toContainText('konnte nicht gelesen werden');
        await expect(page.getByRole('img', { name: 'Gruppenbild' })).toHaveCount(0);
    });

    test('Mitglied hinzufügen, umbenennen und entfernen', async ({ page }) => {
        await page.getByLabel('Name des neuen Mitglieds').fill('Toni');
        await page.getByRole('button', { name: 'Hinzufügen' }).click();
        await expect(page.getByRole('button', { name: 'Toni umbenennen' })).toBeVisible();

        await page.getByRole('button', { name: 'Toni umbenennen' }).click();
        const rename = page.getByRole('dialog', { name: 'Toni umbenennen' });
        await rename.getByLabel('Name').fill('Antonia');
        await rename.getByRole('button', { name: 'Speichern' }).click();
        await expect(page.getByRole('button', { name: 'Antonia umbenennen' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Toni umbenennen' })).toHaveCount(0);

        await page.getByRole('button', { name: 'Antonia entfernen' }).click();
        const confirm = page.getByRole('dialog', { name: 'Antonia entfernen?' });
        await confirm.getByRole('button', { name: 'Entfernen' }).click();
        await expect(page.getByRole('button', { name: 'Antonia umbenennen' })).toHaveCount(0);
        // Without any entries the member is gone for good, not just hidden.
        await expect(page.getByText('Entfernte Mitglieder')).toHaveCount(0);
    });

    test('Farbe eines Mitglieds aus der Palette wählen', async ({ page }) => {
        const dot = page
            .getByRole('button', { name: 'Farbe von Karl wählen' })
            .locator('[data-member-dot]');
        await expect(dot).toHaveCSS('background-color', 'rgb(180, 83, 9)');

        await page.getByRole('button', { name: 'Farbe von Karl wählen' }).click();
        const palette = page.getByRole('dialog', { name: 'Farbe von Karl' });
        // A fixed set of named colours, the current one marked.
        await expect(palette.getByRole('button')).toHaveCount(13); // 12 colours and "Schließen"
        await expect(palette.getByRole('button', { name: 'Orange' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
        await palette.getByRole('button', { name: 'Rot' }).click();
        await expect(palette).toHaveCount(0);
        await expect(dot).toHaveCSS('background-color', 'rgb(185, 28, 28)');

        // Saved on the server, not just on this screen.
        await page.reload();
        await expect(dot).toHaveCSS('background-color', 'rgb(185, 28, 28)');
        await page.getByRole('button', { name: 'Farbe von Karl wählen' }).click();
        await expect(
            page
                .getByRole('dialog', { name: 'Farbe von Karl' })
                .getByRole('button', { name: 'Rot' }),
        ).toHaveAttribute('aria-pressed', 'true');
    });

    test('sich selbst kann man nicht entfernen', async ({ page }) => {
        await expect(page.getByText('Samu (du)')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Samu entfernen' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Karl entfernen' })).toBeVisible();
    });

    test('eigene Zuordnung ändern', async ({ page }) => {
        await expect(page.getByText('Du bist Samu')).toBeVisible();
        await page.getByRole('button', { name: 'Ändern' }).click();
        await expect(page.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
        await page.getByRole('button', { name: 'Rosi' }).click();
        await expect(page.getByText('Du bist Rosi')).toBeVisible();
        await page.reload();
        await expect(page.getByText('Du bist Rosi')).toBeVisible();
    });

    test('Gruppe von diesem Gerät entfernen', async ({ page }) => {
        await page.getByRole('button', { name: 'Gruppe von diesem Gerät entfernen' }).click();
        const confirm = page.getByRole('dialog', { name: 'Gruppe von diesem Gerät entfernen?' });
        await confirm.getByRole('button', { name: 'Von diesem Gerät entfernen' }).click();
        await expect(page.getByText('Noch keine Gruppe auf diesem Gerät.')).toBeVisible();
        // The group itself still exists.
        await page.goto(`/g/${token}`);
        await expect(page.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
    });

    test('„Link teilen“ kopiert den Einladungslink, wo es kein Teilen-Menü gibt', async ({
        page,
        context,
    }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.getByRole('button', { name: 'Link teilen' }).click();
        await expect(page.getByRole('status')).toHaveText('Link kopiert');
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toMatch(new RegExp(`/g/${token}$`));
    });

    test('„Link teilen“ öffnet das Teilen-Menü des Geräts', async ({ page }) => {
        // Headless Chromium has no share sheet; stand in for it and record the call.
        await page.evaluate(() => {
            const w = window as unknown as { shared?: unknown };
            navigator.share = async (data) => {
                w.shared = data;
            };
        });
        await page.getByRole('button', { name: 'Link teilen' }).click();
        const shared = await page.evaluate(
            () => (window as unknown as { shared?: ShareData }).shared,
        );
        expect(shared?.url).toMatch(new RegExp(`/g/${token}$`));
        expect(shared?.title).toBe('Splitti – WG');
    });
});

test.describe('Titelleiste der Gruppenübersicht', () => {
    let token: string;

    test.beforeEach(async ({ page, request }) => {
        ({ token } = await createGroup(request, 'WG', ['Samu', 'Karl']));
        await page.goto(`/g/${token}`);
        await page.getByRole('button', { name: 'Samu' }).click();
        await expect(page.getByRole('heading', { name: 'WG' })).toBeVisible();
    });

    test('der Pfeil führt zurück zur Startseite mit den Gruppen des Geräts', async ({ page }) => {
        await page.getByRole('button', { name: 'Zur Startseite' }).click();
        await expect(page).toHaveURL(/\/$/);
        await expect(page.getByRole('heading', { name: 'Splitti' })).toBeVisible();
        // The group is in the list and one tap away again.
        await page.getByRole('button', { name: /^WG/ }).click();
        await expect(page.getByRole('region', { name: 'Salden' })).toBeVisible();
    });

    test('ein Zahnrad führt zu den Gruppeneinstellungen', async ({ page }) => {
        const settings = page.getByRole('button', { name: 'Gruppeneinstellungen' });
        await expect(settings.locator('svg.lucide-settings')).toBeVisible();
        await settings.click();
        await expect(page.getByRole('heading', { name: 'Gruppeneinstellungen' })).toBeVisible();
    });
});
