// The UI's only way to the server. Every call names the group by its token;
// the member this device acts as travels in a header for the change log.
//
// With the server in reach every answer comes fresh from it. What it says
// about a group is remembered on the device (answers.ts) and stands in when
// the server is out of reach; changes always need the server.

import type {
    ApiErrorDto,
    CreatedGroupDto,
    GroupDto,
    GroupInfoDto,
    HistoryDto,
    MemberDto,
    PaymentInput,
    ReceiptDetailDto,
    ReceiptInput,
    ReceiptSummaryDto,
    ScanDto,
    SpliitPreviewDto,
    TransferDto,
} from '../shared/api-types';
import { recallAnswer, rememberAnswer } from './answers';
import {
    fetchWithTimeout,
    reachability,
    reportReached,
    reportUnreachable,
    serverIsDown,
} from './connection';
import { knownGroup } from './device';
import { isGroupPath, paths } from './paths';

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
    /** JSON body, or a Blob that is sent as it is (the receipt photo). */
    body?: unknown;
    /** Group token; adds the acting member's header. */
    token?: string;
}

/** An answer, and whether it is fresh. */
export interface Answer<T> {
    data: T;
    /**
     * When the device stored this answer (ISO timestamp) if it comes from the
     * device because the server is out of reach; null if it is fresh.
     */
    storedAt: string | null;
}

/** In the home network the server answers in milliseconds; this is for networks that swallow requests. */
const READ_TIMEOUT_MS = 8000;
const WRITE_TIMEOUT_MS = 30_000;

function unreachable(): ApiRequestError {
    return new ApiRequestError(0, 'offline', 'Keine Verbindung zum Server. Bist du im Heimnetz?');
}

export async function requestAnswer<T>(
    path: string,
    options: RequestOptions = {},
): Promise<Answer<T>> {
    const method = options.method ?? 'GET';
    /** What the server says about a group is remembered and stands in when it is out of reach. */
    const remembered = method === 'GET' && isGroupPath(path);
    const recall = async (): Promise<Answer<T> | null> => {
        if (!remembered) return null;
        const answer = await recallAnswer<T>(path);
        return answer ? { data: answer.data, storedAt: answer.storedAt } : null;
    };

    // Known to be out of reach: show what the device has at once instead of
    // waiting for the request to fail. The probe in connection.ts notices when
    // the server is back.
    if (remembered && reachability() === 'offline') {
        const answer = await recall();
        if (answer) return answer;
    }

    const headers: Record<string, string> = {};
    let body: BodyInit | undefined;
    if (options.body instanceof Blob) {
        body = options.body;
        headers['Content-Type'] = options.body.type || 'application/octet-stream';
    } else if (options.body !== undefined) {
        body = JSON.stringify(options.body);
        headers['Content-Type'] = 'application/json';
    }
    const memberId = options.token ? knownGroup(options.token)?.memberId : null;
    if (memberId) headers['X-Splitti-Member'] = String(memberId);

    let response: Response | null;
    try {
        response = await fetchWithTimeout(
            path,
            { method, headers, body },
            remembered ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS,
        );
        // A proxy that answers for a server that is down.
        if (serverIsDown(response.status)) response = null;
    } catch {
        response = null;
    }
    if (!response) {
        reportUnreachable();
        const answer = await recall();
        if (answer) return answer;
        throw unreachable();
    }
    reportReached();

    if (response.status === 204) return { data: undefined as T, storedAt: null };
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
    if (remembered) void rememberAnswer(path, data);
    return { data: data as T, storedAt: null };
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    return (await requestAnswer<T>(path, options)).data;
}

const group = paths.group;

export const api = {
    createGroup: (input: { name: string; ownName: string; members: string[] }) =>
        request<CreatedGroupDto>('/api/groups', { method: 'POST', body: input }),

    /** What importing this export file of Spliit would create; stores nothing. */
    previewSpliitImport: (data: unknown) =>
        request<SpliitPreviewDto>('/api/import/spliit/preview', {
            method: 'POST',
            body: { export: data },
        }),

    /** Creates a new group from the export; `me` is the own participant's id in Spliit. */
    importSpliit: (data: unknown, me: string) =>
        request<CreatedGroupDto>('/api/import/spliit', {
            method: 'POST',
            body: { export: data, me },
        }),

    getGroup: (token: string) => request<GroupDto>(group(token), { token }),

    /** The group, and whether the answer is fresh or what the device remembers. */
    getGroupAnswer: (token: string) => requestAnswer<GroupDto>(group(token), { token }),

    renameGroup: (token: string, name: string) =>
        request<{ group: GroupInfoDto }>(group(token), {
            method: 'PATCH',
            body: { name },
            token,
        }),

    /** Sets or replaces the picture of the group; the server cuts it to a square. */
    setGroupImage: (token: string, picture: Blob) =>
        request<{ group: GroupInfoDto }>(`${group(token)}/image`, {
            method: 'PUT',
            body: picture,
            token,
        }),

    removeGroupImage: (token: string) =>
        request<{ group: GroupInfoDto }>(`${group(token)}/image`, { method: 'DELETE', token }),

    /** Address of the group picture with this handle (GroupInfoDto.image). */
    groupImageUrl: paths.groupImage,

    addMember: (token: string, name: string) =>
        request<{ member: MemberDto }>(`${group(token)}/members`, {
            method: 'POST',
            body: { name },
            token,
        }),

    updateMember: (
        token: string,
        id: number,
        change: { name?: string; active?: boolean; color?: string },
    ) =>
        request<{ member: MemberDto | null }>(`${group(token)}/members/${id}`, {
            method: 'PATCH',
            body: change,
            token,
        }),

    listReceipts: (token: string) =>
        request<{ receipts: ReceiptSummaryDto[] }>(paths.receipts(token), { token }),

    getReceipt: (token: string, id: number) =>
        request<ReceiptDetailDto>(paths.receipt(token, id), { token }),

    createReceipt: (token: string, input: ReceiptInput) =>
        request<{ id: number }>(`${group(token)}/receipts`, { method: 'POST', body: input, token }),

    updateReceipt: (token: string, id: number, input: ReceiptInput) =>
        request<ReceiptDetailDto>(`${group(token)}/receipts/${id}`, {
            method: 'PUT',
            body: input,
            token,
        }),

    deleteReceipt: (token: string, id: number) =>
        request<{ ok: true }>(`${group(token)}/receipts/${id}`, { method: 'DELETE', token }),

    restoreReceipt: (token: string, id: number) =>
        request<ReceiptDetailDto>(`${group(token)}/receipts/${id}/restore`, {
            method: 'POST',
            token,
        }),

    getHistory: (token: string) => request<HistoryDto>(paths.changes(token), { token }),

    getSettlement: (token: string) =>
        request<{ transfers: TransferDto[] }>(paths.settlement(token), { token }),

    createPayment: (token: string, input: PaymentInput) =>
        request<{ id: number }>(`${group(token)}/payments`, { method: 'POST', body: input, token }),

    deletePayment: (token: string, id: number) =>
        request<{ ok: true }>(`${group(token)}/payments/${id}`, { method: 'DELETE', token }),

    /** Address of the photo of a saved receipt. */
    receiptImageUrl: paths.receiptImage,

    /** Address of a small version of that photo, for lists. */
    receiptThumbUrl: paths.receiptThumb,

    /** Address of the photo of a scan that is not saved yet. */
    draftImageUrl: (token: string, imageId: string) =>
        `${group(token)}/scan/${encodeURIComponent(imageId)}`,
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
        xhr.open('POST', `${group(token)}/scan`);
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
            const data = xhr.response as (ScanDto & Partial<ApiErrorDto>) | null;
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
