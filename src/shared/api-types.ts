// Shapes of the JSON the API sends and receives, shared by server and UI.

export interface MemberDto {
    id: number;
    name: string;
    color: string;
    /** False for members that were removed but still appear in old entries. */
    active: boolean;
}

export interface BalanceDto {
    memberId: number;
    /** Positive: the group owes this member. Negative: the member owes the group. */
    cents: number;
}

export interface GroupInfoDto {
    name: string;
    createdAt: string;
    /**
     * Handle of the group picture, or null without one. It changes with every
     * new picture and belongs into the address: …/image?v=<handle>.
     */
    image: string | null;
}

export interface GroupDto {
    group: GroupInfoDto;
    members: MemberDto[];
    balances: BalanceDto[];
}

export interface CreatedGroupDto {
    token: string;
    memberId: number;
}

/** A participant of a Spliit group as the import would take them over. */
export interface SpliitPreviewMemberDto {
    /** Id of the participant in Spliit; names the device's own member when importing. */
    id: string;
    name: string;
    color: string;
    /** Balance after the import. Positive: the group owes this member. */
    balanceCents: number;
}

/** Result of POST /api/import/spliit/preview: what importing the export would create. */
export interface SpliitPreviewDto {
    groupName: string;
    members: SpliitPreviewMemberDto[];
    receiptCount: number;
    paymentCount: number;
    /** Day of the oldest and of the newest entry (YYYY-MM-DD); null without entries. */
    firstDate: string | null;
    lastDate: string | null;
    /** German sentences about what the import adapts or leaves out. */
    notes: string[];
}

export interface ApiErrorDto {
    error: string;
    /** German, fit to show to the user. */
    message: string;
}

export type ItemKind = 'item' | 'deposit' | 'discount';
export type ReceiptSource = 'scan' | 'manual';

/** Result of POST …/scan: a draft, nothing is saved yet except the image. */
export interface ScanDto {
    /** Handle of the uploaded image; passed on when the receipt is saved. */
    imageId: string;
    /** False if nothing usable was recognised: the receipt starts empty, with the image. */
    usable: boolean;
    merchant: string;
    /** YYYY-MM-DD, or null if the receipt shows no readable date. */
    date: string | null;
    detectedTotalCents: number | null;
    items: ScanItemDto[];
}

export interface ScanItemDto {
    label: string;
    amountCents: number;
    kind: ItemKind;
    /** The line could not be read completely; the UI asks the user to check it. */
    needsReview: boolean;
}

/**
 * Result of PUT …/scan/:imageId: a photo that waited on a device is now a
 * receipt whose positions are still open.
 */
export interface SavedScanDto {
    receiptId: number;
    /** False if this photo had already become a receipt: the upload was a repetition. */
    created: boolean;
    merchant: string;
    totalCents: number;
    /** How many positions were recognised; 0 if nothing usable was found. */
    itemCount: number;
}

/** A position as sent when saving a receipt. */
export interface ItemInput {
    /** Id of the existing position when changing a receipt; omitted for new ones. */
    id?: number;
    label: string;
    amountCents: number;
    kind: ItemKind;
    /** Who shares the position in equal parts. Empty: nobody bears it. */
    memberIds: number[];
}

export interface ReceiptInput {
    paidBy: number;
    /** YYYY-MM-DD */
    date: string;
    merchant: string;
    source: ReceiptSource;
    detectedTotalCents: number | null;
    /** From ScanDto; only when creating a scanned receipt. */
    imageId?: string | null;
    items: ItemInput[];
}

export interface ReceiptSummaryDto {
    id: number;
    merchant: string;
    date: string;
    source: ReceiptSource;
    paidBy: number;
    /**
     * Sum of all positions: what was paid. Positions nobody is selected for are
     * part of it, but do not count for the balances.
     */
    totalCents: number;
    hasImage: boolean;
    /** Number of positions. 0 only for a queued photo on which nothing was recognised. */
    itemCount: number;
    /** Number of positions nobody is selected for: what is still to be split. */
    openCount: number;
    createdAt: string;
    /** ISO timestamp if the receipt is deleted (and can be restored). */
    deletedAt: string | null;
}

export interface ItemDto {
    id: number;
    label: string;
    amountCents: number;
    kind: ItemKind;
    /** Empty for a position nobody is selected for. */
    memberIds: number[];
    /**
     * The recognition was unsure about this line, and the receipt was saved
     * without anyone looking at it (a photo queued on a device). Saving the
     * receipt by hand clears it.
     */
    needsReview: boolean;
}

export interface ChangeDto {
    id: number;
    /** Who made the change; null if unknown. */
    memberId: number | null;
    /** ISO timestamp */
    at: string;
    entity: 'group' | 'member' | 'receipt' | 'payment';
    entityId: number;
    action: string;
    /** German sentence without subject, e.g. "hat den Beleg angelegt". */
    summary: string;
}

export interface ReceiptDetailDto extends ReceiptSummaryDto {
    detectedTotalCents: number | null;
    items: ItemDto[];
    /** What each member bears of this receipt, rounded per the rules of the plan. */
    shares: { memberId: number; cents: number }[];
    history: ChangeDto[];
}

/** A proposed transfer that helps to settle the group. */
export interface TransferDto {
    from: number;
    to: number;
    amountCents: number;
}

export interface PaymentInput {
    from: number;
    to: number;
    amountCents: number;
    /** YYYY-MM-DD */
    date: string;
}

export interface PaymentDto extends PaymentInput {
    id: number;
    createdAt: string;
    /** ISO timestamp if the payment was deleted. */
    deletedAt: string | null;
}

/** GET …/changes: the change log, plus the payments it refers to. */
export interface HistoryDto {
    changes: ChangeDto[];
    payments: PaymentDto[];
}

/**
 * GET …/snapshot: everything about a group in one answer, so that a device can
 * show the group without the server. Each part is what the endpoint of its own
 * would answer.
 */
export interface GroupSnapshotDto {
    group: GroupDto;
    /** All receipts in full, newest first, deleted ones included. */
    receipts: ReceiptDetailDto[];
    history: HistoryDto;
    transfers: TransferDto[];
}
