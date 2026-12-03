// Addresses of the API, in one place. Everything lives under /api/v1.

const group = (token: string) => `/api/v1/groups/${encodeURIComponent(token)}`;

export const paths = {
    groups: '/api/v1/groups',
    group,
    members: (token: string) => `${group(token)}/members`,
    member: (token: string, id: number) => `${group(token)}/members/${id}`,
    scan: (token: string) => `${group(token)}/scan`,
    scanImage: (token: string, imageId: string) =>
        `${group(token)}/scan/${encodeURIComponent(imageId)}`,
    receipts: (token: string) => `${group(token)}/receipts`,
    receipt: (token: string, id: number) => `${group(token)}/receipts/${id}`,
    restoreReceipt: (token: string, id: number) => `${group(token)}/receipts/${id}/restore`,
    receiptImage: (token: string, id: number) => `${group(token)}/receipts/${id}/image`,
    receiptThumb: (token: string, id: number) => `${group(token)}/receipts/${id}/image?size=small`,
    changes: (token: string) => `${group(token)}/changes`,
    settlement: (token: string) => `${group(token)}/settlement`,
    payments: (token: string) => `${group(token)}/payments`,
    payment: (token: string, id: number) => `${group(token)}/payments/${id}`,
    image: (token: string) => `${group(token)}/image`,
    groupImage: (token: string, image: string) =>
        `${group(token)}/image?v=${encodeURIComponent(image)}`,
};
