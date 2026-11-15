// The kind of a position that nobody chose by hand: for positions typed in on
// the split screen and for positions that come from an import.

import type { ItemKind } from './api-types';

/** Kind of a position from its name and amount: deposit by its name, discount by its sign. */
export function kindFor(label: string, amountCents: number): ItemKind {
    if (amountCents < 0) return /pfand|leergut/i.test(label) ? 'deposit' : 'discount';
    return /^pfand/i.test(label.trim()) ? 'deposit' : 'item';
}
