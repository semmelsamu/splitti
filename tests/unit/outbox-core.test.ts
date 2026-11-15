import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SavedScanDto } from '../../src/shared/api-types';
import {
    deliverPhoto,
    flushOutbox,
    MAX_SERVER_FAILURES,
    newPhotoId,
    type OutboxEntry,
    type OutboxStore,
    photoAddress,
    savedScanText,
    scanNotification,
    splitAddress,
} from '../../src/shared/outbox-core.js';
import { buildServiceWorker } from '../../src/sw/build';

function entry(id: string, takenAt: string, extra: Partial<OutboxEntry> = {}): OutboxEntry {
    return {
        id,
        token: 'tok en',
        groupName: 'WG',
        memberId: 7,
        photo: new Blob(['photo'], { type: 'image/jpeg' }),
        takenAt,
        date: takenAt.slice(0, 10),
        ...extra,
    };
}

/** An outbox in memory, in place of IndexedDB. */
function memoryStore(entries: OutboxEntry[]): OutboxStore & { list: () => OutboxEntry[] } {
    const map = new Map(entries.map((item) => [item.id, item]));
    return {
        all: async () => [...map.values()],
        get: async (id) => map.get(id),
        put: async (item) => {
            map.set(item.id, item);
        },
        delete: async (id) => {
            map.delete(id);
        },
        list: () => [...map.values()],
    };
}

const saved = (receiptId: number, itemCount = 6): SavedScanDto => ({
    receiptId,
    created: true,
    merchant: 'Kaufland',
    totalCents: 1163,
    itemCount,
});

const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });

interface Call {
    url: string;
    method: string;
    member: string | null;
}

/**
 * A server that answers uploads by the handle of the photo. `health` says
 * whether it gives a sign of life when asked.
 */
function server(
    upload: (id: string) => Response | Promise<Response>,
    health = true,
): { fetch: typeof fetch; calls: Call[] } {
    const calls: Call[] = [];
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({
            url,
            method: init?.method ?? 'GET',
            member: new Headers(init?.headers).get('X-Splitti-Member'),
        });
        if (url === '/api/health') {
            if (!health) throw new TypeError('Failed to fetch');
            return json({ status: 'ok' });
        }
        const id = /\/scan\/([^?]+)/.exec(url)?.[1] ?? '';
        return upload(id);
    }) as typeof fetch;
    return { fetch: fake, calls };
}

const unreachable = () => {
    throw new TypeError('Failed to fetch');
};

describe('the handle of a waiting photo', () => {
    it('is a random UUID the server accepts as a file name', () => {
        const ids = new Set(Array.from({ length: 200 }, newPhotoId));
        expect(ids.size).toBe(200);
        for (const id of ids) {
            expect(id).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
            );
        }
    });

    it('names the address the photo is sent to, with the day it was taken', () => {
        expect(photoAddress(entry('abc', '2026-11-15T10:00:00.000Z'))).toBe(
            '/api/groups/tok%20en/scan/abc?date=2026-11-15',
        );
    });
});

describe('sending one waiting photo', () => {
    it('puts the photo with its type and the member who took it', async () => {
        const { fetch, calls } = server(() => json(saved(12), 201));
        const result = await deliverPhoto(entry('a', '2026-11-15T10:00:00.000Z'), fetch);
        expect(result).toEqual({ outcome: 'saved', receipt: saved(12) });
        expect(calls).toEqual([
            { url: '/api/groups/tok%20en/scan/a?date=2026-11-15', method: 'PUT', member: '7' },
        ]);
    });

    it('counts a photo the server already knew as saved', async () => {
        const { fetch } = server(() => json({ ...saved(12), created: false }));
        const result = await deliverPhoto(entry('a', '2026-11-15T10:00:00.000Z'), fetch);
        expect(result.outcome).toBe('saved');
    });

    it('tells no connection from a server that failed and from one that refuses', async () => {
        const one = entry('a', '2026-11-15T10:00:00.000Z');
        expect(await deliverPhoto(one, server(unreachable).fetch)).toEqual({
            outcome: 'unreachable',
        });
        // A proxy answering for a server that is down.
        for (const status of [502, 503, 504]) {
            const down = server(() => new Response('Bad Gateway', { status }));
            expect(await deliverPhoto(one, down.fetch)).toEqual({ outcome: 'unreachable' });
        }
        expect(
            await deliverPhoto(
                one,
                server(() => json({ error: 'internal', message: 'Fehler auf dem Server.' }, 500))
                    .fetch,
            ),
        ).toEqual({ outcome: 'later', message: 'Fehler auf dem Server.' });
        expect(
            await deliverPhoto(
                one,
                server(() => json({ error: 'invalid', message: 'Kein Bild.' }, 400)).fetch,
            ),
        ).toEqual({ outcome: 'rejected', message: 'Kein Bild.' });
        // A proxy that refuses a large upload answers with a page, not with JSON.
        expect(
            await deliverPhoto(
                one,
                server(() => new Response('<html>413</html>', { status: 413 })).fetch,
            ),
        ).toEqual({ outcome: 'rejected', message: 'Der Server hat das Foto nicht angenommen.' });
    });

    it('does not take an answer that broke off for a saved photo', async () => {
        const { fetch } = server(() => new Response('{"receip', { status: 201 }));
        const result = await deliverPhoto(entry('a', '2026-11-15T10:00:00.000Z'), fetch);
        expect(result).toEqual({ outcome: 'unreachable' });
    });
});

describe('sending everything that waits', () => {
    it('sends the oldest photo first and empties the outbox', async () => {
        const store = memoryStore([
            entry('late', '2026-11-15T12:00:00.000Z'),
            entry('early', '2026-11-15T08:00:00.000Z'),
            entry('noon', '2026-11-15T10:00:00.000Z'),
        ]);
        const order: string[] = [];
        const { fetch } = server((id) => {
            order.push(id);
            return json(saved(order.length), 201);
        });
        const started: string[] = [];
        const done: string[] = [];
        const result = await flushOutbox({
            store,
            fetch,
            onStart: (item) => {
                started.push(item.id);
            },
            onResult: (item, outcome) => {
                done.push(`${item.id}:${outcome.outcome}`);
            },
        });
        expect(result).toEqual({ waiting: 0, busy: false });
        expect(order).toEqual(['early', 'noon', 'late']);
        expect(started).toEqual(['early', 'noon', 'late']);
        expect(done).toEqual(['early:saved', 'noon:saved', 'late:saved']);
        expect(store.list()).toEqual([]);
    });

    it('stops at the first photo that does not get through, and keeps all that are left', async () => {
        const store = memoryStore([
            entry('a', '2026-11-15T08:00:00.000Z'),
            entry('b', '2026-11-15T09:00:00.000Z'),
            entry('c', '2026-11-15T10:00:00.000Z'),
        ]);
        const { fetch, calls } = server(
            (id) => (id === 'a' ? json(saved(1), 201) : unreachable()),
            false,
        );
        const result = await flushOutbox({ store, fetch });
        expect(result).toEqual({ waiting: 2, busy: false });
        expect(store.list().map((item) => item.id)).toEqual(['b', 'c']);
        // The third photo was not even tried.
        expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(2);
        // Nothing is counted against a photo that only lacked the connection.
        expect(store.list().every((item) => item.failures === undefined)).toBe(true);
    });

    it('marks a photo the server refuses and carries on with the next', async () => {
        const store = memoryStore([
            entry('bad', '2026-11-15T08:00:00.000Z'),
            entry('good', '2026-11-15T09:00:00.000Z'),
        ]);
        const { fetch } = server((id) =>
            id === 'bad'
                ? json({ error: 'invalid', message: 'Das Bild konnte nicht gelesen werden.' }, 400)
                : json(saved(3), 201),
        );
        const result = await flushOutbox({ store, fetch });
        // A refused photo does not wait for the server any more; it waits for the user.
        expect(result).toEqual({ waiting: 0, busy: false });
        expect(store.list()).toHaveLength(1);
        expect(store.list()[0]).toMatchObject({
            id: 'bad',
            rejected: 'Das Bild konnte nicht gelesen werden.',
        });
    });

    it('leaves refused photos alone the next time', async () => {
        const store = memoryStore([
            entry('bad', '2026-11-15T08:00:00.000Z', { rejected: 'Kein Bild.' }),
        ]);
        const { fetch, calls } = server(() => json(saved(1), 201));
        expect(await flushOutbox({ store, fetch })).toEqual({ waiting: 0, busy: false });
        expect(calls).toEqual([]);
        expect(store.list()).toHaveLength(1);
    });

    it('gives up on a photo after the server failed on it several times', async () => {
        const store = memoryStore([entry('a', '2026-11-15T08:00:00.000Z')]);
        const { fetch } = server(() =>
            json({ error: 'internal', message: 'Auf dem Server ist ein Fehler aufgetreten.' }, 500),
        );
        for (let attempt = 1; attempt < MAX_SERVER_FAILURES; attempt++) {
            expect(await flushOutbox({ store, fetch })).toEqual({ waiting: 1, busy: false });
            expect(store.list()[0]).toMatchObject({ failures: attempt });
            expect(store.list()[0]?.rejected).toBeUndefined();
        }
        expect(await flushOutbox({ store, fetch })).toEqual({ waiting: 0, busy: false });
        expect(store.list()[0]).toMatchObject({
            failures: MAX_SERVER_FAILURES,
            rejected: 'Auf dem Server ist ein Fehler aufgetreten.',
        });
    });

    it('counts a photo that does not get through to a reachable server as failed, not as offline', async () => {
        // A proxy that cuts the connection on large uploads: the upload fails
        // like without a network, but the server gives a sign of life.
        const store = memoryStore([
            entry('big', '2026-11-15T08:00:00.000Z'),
            entry('small', '2026-11-15T09:00:00.000Z'),
        ]);
        const { fetch } = server(
            (id) => (id === 'big' ? unreachable() : json(saved(2), 201)),
            true,
        );
        const outcomes: string[] = [];
        const result = await flushOutbox({
            store,
            fetch,
            onResult: (item, outcome) => {
                outcomes.push(`${item.id}:${outcome.outcome}`);
            },
        });
        expect(outcomes).toEqual(['big:later', 'small:saved']);
        expect(result).toEqual({ waiting: 1, busy: false });
        expect(store.list()).toHaveLength(1);
        expect(store.list()[0]).toMatchObject({ id: 'big', failures: 1 });
    });

    it('skips a photo the user discarded while the others were sent', async () => {
        const store = memoryStore([
            entry('a', '2026-11-15T08:00:00.000Z'),
            entry('b', '2026-11-15T09:00:00.000Z'),
        ]);
        const { fetch, calls } = server(async (id) => {
            if (id === 'a') await store.delete('b');
            return json(saved(1), 201);
        });
        expect(await flushOutbox({ store, fetch })).toEqual({ waiting: 0, busy: false });
        expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
    });
});

describe('telling that a photo became a receipt', () => {
    it('words it with shop, total and number of positions', () => {
        expect(savedScanText(saved(1))).toBe('Kaufland · 11,63 € · 6 Positionen');
        expect(savedScanText({ merchant: 'Kaufland', totalCents: 95, itemCount: 1 })).toBe(
            'Kaufland · 0,95 € · 1 Position',
        );
        expect(savedScanText({ merchant: 'Kaufland', totalCents: -250, itemCount: 2 })).toBe(
            'Kaufland · -2,50 € · 2 Positionen',
        );
        expect(savedScanText(saved(1, 0))).toBe('Kaufland · nichts erkannt');
    });

    it('builds a notification that leads to splitting the receipt', () => {
        const notification = scanNotification(
            { token: 'abc', groupName: 'WG Sonnenallee' },
            saved(12),
        );
        expect(notification.title).toBe('Zettel erkannt · WG Sonnenallee');
        expect(notification.options.body).toBe(
            'Kaufland · 11,63 € · 6 Positionen. Jetzt aufteilen.',
        );
        expect(notification.options.data.url).toBe('/g/abc/beleg/12/bearbeiten');
        expect(notification.options.data.url).toBe(splitAddress('abc', 12));
        // The same receipt announced twice replaces its notification.
        expect(notification.options.tag).toBe('splitti-receipt-12');

        const empty = scanNotification({ token: 'abc', groupName: '' }, saved(13, 0));
        expect(empty.title).toBe('Zettel erkannt');
        expect(empty.options.body).toBe(
            'Kaufland · nichts erkannt. Trag die Positionen von Hand ein.',
        );
    });
});

describe('the service worker script', () => {
    const core = fs.readFileSync(path.resolve('src/shared/outbox-core.js'), 'utf8');
    const worker = fs.readFileSync(path.resolve('src/sw/service-worker.js'), 'utf8');
    const script = buildServiceWorker(core, worker, '20261115120000');

    it('is one classic script without exports that the browser can parse', () => {
        expect(script).not.toMatch(/^export /m);
        expect(script).not.toMatch(/^import /m);
        // Compiles the script without running it.
        expect(() => new Function(script)).not.toThrow();
    });

    it('carries the rules for waiting photos and the version of its build', () => {
        expect(script).toContain('async function flushOutbox(');
        expect(script).toContain("const CACHE = 'splitti-20261115120000';");
        expect(script).not.toContain('__VERSION__');
    });

    it('uses nothing of the shared rules that they do not define', () => {
        // The worker names what it takes from the rules in its "global" comment.
        const globals = /\/\* global ([^*]+)\*\//.exec(worker)?.[1]?.split(',') ?? [];
        expect(globals.length).toBeGreaterThan(0);
        for (const name of globals.map((item) => item.trim())) {
            expect(core, name).toMatch(
                new RegExp(`^export (async )?(function|const) ${name}\\b`, 'm'),
            );
        }
    });
});
