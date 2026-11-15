// Takes over a group from Spliit (https://github.com/spliit-app/spliit).
//
// Spliit offers the whole group as one file: in the group under "Ausgaben",
// the export button, "Als JSON exportieren". This module turns that file into
// a plan of what Splitti would store: members, receipts with positions, and
// payments. Pure functions, no database, integer cents only; the server writes
// the plan down (src/server/import.ts).
//
// How the two models meet:
//   - A participant becomes a member, an expense a manual receipt.
//   - An expense shared evenly is a receipt with one position for everyone it
//     was paid for, exactly like a manual entry made in Splitti.
//   - Splitti only knows equal parts. An expense shared by shares, percentages
//     or fixed amounts becomes a receipt with one position per size of share;
//     everyone with that size shares the position equally.
//   - A reimbursement becomes a payment from the one who paid to each receiver.
//   - Odd cents follow Splitti's rules (src/core/split.ts), so a balance can
//     differ from Spliit's by single cents.

import { z } from 'zod';
import { computeBalances } from '../core/balances';
import { formatEuro } from '../core/money';
import type { ItemKind } from '../shared/api-types';
import { kindFor } from '../shared/item-kind';

/** The file is not a usable export. The message is German and meant for the user. */
export class SpliitImportError extends Error {}

export interface PlannedMember {
    /** Id of the participant in Spliit. */
    sourceId: string;
    name: string;
}

export interface PlannedItem {
    label: string;
    amountCents: number;
    kind: ItemKind;
    /** Indexes into the members of the plan. Empty: nobody bears the position. */
    members: number[];
}

export interface PlannedReceipt {
    merchant: string;
    /** YYYY-MM-DD */
    date: string;
    /** Index into the members of the plan. */
    paidBy: number;
    /** ISO timestamp of when the expense was entered in Spliit. */
    createdAt: string;
    /** Who entered it in Spliit, if the export tells: index into the members. */
    createdBy: number | null;
    items: PlannedItem[];
}

export interface PlannedPayment {
    /** Indexes into the members of the plan. */
    from: number;
    to: number;
    amountCents: number;
    /** YYYY-MM-DD */
    date: string;
    createdAt: string;
}

export interface SpliitImportPlan {
    groupName: string;
    /** In the order of the export. */
    members: PlannedMember[];
    /** Oldest first: the order in which they are stored decides who gets odd cents. */
    receipts: PlannedReceipt[];
    payments: PlannedPayment[];
    /** German sentences about what the import adapts or leaves out. */
    notes: string[];
}

// Limits of Splitti that an import must respect, so that everything it brings
// in can be opened and changed like any other entry (see src/server/groups.ts
// and src/server/receipts.ts; a test holds the two together).
const MAX_NAME_LENGTH = 40;
const MAX_MERCHANT_LENGTH = 60;
const MAX_CENTS = 10_000_000;

/** Spliit itself allows at most 100 participants in a group. */
export const MAX_SPLIIT_PARTICIPANTS = 100;
export const MAX_SPLIIT_EXPENSES = 20_000;

/**
 * Currencies that Spliit keeps without cents or with three decimals (its
 * currency table, decimal_digits other than 2). Their numbers are not hundredths.
 */
const NOT_IN_HUNDREDTHS = new Set(
    (
        'JPY HUF ISK IDR KRW VND COP AFN ALL AMD BHD BIF CLP CRC DJF GNF IQD IRR JOD KMF ' +
        'KWD LBP LYD MGA MMK MUR OMR PKR PYG RSD RWF SOS SYP TND TZS UGX UZS XAF XOF YER'
    ).split(' '),
);

const SPLIT_MODES = ['EVENLY', 'BY_SHARES', 'BY_PERCENTAGE', 'BY_AMOUNT'] as const;
type SplitMode = (typeof SPLIT_MODES)[number];

// What is read from the export. Spliit added fields over time (ids of expenses,
// notes, the activity log, currency codes), so everything beyond the core is
// optional, and unknown fields are ignored.
const exportShape = z.object({
    name: z.string(),
    information: z.string().nullish(),
    currency: z.string().nullish(),
    currencyCode: z.string().nullish(),
    participants: z.array(z.object({ id: z.string(), name: z.string() })),
    expenses: z.array(
        z.object({
            id: z.string().nullish(),
            title: z.string(),
            amount: z.number().int(),
            expenseDate: z.string(),
            createdAt: z.string().nullish(),
            paidById: z.string(),
            paidFor: z.array(z.object({ participantId: z.string(), shares: z.number().int() })),
            isReimbursement: z.boolean().nullish(),
            splitMode: z.string().nullish(),
            recurrenceRule: z.string().nullish(),
        }),
    ),
    activities: z
        .array(
            z.object({
                activityType: z.string(),
                participantId: z.string().nullish(),
                expenseId: z.string().nullish(),
            }),
        )
        .nullish(),
});

type SpliitExpense = z.infer<typeof exportShape>['expenses'][number];

const NOT_AN_EXPORT =
    'Das ist keine Exportdatei von Spliit. Gebraucht wird die Datei, die Spliit in der Gruppe unter „Als JSON exportieren“ anbietet.';

const quote = (text: string) => `„${text}“`;

/** One line, no stray white space. */
function clean(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

/** Shortens to `max` characters with an ellipsis, without cutting a character in two. */
function cut(text: string, max: number): string {
    if (text.length <= max) return text;
    let result = '';
    for (const character of text) {
        if (result.length + character.length > max - 1) break;
        result += character;
    }
    return `${result.trimEnd()}…`;
}

/** YYYY-MM-DD from the start of a date or timestamp, or null if it is not a real day. */
function calendarDay(value: string): string | null {
    const day = /^\d{4}-\d{2}-\d{2}/.exec(value.trim())?.[0];
    if (!day) return null;
    const date = new Date(`${day}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day) ? day : null;
}

/** Hundredths as a German number without trailing zeros: 150 → "1,5", 3333 → "33,33". */
function formatHundredths(value: number): string {
    const whole = Math.floor(value / 100);
    const rest = String(value % 100)
        .padStart(2, '0')
        .replace(/0+$/, '');
    return rest === '' ? String(whole) : `${whole},${rest}`;
}

/** Division rounding towards minus infinity (BigInt division truncates towards zero). */
function floorDivide(a: bigint, b: bigint): bigint {
    const quotient = a / b;
    return a % b !== 0n && a < 0n !== b < 0n ? quotient - 1n : quotient;
}

/**
 * Splits an amount in proportion to positive weights. The parts are whole
 * cents and add up to exactly the amount: everyone gets their share rounded
 * down, the cents left over go to the largest remainders, and on a tie the
 * turn rotates with `rotation`.
 */
export function apportion(
    amountCents: number,
    weights: readonly number[],
    rotation = 0,
): { parts: number[]; rounded: boolean } {
    const count = weights.length;
    const total = weights.reduce((sum, weight) => sum + BigInt(weight), 0n);
    if (count === 0 || total <= 0n || weights.some((weight) => weight <= 0)) {
        throw new Error('apportion needs positive weights');
    }
    const amount = BigInt(amountCents);
    const parts = weights.map((weight, index) => {
        const exact = amount * BigInt(weight);
        const cents = floorDivide(exact, total);
        return {
            cents,
            remainder: exact - cents * total,
            turn: (index - (rotation % count) + count) % count,
        };
    });
    let leftover = amount - parts.reduce((sum, part) => sum + part.cents, 0n);
    const rounded = leftover !== 0n;
    const byRemainder = [...parts].sort((a, b) =>
        a.remainder === b.remainder ? a.turn - b.turn : a.remainder > b.remainder ? -1 : 1,
    );
    for (const part of byRemainder) {
        if (leftover === 0n) break;
        part.cents += 1n;
        leftover -= 1n;
    }
    return { parts: parts.map((part) => Number(part.cents)), rounded };
}

/** Member names as Splitti accepts them: at most 40 characters, no two alike. */
function memberNames(originals: readonly string[], notes: string[]): string[] {
    const taken = new Set<string>();
    const key = (name: string) => name.toLocaleLowerCase('de');
    return originals.map((original, index) => {
        const base = cut(clean(original) || `Mitglied ${index + 1}`, MAX_NAME_LENGTH);
        let name = base;
        for (let number = 2; taken.has(key(name)); number++) {
            const suffix = ` (${number})`;
            name = `${cut(base, MAX_NAME_LENGTH - suffix.length)}${suffix}`;
        }
        taken.add(key(name));
        if (name !== clean(original)) {
            notes.push(`${quote(clean(original))} heißt in Splitti ${quote(name)}.`);
        }
        return name;
    });
}

function currencyNote(currency: string, currencyCode: string): string | null {
    const adopted =
        'Splitti rechnet nur in Euro: Die Beträge werden unverändert übernommen und als Euro angezeigt.';
    if (currencyCode !== '') {
        if (currencyCode === 'EUR') return null;
        if (NOT_IN_HUNDREDTHS.has(currencyCode)) {
            throw new SpliitImportError(
                `Spliit führt diese Gruppe in ${currencyCode}, einer Währung, die nicht in Hundertsteln rechnet. Splitti rechnet nur in Euro und Cent und kann die Gruppe nicht übernehmen.`,
            );
        }
        return `Spliit führt die Gruppe in ${currencyCode}. ${adopted}`;
    }
    if (currency === '' || currency === '€' || /^eur(o)?$/i.test(currency)) return null;
    return `Spliit führt die Gruppe in der Währung ${quote(currency)}. ${adopted}`;
}

/** "je 2 Anteile", "25 %", "Fester Betrag, je 12,50 €": how big the share of a position was in Spliit. */
function shareLabel(mode: SplitMode, weight: number, people: number, amountCents: number): string {
    const each = people > 1 ? 'je ' : '';
    if (mode === 'BY_PERCENTAGE') return `${each}${formatHundredths(weight)} %`;
    if (mode === 'BY_SHARES') {
        return `${each}${formatHundredths(weight)} ${weight === 100 ? 'Anteil' : 'Anteile'}`;
    }
    return people > 1 && amountCents % people === 0
        ? `Fester Betrag, je ${formatEuro(amountCents / people)}`
        : 'Fester Betrag';
}

interface Sharer {
    member: number;
    weight: number;
}

/**
 * Who an expense was paid for and with which weight, or null if the export
 * names no split that can be followed (no one, or weights of both signs).
 * Ordered by member, so that the result does not depend on the order in the file.
 */
function sharersOf(
    expense: SpliitExpense,
    mode: SplitMode,
    memberOf: (participantId: string, title: string) => number,
): Sharer[] | null {
    const weights = new Map<number, number>();
    for (const paidFor of expense.paidFor) {
        const member = memberOf(paidFor.participantId, expense.title);
        // Shared evenly, the stored shares say nothing; Spliit ignores them as well.
        if (mode === 'EVENLY') weights.set(member, 1);
        else weights.set(member, (weights.get(member) ?? 0) + paidFor.shares);
    }
    let sharers = [...weights.entries()]
        .map(([member, weight]) => ({ member, weight }))
        .filter((sharer) => sharer.weight !== 0)
        .sort((a, b) => a.member - b.member);
    // An income split by fixed amounts carries negative amounts as weights.
    if (sharers.length > 0 && sharers.every((sharer) => sharer.weight < 0)) {
        sharers = sharers.map((sharer) => ({ ...sharer, weight: -sharer.weight }));
    }
    return sharers.length > 0 && sharers.every((sharer) => sharer.weight > 0) ? sharers : null;
}

/**
 * Reads an export of Spliit and plans what Splitti stores for it.
 *
 * @param data The parsed JSON of the export file.
 * @throws SpliitImportError with a German message if the file cannot be taken over.
 */
export function planSpliitImport(data: unknown): SpliitImportPlan {
    const parsed = exportShape.safeParse(data);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const place = issue && issue.path.length > 0 ? ` (Stelle: ${issue.path.join('.')})` : '';
        throw new SpliitImportError(`${NOT_AN_EXPORT}${place}`);
    }
    const source = parsed.data;
    const notes: string[] = [];

    if (source.participants.length === 0) {
        throw new SpliitImportError('Die Gruppe in der Exportdatei hat keine Teilnehmenden.');
    }
    if (source.participants.length > MAX_SPLIIT_PARTICIPANTS) {
        throw new SpliitImportError(
            `Die Gruppe hat mehr als ${MAX_SPLIIT_PARTICIPANTS} Teilnehmende; so viele übernimmt Splitti nicht.`,
        );
    }
    if (source.expenses.length > MAX_SPLIIT_EXPENSES) {
        throw new SpliitImportError(
            `Die Exportdatei enthält mehr als ${MAX_SPLIIT_EXPENSES.toLocaleString('de-DE')} Ausgaben; so viele übernimmt Splitti nicht.`,
        );
    }

    const currency = currencyNote(
        clean(source.currency ?? ''),
        clean(source.currencyCode ?? '').toUpperCase(),
    );
    if (currency) notes.push(currency);

    const originalName = clean(source.name) || 'Gruppe aus Spliit';
    const groupName = cut(originalName, MAX_NAME_LENGTH);
    if (groupName !== originalName) {
        notes.push(`Der Name der Gruppe ist zu lang und wird zu ${quote(groupName)} gekürzt.`);
    }

    const memberIndex = new Map<string, number>();
    source.participants.forEach((participant, index) => {
        if (memberIndex.has(participant.id)) throw new SpliitImportError(NOT_AN_EXPORT);
        memberIndex.set(participant.id, index);
    });
    const names = memberNames(
        source.participants.map((participant) => participant.name),
        notes,
    );
    const members: PlannedMember[] = source.participants.map((participant, index) => ({
        sourceId: participant.id,
        name: names[index] as string,
    }));
    const memberOf = (participantId: string, title: string): number => {
        const index = memberIndex.get(participantId);
        if (index === undefined) {
            throw new SpliitImportError(
                `Die Exportdatei ist unvollständig: Die Ausgabe ${quote(cut(clean(title), MAX_MERCHANT_LENGTH))} nennt jemanden, der nicht zu den Teilnehmenden gehört.`,
            );
        }
        return index;
    };

    // Who entered an expense, from the activity log of newer Spliit versions.
    const enteredBy = new Map<string, number>();
    for (const activity of source.activities ?? []) {
        if (activity.activityType !== 'CREATE_EXPENSE') continue;
        if (!activity.expenseId || !activity.participantId) continue;
        const index = memberIndex.get(activity.participantId);
        if (index !== undefined && !enteredBy.has(activity.expenseId)) {
            enteredBy.set(activity.expenseId, index);
        }
    }

    // Oldest first, as Spliit lists them. Older versions exported in no fixed order.
    const dated = source.expenses.map((expense, index) => {
        const date = calendarDay(expense.expenseDate);
        if (!date)
            throw new SpliitImportError(`${NOT_AN_EXPORT} (Stelle: expenses.${index}.expenseDate)`);
        const created = new Date(expense.createdAt ?? '');
        const createdAt = Number.isNaN(created.getTime())
            ? `${date}T00:00:00.000Z`
            : created.toISOString();
        return { expense, date, createdAt, index };
    });
    dated.sort(
        (a, b) =>
            a.date.localeCompare(b.date) ||
            a.createdAt.localeCompare(b.createdAt) ||
            a.index - b.index,
    );

    const receipts: PlannedReceipt[] = [];
    const payments: PlannedPayment[] = [];
    let shortened = 0;
    let uneven = 0;
    let rounded = 0;
    let withoutEffect = 0;
    let unassigned = 0;
    let recurring = 0;

    dated.forEach(({ expense, date, createdAt }, rotation) => {
        const title = clean(expense.title) || 'Ausgabe';
        const merchant = cut(title, MAX_MERCHANT_LENGTH);
        const amount = expense.amount;
        const modeName = expense.splitMode ?? 'EVENLY';
        const mode = SPLIT_MODES.find((known) => known === modeName);
        if (!mode) {
            throw new SpliitImportError(
                `Die Ausgabe ${quote(merchant)} ist auf eine Art aufgeteilt, die Splitti nicht kennt (${modeName}).`,
            );
        }
        if (Math.abs(amount) > MAX_CENTS) {
            throw new SpliitImportError(
                `Die Ausgabe ${quote(merchant)} ist größer als ${formatEuro(MAX_CENTS)}. So große Beträge kennt Splitti nicht.`,
            );
        }
        const paidBy = memberOf(expense.paidById, expense.title);
        const sharers = sharersOf(expense, mode, memberOf);
        if (amount === 0) {
            withoutEffect += 1;
            return;
        }

        if (expense.isReimbursement) {
            // Money handed from one member to others: a payment to each receiver.
            if (!sharers) {
                withoutEffect += 1;
                return;
            }
            const split = apportion(
                amount,
                sharers.map((sharer) => sharer.weight),
                rotation,
            );
            let entered = 0;
            sharers.forEach((sharer, index) => {
                const cents = split.parts[index] as number;
                if (sharer.member === paidBy || cents === 0) return;
                // A negative reimbursement runs the other way.
                payments.push({
                    from: cents > 0 ? paidBy : sharer.member,
                    to: cents > 0 ? sharer.member : paidBy,
                    amountCents: Math.abs(cents),
                    date,
                    createdAt,
                });
                entered += 1;
            });
            if (entered === 0) withoutEffect += 1;
            else if (split.rounded) rounded += 1;
            return;
        }

        if (merchant !== title) shortened += 1;
        if (expense.recurrenceRule && expense.recurrenceRule !== 'NONE') recurring += 1;
        const receipt: PlannedReceipt = {
            merchant,
            date,
            paidBy,
            createdAt,
            createdBy: (expense.id ? enteredBy.get(expense.id) : undefined) ?? null,
            items: [],
        };
        receipts.push(receipt);
        const position = (label: string, amountCents: number, people: number[]): PlannedItem => ({
            label,
            amountCents,
            kind: kindFor(label, amountCents),
            members: people,
        });

        if (!sharers) {
            unassigned += 1;
            receipt.items.push(position(merchant, amount, []));
            return;
        }

        // One position per size of share; everyone with that size shares it equally.
        const bySize = new Map<number, number[]>();
        for (const sharer of sharers) {
            const list = bySize.get(sharer.weight);
            if (list) list.push(sharer.member);
            else bySize.set(sharer.weight, [sharer.member]);
        }
        const sizes = [...bySize.entries()].sort((a, b) => b[0] - a[0]);
        if (sizes.length === 1) {
            // Everyone bears the same: one position, like a manual entry in Splitti.
            receipt.items.push(
                position(
                    merchant,
                    amount,
                    sharers.map((sharer) => sharer.member),
                ),
            );
            if (amount % sharers.length !== 0) rounded += 1;
            return;
        }

        uneven += 1;
        const split = apportion(
            amount,
            sizes.map(([weight, people]) => weight * people.length),
            rotation,
        );
        let odd = split.rounded;
        sizes.forEach(([weight, people], index) => {
            const cents = split.parts[index] as number;
            // A share too small for a single cent bears nothing.
            if (cents === 0) return;
            if (cents % people.length !== 0) odd = true;
            receipt.items.push(
                position(shareLabel(mode, weight, people.length, cents), cents, people),
            );
        });
        if (odd) rounded += 1;
    });

    for (const payment of payments) {
        if (payment.amountCents > MAX_CENTS) {
            throw new SpliitImportError(
                `Eine Rückzahlung ist größer als ${formatEuro(MAX_CENTS)}. So große Beträge kennt Splitti nicht.`,
            );
        }
    }

    if (uneven > 0) {
        notes.push(
            `${
                uneven === 1
                    ? 'Eine ungleich geteilte Ausgabe wird zu einem Beleg'
                    : `${uneven} ungleich geteilte Ausgaben werden zu Belegen`
            } mit mehreren Positionen: eine Position je Größe des Anteils, die sich alle mit diesem Anteil gleich teilen.`,
        );
    }
    if (rounded > 0) {
        notes.push(
            'Rundungscent verteilt Splitti nach eigenen Regeln. Die Salden können deshalb um einzelne Cent von Spliit abweichen.',
        );
    }
    if (unassigned > 0) {
        notes.push(
            unassigned === 1
                ? 'Bei einer Ausgabe nennt Spliit keine gültige Aufteilung. Sie wird ohne Zuordnung übernommen und zählt nicht für die Salden.'
                : `Bei ${unassigned} Ausgaben nennt Spliit keine gültige Aufteilung. Sie werden ohne Zuordnung übernommen und zählen nicht für die Salden.`,
        );
    }
    if (withoutEffect > 0) {
        const what = '(Betrag 0 oder Rückzahlung an sich selbst)';
        notes.push(
            withoutEffect === 1
                ? `Eine Ausgabe ohne Wirkung auf die Salden ${what} wird nicht übernommen.`
                : `${withoutEffect} Ausgaben ohne Wirkung auf die Salden ${what} werden nicht übernommen.`,
        );
    }
    if (shortened > 0) {
        notes.push(
            shortened === 1
                ? `Eine Bezeichnung ist länger als ${MAX_MERCHANT_LENGTH} Zeichen und wird gekürzt.`
                : `${shortened} Bezeichnungen sind länger als ${MAX_MERCHANT_LENGTH} Zeichen und werden gekürzt.`,
        );
    }
    if (recurring > 0) {
        notes.push(
            `${
                recurring === 1 ? 'Eine Ausgabe wiederholt' : `${recurring} Ausgaben wiederholen`
            } sich in Spliit. Splitti kennt keine Wiederholungen: Übernommen wird, was bis jetzt gebucht ist.`,
        );
    }

    return { groupName, members, receipts, payments, notes };
}

/** Balance of every member of the plan in cents, as Splitti will show it after the import. */
export function planBalances(plan: SpliitImportPlan): number[] {
    const balances = computeBalances(
        plan.members.map((_member, index) => index),
        plan.receipts.map((receipt, index) => ({
            paidBy: receipt.paidBy,
            items: receipt.items.map((item) => ({
                amountCents: item.amountCents,
                memberIds: item.members,
            })),
            // The receipts are stored in this order into a new group.
            rotation: index,
        })),
        plan.payments,
    );
    return plan.members.map((_member, index) => balances.get(index) ?? 0);
}
