// Builds export files as Spliit writes them (its route
// src/app/groups/[groupId]/expenses/export/json/route.ts), for tests of the import.

// Participants of the example group, by their ids in Spliit.
export const SAMU = 'p-samu';
export const KARL = 'p-karl';
export const ROSI = 'p-rosi';
export const TONI = 'p-toni';
export const EVERYONE = [SAMU, KARL, ROSI, TONI];
export interface PaidFor {
    participantId: string;
    shares: number;
}

/** Everyone listed takes part with the weight Spliit stores for an even split. */
export const evenly = (ids: string[]): PaidFor[] =>
    ids.map((participantId) => ({ participantId, shares: 100 }));

export const weighted = (weights: Record<string, number>): PaidFor[] =>
    Object.entries(weights).map(([participantId, shares]) => ({ participantId, shares }));

let serial = 0;

/** An expense as the current Spliit exports it. */
export function expense(over: Record<string, unknown> = {}): Record<string, unknown> {
    serial += 1;
    return {
        id: `e-${serial}`,
        createdAt: '2026-11-01T10:00:00.000Z',
        expenseDate: '2026-11-01T00:00:00.000Z',
        title: 'Einkauf',
        category: { grouping: 'Food and Drink', name: 'Groceries' },
        amount: 1000,
        originalAmount: null,
        originalCurrency: null,
        conversionRate: null,
        paidById: SAMU,
        paidFor: evenly(EVERYONE),
        isReimbursement: false,
        splitMode: 'EVENLY',
        recurrenceRule: 'NONE',
        notes: null,
        ...over,
    };
}

export function exported(expenses: unknown[], over: Record<string, unknown> = {}): unknown {
    return {
        id: 'g-1',
        name: 'WG Sonnenallee',
        information: null,
        currency: '€',
        currencyCode: 'EUR',
        participants: [
            { id: SAMU, name: 'Samu' },
            { id: KARL, name: 'Karl' },
            { id: ROSI, name: 'Rosi' },
            { id: TONI, name: 'Toni' },
        ],
        expenses,
        activities: [],
        ...over,
    };
}
