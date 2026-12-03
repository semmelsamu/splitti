// Milestone 6: the app can be installed, is kept on the device by the service
// worker, opens without network on every path, and says when a new version waits.

import { expect, type Page, test } from '@playwright/test';
import { createGroup } from './helpers/api';
import { openGroupAs, serviceWorkerInCharge } from './helpers/ui';

/** Width and height from the header of a PNG file. */
function pngSize(file: Buffer): { width: number; height: number } {
    expect(file.subarray(1, 4).toString('latin1')).toBe('PNG');
    return { width: file.readUInt32BE(16), height: file.readUInt32BE(20) };
}

/** Paths of everything the service worker keeps. */
async function cachedPaths(page: Page): Promise<string[]> {
    return page.evaluate(async () => {
        const paths: string[] = [];
        for (const name of await caches.keys()) {
            for (const entry of await (await caches.open(name)).keys()) {
                paths.push(new URL(entry.url).pathname);
            }
        }
        return paths;
    });
}

test.describe('Installierbarkeit', () => {
    test('das Manifest beschreibt eine installierbare App, die Icons sind erreichbar', async ({
        page,
        request,
    }) => {
        await page.goto('/');
        const href = await page.locator('link[rel="manifest"]').getAttribute('href');
        expect(href).toBe('/manifest.webmanifest');

        const response = await request.get(href as string);
        expect(response.status()).toBe(200);
        const manifest = await response.json();
        expect(manifest).toMatchObject({
            name: 'Splitti',
            short_name: 'Splitti',
            lang: 'de',
            id: '/',
            start_url: '/',
            scope: '/',
            display: 'standalone',
            theme_color: '#1d4ed8',
            background_color: '#ffffff',
        });

        // What browsers ask of the icons: 192 and 512 pixels as PNG, and a maskable one.
        const sizes = manifest.icons.map(
            (icon: { sizes: string; purpose: string }) => `${icon.sizes} ${icon.purpose}`,
        );
        expect(sizes).toEqual(
            expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable']),
        );
        for (const icon of manifest.icons) {
            const file = await request.get(icon.src);
            expect(file.status(), icon.src).toBe(200);
            expect(file.headers()['content-type']).toBe('image/png');
            const [width, height] = icon.sizes.split('x').map(Number);
            expect(pngSize(await file.body())).toEqual({ width, height });
        }
    });

    test('die Hülle bringt mit, was iOS und der Browser-Tab brauchen', async ({
        page,
        request,
    }) => {
        await page.goto('/');
        await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
            'content',
            '#1d4ed8',
        );
        await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
            'content',
            /width=device-width/,
        );
        await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute(
            'content',
            'yes',
        );
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
        await expect(page).toHaveTitle('Splitti');

        const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
        const file = await request.get(touchIcon as string);
        expect(pngSize(await file.body())).toEqual({ width: 180, height: 180 });
        expect((await request.get('/favicon.svg')).status()).toBe(200);
    });

    test('der Service Worker übernimmt die Seite beim ersten Besuch, ohne Hinweis', async ({
        page,
    }) => {
        await page.goto('/');
        await serviceWorkerInCharge(page);
        const worker = await page.evaluate(async () => {
            const registration = await navigator.serviceWorker.ready;
            return {
                scope: registration.scope,
                script: registration.active?.scriptURL,
                waiting: registration.waiting !== null,
                controlled: navigator.serviceWorker.controller !== null,
            };
        });
        expect(new URL(worker.scope).pathname).toBe('/');
        expect(new URL(worker.script as string).pathname).toBe('/sw.js');
        expect(worker.controlled).toBe(true);
        expect(worker.waiting).toBe(false);
        await expect(page.getByTestId('update-notice')).toHaveCount(0);
    });

    test('Chromium meldet keine Hindernisse für die Installation', async ({ page }) => {
        await page.goto('/');
        await expect(page.getByText('Deine Gruppen auf diesem Gerät')).toBeVisible();
        await serviceWorkerInCharge(page);
        await page.reload();
        await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

        const session = await page.context().newCDPSession(page);
        const { installabilityErrors } = await session.send('Page.getInstallabilityErrors');
        expect(installabilityErrors).toEqual([]);
        const manifest = await session.send('Page.getAppManifest');
        expect(new URL(manifest.url).pathname).toBe('/manifest.webmanifest');
        expect(manifest.errors).toEqual([]);
    });
});

test.describe('ohne Netz', () => {
    test('die App öffnet auf jedem Pfad, auch auf tiefen', async ({ page, context }) => {
        await page.goto('/');
        await serviceWorkerInCharge(page);

        await context.setOffline(true);
        // A group screen: the shell is there and says that the server is out of reach.
        await page.goto('/g/abc/scan');
        await expect(page.getByRole('alert')).toHaveText(
            'Keine Verbindung zum Server. Bist du im Heimnetz?',
        );
        await expect(page).toHaveTitle('Splitti');
        await page.goto('/g/abc/beleg/12/bearbeiten');
        await expect(page.getByRole('button', { name: 'Unterwegs-Modus' })).toBeVisible();
        await page.goto('/unterwegs');
        await expect(page.getByRole('heading', { name: 'Unterwegs', level: 1 })).toBeVisible();
        await page.goto('/unterwegs/foto?g=abc');
        await expect(page.getByRole('heading', { name: 'Unterwegs', level: 1 })).toBeVisible();
        await page.goto('/neu');
        await expect(
            page.getByRole('heading', { name: 'Gruppe erstellen', level: 1 }),
        ).toBeVisible();
        await page.goto('/gibt/es/nicht');
        await expect(page.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeVisible();
        // The start page leads into the away mode.
        await page.goto('/');
        await expect(page).toHaveURL(/\/unterwegs$/);
    });

    test('der Service Worker beantwortet weder die API noch /up und speichert keine Bilder', async ({
        page,
        context,
        request,
    }) => {
        const { token } = await createGroup(request, 'Alter Name', ['Samu', 'Karl']);
        await openGroupAs(page, token, 'Samu');
        await serviceWorkerInCharge(page);
        // A group picture, shown in the title bar: pictures are not part of what is kept.
        const picture = await request.get('/icons/icon-192.png');
        const set = await request.put(`/api/v1/groups/${token}/image`, {
            data: await picture.body(),
            headers: { 'Content-Type': 'image/png' },
        });
        expect(set.status()).toBe(200);
        await page.reload();
        await expect(
            page.getByRole('heading', { name: 'Alter Name' }).locator('img'),
        ).toBeVisible();

        // With the server every answer is fresh.
        await request.patch(`/api/v1/groups/${token}`, { data: { name: 'Neuer Name' } });
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Neuer Name' })).toBeVisible();

        const kept = await cachedPaths(page);
        expect(kept).toContain('/index.html');
        expect(kept.some((path) => /^\/assets\/.+\.js$/.test(path))).toBe(true);
        expect(kept.some((path) => /^\/assets\/.+\.css$/.test(path))).toBe(true);
        expect(kept).toContain('/manifest.webmanifest');
        expect(kept.filter((path) => path.startsWith('/api/') || path === '/up')).toEqual([]);

        // Without the server the requests fail; nothing answers in its place.
        await context.setOffline(true);
        const answers = await page.evaluate(async (group) => {
            const outcome: Record<string, string> = {};
            for (const path of [
                `/api/v1/groups/${group}`,
                `/api/v1/groups/${group}/image`,
                '/up',
            ]) {
                outcome[path] = await fetch(path).then(
                    (response) => `answered ${response.status}`,
                    () => 'failed',
                );
            }
            return outcome;
        }, token);
        expect(Object.values(answers)).toEqual(['failed', 'failed', 'failed']);
    });
});

test.describe('neue Version', () => {
    test('wartet ein neuer Service Worker, zeigt jeder Screen den Hinweis; „Aktualisieren“ lädt mit ihm neu', async ({
        page,
    }) => {
        await page.goto('/');
        await serviceWorkerInCharge(page);
        await expect(page.getByText('Deine Gruppen auf diesem Gerät')).toBeVisible();
        const notice = page.getByTestId('update-notice');
        await expect(notice).toHaveCount(0);

        // A new version of the worker arrives while the app is open. The test brings it
        // in under another address of the same script; for the browser that is a new
        // worker for the same scope, which installs next to the running one and waits.
        await page.evaluate(() => navigator.serviceWorker.register('/sw.js?v=2'));
        await expect(notice).toBeVisible();
        await expect(notice).toContainText('Neue Version verfügbar');
        // It waits: the page is still run by the old worker.
        const before = await page.evaluate(async () => {
            const registration = await navigator.serviceWorker.ready;
            return {
                controller: navigator.serviceWorker.controller?.scriptURL,
                waiting: registration.waiting?.scriptURL,
            };
        });
        expect(before.controller).toMatch(/\/sw\.js$/);
        expect(before.waiting).toMatch(/\/sw\.js\?v=2$/);

        // The hint is on every screen, also after moving on within the app.
        await page.getByRole('button', { name: 'Gruppe erstellen' }).click();
        await expect(
            page.getByRole('heading', { name: 'Gruppe erstellen', level: 1 }),
        ).toBeVisible();
        await expect(notice).toBeVisible();
        await page.getByRole('button', { name: 'Zurück' }).click();
        await expect(page.getByText('Deine Gruppen auf diesem Gerät')).toBeVisible();
        await expect(notice).toBeVisible();

        // "Aktualisieren" lets the new worker take over and loads the app again, once.
        await page.evaluate(() => {
            (window as unknown as { beforeUpdate: boolean }).beforeUpdate = true;
        });
        let loads = 0;
        page.on('load', () => {
            loads += 1;
        });
        await notice.getByRole('button', { name: 'Aktualisieren' }).click();
        await page.waitForFunction(
            () =>
                (window as unknown as { beforeUpdate?: boolean }).beforeUpdate === undefined &&
                navigator.serviceWorker.controller !== null,
        );
        await expect(page.getByText('Deine Gruppen auf diesem Gerät')).toBeVisible();
        expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toMatch(
            /\/sw\.js\?v=2$/,
        );
        expect(loads).toBe(1);
    });
});
