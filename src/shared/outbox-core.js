// What a device keeps for times without the server, and how photos that wait
// on it reach the server.
//
// Plain JavaScript on purpose: the app imports this file, and the service
// worker gets it inlined (src/pages/sw.js.ts strips the word "export"), so
// both deliver photos by the same rules. Nothing here may use an import, the
// DOM or anything else a service worker does not have. The types are in
// outbox-core.d.ts.

/** The database of the device: photos that wait, and the last answers of the server. */
export const DEVICE_DB = 'splitti';
/** Store of the photos that wait for the server, by their handle. */
export const OUTBOX = 'outbox';
/** Store of the last answer of the server per address. */
export const ANSWERS = 'answers';
/** Name of the lock, the channel and the background sync that belong to the outbox. */
export const OUTBOX_TAG = 'splitti-outbox';
/** After this many failures on the server a photo stops being retried by itself. */
export const MAX_SERVER_FAILURES = 3;
/**
 * How long one photo may take: the upload, the wait for its turn on the server
 * and the recognition. Without a limit a network that swallows requests would
 * hold up all photos behind this one.
 */
export const DELIVERY_TIMEOUT_MS = 180_000;

export function openDeviceDb() {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open(DEVICE_DB, 1);
        open.onupgradeneeded = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains(OUTBOX))
                db.createObjectStore(OUTBOX, { keyPath: 'id' });
            if (!db.objectStoreNames.contains(ANSWERS)) {
                db.createObjectStore(ANSWERS, { keyPath: 'path' });
            }
        };
        open.onsuccess = () => {
            const db = open.result;
            // Another tab or the service worker wants to change the layout: let go.
            db.onversionchange = () => db.close();
            resolve(db);
        };
        open.onerror = () => reject(open.error);
        open.onblocked = () => reject(new Error('device database is blocked'));
    });
}

/**
 * Runs `work` on one store in one transaction. Resolves with the result of the
 * request `work` returns (if any) once everything is written.
 */
export function inStore(db, name, mode, work) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(name, mode);
        const request = work(transaction.objectStore(name));
        transaction.oncomplete = () => resolve(request ? request.result : undefined);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
    });
}

/** The outbox of the device database. */
export function outboxStore(db) {
    return {
        all: () => inStore(db, OUTBOX, 'readonly', (store) => store.getAll()),
        get: (id) => inStore(db, OUTBOX, 'readonly', (store) => store.get(id)),
        put: (entry) => inStore(db, OUTBOX, 'readwrite', (store) => store.put(entry)),
        delete: (id) => inStore(db, OUTBOX, 'readwrite', (store) => store.delete(id)),
    };
}

/** A new handle for a photo: a random UUID. Works without HTTPS, unlike crypto.randomUUID. */
export function newPhotoId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Where a waiting photo is sent. */
export function photoAddress(entry) {
    return `/api/groups/${encodeURIComponent(entry.token)}/scan/${entry.id}?date=${entry.date}`;
}

/** Answers of a proxy whose server is down: the same as no connection. */
function serverIsDown(status) {
    return status === 502 || status === 503 || status === 504;
}

/**
 * Sends one waiting photo and says what became of it:
 *   saved        the server made a receipt of it (or had done so before)
 *   unreachable  no connection to the server; nothing else will get through either
 *   later        the server answered but failed; worth another try
 *   rejected     the server will never take this photo (not an image, too large, group gone)
 */
export async function deliverPhoto(entry, fetchImpl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
    let response;
    let data;
    try {
        response = await fetchImpl(photoAddress(entry), {
            method: 'PUT',
            headers: {
                'Content-Type': entry.photo.type || 'image/jpeg',
                'X-Splitti-Member': String(entry.memberId),
            },
            body: entry.photo,
            signal: controller.signal,
        });
        if (serverIsDown(response.status)) return { outcome: 'unreachable' };
        try {
            data = await response.json();
        } catch {
            data = undefined;
        }
    } catch {
        return { outcome: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
    if (response.ok) {
        // An answer that broke off on the way: the next try finds the receipt.
        if (!data || typeof data.receiptId !== 'number') return { outcome: 'unreachable' };
        return { outcome: 'saved', receipt: data };
    }
    const message =
        data && typeof data.message === 'string'
            ? data.message
            : 'Der Server hat das Foto nicht angenommen.';
    if (response.status >= 500 || response.status === 408 || response.status === 429) {
        return { outcome: 'later', message };
    }
    return { outcome: 'rejected', message };
}

/** Whether the server gives a sign of life. */
export async function serverAnswers(fetchImpl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
        const response = await fetchImpl('/api/health', {
            cache: 'no-store',
            signal: controller.signal,
        });
        return response.ok;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Sends every waiting photo, oldest first, and stops as soon as the server is
 * out of reach. Only one sender at a time: page and service worker share a
 * lock, and the server knows a photo by its handle, so none arrives twice.
 *
 * Resolves with the number of photos that still wait for the server; with
 * `ifAvailable` and another sender at work it resolves with `busy` instead.
 */
export async function flushOutbox(options = {}) {
    const send = async () => {
        const db = options.store ? null : await openDeviceDb();
        const store = options.store ?? outboxStore(db);
        try {
            const entries = (await store.all())
                .filter((entry) => !entry.rejected)
                .sort((a, b) => (a.takenAt < b.takenAt ? -1 : a.takenAt > b.takenAt ? 1 : 0));
            let waiting = 0;
            for (let index = 0; index < entries.length; index++) {
                // The user may have discarded the photo since the list was read.
                const entry = await store.get(entries[index].id);
                if (!entry || entry.rejected) continue;

                if (options.onStart) await options.onStart(entry);
                const send = options.fetch ?? fetch;
                let result = await deliverPhoto(entry, send);
                // The photo did not get through although the server is there (a
                // proxy that cuts off large uploads, for example): that is this
                // photo failing, not the connection, and must not be tried for ever.
                if (result.outcome === 'unreachable' && (await serverAnswers(send))) {
                    result = {
                        outcome: 'later',
                        message:
                            'Das Foto kam nicht beim Server an. Vielleicht ist es zu groß für den Proxy.',
                    };
                }
                if (result.outcome === 'saved') {
                    await store.delete(entry.id);
                } else if (result.outcome === 'rejected') {
                    await store.put({ ...entry, rejected: result.message });
                } else if (result.outcome === 'later') {
                    const failures = (entry.failures ?? 0) + 1;
                    // A photo the server keeps failing on must not wait unseen for ever.
                    if (failures >= MAX_SERVER_FAILURES) {
                        await store.put({ ...entry, failures, rejected: result.message });
                    } else {
                        await store.put({ ...entry, failures });
                        waiting += 1;
                    }
                }
                if (options.onResult) await options.onResult(entry, result);
                if (result.outcome === 'unreachable') {
                    waiting += entries.length - index;
                    break;
                }
            }
            return { waiting, busy: false };
        } finally {
            if (db) db.close();
        }
    };

    const locks = globalThis.navigator?.locks;
    if (!locks) return send();
    return locks.request(OUTBOX_TAG, { ifAvailable: options.ifAvailable === true }, (lock) =>
        lock ? send() : { waiting: 0, busy: true },
    );
}

/** 1163 → "11,63 €". Money is integer cents; this is src/core/money.ts in short. */
function euroText(cents) {
    const abs = Math.abs(cents);
    return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')} €`;
}

/** Where the receipt that came of a waiting photo is split. */
export function splitAddress(token, receiptId) {
    return `/g/${encodeURIComponent(token)}/beleg/${receiptId}/bearbeiten`;
}

/** What a recognised photo is called: "Kaufland · 11,63 € · 6 Positionen". */
export function savedScanText(receipt) {
    if (receipt.itemCount === 0) return `${receipt.merchant} · nichts erkannt`;
    return `${receipt.merchant} · ${euroText(receipt.totalCents)} · ${
        receipt.itemCount === 1 ? '1 Position' : `${receipt.itemCount} Positionen`
    }`;
}

/** The notification of the phone for a photo that became a receipt. */
export function scanNotification(entry, receipt) {
    return {
        title: entry.groupName ? `Zettel erkannt · ${entry.groupName}` : 'Zettel erkannt',
        options: {
            body:
                receipt.itemCount === 0
                    ? `${savedScanText(receipt)}. Trag die Positionen von Hand ein.`
                    : `${savedScanText(receipt)}. Jetzt aufteilen.`,
            icon: '/icons/icon-192.png',
            badge: '/icons/icon-192.png',
            // One notification per receipt, however often it is announced.
            tag: `splitti-receipt-${receipt.receiptId}`,
            data: { url: splitAddress(entry.token, receipt.receiptId) },
        },
    };
}
