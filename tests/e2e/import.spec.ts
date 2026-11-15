// Taking over a group from Spliit: choose the export file, check the preview,
// import. The file is a real export, see tests/fixtures/spliit/README.md.

import { expect, type Page, test } from '@playwright/test';
import { SPLIIT_EXPORT_FILE, spliitExport } from './helpers/spliit';
import { assign, balanceRow, positions } from './helpers/ui';

/** Opens the import screen from the start screen and hands it a file. */
async function chooseExport(
    page: Page,
    file: string | { name: string; mimeType: string; buffer: Buffer },
    button = 'Exportdatei auswählen',
): Promise<void> {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: button }).click();
    await (await chooser).setFiles(file);
}

async function openImport(page: Page): Promise<void> {
    await page.goto('/');
    await page.getByRole('button', { name: 'Aus Spliit importieren' }).click();
    await expect(page.getByRole('heading', { name: 'Aus Spliit importieren' })).toBeVisible();
}

/** Imports the example group as Karl and waits for its overview. */
async function importAsKarl(page: Page): Promise<void> {
    await openImport(page);
    await chooseExport(page, SPLIIT_EXPORT_FILE);
    await page
        .getByRole('region', { name: 'Wer bist du?' })
        .getByRole('button', { name: /^Karl/ })
        .click();
    await page.getByRole('button', { name: 'Importieren' }).click();
    await expect(page.getByRole('region', { name: 'Salden' })).toBeVisible();
}

test.describe('Import aus Spliit', () => {
    test('Exportdatei wählen, Vorschau prüfen, importieren', async ({ page }) => {
        await openImport(page);
        // The screen says where the file comes from.
        await expect(page.getByRole('region', { name: 'So geht es' })).toContainText(
            '„Als JSON exportieren“',
        );
        await chooseExport(page, SPLIIT_EXPORT_FILE);

        // --- Vorschau --------------------------------------------------------------
        await expect(page.getByRole('heading', { name: 'WG Sonnenallee' })).toBeVisible();
        await expect(page.getByTestId('import-contents')).toHaveText(
            '8 Belege · 2 Zahlungen · 01.10.2026 bis 08.11.2026',
        );
        const who = page.getByRole('region', { name: 'Wer bist du?' });
        await expect(who.getByRole('button')).toHaveText([
            'Samuschuldet 473,98 €',
            'Karlbekommt 982,82 €',
            'Rosischuldet 382,90 €',
            'Tonischuldet 125,94 €',
        ]);
        const notes = page.getByRole('region', { name: 'Hinweise' }).getByRole('listitem');
        await expect(notes).toHaveCount(2);
        await expect(notes.nth(0)).toContainText('3 ungleich geteilte Ausgaben');
        await expect(notes.nth(1)).toContainText('Rundungscent');

        // Nothing is imported before the device says who it is.
        const run = page.getByRole('button', { name: 'Importieren' });
        await expect(run).toBeDisabled();
        const karl = who.getByRole('button', { name: /^Karl/ });
        await karl.click();
        await expect(karl).toHaveAttribute('aria-pressed', 'true');
        await expect(who.getByRole('button', { name: /^Samu/ })).toHaveAttribute(
            'aria-pressed',
            'false',
        );
        await run.click();

        // --- die neue Gruppe ------------------------------------------------------
        await expect(page).toHaveURL(/\/g\/[A-Za-z0-9_-]{32}$/);
        await expect(page.getByRole('heading', { name: 'WG Sonnenallee' })).toBeVisible();
        // The device is Karl: no "Wer bist du?" in between.
        await expect(balanceRow(page, 'Du')).toContainText('bekommst 982,82 €');
        await expect(balanceRow(page, 'Samu')).toContainText('schuldet 473,98 €');
        await expect(balanceRow(page, 'Rosi')).toContainText('schuldet 382,90 €');
        await expect(balanceRow(page, 'Toni')).toContainText('schuldet 125,94 €');
        const latest = page.getByRole('region', { name: 'Letzte Belege' });
        await expect(latest.getByRole('button').first()).toContainText('Getränkemarkt');
        await expect(latest.getByRole('button').first()).toContainText(
            '02.11. · bezahlt von Samu · manuell',
        );

        // --- ein ungleich geteilter Beleg -----------------------------------------
        await page.getByRole('button', { name: 'Alle Belege und Änderungsverlauf' }).click();
        const all = page.getByRole('region', { name: 'Alle Belege' });
        await expect(all.getByRole('link')).toHaveCount(8);
        await all.getByRole('link', { name: /Ferienhaus Ostsee/ }).click();
        await expect(page.getByRole('heading', { name: 'Ferienhaus Ostsee' })).toBeVisible();
        await expect(page.getByTestId('receipt-total')).toHaveText('640,00 €');
        await expect(
            page.getByRole('list', { name: 'Positionen' }).getByRole('listitem'),
        ).toHaveText(['je 2 AnteileDu, Samu426,67 €', 'je 1 AnteilRosi, Toni213,33 €']);
        const shares = page.getByRole('region', { name: 'Anteile' });
        await expect(shares).toContainText('Rosi106,6');
        await expect(shares).toContainText('Samu213,3');
        // Karl entered it in Spliit, and this device is Karl.
        await expect(
            page.getByRole('region', { name: 'Verlauf' }).getByRole('listitem'),
        ).toHaveText([/Du hast den Beleg in Spliit angelegt$/]);

        // --- Rückzahlungen sind Zahlungen, der Import steht im Verlauf --------------
        await page.getByRole('button', { name: 'Zurück' }).click();
        await page.getByRole('button', { name: 'Alle Belege und Änderungsverlauf' }).click();
        const payments = page.getByRole('region', { name: 'Zahlungen' });
        await expect(payments).toContainText('Rosi an dich');
        await expect(payments).toContainText('08.11.2026');
        await expect(payments).toContainText('100,00 €');
        await expect(payments).toContainText('Toni an dich');
        await expect(payments).toContainText('150,00 €');
        await expect(
            page.getByRole('region', { name: 'Änderungsverlauf' }).getByRole('listitem').first(),
        ).toContainText('Du hast die Gruppe aus Spliit importiert: 8 Belege, 2 Zahlungen');

        // --- die Gruppe steht auf dem Startscreen --------------------------------
        await page.goto('/');
        await expect(page.getByRole('button', { name: /WG Sonnenallee/ })).toContainText(
            '4 Mitglieder · du bekommst 982,82 €',
        );
    });

    test('ein importierter Beleg lässt sich ändern wie jeder andere', async ({ page }) => {
        await importAsKarl(page);
        await page.getByRole('button', { name: 'Alle Belege und Änderungsverlauf' }).click();
        await page
            .getByRole('region', { name: 'Alle Belege' })
            .getByRole('link', { name: /Pizza/ })
            .click();
        await expect(page.getByTestId('receipt-total')).toHaveText('25,00 €');

        await page.getByRole('button', { name: 'Bearbeiten' }).click();
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await expect(positions(page)).toHaveCount(1);
        // Toni had a slice as well.
        await assign(positions(page).nth(0), 'Toni');
        await page.getByRole('button', { name: 'Speichern' }).click();

        await expect(page.getByRole('heading', { name: 'Pizza' })).toBeVisible();
        const shares = page.getByRole('region', { name: 'Anteile' });
        for (const share of ['Du6,25 €', 'Samu6,25 €', 'Rosi6,25 €', 'Toni6,25 €']) {
            await expect(shares).toContainText(share);
        }
        await expect(
            page.getByRole('region', { name: 'Verlauf' }).getByRole('listitem'),
        ).toHaveText([/Rosi hat den Beleg in Spliit angelegt$/, /Du hast „Pizza“ neu zugeordnet$/]);

        // Toni now owes 6,25 € more.
        await page.getByRole('button', { name: 'Zurück' }).click();
        await expect(balanceRow(page, 'Toni')).toContainText('schuldet 132,19 €');
    });

    test('begleichen rechnet mit den importierten Salden', async ({ page }) => {
        await importAsKarl(page);
        await page.getByRole('button', { name: 'Begleichen' }).click();
        const transfers = page.getByRole('article');
        await expect(transfers).toHaveCount(3);
        for (const text of ['473,98 €', '382,90 €', '125,94 €']) {
            await expect(page.getByRole('main')).toContainText(text);
        }
    });

    test('eine falsche Datei wird mit einer Meldung abgelehnt', async ({ page }) => {
        await openImport(page);

        // The other export of Spliit.
        await chooseExport(page, {
            name: 'Spliit Export - WG Sonnenallee - 2026-11-15.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from('﻿"Date","Description","Category"\n"2026-10-01","Miete",""\n'),
        });
        await expect(page.getByRole('alert')).toHaveText(
            'Die Datei ist kein JSON. Spliit bietet zwei Exporte an; gebraucht wird „Als JSON exportieren“.',
        );

        // JSON, but not from Spliit.
        await chooseExport(page, {
            name: 'manifest.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify({ name: 'Splitti', icons: [] })),
        });
        await expect(page.getByRole('alert')).toContainText(
            'Das ist keine Exportdatei von Spliit.',
        );
        await expect(page.getByRole('button', { name: 'Importieren' })).toHaveCount(0);

        // The right file after all: the message is gone.
        await chooseExport(page, SPLIIT_EXPORT_FILE);
        await expect(page.getByRole('heading', { name: 'WG Sonnenallee' })).toBeVisible();
        await expect(page.getByRole('alert')).toHaveCount(0);
    });

    test('„Andere Datei“ ersetzt die Vorschau und fragt neu, wer man ist', async ({ page }) => {
        await openImport(page);
        await chooseExport(page, SPLIIT_EXPORT_FILE);
        const who = page.getByRole('region', { name: 'Wer bist du?' });
        await who.getByRole('button', { name: /^Karl/ }).click();
        await expect(page.getByRole('button', { name: 'Importieren' })).toBeEnabled();

        // Another group: a flat of two in dollars, with a name too long for Splitti.
        const other = spliitExport();
        other.name = 'Wohngemeinschaft am Kottbusser Damm, Vorderhaus';
        other.currency = '$';
        other.currencyCode = 'USD';
        other.participants = other.participants.slice(0, 2);
        const [samu, karl] = other.participants.map((p: { id: string }) => p.id);
        other.expenses = [
            {
                ...other.expenses[0],
                title: 'Internet',
                amount: 3999,
                paidById: samu,
                paidFor: [
                    { participantId: samu, shares: 100 },
                    { participantId: karl, shares: 100 },
                ],
            },
        ];
        other.activities = [];
        await chooseExport(
            page,
            {
                name: 'Spliit Export - 2026-11-16.json',
                mimeType: 'application/json',
                buffer: Buffer.from(JSON.stringify(other)),
            },
            'Andere Datei',
        );

        await expect(
            page.getByRole('heading', { name: 'Wohngemeinschaft am Kottbusser Damm, Vo…' }),
        ).toBeVisible();
        await expect(page.getByTestId('import-contents')).toHaveText(
            '1 Beleg · 0 Zahlungen · 01.10.2026',
        );
        await expect(who.getByRole('button')).toHaveCount(2);
        await expect(who.getByRole('button', { pressed: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Importieren' })).toBeDisabled();
        const notes = page.getByRole('region', { name: 'Hinweise' });
        await expect(notes).toContainText('Spliit führt die Gruppe in USD.');
        await expect(notes).toContainText('Der Name der Gruppe ist zu lang');
        await expect(notes).toContainText('Rundungscent');
    });

    test('der Einladungslink der importierten Gruppe führt andere zu „Wer bist du?“', async ({
        page,
        browser,
        baseURL,
    }) => {
        await importAsKarl(page);
        await page.getByRole('button', { name: 'Gruppeneinstellungen' }).click();
        const link = (await page.getByTestId('invitation-link').textContent()) ?? '';
        expect(link).toMatch(/\/g\/[A-Za-z0-9_-]{32}$/);

        const context = await browser.newContext({
            baseURL,
            viewport: { width: 390, height: 844 },
            locale: 'de-DE',
        });
        const phone = await context.newPage();
        await phone.goto(link);
        await expect(phone.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
        for (const name of ['Samu', 'Karl', 'Rosi', 'Toni']) {
            await expect(phone.getByRole('button', { name, exact: true })).toBeVisible();
        }
        await phone.getByRole('button', { name: 'Toni', exact: true }).click();
        await expect(balanceRow(phone, 'Du')).toContainText('schuldest 125,94 €');
        await context.close();
    });
});
