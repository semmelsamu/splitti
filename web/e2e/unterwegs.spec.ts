// Milestone 6: on the way. The server lives in the home network; away from it
// the app starts from the service worker, shows the balances of the last state
// and collects photos and entries. Back in the home network both reach the
// group exactly once, also when an upload breaks off and is sent again.

import fs from 'node:fs';
import path from 'node:path';
import {
    type APIRequestContext,
    type BrowserContext,
    expect,
    type Locator,
    type Page,
    type Route,
    test,
} from '@playwright/test';
import { as, createGroup, type TestGroup } from './helpers/api';
import {
    assign,
    balanceRow,
    expectNoSidewaysScroll,
    expectTouchTargets,
    openGroupAs,
    pickFromGallery,
    positions,
    SCAN_TIMEOUT,
    serviceWorkerInCharge,
} from './helpers/ui';

const PHOTO_A = path.resolve('../tests/fixtures/receipts/kaufland-a.png');
const OFFLINE_HINT =
    'Keine Verbindung zum Server. Unterwegs siehst du den letzten Stand und kannst Fotos und Einträge vormerken.';

// --- the network ---------------------------------------------------------------

const toServer = (url: URL) => url.pathname.startsWith('/api/') || url.pathname === '/up';
const cutOff = (route: Route) => route.abort('internetdisconnected');

/** No network at all, and in particular no way to the API and to /up. */
async function goOffline(context: BrowserContext): Promise<void> {
    await context.route(toServer, cutOff);
    await context.setOffline(true);
}

async function goOnline(context: BrowserContext): Promise<void> {
    await context.unroute(toServer, cutOff);
    await context.setOffline(false);
}

// --- the server ------------------------------------------------------------------

interface Receipt {
    id: number;
    merchant: string;
    totalCents: number;
    hasImage: boolean;
    source: string;
    deletedAt: string | null;
}

async function receiptsOf(request: APIRequestContext, token: string): Promise<Receipt[]> {
    const response = await request.get(`/api/v1/groups/${token}/receipts`);
    expect(response.status()).toBe(200);
    return (await response.json()).receipts;
}

/** Balance in cents by member name, as the server calculates it. */
async function balancesOf(
    request: APIRequestContext,
    group: TestGroup,
): Promise<Record<string, number>> {
    const data = await (await request.get(`/api/v1/groups/${group.token}`)).json();
    const names = Object.fromEntries(Object.entries(group.ids).map(([name, id]) => [id, name]));
    return Object.fromEntries(
        data.balances.map((balance: { memberId: number; cents: number }) => [
            names[balance.memberId],
            balance.cents,
        ]),
    );
}

async function saveReceipt(
    request: APIRequestContext,
    group: TestGroup,
    merchant: string,
    amountCents: number,
    paidBy: number,
    memberIds: number[],
): Promise<void> {
    const saved = await request.post(`/api/v1/groups/${group.token}/receipts`, {
        data: {
            paidBy,
            date: '2026-11-10',
            merchant,
            source: 'manual',
            detectedTotalCents: null,
            items: [{ label: 'Einkauf', amountCents, kind: 'item', memberIds }],
        },
        headers: as(paidBy),
    });
    expect(saved.status()).toBe(201);
}

/**
 * A group with two receipts and a payment. Samu paid 30,00 for three and 6,00
 * for two; Karl paid him 5,00: Samu +18,00, Karl −8,00, Rosi −10,00.
 */
async function groupWithEntries(request: APIRequestContext): Promise<TestGroup> {
    const group = await createGroup(request, 'WG', ['Samu', 'Karl', 'Rosi']);
    const { Samu, Karl, Rosi } = group.ids as Record<string, number>;
    await saveReceipt(request, group, 'REWE', 3000, Samu as number, [
        Samu as number,
        Karl as number,
        Rosi as number,
    ]);
    await saveReceipt(request, group, 'Markt', 600, Samu as number, [
        Samu as number,
        Karl as number,
    ]);
    const payment = await request.post(`/api/v1/groups/${group.token}/payments`, {
        data: { from: Karl, to: Samu, amountCents: 500, date: '2026-11-12' },
        headers: as(Karl as number),
    });
    expect(payment.status()).toBe(201);
    return group;
}

// --- the device ---------------------------------------------------------------------

/** What the device keeps in IndexedDB: every database with its stores and their records. */
async function deviceStorage(page: Page): Promise<Record<string, Record<string, unknown[]>>> {
    return page.evaluate(async () => {
        const kept: Record<string, Record<string, unknown[]>> = {};
        for (const { name } of await indexedDB.databases()) {
            if (!name) continue;
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open(name);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            const stores: Record<string, unknown[]> = {};
            for (const store of Array.from(db.objectStoreNames)) {
                stores[store] = await new Promise<unknown[]>((resolve, reject) => {
                    const request = db.transaction(store, 'readonly').objectStore(store).getAll();
                    request.onsuccess = () =>
                        // Photos do not survive the way out of the page; their size is enough.
                        resolve(
                            request.result.map((row: Record<string, unknown>) =>
                                row.photo instanceof Blob
                                    ? { ...row, photo: { size: row.photo.size } }
                                    : row,
                            ),
                        );
                    request.onerror = () => reject(request.error);
                });
            }
            db.close();
            kept[name] = stores;
        }
        return kept;
    });
}

/** The three stores of the app's own database. */
async function keptByApp(
    page: Page,
): Promise<{ states: unknown[]; queue: unknown[]; scans: unknown[] }> {
    const { states = [], queue = [], scans = [] } = (await deviceStorage(page)).splitti ?? {};
    return { states, queue, scans };
}

/** Changes a queued entry behind the back of the app, as if the group had changed meanwhile. */
async function tamperQueuedEntry(page: Page, label: string, paidBy: number): Promise<void> {
    await page.evaluate(
        async ([wanted, payer]) => {
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open('splitti');
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            await new Promise<void>((resolve, reject) => {
                const transaction = db.transaction('queue', 'readwrite');
                const store = transaction.objectStore('queue');
                const all = store.getAll();
                all.onsuccess = () => {
                    for (const row of all.result) {
                        if (row.kind === 'entry' && row.entry.label === wanted) {
                            store.put({ ...row, entry: { ...row.entry, paidBy: payer } });
                        }
                    }
                };
                transaction.oncomplete = () => resolve();
                transaction.onerror = () => reject(transaction.error);
            });
            db.close();
        },
        [label, paidBy] as const,
    );
}

/** Opens the group in the home network, so the device has the app and the last state. */
async function atHome(page: Page, token: string, name: string): Promise<void> {
    await openGroupAs(page, token, name);
    await serviceWorkerInCharge(page);
}

/** Starts the app without network: it comes from the service worker and opens the away mode. */
async function startAway(context: BrowserContext, page: Page): Promise<void> {
    await goOffline(context);
    await page.goto('/');
    await expect(page).toHaveURL(/\/unterwegs$/);
    await expect(page.getByRole('heading', { name: 'Unterwegs', level: 1 })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: OFFLINE_HINT })).toBeVisible();
}

const groupOnAway = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const awayBalance = (section: Locator, name: string) =>
    section
        .getByTestId('away-balance')
        .filter({ has: section.page().getByText(name, { exact: true }) });
const queuedRows = (scope: Page | Locator) => scope.getByTestId('queued');

async function queuePhoto(page: Page, group: string): Promise<void> {
    await groupOnAway(page, group).getByRole('button', { name: 'Foto vormerken' }).click();
    await expect(page.getByRole('heading', { name: 'Foto vormerken' })).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Aus Galerie' }).click();
    await (await chooser).setFiles(PHOTO_A);
    await expect(page.getByRole('img', { name: 'Das gewählte Foto' })).toBeVisible();
    await page.getByRole('button', { name: 'Vormerken', exact: true }).click();
    await expect(page).toHaveURL(/\/unterwegs$/);
}

async function queueEntry(
    page: Page,
    group: string,
    entry: { label: string; amount: string; sharedBy: string[] },
): Promise<void> {
    await groupOnAway(page, group).getByRole('button', { name: 'Eintrag vormerken' }).click();
    await expect(page.getByRole('heading', { name: 'Eintrag vormerken' })).toBeVisible();
    await page.getByLabel('Bezeichnung').fill(entry.label);
    await page.getByLabel('Betrag in €').fill(entry.amount);
    await page.getByLabel('Datum').fill('2026-11-07');
    const chips = page.getByRole('group', { name: 'Aufteilen auf' });
    for (const name of entry.sharedBy) {
        await chips.getByRole('button', { name, exact: true }).click();
    }
    await page.getByRole('button', { name: 'Vormerken', exact: true }).click();
    await expect(page).toHaveURL(/\/unterwegs$/);
}

// -------------------------------------------------------------------------------------

test.describe('ohne Netz', () => {
    test('die App startet in den Unterwegs-Modus und zeigt die Salden der bekannten Gruppen', async ({
        page,
        context,
        request,
    }) => {
        const wg = await groupWithEntries(request);
        const trip = await createGroup(request, 'Urlaub', ['Samu', 'Toni']);
        await saveReceipt(request, trip, 'Hütte', 9001, trip.ids.Toni as number, [
            trip.ids.Samu as number,
            trip.ids.Toni as number,
        ]);
        await atHome(page, trip.token, 'Samu');
        await atHome(page, wg.token, 'Samu');
        // Receipts and history are looked at in the home network; they are not kept (see below).
        await page.getByRole('button', { name: 'Alle Belege und Änderungsverlauf' }).click();
        await expect(page.getByRole('region', { name: 'Änderungsverlauf' })).toBeVisible();

        await startAway(context, page);

        const first = groupOnAway(page, 'WG');
        await expect(awayBalance(first, 'Du')).toContainText('bekommst 18,00 €');
        await expect(awayBalance(first, 'Karl')).toContainText('schuldet 8,00 €');
        await expect(awayBalance(first, 'Rosi')).toContainText('schuldet 10,00 €');
        await expect(first.getByTestId('away-balance')).toHaveCount(3);
        await expect(first.getByTestId('away-stored-at')).toHaveText(
            /^Stand von \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}$/,
        );

        // 90,01 for two does not divide evenly: the server gave the spare cent to one of them.
        const second = groupOnAway(page, 'Urlaub');
        const expected = await balancesOf(request, trip);
        expect(expected.Samu).toBeLessThan(0);
        expect((expected.Samu as number) + (expected.Toni as number)).toBe(0);
        const euro = (cents: number) =>
            `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')} €`;
        await expect(awayBalance(second, 'Du')).toContainText(
            `schuldest ${euro(-(expected.Samu as number))}`,
        );
        await expect(awayBalance(second, 'Toni')).toContainText(
            `bekommt ${euro(expected.Toni as number)}`,
        );
        await expect(second.getByTestId('away-stored-at')).toContainText('Stand von');

        // Both ways to queue something are there, per group.
        for (const section of [first, second]) {
            await expect(section.getByRole('button', { name: 'Foto vormerken' })).toBeEnabled();
            await expect(section.getByRole('button', { name: 'Eintrag vormerken' })).toBeEnabled();
        }
        await expectNoSidewaysScroll(page, 'Unterwegs');
        await expectTouchTargets(page, 'Unterwegs');

        // The device keeps the last state and nothing else: no receipts, no history.
        const kept = await deviceStorage(page);
        expect(Object.keys(kept)).toEqual(['splitti']);
        const stores = kept.splitti as Record<string, unknown[]>;
        expect(Object.keys(stores).sort()).toEqual(['queue', 'scans', 'states']);
        expect(stores.queue).toEqual([]);
        expect(stores.scans).toEqual([]);
        const states = stores.states as Array<{ token: string; storedAt: string; data: object }>;
        expect(states.map((state) => state.token).sort()).toEqual([trip.token, wg.token].sort());
        for (const state of states) {
            expect(Object.keys(state).sort()).toEqual(['data', 'storedAt', 'token']);
            expect(Object.keys(state.data).sort()).toEqual(['balances', 'group', 'members']);
            expect(JSON.stringify(state)).not.toContain('REWE');
        }
        const other = await page.evaluate(async () => {
            const cached: string[] = [];
            for (const name of await caches.keys()) {
                for (const entry of await (await caches.open(name)).keys()) {
                    cached.push(new URL(entry.url).pathname);
                }
            }
            return {
                cached,
                local: Object.keys(localStorage),
                session: Object.keys(sessionStorage),
            };
        });
        expect(other.cached.length).toBeGreaterThan(0);
        expect(other.cached.filter((url) => url.startsWith('/api/') || url === '/up')).toEqual([]);
        expect(other.local).toEqual(['splitti.groups.v1']);
        expect(other.session).toEqual([]);
    });

    test('ein Foto und ein Eintrag werden vorgemerkt und landen im Heimnetz genau einmal in der Gruppe', async ({
        page,
        context,
        request,
    }) => {
        const group = await groupWithEntries(request);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        const section = groupOnAway(page, 'WG');

        // A photo from the gallery. Nothing is recognised on the way.
        await queuePhoto(page, 'WG');
        await expect(page.getByRole('status').filter({ hasText: 'Foto vorgemerkt' })).toBeVisible();
        const photo = queuedRows(section).and(page.locator('[data-kind="photo"]'));
        await expect(photo).toHaveCount(1);
        await expect(photo).toContainText(/Foto vom \d{2}\.\d{2}\., \d{2}:\d{2}/);
        await expect(photo.getByTestId('queued-status')).toHaveText('wartet auf das Heimnetz');
        // The small preview shows the photo itself.
        await expect
            .poll(() => photo.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
            .toBeGreaterThan(0);

        // An entry with the fields of "Manueller Eintrag · Ein Betrag"; members from the last state.
        await section.getByRole('button', { name: 'Eintrag vormerken' }).click();
        await expect(page.getByRole('heading', { name: 'Eintrag vormerken' })).toBeVisible();
        await expectNoSidewaysScroll(page, 'Eintrag vormerken');
        await expectTouchTargets(page, 'Eintrag vormerken');
        const save = page.getByRole('button', { name: 'Vormerken', exact: true });
        await expect(save).toBeDisabled();
        await page.getByLabel('Bezeichnung').fill('Bäcker');
        await page.getByLabel('Betrag in €').fill('9,00');
        await page.getByLabel('Datum').fill('2026-11-07');
        await expect(page.getByRole('button', { name: 'Bezahlt von Du, ändern' })).toBeVisible();
        const chips = page.getByRole('group', { name: 'Aufteilen auf' });
        await expect(chips.getByRole('button')).toHaveText(['Du', 'Karl', 'Rosi', 'alle']);
        await chips.getByRole('button', { name: 'Du', exact: true }).click();
        await chips.getByRole('button', { name: 'Karl', exact: true }).click();
        await expect(page.getByTestId('per-person')).toHaveText('2 Personen · je 4,50 €');
        await save.click();
        await expect(page).toHaveURL(/\/unterwegs$/);
        await expect(
            page.getByRole('status').filter({ hasText: 'Eintrag vorgemerkt' }),
        ).toBeVisible();
        const entry = queuedRows(section).and(page.locator('[data-kind="entry"]'));
        await expect(entry).toHaveCount(1);
        await expect(entry).toContainText('Bäcker');
        await expect(entry).toContainText('9,00 €');
        await expect(entry.getByTestId('queued-status')).toContainText('wartet auf das Heimnetz');
        await expectNoSidewaysScroll(page, 'Unterwegs mit Vormerkungen');
        await expectTouchTargets(page, 'Unterwegs mit Vormerkungen');

        // Both survive closing the app.
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Unterwegs', level: 1 })).toBeVisible();
        await expect(queuedRows(section)).toHaveCount(2);
        await expect(photo).toHaveCount(1);
        await expect(entry).toContainText('Bäcker');
        // Nothing has reached the server.
        expect(await receiptsOf(request, group.token)).toHaveLength(2);

        // Back in the home network: the app is open, the server answers, both go up.
        const uploads: string[] = [];
        page.on('request', (sent) => {
            const { pathname } = new URL(sent.url());
            if (sent.method() === 'POST' && /\/(receipts|scan)$/.test(pathname)) {
                uploads.push(`${pathname.split('/').pop()} ${sent.headers()['idempotency-key']}`);
            }
        });
        await goOnline(context);
        await expect(queuedRows(page)).toHaveCount(0, { timeout: SCAN_TIMEOUT });
        await expect(page.getByText('Der Server ist erreichbar.')).toBeVisible();

        // The entry is exactly one receipt of the group, entered as Samu.
        let receipts = await receiptsOf(request, group.token);
        expect(receipts.map((receipt) => receipt.merchant).sort()).toEqual([
            'Bäcker',
            'Markt',
            'REWE',
        ]);
        const baker = receipts.find((receipt) => receipt.merchant === 'Bäcker') as Receipt;
        expect(baker).toMatchObject({ totalCents: 900, source: 'manual', hasImage: false });
        const detail = await (
            await request.get(`/api/v1/groups/${group.token}/receipts/${baker.id}`)
        ).json();
        expect(detail).toMatchObject({ date: '2026-11-07', paidBy: group.ids.Samu });
        expect(detail.items).toHaveLength(1);
        expect(detail.items[0]).toMatchObject({ label: 'Bäcker', amountCents: 900 });
        expect([...detail.items[0].memberIds].sort()).toEqual(
            [group.ids.Samu, group.ids.Karl].sort(),
        );
        expect(detail.history[0].memberId).toBe(group.ids.Samu);
        // 9,00 for Samu and Karl, paid by Samu: on the cent.
        expect(await balancesOf(request, group)).toEqual({ Samu: 2250, Karl: -1250, Rosi: -1000 });
        // The away screen shows the new state of the group.
        await expect(awayBalance(section, 'Du')).toContainText('bekommst 22,50 €');
        await expect(awayBalance(section, 'Karl')).toContainText('schuldet 12,50 €');

        // Each went up once, under the key the device gave it.
        expect(uploads).toHaveLength(2);
        expect(uploads[0]).toMatch(/^scan [0-9a-f-]{32,36}$/);
        expect(uploads[1]).toMatch(/^receipts [0-9a-f-]{32,36}$/);
        expect(uploads[0]?.split(' ')[1]).not.toBe(uploads[1]?.split(' ')[1]);

        // The photo is no receipt yet: it waits in the group under "Vorgemerkte Zettel".
        await page.getByRole('button', { name: 'Zur App' }).click();
        await page.getByRole('button', { name: /WG/ }).click();
        await expect(balanceRow(page, 'Du')).toContainText('bekommst 22,50 €');
        const waiting = page.getByRole('region', { name: 'Vorgemerkte Zettel' });
        const scans = waiting.getByTestId('queued-scan');
        await expect(scans).toHaveCount(1);
        await expect(scans).toContainText('Kaufland');
        await expect(scans).toContainText('6 Positionen');
        await expect(scans).toContainText('11,63 €');
        await expect(queuedRows(waiting)).toHaveCount(0);
        await expectNoSidewaysScroll(page, 'Gruppenübersicht mit vorgemerktem Zettel');
        await expectTouchTargets(page, 'Gruppenübersicht mit vorgemerktem Zettel');
        // It is still there after a reload: it lives on the device.
        await page.reload();
        await expect(scans).toHaveCount(1);

        // Split and save it like any scan.
        await scans.getByRole('button', { name: 'Aufteilen' }).click();
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Zettelbild ansehen' })).toBeVisible();
        await expect(positions(page)).toHaveCount(6);
        for (let index = 0; index < 6; index++) await assign(positions(page).nth(index), 'alle');
        await page.getByRole('button', { name: 'Speichern' }).click();
        await expect(page.getByRole('region', { name: 'Letzte Belege' })).toContainText('Kaufland');

        // Now it is exactly one receipt and no longer queued.
        await expect(page.getByRole('region', { name: 'Vorgemerkte Zettel' })).toHaveCount(0);
        receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(4);
        const scanned = receipts.filter((receipt) => receipt.merchant === 'Kaufland');
        expect(scanned).toHaveLength(1);
        expect(scanned[0]).toMatchObject({ totalCents: 1163, source: 'scan', hasImage: true });
        // 11,63 for three, paid by Samu: 3,88 + 3,88 + 3,87 with the spare cent somewhere.
        const balances = await balancesOf(request, group);
        expect(
            (balances.Samu as number) + (balances.Karl as number) + (balances.Rosi as number),
        ).toBe(0);
        expect(balances.Samu).toBeGreaterThanOrEqual(2250 + 1163 - 388);
        expect(balances.Samu).toBeLessThanOrEqual(2250 + 1163 - 387);
        const kept = await keptByApp(page);
        expect(kept.queue).toEqual([]);
        expect(kept.scans).toEqual([]);
        await page.reload();
        await expect(page.getByRole('region', { name: 'Salden' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Vorgemerkte Zettel' })).toHaveCount(0);
    });

    test('ohne gemerkten Stand lässt sich ein Foto vormerken, ein Eintrag nicht', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        // The device knows the group but lost what it kept, as after clearing the site data.
        await page.evaluate(
            () =>
                new Promise<void>((resolve, reject) => {
                    const request = indexedDB.open('splitti');
                    request.onsuccess = () => {
                        const transaction = request.result.transaction('states', 'readwrite');
                        transaction.objectStore('states').clear();
                        transaction.oncomplete = () => {
                            request.result.close();
                            resolve();
                        };
                        transaction.onerror = () => reject(transaction.error);
                    };
                    request.onerror = () => reject(request.error);
                }),
        );
        await startAway(context, page);
        const section = groupOnAway(page, 'WG');
        await expect(section).toContainText('Noch kein Stand auf diesem Gerät.');
        await expect(section.getByRole('button', { name: 'Eintrag vormerken' })).toBeDisabled();
        await queuePhoto(page, 'WG');
        await expect(queuedRows(section)).toHaveCount(1);

        await goOnline(context);
        await expect(queuedRows(page)).toHaveCount(0, { timeout: SCAN_TIMEOUT });
        // With the server the state is there again.
        await expect(section.getByTestId('away-balance')).toHaveCount(2);
        await expect(section.getByRole('button', { name: 'Eintrag vormerken' })).toBeEnabled();
    });
});

test.describe('abgebrochener und wiederholter Upload', () => {
    /**
     * Lets the first upload reach the server and loses the answer on its way
     * back. Returns what the server answered each time.
     */
    async function loseFirstAnswer(page: Page, pattern: RegExp) {
        const seen: Array<{
            key: string | undefined;
            replayed: boolean;
            body: unknown;
            lost: boolean;
        }> = [];
        await page.route(
            (url) => pattern.test(url.pathname),
            async (route) => {
                if (route.request().method() !== 'POST') return route.fallback();
                const response = await route.fetch();
                const lost = seen.length === 0;
                seen.push({
                    key: route.request().headers()['idempotency-key'],
                    replayed: response.headers()['idempotent-replayed'] === 'true',
                    body: await response.json(),
                    lost,
                });
                if (lost) await route.abort('connectionreset');
                else await route.fulfill({ response });
            },
        );
        return seen;
    }

    test('ein vorgemerkter Eintrag wird nach verlorener Antwort wiederholt und ist genau ein Beleg', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'WG', { label: 'Bäcker', amount: '9,00', sharedBy: ['Du', 'Karl'] });
        await expect(queuedRows(page)).toHaveCount(1);

        const seen = await loseFirstAnswer(page, /\/receipts$/);
        await goOnline(context);
        await expect(queuedRows(page)).toHaveCount(0);
        await expect(
            page.getByRole('status').filter({ hasText: 'Eintrag „Bäcker“ gespeichert' }),
        ).toBeVisible();

        // The server got it twice under the same key, saved it once and answered the same again.
        expect(seen).toHaveLength(2);
        expect(seen[0]).toMatchObject({ lost: true, replayed: false });
        expect(seen[1]).toMatchObject({ lost: false, replayed: true });
        expect(seen[1]?.key).toBe(seen[0]?.key);
        expect(seen[1]?.body).toEqual(seen[0]?.body);
        const receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({ merchant: 'Bäcker', totalCents: 900 });
        expect(await balancesOf(request, group)).toEqual({ Samu: 450, Karl: -450 });
        // Nothing is left to send; another start sends nothing again.
        await page.reload();
        await expect(page.getByText('Der Server ist erreichbar.')).toBeVisible();
        await expect(queuedRows(page)).toHaveCount(0);
        expect(seen).toHaveLength(2);
        expect(await receiptsOf(request, group.token)).toHaveLength(1);
    });

    test('ein vorgemerktes Foto wird nach verlorener Antwort wiederholt und ist genau ein Zettel', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queuePhoto(page, 'WG');
        await expect(queuedRows(page)).toHaveCount(1);

        const seen = await loseFirstAnswer(page, /\/scan$/);
        await goOnline(context);
        await expect(queuedRows(page)).toHaveCount(0, { timeout: SCAN_TIMEOUT });

        // Recognised once: the second answer is the first one again, with the same picture.
        expect(seen).toHaveLength(2);
        expect(seen[1]).toMatchObject({ lost: false, replayed: true });
        expect(seen[1]?.key).toBe(seen[0]?.key);
        const [first, second] = seen.map((answer) => answer.body as { imageId: string });
        const imageId = first?.imageId;
        expect(imageId).toBeTruthy();
        expect(second?.imageId).toBe(imageId);

        // Exactly one draft on the device, exactly one line in the group, no receipt yet.
        const kept = await keptByApp(page);
        expect(kept.queue).toEqual([]);
        expect(kept.scans).toHaveLength(1);
        expect(kept.scans[0]).toMatchObject({ token: group.token, scan: { imageId } });
        expect((kept.scans[0] as { scan: { items: unknown[] } }).scan.items).toHaveLength(6);
        await page.getByRole('button', { name: 'Zur App' }).click();
        await page.getByRole('button', { name: /WG/ }).click();
        const scans = page
            .getByRole('region', { name: 'Vorgemerkte Zettel' })
            .getByTestId('queued-scan');
        await expect(scans).toHaveCount(1);
        await expect(scans).toContainText('11,63 €');
        expect(await receiptsOf(request, group.token)).toHaveLength(0);

        // Saved, it is one receipt with that picture.
        await scans.getByRole('button', { name: 'Aufteilen' }).click();
        await expect(positions(page)).toHaveCount(6);
        for (let index = 0; index < 6; index++) await assign(positions(page).nth(index), 'alle');
        await page.getByRole('button', { name: 'Speichern' }).click();
        await expect(page.getByRole('region', { name: 'Letzte Belege' })).toContainText('Kaufland');
        const receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({
            merchant: 'Kaufland',
            totalCents: 1163,
            hasImage: true,
        });
    });

    test('hat der Server das Bild eines erkannten Zettels schon aufgeräumt, wird das Foto beim Aufteilen neu erkannt', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queuePhoto(page, 'WG');
        await goOnline(context);
        await expect(queuedRows(page)).toHaveCount(0, { timeout: SCAN_TIMEOUT });
        const [stored] = (await keptByApp(page)).scans as Array<{ scan: { imageId: string } }>;
        const imageId = stored?.scan.imageId as string;

        // The server keeps the picture of a draft for a day. Here it is gone already.
        const drafts = path.resolve('.tmp', `e2e-${process.env.E2E_PORT ?? 4317}`, 'drafts');
        const files = fs
            .readdirSync(drafts, { recursive: true, encoding: 'utf8' })
            .filter((file) => path.basename(file) === `${imageId}.jpg`);
        expect(files).toHaveLength(1);
        fs.rmSync(path.join(drafts, files[0] as string));
        const gone = await request.get(`/api/v1/groups/${group.token}/scan/${imageId}`);
        expect(gone.status()).toBe(404);

        await page.getByRole('button', { name: 'Zur App' }).click();
        await page.getByRole('button', { name: /WG/ }).click();
        const scans = page
            .getByRole('region', { name: 'Vorgemerkte Zettel' })
            .getByTestId('queued-scan');
        await scans.getByRole('button', { name: 'Aufteilen' }).click();
        // The photo is still on the device: recognised again, it opens with a picture that exists.
        await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible({
            timeout: SCAN_TIMEOUT,
        });
        await expect(positions(page)).toHaveCount(6);
        const [again] = (await keptByApp(page)).scans as Array<{ scan: { imageId: string } }>;
        expect(again?.scan.imageId).not.toBe(imageId);
        for (let index = 0; index < 6; index++) await assign(positions(page).nth(index), 'alle');
        await page.getByRole('button', { name: 'Speichern' }).click();
        await expect(page.getByRole('region', { name: 'Letzte Belege' })).toContainText('Kaufland');
        await expect(page.getByRole('region', { name: 'Vorgemerkte Zettel' })).toHaveCount(0);
        const receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({ totalCents: 1163, hasImage: true });
    });

    test('bricht ein Upload immer wieder ab, bleibt die Vormerkung mit Meldung stehen', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'WG', { label: 'Kiosk', amount: '2,00', sharedBy: ['Du'] });

        // The server is in reach, but this upload never gets through.
        let attempts = 0;
        let broken = true;
        await page.route(
            (url) => url.pathname.endsWith('/receipts'),
            (route) => {
                if (route.request().method() !== 'POST' || !broken) return route.fallback();
                attempts += 1;
                return route.abort('connectionreset');
            },
        );
        await goOnline(context);
        const row = queuedRows(page);
        await expect(row.getByTestId('queued-status')).toHaveText(
            'Das Senden ist mehrmals abgebrochen. Prüfe die Verbindung und sende es erneut.',
        );
        // It stops trying by itself.
        expect(attempts).toBe(3);
        expect(await receiptsOf(request, group.token)).toHaveLength(0);

        broken = false;
        await row.getByRole('button', { name: 'Erneut senden' }).click();
        await expect(queuedRows(page)).toHaveCount(0);
        expect(attempts).toBe(3);
        expect(await receiptsOf(request, group.token)).toHaveLength(1);
    });
});

test.describe('dauerhaft abgelehnt', () => {
    test('ein abgelehnter Eintrag bleibt mit Meldung stehen, lässt sich bearbeiten und verwerfen', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'WG', { label: 'Bäcker', amount: '9,00', sharedBy: ['Du', 'Karl'] });
        await queueEntry(page, 'WG', { label: 'Kiosk', amount: '2,00', sharedBy: ['Du'] });
        await queueEntry(page, 'WG', { label: 'Eis', amount: '3,00', sharedBy: ['Karl'] });
        await expect(queuedRows(page)).toHaveCount(3);
        // Who paid is no member of the group when the entries reach the server.
        await tamperQueuedEntry(page, 'Bäcker', 999_999);
        await tamperQueuedEntry(page, 'Kiosk', 999_999);
        await page.reload();
        await expect(queuedRows(page)).toHaveCount(3);

        let posts = 0;
        page.on('request', (sent) => {
            if (sent.method() === 'POST' && sent.url().endsWith('/receipts')) posts += 1;
        });
        await goOnline(context);

        // The two refused entries stay, with what the server said; the one behind them went through.
        const refusal = 'Wer bezahlt hat, gehört nicht zur Gruppe.';
        const baker = queuedRows(page).filter({ hasText: 'Bäcker' });
        const kiosk = queuedRows(page).filter({ hasText: 'Kiosk' });
        await expect(baker.getByTestId('queued-status')).toHaveText(refusal);
        await expect(kiosk.getByTestId('queued-status')).toHaveText(refusal);
        await expect(queuedRows(page)).toHaveCount(2);
        expect((await receiptsOf(request, group.token)).map((receipt) => receipt.merchant)).toEqual(
            ['Eis'],
        );
        // They are not sent again by themselves, not even after a new start.
        expect(posts).toBe(3);
        await page.reload();
        await expect(baker.getByTestId('queued-status')).toHaveText(refusal);
        await expect(page.getByText('Der Server ist erreichbar.')).toBeVisible();
        expect(posts).toBe(3);
        await expectNoSidewaysScroll(page, 'Unterwegs mit abgelehnten Vormerkungen');
        await expectTouchTargets(page, 'Unterwegs mit abgelehnten Vormerkungen');

        // Sending it again unchanged is refused again.
        await baker.getByRole('button', { name: 'Erneut senden' }).click();
        await expect.poll(() => posts).toBe(4);
        await expect(baker.getByTestId('queued-status')).toHaveText(refusal);

        // The group shows them too.
        await page.getByRole('button', { name: 'Zur App' }).click();
        await expect(page.getByText('2 Vormerkungen sind noch nicht gesendet.')).toBeVisible();
        await page.getByRole('button', { name: /WG/ }).click();
        const waiting = page.getByRole('region', { name: 'Vorgemerkte Zettel' });
        await expect(queuedRows(waiting)).toHaveCount(2);
        await expect(waiting).toContainText(refusal);

        // Changed, it goes through: the payer falls back to the device's own member.
        await queuedRows(waiting)
            .filter({ hasText: 'Bäcker' })
            .getByRole('button', { name: 'Bearbeiten' })
            .click();
        await expect(
            page.getByRole('heading', { name: 'Vorgemerkten Eintrag bearbeiten' }),
        ).toBeVisible();
        await expect(page.getByRole('alert')).toHaveText(refusal);
        await expect(page.getByLabel('Bezeichnung')).toHaveValue('Bäcker');
        await expect(page.getByLabel('Betrag in €')).toHaveValue('9,00');
        await expect(page.getByLabel('Datum')).toHaveValue('2026-11-07');
        await expect(page.getByRole('button', { name: 'Bezahlt von Du, ändern' })).toBeVisible();
        await page.getByRole('button', { name: 'Bezahlt von Du, ändern' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Karl', exact: true }).click();
        await page.getByRole('button', { name: 'Vormerken', exact: true }).click();
        await expect(page).toHaveURL(/\/unterwegs$/);
        await expect(queuedRows(page)).toHaveCount(1);
        await expect(
            page.getByRole('status').filter({ hasText: 'Eintrag „Bäcker“ gespeichert' }),
        ).toBeVisible();
        let receipts = await receiptsOf(request, group.token);
        expect(receipts.map((receipt) => receipt.merchant).sort()).toEqual(['Bäcker', 'Eis']);
        // Eis 3,00 for Karl paid by Samu; Bäcker 9,00 for both paid by Karl.
        expect(await balancesOf(request, group)).toEqual({ Samu: -150, Karl: 150 });

        // The other one is thrown away, after a question.
        await kiosk.getByRole('button', { name: 'Verwerfen' }).click();
        const dialog = page.getByRole('dialog', { name: 'Vormerkung verwerfen?' });
        await expect(dialog).toContainText('Der Eintrag „Kiosk“ wird von diesem Gerät gelöscht');
        await dialog.getByRole('button', { name: 'Abbrechen' }).click();
        await expect(queuedRows(page)).toHaveCount(1);
        await kiosk.getByRole('button', { name: 'Verwerfen' }).click();
        await dialog.getByRole('button', { name: 'Verwerfen' }).click();
        await expect(queuedRows(page)).toHaveCount(0);
        await page.reload();
        await expect(page.getByText('Der Server ist erreichbar.')).toBeVisible();
        await expect(queuedRows(page)).toHaveCount(0);
        receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(2);
    });

    test('gibt es die Gruppe nicht mehr, bleibt die Vormerkung mit der Meldung des Servers stehen', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'WG', { label: 'Bäcker', amount: '9,00', sharedBy: ['Du'] });
        // The entry belongs to a link code the server does not know.
        await page.evaluate(
            () =>
                new Promise<void>((resolve, reject) => {
                    const request = indexedDB.open('splitti');
                    request.onsuccess = () => {
                        const transaction = request.result.transaction('queue', 'readwrite');
                        const store = transaction.objectStore('queue');
                        const all = store.getAll();
                        all.onsuccess = () => {
                            for (const row of all.result)
                                store.put({ ...row, token: 'gibtesnicht' });
                        };
                        transaction.oncomplete = () => {
                            request.result.close();
                            resolve();
                        };
                        transaction.onerror = () => reject(transaction.error);
                    };
                    request.onerror = () => reject(request.error);
                }),
        );
        await page.evaluate(() => {
            const groups = JSON.parse(localStorage.getItem('splitti.groups.v1') ?? '[]');
            groups.push({ token: 'gibtesnicht', name: 'Alte WG', memberId: 1, openedAt: '' });
            localStorage.setItem('splitti.groups.v1', JSON.stringify(groups));
        });
        await page.reload();
        const old = groupOnAway(page, 'Alte WG');
        await expect(queuedRows(old)).toHaveCount(1);

        await goOnline(context);
        const status = queuedRows(old).getByTestId('queued-status');
        await expect(status).not.toHaveText(/wartet|gesendet/);
        const answer = await request.post('/api/v1/groups/gibtesnicht/receipts', { data: {} });
        expect(answer.status()).toBe(404);
        await expect(status).toHaveText((await answer.json()).message);
    });
});

test.describe('die anderen Screens ohne Netz', () => {
    test('zeigen den Hinweis und den Weg in den Unterwegs-Modus', async ({
        page,
        context,
        request,
    }) => {
        const group = await groupWithEntries(request);
        await atHome(page, group.token, 'Samu');

        // The server goes away while the group is open: the screen stays, the bar says so.
        await goOffline(context);
        const bar = page.getByTestId('offline-bar');
        await expect(bar).toContainText('Keine Verbindung zum Server. Bist du im Heimnetz?');
        await expect(bar.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
        await expect(bar.getByRole('link', { name: 'Unterwegs-Modus' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Salden' })).toBeVisible();
        await expectNoSidewaysScroll(page, 'Gruppenübersicht ohne Netz');
        await expectTouchTargets(page, 'Gruppenübersicht ohne Netz');

        // Every other screen of the group has the bar as well.
        for (const [button, heading] of [
            ['Alle Belege und Änderungsverlauf', 'Belege und Verlauf'],
            ['Begleichen', 'Begleichen'],
            ['Gruppeneinstellungen', 'Gruppeneinstellungen'],
            ['Manuell', 'Manueller Eintrag'],
        ] as const) {
            await page.getByRole('button', { name: button, exact: true }).click();
            await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
            await expect(bar).toContainText('Keine Verbindung zum Server. Bist du im Heimnetz?');
            await expect(bar.getByRole('link', { name: 'Unterwegs-Modus' })).toBeVisible();
            await page.getByRole('button', { name: 'Zurück' }).click();
            await expect(page.getByRole('region', { name: 'Salden' })).toBeVisible();
        }

        // The link leads into the away mode.
        await bar.getByRole('link', { name: 'Unterwegs-Modus' }).click();
        await expect(page).toHaveURL(/\/unterwegs$/);
        await expect(page.getByRole('status').filter({ hasText: OFFLINE_HINT })).toBeVisible();
        await expect(awayBalance(groupOnAway(page, 'WG'), 'Du')).toContainText('bekommst 18,00 €');
        // The away mode says it in its own words and needs no bar.
        await expect(bar).toHaveCount(0);

        // A group opened without the server cannot load; the hint offers the same way.
        await page.goto(`/g/${group.token}/verlauf`);
        await expect(page.getByRole('alert')).toHaveText(
            'Keine Verbindung zum Server. Bist du im Heimnetz?',
        );
        await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
        await page.getByRole('button', { name: 'Unterwegs-Modus' }).click();
        await expect(page).toHaveURL(/\/unterwegs$/);

        // "Gruppe erstellen" and the start page: the start page is the away mode now.
        await page.goto('/neu');
        await expect(page.getByTestId('offline-bar').getByRole('link')).toHaveText(
            'Unterwegs-Modus',
        );
        await page.goto('/');
        await expect(page).toHaveURL(/\/unterwegs$/);
    });

    test('„Zettel scannen“ führt zu „Foto vormerken“ und nimmt das Foto mit', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        await expect(page.getByRole('heading', { name: 'Zettel scannen' })).toBeVisible();
        // The sentence about the recognition stays.
        await expect(
            page.getByText('Danach läuft die Erkennung einige Sekunden auf dem Server.'),
        ).toBeVisible();

        // The server is gone, and the app has not noticed yet: the photo is picked as usual.
        await context.route(toServer, cutOff);
        await pickFromGallery(page, PHOTO_A);
        await expect(page.getByRole('heading', { name: 'Foto vormerken' })).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/unterwegs/foto\\?g=${group.token}$`));
        await expect(
            page.getByRole('status').filter({ hasText: 'Keine Verbindung zum Server.' }),
        ).toBeVisible();
        // The photo came along.
        const preview = page.getByRole('img', { name: 'Das gewählte Foto' });
        await expect(preview).toBeVisible();
        await expect
            .poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth))
            .toBeGreaterThan(0);
        await expect(
            page.getByText(/Erkannt wird der Zettel erst, wenn du Splitti im Heimnetz/),
        ).toBeVisible();
        await expectNoSidewaysScroll(page, 'Foto vormerken');
        await expectTouchTargets(page, 'Foto vormerken');
        await page.getByRole('button', { name: 'Vormerken', exact: true }).click();
        await expect(page).toHaveURL(/\/unterwegs$/);
        await expect(queuedRows(groupOnAway(page, 'WG'))).toHaveCount(1);
        const kept = await keptByApp(page);
        expect(kept.queue).toHaveLength(1);
        expect(kept.queue[0]).toMatchObject({
            kind: 'photo',
            token: group.token,
            memberId: group.ids.Samu,
            status: 'waiting',
        });
        expect((kept.queue[0] as { photo: { size: number } }).photo.size).toBeGreaterThan(10_000);
    });

    test('ist der Server schon als unerreichbar bekannt, zeigt „Zettel scannen“ den Weg zu „Foto vormerken“', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await page.getByRole('button', { name: 'Zettel scannen' }).click();
        await expect(page.getByRole('heading', { name: 'Zettel scannen' })).toBeVisible();
        await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);

        await goOffline(context);
        await expect(page.getByTestId('offline-bar')).toBeVisible();
        await expect(
            page.getByText('Danach läuft die Erkennung einige Sekunden auf dem Server.'),
        ).toBeVisible();
        await expectNoSidewaysScroll(page, 'Zettel scannen ohne Netz');
        await expectTouchTargets(page, 'Zettel scannen ohne Netz');
        await page.getByRole('main').getByRole('button', { name: 'Foto vormerken' }).click();
        await expect(page.getByRole('heading', { name: 'Foto vormerken' })).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/unterwegs/foto\\?g=${group.token}$`));
        await expect(page.getByText('Noch kein Foto gewählt.')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Vormerken', exact: true })).toBeDisabled();
    });
});

test.describe('im Heimnetz', () => {
    test('der Unterwegs-Modus sagt, dass der Server erreichbar ist, und führt zur App', async ({
        page,
        request,
    }) => {
        const group = await groupWithEntries(request);
        await atHome(page, group.token, 'Samu');
        await page.goto('/unterwegs');
        await expect(page.getByText('Der Server ist erreichbar.')).toBeVisible();
        await expect(page.getByText(OFFLINE_HINT)).toHaveCount(0);
        await expect(awayBalance(groupOnAway(page, 'WG'), 'Du')).toContainText('bekommst 18,00 €');

        // Queued at home, an entry goes up at once.
        await queueEntry(page, 'WG', { label: 'Bäcker', amount: '9,00', sharedBy: ['Du', 'Karl'] });
        await expect(
            page.getByRole('status').filter({ hasText: 'Eintrag „Bäcker“ gespeichert' }),
        ).toBeVisible();
        await expect(queuedRows(page)).toHaveCount(0);
        await expect(awayBalance(groupOnAway(page, 'WG'), 'Du')).toContainText('bekommst 22,50 €');
        expect(await receiptsOf(request, group.token)).toHaveLength(3);

        await page.getByRole('button', { name: 'Zur App' }).click();
        await expect(page).toHaveURL(/\/$/);
        await expect(page.getByText('Deine Gruppen auf diesem Gerät')).toBeVisible();
        await expect(page.getByRole('button', { name: /WG/ })).toContainText('du bekommst 22,50 €');
    });

    test('eine Gruppe vom Gerät zu entfernen löscht ihren Stand und ihre Vormerkungen, nach Warnung', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'WG', ['Samu', 'Karl']);
        const other = await createGroup(request, 'Urlaub', ['Samu', 'Toni']);
        await atHome(page, other.token, 'Samu');
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'WG', { label: 'Bäcker', amount: '9,00', sharedBy: ['Du'] });
        await queueEntry(page, 'Urlaub', {
            label: 'Maut',
            amount: '12,00',
            sharedBy: ['Du', 'Toni'],
        });
        // The server refuses the first, so it is still there in the home network.
        await tamperQueuedEntry(page, 'Bäcker', 999_999);
        await tamperQueuedEntry(page, 'Maut', 999_999);
        await page.reload();
        await goOnline(context);
        await expect(queuedRows(page).getByText('Wer bezahlt hat')).toHaveCount(2);

        await page.goto(`/g/${group.token}/einstellungen`);
        await page.getByRole('button', { name: 'Gruppe von diesem Gerät entfernen' }).click();
        const dialog = page.getByRole('dialog', { name: 'Gruppe von diesem Gerät entfernen?' });
        await expect(dialog.getByRole('alert')).toHaveText(
            'Für diese Gruppe ist noch etwas vorgemerkt. Es wird dabei gelöscht.',
        );
        await dialog.getByRole('button', { name: 'Von diesem Gerät entfernen' }).click();
        await expect(page.getByText('Deine Gruppen auf diesem Gerät')).toBeVisible();

        // Only what belongs to the other group is left.
        await expect
            .poll(async () => {
                const kept = await keptByApp(page);
                return {
                    states: kept.states.map((row) => (row as { token: string }).token),
                    queue: kept.queue.map((row) => (row as { token: string }).token),
                };
            })
            .toEqual({ states: [other.token], queue: [other.token] });
    });
});
