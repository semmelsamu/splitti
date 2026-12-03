import { expect, type Locator, type Page } from '@playwright/test';

/** Recognition takes a few seconds, more when several tests wait in the server's queue. */
export const SCAN_TIMEOUT = 90_000;

/** Opens the group on this device and picks who the device is. */
export async function openGroupAs(page: Page, token: string, name: string): Promise<void> {
    await page.goto(`/g/${token}`);
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('region', { name: 'Salden' })).toBeVisible();
}

/** The row of a member in the balance list of the overview. */
export function balanceRow(page: Page, name: string): Locator {
    return page
        .getByRole('region', { name: 'Salden' })
        .locator('div')
        .filter({ has: page.getByText(name, { exact: true }) })
        .last();
}

/** The positions on the split screen, top to bottom. */
export function positions(page: Page): Locator {
    return page.getByRole('main').getByRole('listitem');
}

/** Taps member chips of one position; "alle" selects everyone. */
export async function assign(position: Locator, ...names: string[]): Promise<void> {
    for (const name of names) {
        await position.getByRole('button', { name, exact: true }).click();
    }
}

/** Uploads a photo through "Aus Galerie" and waits for the split screen. */
export async function scanFromGallery(page: Page, file: string): Promise<void> {
    await page.getByRole('button', { name: 'Zettel scannen' }).click();
    await expect(page.getByRole('heading', { name: 'Zettel scannen' })).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Aus Galerie' }).click();
    await (await chooser).setFiles(file);
    await expect(page.getByRole('heading', { name: 'Beleg aufteilen' })).toBeVisible({
        timeout: SCAN_TIMEOUT,
    });
}

/** Waits until the service worker is active and controls the page. */
export async function serviceWorkerInCharge(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
            await new Promise<void>((resolve) => {
                navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
                    once: true,
                });
            });
        }
    });
}

/** Waits until the worker has stored the files of the app shell the page handed over. */
export async function shellKept(page: Page): Promise<void> {
    await expect
        .poll(() =>
            page.evaluate(async () => {
                let files = 0;
                for (const name of await caches.keys()) {
                    if (!name.startsWith('splitti-')) continue;
                    const cache = await caches.open(name);
                    files += (await cache.keys()).filter((entry) =>
                        entry.url.includes('/_astro/'),
                    ).length;
                }
                return files;
            }),
        )
        .toBeGreaterThan(0);
}

/** Nothing may be wider than the screen. */
export async function expectNoSidewaysScroll(page: Page, where: string): Promise<void> {
    const overflow = await page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
    });
    expect(overflow, `${where}: seitliches Scrollen`).toBeLessThanOrEqual(0);
}

/** Buttons, links in lists, fields: at least 44 px tall, as on the wireframes. */
export async function expectTouchTargets(page: Page, where: string): Promise<void> {
    const small = await page.evaluate(() => {
        const found: string[] = [];
        const controls = document.querySelectorAll<HTMLElement>(
            'button, a[href], input:not([type="hidden"]):not([type="file"]), select',
        );
        for (const control of controls) {
            const box = control.getBoundingClientRect();
            if (box.width === 0 || box.height === 0) continue; // not shown
            // A checkbox sits inside a label of full size; a link inside a sentence is text.
            if (control instanceof HTMLInputElement && control.type === 'checkbox') {
                const label = control.closest('label')?.getBoundingClientRect();
                if (label && label.height >= 44 && label.width >= 44) continue;
            }
            if (
                control instanceof HTMLAnchorElement &&
                getComputedStyle(control).display === 'inline'
            )
                continue;
            // The invisible backdrop button of a sheet covers the screen; skip nothing else.
            if (box.height < 44 || box.width < 44) {
                found.push(
                    `${control.tagName.toLowerCase()} „${(control.getAttribute('aria-label') ?? control.textContent ?? '').trim().slice(0, 30)}“ ${Math.round(box.width)}×${Math.round(box.height)}`,
                );
            }
        }
        return found;
    });
    expect(small, `${where}: zu kleine Tippflächen`).toEqual([]);
}

/**
 * Keys of a store of the device database (src/shared/outbox-core.js): the
 * handles of the photos in "outbox", the addresses in "answers". Empty while
 * the app has not created the database yet.
 */
export function deviceKeys(page: Page, store: 'outbox' | 'answers'): Promise<string[]> {
    return page.evaluate(async (name) => {
        const known = await indexedDB.databases();
        if (!known.some((db) => db.name === 'splitti')) return [];
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const open = indexedDB.open('splitti');
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
        });
        try {
            if (!db.objectStoreNames.contains(name)) return [];
            return await new Promise<string[]>((resolve, reject) => {
                const request = db.transaction(name, 'readonly').objectStore(name).getAllKeys();
                request.onsuccess = () => resolve(request.result.map(String));
                request.onerror = () => reject(request.error);
            });
        } finally {
            db.close();
        }
    }, store);
}

/** Waits until the device has stored everything about the group for times without the server. */
export async function groupKept(page: Page, token: string): Promise<void> {
    await expect
        .poll(async () =>
            (await deviceKeys(page, 'answers')).includes(`/api/groups/${token}/snapshot`),
        )
        .toBe(true);
}

/** Picks a photo through "Aus Galerie" on the scan screen, without waiting for what comes of it. */
export async function pickFromGallery(
    page: Page,
    file: string | { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Zettel scannen' })).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Aus Galerie' }).click();
    await (await chooser).setFiles(file);
}
