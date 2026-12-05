// Milestone 6: away mode. The server is only in the home network. Away from it,
// the app starts from the service worker, shows the balances of the last state
// and keeps photos and entries. Back in the home network, both reach the group
// exactly once, also when an upload stops and the app sends it again.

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

import { as, byNumber, createGroup, type TestGroup } from './helpers/api';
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
    'No connection to the server. While away you see the last state and can queue photos and entries.';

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
            items: [{ label: 'Shopping', amountCents, kind: 'item', memberIds }],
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
    const group = await createGroup(request, 'Flat', ['Samu', 'Karl', 'Rosi']);
    const { Samu, Karl, Rosi } = group.ids as Record<string, number>;
    await saveReceipt(request, group, 'REWE', 3000, Samu as number, [
        Samu as number,
        Karl as number,
        Rosi as number,
    ]);
    await saveReceipt(request, group, 'Market', 600, Samu as number, [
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
                        // Photos do not survive the way out of the page. Their size is enough.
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
    await expect(page).toHaveURL(/\/away$/);
    await expect(page.getByRole('heading', { name: 'Away', level: 1 })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: OFFLINE_HINT })).toBeVisible();
}

const groupOnAway = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const awayBalance = (section: Locator, name: string) =>
    section
        .getByTestId('away-balance')
        .filter({ has: section.page().getByText(name, { exact: true }) });
const queuedRows = (scope: Page | Locator) => scope.getByTestId('queued');

async function queuePhoto(page: Page, group: string): Promise<void> {
    await groupOnAway(page, group).getByRole('button', { name: 'Queue photo' }).click();
    await expect(page.getByRole('heading', { name: 'Queue photo' })).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'From gallery' }).click();
    await (await chooser).setFiles(PHOTO_A);
    await expect(page.getByRole('img', { name: 'The chosen receipt' })).toBeVisible();
    await page.getByRole('button', { name: 'Queue', exact: true }).click();
    await expect(page).toHaveURL(/\/away$/);
}

async function queueEntry(
    page: Page,
    group: string,
    entry: { label: string; amount: string; sharedBy: string[] },
): Promise<void> {
    await groupOnAway(page, group).getByRole('button', { name: 'Queue entry' }).click();
    await expect(page.getByRole('heading', { name: 'Queue entry' })).toBeVisible();
    await page.getByLabel('Description').fill(entry.label);
    await page.getByLabel('Amount in €').fill(entry.amount);
    await page.getByLabel('Date').fill('2026-11-07');
    const chips = page.getByRole('group', { name: 'Split between' });
    for (const name of entry.sharedBy) {
        await chips.getByRole('button', { name, exact: true }).click();
    }
    await page.getByRole('button', { name: 'Queue', exact: true }).click();
    await expect(page).toHaveURL(/\/away$/);
}

// -------------------------------------------------------------------------------------

test.describe('without network', () => {
    test('the app starts in away mode and shows the balances of the known groups', async ({
        page,
        context,
        request,
    }) => {
        const wg = await groupWithEntries(request);
        const trip = await createGroup(request, 'Trip', ['Samu', 'Toni']);
        await saveReceipt(request, trip, 'Cabin', 9001, trip.ids.Toni as number, [
            trip.ids.Samu as number,
            trip.ids.Toni as number,
        ]);
        await atHome(page, trip.token, 'Samu');
        await atHome(page, wg.token, 'Samu');
        // You see receipts and history only in the home network. The device does not keep them (see below).
        await page.getByRole('button', { name: 'All receipts and change history' }).click();
        await expect(page.getByRole('region', { name: 'Change history' })).toBeVisible();

        await startAway(context, page);

        const first = groupOnAway(page, 'Flat');
        await expect(awayBalance(first, 'You')).toContainText('get 18,00 €');
        await expect(awayBalance(first, 'Karl')).toContainText('owes 8,00 €');
        await expect(awayBalance(first, 'Rosi')).toContainText('owes 10,00 €');
        await expect(first.getByTestId('away-balance')).toHaveCount(3);
        await expect(first.getByTestId('away-stored-at')).toHaveText(
            /^As of \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}$/,
        );

        // 90,01 for two does not divide evenly: the server gave the spare cent to one of them.
        const second = groupOnAway(page, 'Trip');
        const expected = await balancesOf(request, trip);
        expect(expected.Samu).toBeLessThan(0);
        expect((expected.Samu as number) + (expected.Toni as number)).toBe(0);
        const euro = (cents: number) =>
            `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')} €`;
        await expect(awayBalance(second, 'You')).toContainText(
            `owe ${euro(-(expected.Samu as number))}`,
        );
        await expect(awayBalance(second, 'Toni')).toContainText(
            `gets ${euro(expected.Toni as number)}`,
        );
        await expect(second.getByTestId('away-stored-at')).toContainText('As of');

        // Both ways to queue something are there, per group.
        for (const section of [first, second]) {
            await expect(section.getByRole('button', { name: 'Queue photo' })).toBeEnabled();
            await expect(section.getByRole('button', { name: 'Queue entry' })).toBeEnabled();
        }
        await expectNoSidewaysScroll(page, 'Away');
        await expectTouchTargets(page, 'Away');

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

    test('a photo and an entry are queued and reach the group exactly once on the home network', async ({
        page,
        context,
        request,
    }) => {
        const group = await groupWithEntries(request);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        const section = groupOnAway(page, 'Flat');

        // A photo from the gallery. Nothing is recognized on the way.
        await queuePhoto(page, 'Flat');
        await expect(page.getByRole('status').filter({ hasText: 'Photo queued' })).toBeVisible();
        const photo = queuedRows(section).and(page.locator('[data-kind="photo"]'));
        await expect(photo).toHaveCount(1);
        await expect(photo).toContainText(/Photo from \d{2}\.\d{2}\., \d{2}:\d{2}/);
        await expect(photo.getByTestId('queued-status')).toHaveText('waiting for the home network');
        // The small preview shows the photo itself.
        await expect
            .poll(() => photo.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
            .toBeGreaterThan(0);

        // An entry with the fields of "Manual entry · One amount". The members come from the last state.
        await section.getByRole('button', { name: 'Queue entry' }).click();
        await expect(page.getByRole('heading', { name: 'Queue entry' })).toBeVisible();
        await expectNoSidewaysScroll(page, 'Queue entry');
        await expectTouchTargets(page, 'Queue entry');
        const save = page.getByRole('button', { name: 'Queue', exact: true });
        await expect(save).toBeDisabled();
        await page.getByLabel('Description').fill('Bakery');
        await page.getByLabel('Amount in €').fill('9,00');
        await page.getByLabel('Date').fill('2026-11-07');
        await expect(page.getByRole('button', { name: 'Paid by You, change' })).toBeVisible();
        const chips = page.getByRole('group', { name: 'Split between' });
        await expect(chips.getByRole('button')).toHaveText(['You', 'Karl', 'Rosi', 'everyone']);
        await chips.getByRole('button', { name: 'You', exact: true }).click();
        await chips.getByRole('button', { name: 'Karl', exact: true }).click();
        await expect(page.getByTestId('per-person')).toHaveText('2 people · 4,50 € each');
        await save.click();
        await expect(page).toHaveURL(/\/away$/);
        await expect(page.getByRole('status').filter({ hasText: 'Entry queued' })).toBeVisible();
        const entry = queuedRows(section).and(page.locator('[data-kind="entry"]'));
        await expect(entry).toHaveCount(1);
        await expect(entry).toContainText('Bakery');
        await expect(entry).toContainText('9,00 €');
        await expect(entry.getByTestId('queued-status')).toContainText(
            'waiting for the home network',
        );
        await expectNoSidewaysScroll(page, 'Away with queued entries');
        await expectTouchTargets(page, 'Away with queued entries');

        // Both survive closing the app.
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Away', level: 1 })).toBeVisible();
        await expect(queuedRows(section)).toHaveCount(2);
        await expect(photo).toHaveCount(1);
        await expect(entry).toContainText('Bakery');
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
        await expect(page.getByText('The server is in reach.')).toBeVisible();

        // The entry is exactly one receipt of the group, entered as Samu.
        let receipts = await receiptsOf(request, group.token);
        expect(receipts.map((receipt) => receipt.merchant).sort()).toEqual([
            'Bakery',
            'Market',
            'REWE',
        ]);
        const baker = receipts.find((receipt) => receipt.merchant === 'Bakery') as Receipt;
        expect(baker).toMatchObject({ totalCents: 900, source: 'manual', hasImage: false });
        const detail = await (
            await request.get(`/api/v1/groups/${group.token}/receipts/${baker.id}`)
        ).json();
        expect(detail).toMatchObject({ date: '2026-11-07', paidBy: group.ids.Samu });
        expect(detail.items).toHaveLength(1);
        expect(detail.items[0]).toMatchObject({ label: 'Bakery', amountCents: 900 });
        expect([...detail.items[0].memberIds].sort(byNumber)).toEqual(
            [group.ids.Samu as number, group.ids.Karl as number].sort(byNumber),
        );
        expect(detail.history[0].memberId).toBe(group.ids.Samu);
        // 9,00 for Samu and Karl, paid by Samu: on the cent.
        expect(await balancesOf(request, group)).toEqual({ Samu: 2250, Karl: -1250, Rosi: -1000 });
        // The away screen shows the new state of the group.
        await expect(awayBalance(section, 'You')).toContainText('get 22,50 €');
        await expect(awayBalance(section, 'Karl')).toContainText('owes 12,50 €');

        // Each went up once, under the key the device gave it.
        expect(uploads).toHaveLength(2);
        expect(uploads[0]).toMatch(/^scan [0-9a-f-]{32,36}$/);
        expect(uploads[1]).toMatch(/^receipts [0-9a-f-]{32,36}$/);
        expect(uploads[0]?.split(' ')[1]).not.toBe(uploads[1]?.split(' ')[1]);

        // The photo is no receipt yet: it waits in the group under "Queued receipts".
        await page.getByRole('button', { name: 'Open the app' }).click();
        await page.getByRole('button', { name: /Flat/ }).click();
        await expect(balanceRow(page, 'You')).toContainText('get 22,50 €');
        const waiting = page.getByRole('region', { name: 'Queued receipts' });
        const scans = waiting.getByTestId('queued-scan');
        await expect(scans).toHaveCount(1);
        await expect(scans).toContainText('Kaufland');
        await expect(scans).toContainText('6 items');
        await expect(scans).toContainText('11,63 €');
        await expect(queuedRows(waiting)).toHaveCount(0);
        await expectNoSidewaysScroll(page, 'Group overview with queued receipt');
        await expectTouchTargets(page, 'Group overview with queued receipt');
        // It is still there after a reload: it lives on the device.
        await page.reload();
        await expect(scans).toHaveCount(1);

        // Split and save it like any scan.
        await scans.getByRole('button', { name: 'Split' }).click();
        await expect(page.getByRole('heading', { name: 'Split receipt' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'View receipt photo' })).toBeVisible();
        await expect(positions(page)).toHaveCount(6);
        for (let index = 0; index < 6; index++)
            await assign(positions(page).nth(index), 'everyone');
        await page.getByRole('button', { name: 'Save' }).click();
        await expect(page.getByRole('region', { name: 'Latest receipts' })).toContainText(
            'Kaufland',
        );

        // Now it is exactly one receipt and no longer queued.
        await expect(page.getByRole('region', { name: 'Queued receipts' })).toHaveCount(0);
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
        await expect(page.getByRole('region', { name: 'Balances' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Queued receipts' })).toHaveCount(0);
    });

    test('without a saved state a photo can be queued, an entry cannot', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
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
        const section = groupOnAway(page, 'Flat');
        await expect(section).toContainText('No saved state on this device yet.');
        await expect(section.getByRole('button', { name: 'Queue entry' })).toBeDisabled();
        await queuePhoto(page, 'Flat');
        await expect(queuedRows(section)).toHaveCount(1);

        await goOnline(context);
        await expect(queuedRows(page)).toHaveCount(0, { timeout: SCAN_TIMEOUT });
        // With the server the state is there again.
        await expect(section.getByTestId('away-balance')).toHaveCount(2);
        await expect(section.getByRole('button', { name: 'Queue entry' })).toBeEnabled();
    });
});

test.describe('interrupted and repeated upload', () => {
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

    test('a queued entry is repeated after a lost answer and is exactly one receipt', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'Flat', {
            label: 'Bakery',
            amount: '9,00',
            sharedBy: ['You', 'Karl'],
        });
        await expect(queuedRows(page)).toHaveCount(1);

        const seen = await loseFirstAnswer(page, /\/receipts$/);
        await goOnline(context);
        await expect(queuedRows(page)).toHaveCount(0);
        await expect(
            page.getByRole('status').filter({ hasText: 'Entry “Bakery” saved' }),
        ).toBeVisible();

        // The server got it twice under the same key, saved it once and answered the same again.
        expect(seen).toHaveLength(2);
        expect(seen[0]).toMatchObject({ lost: true, replayed: false });
        expect(seen[1]).toMatchObject({ lost: false, replayed: true });
        expect(seen[1]?.key).toBe(seen[0]?.key);
        expect(seen[1]?.body).toEqual(seen[0]?.body);
        const receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({ merchant: 'Bakery', totalCents: 900 });
        expect(await balancesOf(request, group)).toEqual({ Samu: 450, Karl: -450 });
        // Nothing is left to send. Another start sends nothing.
        await page.reload();
        await expect(page.getByText('The server is in reach.')).toBeVisible();
        await expect(queuedRows(page)).toHaveCount(0);
        expect(seen).toHaveLength(2);
        expect(await receiptsOf(request, group.token)).toHaveLength(1);
    });

    test('a queued photo is repeated after a lost answer and is exactly one receipt', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queuePhoto(page, 'Flat');
        await expect(queuedRows(page)).toHaveCount(1);

        const seen = await loseFirstAnswer(page, /\/scan$/);
        await goOnline(context);
        await expect(queuedRows(page)).toHaveCount(0, { timeout: SCAN_TIMEOUT });

        // Recognized once: the second answer is the first one again, with the same picture.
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
        await page.getByRole('button', { name: 'Open the app' }).click();
        await page.getByRole('button', { name: /Flat/ }).click();
        const scans = page
            .getByRole('region', { name: 'Queued receipts' })
            .getByTestId('queued-scan');
        await expect(scans).toHaveCount(1);
        await expect(scans).toContainText('11,63 €');
        expect(await receiptsOf(request, group.token)).toHaveLength(0);

        // Saved, it is one receipt with that picture.
        await scans.getByRole('button', { name: 'Split' }).click();
        await expect(positions(page)).toHaveCount(6);
        for (let index = 0; index < 6; index++)
            await assign(positions(page).nth(index), 'everyone');
        await page.getByRole('button', { name: 'Save' }).click();
        await expect(page.getByRole('region', { name: 'Latest receipts' })).toContainText(
            'Kaufland',
        );
        const receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({
            merchant: 'Kaufland',
            totalCents: 1163,
            hasImage: true,
        });
    });

    test('if the server already deleted the image of a recognized receipt, the server recognizes the photo again for the split', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queuePhoto(page, 'Flat');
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

        await page.getByRole('button', { name: 'Open the app' }).click();
        await page.getByRole('button', { name: /Flat/ }).click();
        const scans = page
            .getByRole('region', { name: 'Queued receipts' })
            .getByTestId('queued-scan');
        await scans.getByRole('button', { name: 'Split' }).click();
        // The photo is still on the device: recognized again, it opens with a picture that exists.
        await expect(page.getByRole('heading', { name: 'Split receipt' })).toBeVisible({
            timeout: SCAN_TIMEOUT,
        });
        await expect(positions(page)).toHaveCount(6);
        const [again] = (await keptByApp(page)).scans as Array<{ scan: { imageId: string } }>;
        expect(again?.scan.imageId).not.toBe(imageId);
        for (let index = 0; index < 6; index++)
            await assign(positions(page).nth(index), 'everyone');
        await page.getByRole('button', { name: 'Save' }).click();
        await expect(page.getByRole('region', { name: 'Latest receipts' })).toContainText(
            'Kaufland',
        );
        await expect(page.getByRole('region', { name: 'Queued receipts' })).toHaveCount(0);
        const receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({ totalCents: 1163, hasImage: true });
    });

    test('if an upload stops again and again, the queued entry stays with a message', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'Flat', { label: 'Kiosk', amount: '2,00', sharedBy: ['You'] });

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
            'The upload stopped several times. Check the connection and send it again.',
        );
        // It stops trying by itself.
        expect(attempts).toBe(3);
        expect(await receiptsOf(request, group.token)).toHaveLength(0);

        broken = false;
        await row.getByRole('button', { name: 'Send again' }).click();
        await expect(queuedRows(page)).toHaveCount(0);
        expect(attempts).toBe(3);
        expect(await receiptsOf(request, group.token)).toHaveLength(1);
    });
});

test.describe('permanently refused', () => {
    test('a refused entry stays with a message and can be edited and discarded', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'Flat', {
            label: 'Bakery',
            amount: '9,00',
            sharedBy: ['You', 'Karl'],
        });
        await queueEntry(page, 'Flat', { label: 'Kiosk', amount: '2,00', sharedBy: ['You'] });
        await queueEntry(page, 'Flat', { label: 'Ice cream', amount: '3,00', sharedBy: ['Karl'] });
        await expect(queuedRows(page)).toHaveCount(3);
        // Who paid is no member of the group when the entries reach the server.
        await tamperQueuedEntry(page, 'Bakery', 999_999);
        await tamperQueuedEntry(page, 'Kiosk', 999_999);
        await page.reload();
        await expect(queuedRows(page)).toHaveCount(3);

        let posts = 0;
        page.on('request', (sent) => {
            if (sent.method() === 'POST' && sent.url().endsWith('/receipts')) posts += 1;
        });
        await goOnline(context);

        // The two refused entries stay, with what the server said. The entry after them went through.
        const refusal = 'The payer is not in the group.';
        const baker = queuedRows(page).filter({ hasText: 'Bakery' });
        const kiosk = queuedRows(page).filter({ hasText: 'Kiosk' });
        await expect(baker.getByTestId('queued-status')).toHaveText(refusal);
        await expect(kiosk.getByTestId('queued-status')).toHaveText(refusal);
        await expect(queuedRows(page)).toHaveCount(2);
        expect((await receiptsOf(request, group.token)).map((receipt) => receipt.merchant)).toEqual(
            ['Ice cream'],
        );
        // They are not sent again by themselves, not even after a new start.
        expect(posts).toBe(3);
        await page.reload();
        await expect(baker.getByTestId('queued-status')).toHaveText(refusal);
        await expect(page.getByText('The server is in reach.')).toBeVisible();
        expect(posts).toBe(3);
        await expectNoSidewaysScroll(page, 'Away with refused queued entries');
        await expectTouchTargets(page, 'Away with refused queued entries');

        // Sending it again unchanged is refused again.
        await baker.getByRole('button', { name: 'Send again' }).click();
        await expect.poll(() => posts).toBe(4);
        await expect(baker.getByTestId('queued-status')).toHaveText(refusal);

        // The group shows them too.
        await page.getByRole('button', { name: 'Open the app' }).click();
        await expect(page.getByText('2 queued entries are not sent yet.')).toBeVisible();
        await page.getByRole('button', { name: /Flat/ }).click();
        const waiting = page.getByRole('region', { name: 'Queued receipts' });
        await expect(queuedRows(waiting)).toHaveCount(2);
        await expect(waiting).toContainText(refusal);

        // After the change, the server accepts it: the payer is now the device's own member.
        await queuedRows(waiting)
            .filter({ hasText: 'Bakery' })
            .getByRole('button', { name: 'Edit' })
            .click();
        await expect(page.getByRole('heading', { name: 'Edit queued entry' })).toBeVisible();
        await expect(page.getByRole('alert')).toHaveText(refusal);
        await expect(page.getByLabel('Description')).toHaveValue('Bakery');
        await expect(page.getByLabel('Amount in €')).toHaveValue('9,00');
        await expect(page.getByLabel('Date')).toHaveValue('2026-11-07');
        await expect(page.getByRole('button', { name: 'Paid by You, change' })).toBeVisible();
        await page.getByRole('button', { name: 'Paid by You, change' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Karl', exact: true }).click();
        await page.getByRole('button', { name: 'Queue', exact: true }).click();
        await expect(page).toHaveURL(/\/away$/);
        await expect(queuedRows(page)).toHaveCount(1);
        await expect(
            page.getByRole('status').filter({ hasText: 'Entry “Bakery” saved' }),
        ).toBeVisible();
        let receipts = await receiptsOf(request, group.token);
        expect(receipts.map((receipt) => receipt.merchant).sort()).toEqual(['Bakery', 'Ice cream']);
        // Ice cream 3,00 for Karl, paid by Samu. Bakery 9,00 for both, paid by Karl.
        expect(await balancesOf(request, group)).toEqual({ Samu: -150, Karl: 150 });

        // The other one is thrown away, after a question.
        await kiosk.getByRole('button', { name: 'Discard' }).click();
        const dialog = page.getByRole('dialog', { name: 'Discard queued entry?' });
        await expect(dialog).toContainText(
            'This device deletes the entry “Kiosk” and does not send it.',
        );
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(queuedRows(page)).toHaveCount(1);
        await kiosk.getByRole('button', { name: 'Discard' }).click();
        await dialog.getByRole('button', { name: 'Discard' }).click();
        await expect(queuedRows(page)).toHaveCount(0);
        await page.reload();
        await expect(page.getByText('The server is in reach.')).toBeVisible();
        await expect(queuedRows(page)).toHaveCount(0);
        receipts = await receiptsOf(request, group.token);
        expect(receipts).toHaveLength(2);
    });

    test('if the group no longer exists, the queued entry stays with the message of the server', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'Flat', { label: 'Bakery', amount: '9,00', sharedBy: ['You'] });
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
                                store.put({ ...row, token: 'doesnotexist' });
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
            groups.push({ token: 'doesnotexist', name: 'Old flat', memberId: 1, openedAt: '' });
            localStorage.setItem('splitti.groups.v1', JSON.stringify(groups));
        });
        await page.reload();
        const old = groupOnAway(page, 'Old flat');
        await expect(queuedRows(old)).toHaveCount(1);

        await goOnline(context);
        const status = queuedRows(old).getByTestId('queued-status');
        await expect(status).not.toHaveText(/waiting|sending/);
        const answer = await request.post('/api/v1/groups/doesnotexist/receipts', { data: {} });
        expect(answer.status()).toBe(404);
        await expect(status).toHaveText((await answer.json()).message);
    });
});

test.describe('the other screens without network', () => {
    test('show the hint and the way into away mode', async ({ page, context, request }) => {
        const group = await groupWithEntries(request);
        await atHome(page, group.token, 'Samu');

        // The server goes away while the group is open: the screen stays, the bar says so.
        await goOffline(context);
        const bar = page.getByTestId('offline-bar');
        await expect(bar).toContainText(
            'No connection to the server. Are you on your home network?',
        );
        await expect(bar.getByRole('button', { name: 'Try again' })).toBeVisible();
        await expect(bar.getByRole('link', { name: 'Away mode' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Balances' })).toBeVisible();
        await expectNoSidewaysScroll(page, 'Group overview without network');
        await expectTouchTargets(page, 'Group overview without network');

        // Every other screen of the group has the bar as well.
        for (const [button, heading] of [
            ['All receipts and change history', 'Receipts and history'],
            ['Settle up', 'Settle up'],
            ['Group settings', 'Group settings'],
            ['Manual', 'Manual entry'],
        ] as const) {
            await page.getByRole('button', { name: button, exact: true }).click();
            await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
            await expect(bar).toContainText(
                'No connection to the server. Are you on your home network?',
            );
            await expect(bar.getByRole('link', { name: 'Away mode' })).toBeVisible();
            await page.getByRole('button', { name: 'Back' }).click();
            await expect(page.getByRole('region', { name: 'Balances' })).toBeVisible();
        }

        // The link leads into the away mode.
        await bar.getByRole('link', { name: 'Away mode' }).click();
        await expect(page).toHaveURL(/\/away$/);
        await expect(page.getByRole('status').filter({ hasText: OFFLINE_HINT })).toBeVisible();
        await expect(awayBalance(groupOnAway(page, 'Flat'), 'You')).toContainText('get 18,00 €');
        // The away mode says it in its own words and needs no bar.
        await expect(bar).toHaveCount(0);

        // A group opened without the server cannot load. The hint shows the same way.
        await page.goto(`/g/${group.token}/history`);
        await expect(page.getByRole('alert')).toHaveText(
            'No connection to the server. Are you on your home network?',
        );
        await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
        await page.getByRole('button', { name: 'Away mode' }).click();
        await expect(page).toHaveURL(/\/away$/);

        // "Create group" and the start page: the start page is the away mode now.
        await page.goto('/new');
        await expect(page.getByTestId('offline-bar').getByRole('link')).toHaveText('Away mode');
        await page.goto('/');
        await expect(page).toHaveURL(/\/away$/);
    });

    test('“Scan receipt” leads to “Queue photo” and keeps the photo', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await page.getByRole('button', { name: 'Scan receipt' }).click();
        await expect(page.getByRole('heading', { name: 'Scan receipt' })).toBeVisible();
        // The sentence about the recognition stays.
        await expect(
            page.getByText('Recognition then takes a few seconds on the server.'),
        ).toBeVisible();

        // The server is gone, and the app has not noticed yet: the photo is picked as usual.
        await context.route(toServer, cutOff);
        await pickFromGallery(page, PHOTO_A);
        await expect(page.getByRole('heading', { name: 'Queue photo' })).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/away/photo\\?g=${group.token}$`));
        await expect(
            page.getByRole('status').filter({ hasText: 'No connection to the server.' }),
        ).toBeVisible();
        // The photo came along.
        const preview = page.getByRole('img', { name: 'The chosen receipt' });
        await expect(preview).toBeVisible();
        await expect
            .poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth))
            .toBeGreaterThan(0);
        await expect(
            page.getByText(
                /The server recognizes the receipt only when you\s+open Splitti on your home network/,
            ),
        ).toBeVisible();
        await expectNoSidewaysScroll(page, 'Queue photo');
        await expectTouchTargets(page, 'Queue photo');
        await page.getByRole('button', { name: 'Queue', exact: true }).click();
        await expect(page).toHaveURL(/\/away$/);
        await expect(queuedRows(groupOnAway(page, 'Flat'))).toHaveCount(1);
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

    test('if the server is already known to be out of reach, “Scan receipt” shows the way to “Queue photo”', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        await atHome(page, group.token, 'Samu');
        await page.getByRole('button', { name: 'Scan receipt' }).click();
        await expect(page.getByRole('heading', { name: 'Scan receipt' })).toBeVisible();
        await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);

        await goOffline(context);
        await expect(page.getByTestId('offline-bar')).toBeVisible();
        await expect(
            page.getByText('Recognition then takes a few seconds on the server.'),
        ).toBeVisible();
        await expectNoSidewaysScroll(page, 'Scan receipt without network');
        await expectTouchTargets(page, 'Scan receipt without network');
        await page.getByRole('main').getByRole('button', { name: 'Queue photo' }).click();
        await expect(page.getByRole('heading', { name: 'Queue photo' })).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/away/photo\\?g=${group.token}$`));
        await expect(page.getByText('No photo chosen yet.')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Queue', exact: true })).toBeDisabled();
    });
});

test.describe('on the home network', () => {
    test('away mode says that the server is in reach and leads to the app', async ({
        page,
        request,
    }) => {
        const group = await groupWithEntries(request);
        await atHome(page, group.token, 'Samu');
        await page.goto('/away');
        await expect(page.getByText('The server is in reach.')).toBeVisible();
        await expect(page.getByText(OFFLINE_HINT)).toHaveCount(0);
        await expect(awayBalance(groupOnAway(page, 'Flat'), 'You')).toContainText('get 18,00 €');

        // Queued at home, an entry goes up at once.
        await queueEntry(page, 'Flat', {
            label: 'Bakery',
            amount: '9,00',
            sharedBy: ['You', 'Karl'],
        });
        await expect(
            page.getByRole('status').filter({ hasText: 'Entry “Bakery” saved' }),
        ).toBeVisible();
        await expect(queuedRows(page)).toHaveCount(0);
        await expect(awayBalance(groupOnAway(page, 'Flat'), 'You')).toContainText('get 22,50 €');
        expect(await receiptsOf(request, group.token)).toHaveLength(3);

        await page.getByRole('button', { name: 'Open the app' }).click();
        await expect(page).toHaveURL(/\/$/);
        await expect(page.getByText('Your groups on this device')).toBeVisible();
        await expect(page.getByRole('button', { name: /Flat/ })).toContainText('you get 22,50 €');
    });

    test('removing a group from the device deletes its state and its queued entries, after a warning', async ({
        page,
        context,
        request,
    }) => {
        const group = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        const other = await createGroup(request, 'Trip', ['Samu', 'Toni']);
        await atHome(page, other.token, 'Samu');
        await atHome(page, group.token, 'Samu');
        await startAway(context, page);
        await queueEntry(page, 'Flat', { label: 'Bakery', amount: '9,00', sharedBy: ['You'] });
        await queueEntry(page, 'Trip', {
            label: 'Toll',
            amount: '12,00',
            sharedBy: ['You', 'Toni'],
        });
        // The server refuses the first, so it is still there in the home network.
        await tamperQueuedEntry(page, 'Bakery', 999_999);
        await tamperQueuedEntry(page, 'Toll', 999_999);
        await page.reload();
        await goOnline(context);
        await expect(queuedRows(page).getByText('The payer is not in the group.')).toHaveCount(2);

        await page.goto(`/g/${group.token}/settings`);
        await page.getByRole('button', { name: 'Remove group from this device' }).click();
        const dialog = page.getByRole('dialog', { name: 'Remove group from this device?' });
        await expect(dialog.getByRole('alert')).toHaveText(
            'Something is still queued for this group. Removing the group deletes it.',
        );
        await dialog.getByRole('button', { name: 'Remove from this device' }).click();
        await expect(page.getByText('Your groups on this device')).toBeVisible();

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
