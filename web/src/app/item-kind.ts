// The kind of an item that nobody chose by hand: for items typed in on the
// split screen. The names are matched against German receipt words.

import type { ItemKind } from './api-types';

/** Kind of an item from its name and amount: deposit by its name, discount by its sign. */
export function kindFor(label: string, amountCents: number): ItemKind {
    if (amountCents < 0) return /pfand|leergut/i.test(label) ? 'deposit' : 'discount';
    return /^pfand/i.test(label.trim()) ? 'deposit' : 'item';
}
