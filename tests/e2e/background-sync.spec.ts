// Photos that wait on the device are sent by the service worker when the
// browser wakes it in the background, and the phone is notified. The test
// plays the browser's part through its developer interface.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type APIRequestContext, expect, test } from '@playwright/test';
import { createGroup } from './helpers/api';
import { deviceKeys, SCAN_TIMEOUT, serviceWorkerInCharge } from './helpers/ui';

// Notifications exist only in the full browser, not in the slim one the other
// tests run in.
test.use({ channel: 'chromium' });
test.setTimeout(SCAN_TIMEOUT * 2);

const PHOTO_A = path.resolve('tests/fixtures/receipts/kaufland-a.png');

async function receiptsOf(request: APIRequestContext, token: string) {
    return (await (await request.get(`/api/groups/${token}/receipts`)).json()).receipts;
}

test('lädt wartende Fotos hoch, wenn der Browser ihn weckt, auch ohne geöffnete App', async ({
    page,
    context,
    request,
    baseURL,
}) => {
    const origin = new URL(baseURL as string).origin;
    await context.grantPermissions(['notifications'], { origin });
    const group = await createGroup(request, 'WG Sonnenallee', ['Samu', 'Karl']);

    // The app was open once: the worker is installed and the device database exists.
    await page.goto('/');
    await serviceWorkerInCharge(page);
    await expect.poll(() => page.evaluate(() => indexedDB.databases())).not.toEqual([]);

    // A page of the same origin without the app: only the worker can send the photo.
    await page.goto('/api/health');
    const imageId = randomUUID();
    await page.evaluate(
        async ({ id, token, memberId, photo }) => {
            const bytes = Uint8Array.from(atob(photo), (char) => char.charCodeAt(0));
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
                const open = indexedDB.open('splitti');
                open.onsuccess = () => resolve(open.result);
                open.onerror = () => reject(open.error);
            });
            await new Promise<void>((resolve, reject) => {
                const transaction = db.transaction('outbox', 'readwrite');
                transaction.objectStore('outbox').put({
                    id,
                    token,
                    groupName: 'WG Sonnenallee',
                    memberId,
                    photo: new Blob([bytes], { type: 'image/png' }),
                    takenAt: '2026-11-14T17:30:00.000Z',
                    date: '2026-11-14',
                });
                transaction.oncomplete = () => resolve();
                transaction.onerror = () => reject(transaction.error);
            });
            db.close();
        },
        {
            id: imageId,
            token: group.token,
            memberId: group.memberId,
            photo: fs.readFileSync(PHOTO_A).toString('base64'),
        },
    );
    expect(await deviceKeys(page, 'outbox')).toEqual([imageId]);

    // What the browser does when the phone has a network again: wake the worker.
    const devtools = await context.newCDPSession(page);
    const registrations: { registrationId: string; scopeURL: string }[] = [];
    devtools.on('ServiceWorker.workerRegistrationUpdated', (event) => {
        registrations.push(...event.registrations);
    });
    await devtools.send('ServiceWorker.enable');
    await expect
        .poll(() => registrations.some((registration) => registration.scopeURL === `${origin}/`))
        .toBe(true);
    const registration = registrations.find((item) => item.scopeURL === `${origin}/`);
    // No window of the app in front: the phone gets a notification.
    await page.goto('about:blank');
    await devtools.send('ServiceWorker.dispatchSyncEvent', {
        origin,
        registrationId: registration?.registrationId as string,
        tag: 'splitti-outbox',
        lastChance: false,
    });

    await expect
        .poll(async () => (await receiptsOf(request, group.token)).length, {
            timeout: SCAN_TIMEOUT,
        })
        .toBe(1);
    const [receipt] = await receiptsOf(request, group.token);
    expect(receipt).toMatchObject({
        merchant: 'Kaufland',
        paidBy: group.memberId,
        itemCount: 6,
        openCount: 6,
    });

    const worker = context.serviceWorkers()[0];
    expect(worker).toBeDefined();
    await expect
        .poll(() =>
            worker?.evaluate(async () => {
                // The worker's own scope; its types are not among those of the tests.
                const scope = self as unknown as {
                    registration: {
                        getNotifications(): Promise<
                            { title: string; body: string; data?: { url?: string } }[]
                        >;
                    };
                };
                return (await scope.registration.getNotifications()).map((notification) => ({
                    title: notification.title,
                    body: notification.body,
                    url: notification.data?.url,
                }));
            }),
        )
        .toEqual([
            {
                title: 'Zettel erkannt · WG Sonnenallee',
                body: 'Kaufland · 11,63 € · 6 Positionen. Jetzt aufteilen.',
                url: `/g/${group.token}/beleg/${receipt.id}/bearbeiten`,
            },
        ]);

    // The outbox is empty; the app, opened later, finds the receipt under "Noch aufzuteilen".
    await page.goto(`/g/${group.token}`);
    expect(await deviceKeys(page, 'outbox')).toEqual([]);
    await page.getByRole('button', { name: 'Samu', exact: true }).click();
    await expect(
        page.getByRole('region', { name: 'Noch aufzuteilen' }).getByRole('button', {
            name: /Kaufland/,
        }),
    ).toBeVisible();
});
