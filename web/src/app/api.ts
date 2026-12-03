// The UI's only way to the server. Every call names the group by its token;
// the member this device acts as travels in a header for the change log.
//
// Every answer comes fresh from the server. If the server does not answer, the
// call fails with the "no connection" error. The only thing kept is the last
// answer of GET /groups/:token, for the time on the way (away-store.ts).

import type { operations } from '../api/v1';
import type { ApiErrorDto, ScanDto } from './api-types';
import { saveState } from './away-store';
import { fetchWithTimeout, reportReached, reportUnreachable, serverIsDown } from './connection';
import { knownGroup } from './device';
import { paths } from './paths';

type Operation = keyof operations;

/** What an operation of the contract answers when it succeeds. */
type Answer<Op extends Operation> = operations[Op]['responses'] extends infer Responses
    ? Responses extends { 200: { content: { 'application/json': infer Json } } }
        ? Json
        : Responses extends { 201: { content: { 'application/json': infer Json } } }
          ? Json
          : never
    : never;

/** The JSON body an operation of the contract takes. */
type Input<Op extends Operation> = operations[Op] extends {
    requestBody: { content: { 'application/json': infer Json } };
}
    ? Json
    : never;

export class ApiRequestError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
    }
}

interface RequestOptions {
    method?: string;
    /** JSON body, or a Blob that is sent as it is (a picture). */
    body?: unknown;
    /** Group token; adds the acting member's header. */
    token?: string;
    /** The acting member, where it is not the one the device acts as now (queued items). */
    memberId?: number | null;
    /** `Idempotency-Key`: sent again under the same key, the server creates nothing twice. */
    idempotencyKey?: string;
    /** How long to wait for the answer, where the usual time is too short. */
    timeoutMs?: number;
}

/** What a queued item is sent with: the key and the member from the time it was queued. */
export interface SentAs {
    key: string;
    memberId: number | null;
}

/** In the home network the server answers in milliseconds; this is for networks that swallow requests. */
const READ_TIMEOUT_MS = 8000;
const WRITE_TIMEOUT_MS = 30_000;
/** The server recognises one receipt at a time and gives a scan up to three minutes. */
const SCAN_TIMEOUT_MS = 180_000;

/** What every screen says when the server does not answer. */
export const UNREACHABLE_MESSAGE = 'Keine Verbindung zum Server. Bist du im Heimnetz?';

/** Status 0: the server did not answer at all. */
function unreachable(): ApiRequestError {
    return new ApiRequestError(0, 'offline', UNREACHABLE_MESSAGE);
}

/** Whether the error says that the server did not answer. */
export function isUnreachable(error: unknown): boolean {
    return error instanceof ApiRequestError && error.status === 0;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const method = options.method ?? 'GET';
    const headers: Record<string, string> = {};
    let body: BodyInit | undefined;
    if (options.body instanceof Blob) {
        body = options.body;
        headers['Content-Type'] = options.body.type || 'application/octet-stream';
    } else if (options.body !== undefined) {
        body = JSON.stringify(options.body);
        headers['Content-Type'] = 'application/json';
    }
    const memberId =
        options.memberId !== undefined
            ? options.memberId
            : options.token
              ? knownGroup(options.token)?.memberId
              : null;
    if (memberId) headers['X-Splitti-Member'] = String(memberId);
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

    let response: Response | null;
    try {
        response = await fetchWithTimeout(
            path,
            { method, headers, body, cache: 'no-store' },
            options.timeoutMs ?? (method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS),
        );
        // A proxy that answers for a server that is down.
        if (serverIsDown(response.status)) response = null;
    } catch {
        response = null;
    }
    if (!response) {
        reportUnreachable();
        throw unreachable();
    }
    reportReached();

    let data: unknown;
    try {
        data = await response.json();
    } catch {
        data = undefined;
    }
    if (!response.ok) {
        const error = data as Partial<ApiErrorDto> | undefined;
        throw new ApiRequestError(
            response.status,
            error?.error ?? 'error',
            error?.message ?? 'Das hat nicht geklappt. Versuch es noch einmal.',
        );
    }
    return data as T;
}

export const api = {
    createGroup: (input: Input<'createGroup'>) =>
        request<Answer<'createGroup'>>(paths.groups, { method: 'POST', body: input }),

    /** Every answer is also kept on the device as the last state of the group. */
    getGroup: async (token: string) => {
        const data = await request<Answer<'getGroup'>>(paths.group(token), { token });
        // Kept before the screen shows it, so what is on the screen is also there on the
        // way. A storage that does not answer must not hold the app up.
        await Promise.race([saveState(token, data), new Promise((go) => setTimeout(go, 1000))]);
        return data;
    },

    renameGroup: (token: string, name: string) =>
        request<Answer<'renameGroup'>>(paths.group(token), {
            method: 'PATCH',
            body: { name } satisfies Input<'renameGroup'>,
            token,
        }),

    /** Sets or replaces the picture of the group; the server cuts it to a square. */
    setGroupImage: (token: string, picture: Blob) =>
        request<Answer<'setGroupImage'>>(paths.image(token), {
            method: 'PUT',
            body: picture,
            token,
        }),

    removeGroupImage: (token: string) =>
        request<Answer<'removeGroupImage'>>(paths.image(token), { method: 'DELETE', token }),

    /** Address of the group picture with this handle (GroupInfoDto.image). */
    groupImageUrl: paths.groupImage,

    addMember: (token: string, name: string) =>
        request<Answer<'addMember'>>(paths.members(token), {
            method: 'POST',
            body: { name } satisfies Input<'addMember'>,
            token,
        }),

    updateMember: (token: string, id: number, change: Input<'updateMember'>) =>
        request<Answer<'updateMember'>>(paths.member(token, id), {
            method: 'PATCH',
            body: change,
            token,
        }),

    listReceipts: (token: string) =>
        request<Answer<'listReceipts'>>(paths.receipts(token), { token }),

    getReceipt: (token: string, id: number) =>
        request<Answer<'getReceipt'>>(paths.receipt(token, id), { token }),

    createReceipt: (token: string, input: Input<'createReceipt'>) =>
        request<Answer<'createReceipt'>>(paths.receipts(token), {
            method: 'POST',
            body: input,
            token,
        }),

    /** Sends an entry that was queued on the way. */
    createQueuedReceipt: (token: string, input: Input<'createReceipt'>, sent: SentAs) =>
        request<Answer<'createReceipt'>>(paths.receipts(token), {
            method: 'POST',
            body: input,
            token,
            memberId: sent.memberId,
            idempotencyKey: sent.key,
        }),

    /** Sends a photo that was queued on the way; the answer is the recognised draft. */
    scanQueued: (token: string, photo: Blob, sent: SentAs) =>
        request<Answer<'scanReceipt'>>(paths.scan(token), {
            method: 'POST',
            body: photo,
            token,
            memberId: sent.memberId,
            idempotencyKey: sent.key,
            timeoutMs: SCAN_TIMEOUT_MS,
        }),

    /** Whether the server still has the picture of a draft; it drops them after a day. */
    hasDraftImage: async (token: string, imageId: string): Promise<boolean> => {
        try {
            await request<unknown>(paths.scanImage(token, imageId), { token });
            return true;
        } catch (error) {
            if (error instanceof ApiRequestError && error.status === 404) return false;
            throw error;
        }
    },

    updateReceipt: (token: string, id: number, input: Input<'updateReceipt'>) =>
        request<Answer<'updateReceipt'>>(paths.receipt(token, id), {
            method: 'PUT',
            body: input,
            token,
        }),

    deleteReceipt: (token: string, id: number) =>
        request<Answer<'deleteReceipt'>>(paths.receipt(token, id), { method: 'DELETE', token }),

    restoreReceipt: (token: string, id: number) =>
        request<Answer<'restoreReceipt'>>(paths.restoreReceipt(token, id), {
            method: 'POST',
            token,
        }),

    getHistory: (token: string) => request<Answer<'listChanges'>>(paths.changes(token), { token }),

    getSettlement: (token: string) =>
        request<Answer<'getSettlement'>>(paths.settlement(token), { token }),

    createPayment: (token: string, input: Input<'createPayment'>) =>
        request<Answer<'createPayment'>>(paths.payments(token), {
            method: 'POST',
            body: input,
            token,
        }),

    deletePayment: (token: string, id: number) =>
        request<Answer<'deletePayment'>>(paths.payment(token, id), { method: 'DELETE', token }),

    /** Address of the photo of a saved receipt. */
    receiptImageUrl: paths.receiptImage,

    /** Address of a small version of that photo, for lists. */
    receiptThumbUrl: paths.receiptThumb,

    /** Address of the photo of a scan that is not saved yet. */
    draftImageUrl: paths.scanImage,
};

/**
 * Uploads a receipt photo for recognition. XMLHttpRequest instead of fetch,
 * because only it reports how much of the upload is done.
 *
 * @param onUploaded Share of the photo that has reached the server, 0 to 1.
 */
export function uploadScan(
    token: string,
    photo: Blob,
    onUploaded: (share: number) => void,
): Promise<ScanDto> {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', paths.scan(token));
        xhr.responseType = 'json';
        xhr.setRequestHeader('Content-Type', photo.type || 'image/jpeg');
        const memberId = knownGroup(token)?.memberId;
        if (memberId) xhr.setRequestHeader('X-Splitti-Member', String(memberId));
        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) onUploaded(event.loaded / event.total);
        };
        xhr.upload.onload = () => onUploaded(1);
        xhr.onerror = () => {
            reportUnreachable();
            reject(unreachable());
        };
        xhr.onload = () => {
            if (serverIsDown(xhr.status)) {
                reportUnreachable();
                reject(unreachable());
                return;
            }
            reportReached();
            const data = xhr.response as (Answer<'scanReceipt'> & Partial<ApiErrorDto>) | null;
            if (xhr.status >= 200 && xhr.status < 300 && data) {
                resolve(data);
            } else {
                reject(
                    new ApiRequestError(
                        xhr.status,
                        data?.error ?? 'error',
                        data?.message ??
                            'Die Erkennung hat nicht geklappt. Versuch es noch einmal.',
                    ),
                );
            }
        };
        xhr.send(photo);
    });
}

/** Message for the user from whatever was thrown. */
export function errorMessage(error: unknown): string {
    return error instanceof ApiRequestError
        ? error.message
        : 'Das hat nicht geklappt. Versuch es noch einmal.';
}
