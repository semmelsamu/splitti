// Addresses of the API, in one place: the requests use them, and so does what
// the device remembers of the answers.

const group = (token: string) => `/api/groups/${encodeURIComponent(token)}`;

export const paths = {
    group,
    snapshot: (token: string) => `${group(token)}/snapshot`,
    receipts: (token: string) => `${group(token)}/receipts`,
    receipt: (token: string, id: number) => `${group(token)}/receipts/${id}`,
    changes: (token: string) => `${group(token)}/changes`,
    settlement: (token: string) => `${group(token)}/settlement`,
    receiptImage: (token: string, id: number) => `${group(token)}/receipts/${id}/image`,
    receiptThumb: (token: string, id: number) => `${group(token)}/receipts/${id}/image?size=small`,
    groupImage: (token: string, image: string) =>
        `${group(token)}/image?v=${encodeURIComponent(image)}`,
};

/** Whether the address belongs to a group: only answers about a group are remembered. */
export function isGroupPath(path: string): boolean {
    return path.startsWith('/api/groups/') && path.length > '/api/groups/'.length;
}
