import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    apportion,
    planBalances,
    planSpliitImport,
    SpliitImportError,
} from '../../src/import/spliit';
import { newMemberShape, renameGroupShape } from '../../src/server/groups';
import { paymentShape } from '../../src/server/payments';
import { receiptShape } from '../../src/server/receipts';
import { seeded } from './helpers/random';
import {
    EVERYONE,
    evenly,
    expense,
    exported,
    KARL,
    type PaidFor,
    ROSI,
    SAMU,
    TONI,
    weighted,
} from './helpers/spliit-export';

// Indexes of the four participants in the plan.
const [samu, karl, rosi, toni] = [0, 1, 2, 3];

const plan = (expenses: unknown[], over: Record<string, unknown> = {}) =>
    planSpliitImport(exported(expenses, over));

/** The message with which an export is refused. */
function refusal(data: unknown): string {
    try {
        planSpliitImport(data);
    } catch (error) {
        expect(error).toBeInstanceOf(SpliitImportError);
        return (error as Error).message;
    }
    throw new Error('The export was accepted');
}

describe('a real export of Spliit (tests/fixtures/spliit)', () => {
    const file = (name: string) =>
        JSON.parse(fs.readFileSync(path.resolve('tests/fixtures/spliit', name), 'utf8'));
    const result = planSpliitImport(file('wg-sonnenallee.json'));
    const spliit: { balanceCents: Record<string, number>; participants: Record<string, string> } =
        file('wg-sonnenallee.spliit-balances.json');

    it('yields the group and its four members', () => {
        expect(result.groupName).toBe('WG Sonnenallee');
        expect(result.members).toEqual(
            ['Samu', 'Karl', 'Rosi', 'Toni'].map((name) => ({
                sourceId: spliit.participants[name],
                name,
            })),
        );
    });

    it('yields a receipt per expense, oldest first, with who entered it', () => {
        expect(
            result.receipts.map((receipt) => [
                receipt.date,
                receipt.merchant,
                result.members[receipt.paidBy]?.name,
                result.members[receipt.createdBy ?? -1]?.name,
            ]),
        ).toEqual([
            ['2026-10-01', 'Miete Oktober', 'Karl', 'Karl'],
            ['2026-10-03', 'Kaufland', 'Samu', 'Samu'],
            ['2026-10-05', 'Pizza', 'Rosi', 'Rosi'],
            ['2026-10-12', 'Ferienhaus Ostsee', 'Karl', 'Karl'],
            ['2026-10-14', 'Strom Nachzahlung', 'Toni', 'Toni'],
            ['2026-10-20', 'Restaurant Geburtstag', 'Samu', 'Samu'],
            ['2026-10-22', 'Pfand zurück', 'Rosi', 'Rosi'],
            ['2026-11-02', 'Getränkemarkt', 'Samu', 'Samu'],
        ]);
        expect(result.receipts.map((receipt) => receipt.items)).toEqual([
            [{ label: 'Miete Oktober', amountCents: 120000, kind: 'item', members: [0, 1, 2, 3] }],
            [{ label: 'Kaufland', amountCents: 4217, kind: 'item', members: [0, 1, 2, 3] }],
            [{ label: 'Pizza', amountCents: 2500, kind: 'item', members: [0, 1, 2] }],
            [
                { label: 'je 2 Anteile', amountCents: 42667, kind: 'item', members: [0, 1] },
                { label: 'je 1 Anteil', amountCents: 21333, kind: 'item', members: [2, 3] },
            ],
            [
                { label: '40 %', amountCents: 7493, kind: 'item', members: [0] },
                { label: 'je 20 %', amountCents: 11240, kind: 'item', members: [1, 2, 3] },
            ],
            [
                { label: 'Fester Betrag', amountCents: 3870, kind: 'item', members: [2] },
                {
                    label: 'Fester Betrag, je 28,90 €',
                    amountCents: 5780,
                    kind: 'item',
                    members: [0, 1],
                },
            ],
            [{ label: 'Pfand zurück', amountCents: -825, kind: 'deposit', members: [0, 1, 2, 3] }],
            [{ label: 'Getränkemarkt', amountCents: 3199, kind: 'item', members: [0, 1, 3] }],
        ]);
    });

    it('yields a payment per reimbursement', () => {
        expect(
            result.payments.map((payment) => [
                payment.date,
                result.members[payment.from]?.name,
                result.members[payment.to]?.name,
                payment.amountCents,
            ]),
        ).toEqual([
            ['2026-10-25', 'Toni', 'Karl', 15000],
            ['2026-11-08', 'Rosi', 'Karl', 10000],
        ]);
    });

    it('says what it adapts', () => {
        expect(result.notes).toEqual([
            '3 ungleich geteilte Ausgaben werden zu Belegen mit mehreren Positionen: eine Position je Größe des Anteils, die sich alle mit diesem Anteil gleich teilen.',
            'Rundungscent verteilt Splitti nach eigenen Regeln. Die Salden können deshalb um einzelne Cent von Spliit abweichen.',
        ]);
    });

    it('ends within single cents of the balances Spliit shows', () => {
        const balances = planBalances(result);
        expect(balances).toEqual([-47398, 98282, -38290, -12594]);
        expect(balances.reduce((sum, cents) => sum + cents, 0)).toBe(0);
        result.members.forEach((member, index) => {
            const inSpliit = spliit.balanceCents[member.name] as number;
            expect(Math.abs((balances[index] as number) - inSpliit)).toBeLessThanOrEqual(2);
        });
    });
});

describe('group and members', () => {
    it('takes over the name of the group and the participants in their order', () => {
        const result = plan([]);
        expect(result.groupName).toBe('WG Sonnenallee');
        expect(result.members).toEqual([
            { sourceId: SAMU, name: 'Samu' },
            { sourceId: KARL, name: 'Karl' },
            { sourceId: ROSI, name: 'Rosi' },
            { sourceId: TONI, name: 'Toni' },
        ]);
        expect(result.receipts).toEqual([]);
        expect(result.payments).toEqual([]);
        expect(result.notes).toEqual([]);
    });

    it('shortens names that Splitti would not accept and says so', () => {
        const long = 'Maximiliane-Sophie Charlotte von und zu Hohenstein'; // 50 characters
        const result = plan([], {
            name: 'Wohngemeinschaft Sonnenallee 123, Hinterhaus links',
            participants: [{ id: SAMU, name: long }],
        });
        expect(result.groupName).toBe('Wohngemeinschaft Sonnenallee 123, Hinte…');
        expect(result.groupName).toHaveLength(40);
        expect(result.members[0]?.name).toBe('Maximiliane-Sophie Charlotte von und zu…');
        expect(result.members[0]?.name.length).toBeLessThanOrEqual(40);
        expect(result.notes).toEqual([
            'Der Name der Gruppe ist zu lang und wird zu „Wohngemeinschaft Sonnenallee 123, Hinte…“ gekürzt.',
            `„${long}“ heißt in Splitti „Maximiliane-Sophie Charlotte von und zu…“.`,
        ]);
    });

    it('tells apart participants whose names differ only in case', () => {
        const result = plan([], {
            participants: [
                { id: 'a', name: 'Karl' },
                { id: 'b', name: 'karl' },
                { id: 'c', name: ' KARL ' },
                { id: 'd', name: 'karl (2)' },
            ],
        });
        expect(result.members.map((member) => member.name)).toEqual([
            'Karl',
            'karl (2)',
            'KARL (3)',
            'karl (2) (2)',
        ]);
        const keys = result.members.map((member) => member.name.toLocaleLowerCase('de'));
        expect(new Set(keys).size).toBe(4);
    });

    it('does not cut an emoji in two', () => {
        const result = plan([], { name: `${'a'.repeat(38)}😀😀` });
        expect(result.groupName).toBe(`${'a'.repeat(38)}…`);
    });
});

describe('expenses shared evenly', () => {
    it('become a receipt with one position for everyone, like a manual entry', () => {
        const result = plan([
            expense({
                title: 'Wocheneinkauf',
                amount: 4000,
                paidById: KARL,
                expenseDate: '2026-11-10T00:00:00.000Z',
                createdAt: '2026-11-10T18:40:12.345Z',
            }),
        ]);
        expect(result.receipts).toEqual([
            {
                merchant: 'Wocheneinkauf',
                date: '2026-11-10',
                paidBy: karl,
                createdAt: '2026-11-10T18:40:12.345Z',
                createdBy: null,
                items: [
                    {
                        label: 'Wocheneinkauf',
                        amountCents: 4000,
                        kind: 'item',
                        members: [samu, karl, rosi, toni],
                    },
                ],
            },
        ]);
        expect(result.payments).toEqual([]);
        expect(result.notes).toEqual([]);
        expect(planBalances(result)).toEqual([-1000, 3000, -1000, -1000]);
    });

    it('keep to the people an expense was paid for', () => {
        const result = plan([expense({ amount: 900, paidFor: evenly([ROSI, KARL]) })]);
        expect(result.receipts[0]?.items[0]?.members).toEqual([karl, rosi]);
        expect(planBalances(result)).toEqual([900, -450, -450, 0]);
    });

    it('say that odd cents may land elsewhere than in Spliit', () => {
        const result = plan([expense({ amount: 1000, paidFor: evenly([SAMU, KARL, ROSI]) })]);
        expect(result.receipts[0]?.items).toHaveLength(1);
        expect(result.notes).toEqual([
            'Rundungscent verteilt Splitti nach eigenen Regeln. Die Salden können deshalb um einzelne Cent von Spliit abweichen.',
        ]);
        const balances = planBalances(result);
        expect(balances.reduce((sum, cents) => sum + cents, 0)).toBe(0);
        expect(balances[toni]).toBe(0);
    });

    it('take a negative amount as money that came in', () => {
        const result = plan([expense({ title: 'Pfand zurück', amount: -825 })]);
        expect(result.receipts[0]?.items).toEqual([
            {
                label: 'Pfand zurück',
                amountCents: -825,
                kind: 'deposit',
                members: [samu, karl, rosi, toni],
            },
        ]);
        const refund = plan([expense({ title: 'Erstattung Strom', amount: -4000 })]);
        expect(refund.receipts[0]?.items[0]?.kind).toBe('discount');
        expect(planBalances(refund)).toEqual([-3000, 1000, 1000, 1000]);
    });

    it('treat equal shares in any mode as an even split', () => {
        const result = plan([
            expense({
                amount: 900,
                splitMode: 'BY_SHARES',
                paidFor: weighted({ [SAMU]: 200, [KARL]: 200, [ROSI]: 200 }),
            }),
        ]);
        expect(result.receipts[0]?.items).toEqual([
            { label: 'Einkauf', amountCents: 900, kind: 'item', members: [samu, karl, rosi] },
        ]);
        expect(result.notes).toEqual([]);
    });

    it('do not depend on the order in which the file lists the people', () => {
        const forwards = plan([expense({ amount: 1001, paidFor: evenly(EVERYONE) })]);
        const backwards = plan([
            expense({ amount: 1001, paidFor: evenly([...EVERYONE].reverse()) }),
        ]);
        expect(backwards.receipts[0]?.items).toEqual(forwards.receipts[0]?.items);
    });
});

describe('expenses shared unevenly', () => {
    it('by shares: one position per size of share', () => {
        const result = plan([
            expense({
                title: 'Ferienhaus',
                amount: 60000,
                splitMode: 'BY_SHARES',
                paidFor: weighted({ [SAMU]: 200, [KARL]: 100, [ROSI]: 200, [TONI]: 100 }),
            }),
        ]);
        expect(result.receipts[0]?.merchant).toBe('Ferienhaus');
        expect(result.receipts[0]?.items).toEqual([
            { label: 'je 2 Anteile', amountCents: 40000, kind: 'item', members: [samu, rosi] },
            { label: 'je 1 Anteil', amountCents: 20000, kind: 'item', members: [karl, toni] },
        ]);
        expect(planBalances(result)).toEqual([40000, -10000, -20000, -10000]);
        expect(result.notes).toEqual([
            'Eine ungleich geteilte Ausgabe wird zu einem Beleg mit mehreren Positionen: eine Position je Größe des Anteils, die sich alle mit diesem Anteil gleich teilen.',
        ]);
    });

    it('by shares: half shares and a single person', () => {
        const result = plan([
            expense({
                amount: 500,
                splitMode: 'BY_SHARES',
                paidFor: weighted({ [SAMU]: 150, [KARL]: 100 }),
            }),
        ]);
        expect(result.receipts[0]?.items).toEqual([
            { label: '1,5 Anteile', amountCents: 300, kind: 'item', members: [samu] },
            { label: '1 Anteil', amountCents: 200, kind: 'item', members: [karl] },
        ]);
    });

    it('by percentage', () => {
        const result = plan([
            expense({
                amount: 8000,
                splitMode: 'BY_PERCENTAGE',
                paidFor: weighted({ [SAMU]: 5000, [KARL]: 2500, [ROSI]: 2500 }),
            }),
        ]);
        expect(result.receipts[0]?.items).toEqual([
            { label: '50 %', amountCents: 4000, kind: 'item', members: [samu] },
            { label: 'je 25 %', amountCents: 4000, kind: 'item', members: [karl, rosi] },
        ]);
        expect(planBalances(result)).toEqual([4000, -2000, -2000, 0]);
    });

    it('by percentage with odd numbers: the sum stays, nobody is off by a cent', () => {
        const result = plan([
            expense({
                amount: 1000,
                splitMode: 'BY_PERCENTAGE',
                paidFor: weighted({ [SAMU]: 3334, [KARL]: 3333, [ROSI]: 3333 }),
            }),
        ]);
        const items = result.receipts[0]?.items ?? [];
        expect(items.map((item) => item.label)).toEqual(['33,34 %', 'je 33,33 %']);
        expect(items.reduce((sum, item) => sum + item.amountCents, 0)).toBe(1000);
        const [own, ...others] = planBalances(result);
        // Samu paid 10,00 and bears 3,33 or 3,34.
        expect([666, 667]).toContain(own);
        expect(others.reduce((sum, cents) => sum + cents, 0)).toBe(-(own as number));
    });

    it('by fixed amounts: exactly the amounts of Spliit', () => {
        const result = plan([
            expense({
                title: 'Restaurant',
                amount: 10000,
                paidById: TONI,
                splitMode: 'BY_AMOUNT',
                paidFor: weighted({ [SAMU]: 3000, [KARL]: 3000, [ROSI]: 4000 }),
            }),
        ]);
        expect(result.receipts[0]?.items).toEqual([
            { label: 'Fester Betrag', amountCents: 4000, kind: 'item', members: [rosi] },
            {
                label: 'Fester Betrag, je 30,00 €',
                amountCents: 6000,
                kind: 'item',
                members: [samu, karl],
            },
        ]);
        expect(planBalances(result)).toEqual([-3000, -3000, -4000, 10000]);
        // Fixed amounts need no rounding.
        expect(result.notes).toHaveLength(1);
        expect(result.notes[0]).toContain('ungleich geteilte Ausgabe');
    });

    it('by fixed amounts of money that came in', () => {
        const result = plan([
            expense({
                amount: -1000,
                splitMode: 'BY_AMOUNT',
                paidFor: weighted({ [SAMU]: -300, [KARL]: -700 }),
            }),
        ]);
        expect(result.receipts[0]?.items).toEqual([
            { label: 'Fester Betrag', amountCents: -700, kind: 'discount', members: [karl] },
            { label: 'Fester Betrag', amountCents: -300, kind: 'discount', members: [samu] },
        ]);
        expect(planBalances(result)).toEqual([-700, 700, 0, 0]);
    });

    it('leaves out a share that is too small for a single cent', () => {
        const result = plan([
            expense({
                amount: 1,
                splitMode: 'BY_SHARES',
                paidFor: weighted({ [KARL]: 100, [ROSI]: 300 }),
            }),
        ]);
        expect(result.receipts[0]?.items).toEqual([
            { label: '3 Anteile', amountCents: 1, kind: 'item', members: [rosi] },
        ]);
    });

    it('takes an expense without a usable split over without anyone', () => {
        const result = plan([
            expense({ title: 'Niemand', amount: 500, paidFor: [] }),
            expense({
                title: 'Durcheinander',
                amount: 700,
                splitMode: 'BY_AMOUNT',
                paidFor: weighted({ [SAMU]: 1000, [KARL]: -300 }),
            }),
        ]);
        expect(result.receipts.map((receipt) => receipt.items)).toEqual([
            [{ label: 'Niemand', amountCents: 500, kind: 'item', members: [] }],
            [{ label: 'Durcheinander', amountCents: 700, kind: 'item', members: [] }],
        ]);
        expect(planBalances(result)).toEqual([0, 0, 0, 0]);
        expect(result.notes).toEqual([
            'Bei 2 Ausgaben nennt Spliit keine gültige Aufteilung. Sie werden ohne Zuordnung übernommen und zählen nicht für die Salden.',
        ]);
    });

    it('refuses a kind of split it does not know', () => {
        expect(refusal(exported([expense({ title: 'Neu', splitMode: 'BY_MOOD' })]))).toBe(
            'Die Ausgabe „Neu“ ist auf eine Art aufgeteilt, die Splitti nicht kennt (BY_MOOD).',
        );
    });
});

describe('reimbursements', () => {
    it('become a payment from the one who paid to the receiver', () => {
        const result = plan([
            expense({
                title: 'Rückzahlung',
                amount: 2550,
                paidById: KARL,
                paidFor: evenly([SAMU]),
                isReimbursement: true,
                expenseDate: '2026-11-12T00:00:00.000Z',
                createdAt: '2026-11-12T09:00:00.000Z',
            }),
        ]);
        expect(result.receipts).toEqual([]);
        expect(result.payments).toEqual([
            {
                from: karl,
                to: samu,
                amountCents: 2550,
                date: '2026-11-12',
                createdAt: '2026-11-12T09:00:00.000Z',
            },
        ]);
        expect(planBalances(result)).toEqual([-2550, 2550, 0, 0]);
        expect(result.notes).toEqual([]);
    });

    it('to several people become one payment each; the own part needs none', () => {
        const result = plan([
            expense({
                amount: 9000,
                paidById: SAMU,
                paidFor: evenly([SAMU, KARL, ROSI]),
                isReimbursement: true,
            }),
        ]);
        expect(result.payments.map(({ from, to, amountCents }) => [from, to, amountCents])).toEqual(
            [
                [samu, karl, 3000],
                [samu, rosi, 3000],
            ],
        );
        expect(planBalances(result)).toEqual([6000, -3000, -3000, 0]);
    });

    it('with a negative amount run the other way', () => {
        const result = plan([
            expense({
                amount: -1200,
                paidById: SAMU,
                paidFor: evenly([TONI]),
                isReimbursement: true,
            }),
        ]);
        expect(result.payments.map(({ from, to, amountCents }) => [from, to, amountCents])).toEqual(
            [[toni, samu, 1200]],
        );
        expect(planBalances(result)).toEqual([-1200, 0, 0, 1200]);
    });

    it('settle what the expenses before them left open', () => {
        const result = plan([
            expense({ amount: 4000, paidById: SAMU, paidFor: evenly([SAMU, KARL]) }),
            expense({
                amount: 2000,
                paidById: KARL,
                paidFor: evenly([SAMU]),
                isReimbursement: true,
                expenseDate: '2026-11-02T00:00:00.000Z',
            }),
        ]);
        expect(planBalances(result)).toEqual([0, 0, 0, 0]);
    });
});

describe('what is left out', () => {
    it('skips expenses without any effect on the balances and counts them', () => {
        const result = plan([
            expense({ amount: 0 }),
            expense({
                amount: 500,
                paidById: SAMU,
                paidFor: evenly([SAMU]),
                isReimbursement: true,
            }),
            expense({ amount: 500, paidFor: [], isReimbursement: true }),
        ]);
        expect(result.receipts).toEqual([]);
        expect(result.payments).toEqual([]);
        expect(result.notes).toEqual([
            '3 Ausgaben ohne Wirkung auf die Salden (Betrag 0 oder Rückzahlung an sich selbst) werden nicht übernommen.',
        ]);
    });

    it('shortens long titles and counts them', () => {
        const title = `Großeinkauf für die Einweihungsfeier ${'mit allem Drum und Dran '.repeat(4)}`;
        const result = plan([expense({ title })]);
        const receipt = result.receipts[0];
        expect(receipt?.merchant).toHaveLength(60);
        expect(receipt?.merchant.endsWith('…')).toBe(true);
        expect(receipt?.items[0]?.label).toBe(receipt?.merchant);
        expect(result.notes).toEqual([
            'Eine Bezeichnung ist länger als 60 Zeichen und wird gekürzt.',
        ]);
    });

    it('says that repeating expenses stop repeating', () => {
        const result = plan([
            expense({ title: 'Miete', recurrenceRule: 'MONTHLY' }),
            expense({ title: 'Internet', recurrenceRule: 'MONTHLY' }),
            expense({ title: 'Einmalig', recurrenceRule: 'NONE' }),
        ]);
        expect(result.receipts).toHaveLength(3);
        expect(result.notes).toEqual([
            '2 Ausgaben wiederholen sich in Spliit. Splitti kennt keine Wiederholungen: Übernommen wird, was bis jetzt gebucht ist.',
        ]);
    });
});

describe('order and time', () => {
    it('stores the oldest expense first, whatever the order in the file', () => {
        const result = plan([
            expense({
                title: 'C',
                expenseDate: '2026-11-03T00:00:00.000Z',
                createdAt: '2026-11-03T08:00:00.000Z',
            }),
            expense({
                title: 'B spät',
                expenseDate: '2026-11-02T00:00:00.000Z',
                createdAt: '2026-11-02T20:00:00.000Z',
            }),
            expense({
                title: 'A',
                expenseDate: '2026-10-30T00:00:00.000Z',
                createdAt: '2026-11-05T08:00:00.000Z',
            }),
            expense({
                title: 'B früh',
                expenseDate: '2026-11-02T00:00:00.000Z',
                createdAt: '2026-11-02T07:00:00.000Z',
            }),
        ]);
        expect(result.receipts.map((receipt) => receipt.merchant)).toEqual([
            'A',
            'B früh',
            'B spät',
            'C',
        ]);
    });

    it('reads the day of an expense, not a moment in some time zone', () => {
        const result = plan([expense({ expenseDate: '2026-03-01T00:00:00.000Z' })]);
        expect(result.receipts[0]?.date).toBe('2026-03-01');
        const plain = plan([expense({ expenseDate: '2026-03-01' })]);
        expect(plain.receipts[0]?.date).toBe('2026-03-01');
    });

    it('names who entered an expense when the export has the activity log', () => {
        const first = expense({ id: 'e-first' });
        const second = expense({ id: 'e-second' });
        const result = plan([first, second], {
            activities: [
                {
                    id: 'a1',
                    time: '2026-11-01T10:00:00.000Z',
                    activityType: 'CREATE_EXPENSE',
                    participantId: ROSI,
                    expenseId: 'e-first',
                    data: 'Einkauf',
                },
                {
                    id: 'a2',
                    time: '2026-11-01T11:00:00.000Z',
                    activityType: 'UPDATE_EXPENSE',
                    participantId: KARL,
                    expenseId: 'e-first',
                    data: 'Einkauf',
                },
                {
                    id: 'a3',
                    time: '2026-11-01T12:00:00.000Z',
                    activityType: 'CREATE_EXPENSE',
                    participantId: null,
                    expenseId: 'e-second',
                    data: 'Einkauf',
                },
                {
                    id: 'a4',
                    time: '2026-11-01T12:00:00.000Z',
                    activityType: 'UPDATE_GROUP',
                    participantId: TONI,
                    expenseId: null,
                    data: null,
                },
            ],
        });
        expect(result.receipts.map((receipt) => receipt.createdBy)).toEqual([rosi, null]);
    });
});

describe('older versions of Spliit', () => {
    // The first JSON export (January 2024): no ids of expenses, no creation
    // time, no currency code, no activity log, in no particular order.
    const oldExport = {
        id: 'g-old',
        name: 'Alte WG',
        currency: '€',
        expenses: [
            {
                expenseDate: '2024-02-10T00:00:00.000Z',
                title: 'Später',
                category: { grouping: 'Uncategorized', name: 'General' },
                amount: 1200,
                paidById: KARL,
                paidFor: [
                    { participantId: SAMU, shares: 1 },
                    { participantId: KARL, shares: 1 },
                ],
                isReimbursement: false,
                splitMode: 'EVENLY',
            },
            {
                expenseDate: '2024-01-20T00:00:00.000Z',
                title: 'Früher',
                category: null,
                amount: 600,
                paidById: SAMU,
                paidFor: [
                    { participantId: SAMU, shares: 100 },
                    { participantId: KARL, shares: 200 },
                ],
                isReimbursement: false,
                splitMode: 'BY_SHARES',
            },
        ],
        participants: [
            { id: SAMU, name: 'Samu' },
            { id: KARL, name: 'Karl' },
        ],
    };

    it('are read as well', () => {
        const result = planSpliitImport(oldExport);
        expect(result.groupName).toBe('Alte WG');
        expect(result.receipts.map((receipt) => receipt.merchant)).toEqual(['Früher', 'Später']);
        expect(result.receipts[0]).toMatchObject({
            date: '2024-01-20',
            createdAt: '2024-01-20T00:00:00.000Z',
            createdBy: null,
            items: [
                { label: '2 Anteile', amountCents: 400, members: [karl] },
                { label: '1 Anteil', amountCents: 200, members: [samu] },
            ],
        });
        expect(planBalances(result)).toEqual([400 - 600, -400 + 600]);
    });

    it('count as shared evenly when they name no kind of split', () => {
        const [first] = oldExport.expenses;
        const { splitMode: _splitMode, ...withoutMode } = first as (typeof oldExport.expenses)[0];
        const result = planSpliitImport({ ...oldExport, expenses: [withoutMode] });
        expect(result.receipts[0]?.items).toEqual([
            { label: 'Später', amountCents: 1200, kind: 'item', members: [samu, karl] },
        ]);
    });
});

describe('currencies', () => {
    it('takes euro groups over without a word', () => {
        expect(plan([], { currency: '€', currencyCode: 'EUR' }).notes).toEqual([]);
        expect(plan([], { currency: '€', currencyCode: null }).notes).toEqual([]);
        expect(plan([], { currency: 'EUR', currencyCode: undefined }).notes).toEqual([]);
    });

    it('warns that amounts in another currency are shown as euro', () => {
        expect(plan([], { currency: '$', currencyCode: 'USD' }).notes).toEqual([
            'Spliit führt die Gruppe in USD. Splitti rechnet nur in Euro: Die Beträge werden unverändert übernommen und als Euro angezeigt.',
        ]);
        expect(plan([], { currency: '$', currencyCode: null }).notes).toEqual([
            'Spliit führt die Gruppe in der Währung „$“. Splitti rechnet nur in Euro: Die Beträge werden unverändert übernommen und als Euro angezeigt.',
        ]);
    });

    it('refuses currencies whose numbers are not hundredths', () => {
        for (const currencyCode of ['JPY', 'KWD', 'jpy']) {
            expect(refusal(exported([], { currency: '¥', currencyCode }))).toContain(
                'einer Währung, die nicht in Hundertsteln rechnet',
            );
        }
    });
});

describe('files that are not an export', () => {
    const NOT_AN_EXPORT =
        'Das ist keine Exportdatei von Spliit. Gebraucht wird die Datei, die Spliit in der Gruppe unter „Als JSON exportieren“ anbietet.';

    it('are refused in German', () => {
        expect(refusal(null)).toBe(NOT_AN_EXPORT);
        expect(refusal('Date,Description,Category')).toBe(NOT_AN_EXPORT);
        expect(refusal([])).toBe(NOT_AN_EXPORT);
        expect(refusal({})).toBe(`${NOT_AN_EXPORT} (Stelle: name)`);
        expect(refusal({ name: 'WG', participants: [] })).toBe(
            `${NOT_AN_EXPORT} (Stelle: expenses)`,
        );
    });

    it('name the place that does not fit', () => {
        expect(refusal(exported([expense(), expense({ amount: '12,50' })]))).toBe(
            `${NOT_AN_EXPORT} (Stelle: expenses.1.amount)`,
        );
        expect(refusal(exported([expense({ amount: 12.5 })]))).toBe(
            `${NOT_AN_EXPORT} (Stelle: expenses.0.amount)`,
        );
        expect(refusal(exported([expense({ expenseDate: '31.12.2026' })]))).toBe(
            `${NOT_AN_EXPORT} (Stelle: expenses.0.expenseDate)`,
        );
        expect(refusal(exported([expense({ expenseDate: '2026-02-30T00:00:00.000Z' })]))).toBe(
            `${NOT_AN_EXPORT} (Stelle: expenses.0.expenseDate)`,
        );
    });

    it('are refused when they name people the group does not have', () => {
        const message =
            'Die Exportdatei ist unvollständig: Die Ausgabe „Einkauf“ nennt jemanden, der nicht zu den Teilnehmenden gehört.';
        expect(refusal(exported([expense({ paidById: 'p-fremd' })]))).toBe(message);
        expect(refusal(exported([expense({ paidFor: evenly([SAMU, 'p-fremd']) })]))).toBe(message);
        // Also in an expense that would be skipped.
        expect(refusal(exported([expense({ amount: 0, paidById: 'p-fremd' })]))).toBe(message);
    });

    it('are refused without participants, with too many, or with an id twice', () => {
        expect(refusal(exported([], { participants: [] }))).toBe(
            'Die Gruppe in der Exportdatei hat keine Teilnehmenden.',
        );
        const crowd = Array.from({ length: 101 }, (_unused, index) => ({
            id: `p-${index}`,
            name: `Person ${index}`,
        }));
        expect(refusal(exported([], { participants: crowd }))).toBe(
            'Die Gruppe hat mehr als 100 Teilnehmende; so viele übernimmt Splitti nicht.',
        );
        expect(
            refusal(
                exported([], {
                    participants: [
                        { id: SAMU, name: 'Samu' },
                        { id: SAMU, name: 'Karl' },
                    ],
                }),
            ),
        ).toBe(NOT_AN_EXPORT);
    });

    it('are refused with more expenses than Splitti takes over at once', () => {
        const one = expense();
        const many = Array.from({ length: 20_001 }, () => one);
        expect(refusal(exported(many))).toBe(
            'Die Exportdatei enthält mehr als 20.000 Ausgaben; so viele übernimmt Splitti nicht.',
        );
        expect(plan(many.slice(1)).receipts).toHaveLength(20_000);
    });

    it('are refused when an amount is larger than Splitti can hold', () => {
        expect(refusal(exported([expense({ title: 'Hauskauf', amount: 10_000_001 })]))).toBe(
            'Die Ausgabe „Hauskauf“ ist größer als 100000,00 €. So große Beträge kennt Splitti nicht.',
        );
        expect(plan([expense({ amount: 10_000_000 })]).receipts).toHaveLength(1);
        expect(plan([expense({ amount: -10_000_000 })]).receipts).toHaveLength(1);
    });
});

describe('apportion', () => {
    it('splits in proportion and hands the odd cents to the largest remainders', () => {
        expect(apportion(1000, [1, 1, 1])).toEqual({ parts: [334, 333, 333], rounded: true });
        expect(apportion(1000, [1, 1, 1], 1).parts).toEqual([333, 334, 333]);
        expect(apportion(1000, [1, 1, 1], 5).parts).toEqual([333, 333, 334]);
        expect(apportion(1000, [2, 1, 1])).toEqual({ parts: [500, 250, 250], rounded: false });
        expect(apportion(100, [1, 2]).parts).toEqual([33, 67]);
    });

    it('keeps the sum for negative amounts', () => {
        expect(apportion(-1000, [1, 1, 1]).parts).toEqual([-333, -333, -334]);
        expect(apportion(-1, [1, 3]).parts).toEqual([0, -1]);
    });

    it('does not lose precision with very large weights', () => {
        const { parts } = apportion(10_000_000, [999_999_999, 1_000_000_000, 1]);
        expect(parts.reduce((sum, part) => sum + part, 0)).toBe(10_000_000);
        expect(parts[2]).toBe(0);
    });

    it('refuses weights that are not positive', () => {
        expect(() => apportion(100, [])).toThrow();
        expect(() => apportion(100, [1, 0])).toThrow();
        expect(() => apportion(100, [2, -1])).toThrow();
    });
});

describe('random exports', () => {
    const random = seeded(20261115);
    const MODES = ['EVENLY', 'BY_SHARES', 'BY_PERCENTAGE', 'BY_AMOUNT'] as const;

    /** A random expense among the first `size` participants, valid by the rules of Spliit. */
    function randomExpense(ids: string[]) {
        const people = random.subset(ids);
        const mode = MODES[random.int(0, 3)] as (typeof MODES)[number];
        const amount = random.next() < 0.1 ? -random.int(1, 5000) : random.int(1, 50000);
        let paidFor: PaidFor[];
        if (mode === 'EVENLY') {
            paidFor = evenly(people);
        } else if (mode === 'BY_SHARES') {
            paidFor = people.map((participantId) => ({
                participantId,
                shares: random.int(1, 6) * 50,
            }));
        } else if (mode === 'BY_PERCENTAGE') {
            // Whole basis points that add up to 100 %.
            const cuts = people.map(() => random.int(1, 1000));
            const total = cuts.reduce((sum, part) => sum + part, 0);
            const parts = cuts.map((part) => Math.max(1, Math.floor((part * 10000) / total)));
            parts[0] = (parts[0] as number) + 10000 - parts.reduce((sum, part) => sum + part, 0);
            paidFor = people.map((participantId, index) => ({
                participantId,
                shares: parts[index] as number,
            }));
        } else {
            // Fixed amounts that add up to the amount.
            const { parts } = apportion(
                amount,
                people.map(() => random.int(1, 100)),
            );
            paidFor = people.map((participantId, index) => ({
                participantId,
                shares: parts[index] as number,
            }));
        }
        return expense({
            title: `Ausgabe ${random.int(1, 999)}`,
            amount,
            paidById: ids[random.int(0, ids.length - 1)],
            paidFor,
            splitMode: mode,
            isReimbursement: random.next() < 0.15,
            expenseDate: `2026-${String(random.int(1, 12)).padStart(2, '0')}-${String(random.int(1, 28)).padStart(2, '0')}T00:00:00.000Z`,
        });
    }

    it('one expense: everyone bears their exact share, give or take less than a cent', () => {
        for (let round = 0; round < 1500; round++) {
            const single = randomExpense(EVERYONE) as {
                amount: number;
                paidById: string;
                paidFor: PaidFor[];
                splitMode: string;
            };
            const result = plan([single]);
            const balances = planBalances(result);
            expect(balances.reduce((sum, cents) => sum + cents, 0)).toBe(0);

            const payer = EVERYONE.indexOf(single.paidById);
            const weights = EVERYONE.map((id) => {
                const entry = single.paidFor.find((paidFor) => paidFor.participantId === id);
                if (!entry) return 0;
                return single.splitMode === 'EVENLY' ? 1 : Math.abs(entry.shares);
            });
            const total = weights.reduce((sum, weight) => sum + weight, 0);
            // A fixed amount of zero for everyone cannot happen with these inputs.
            expect(total).toBeGreaterThan(0);
            EVERYONE.forEach((_id, index) => {
                const borne = (index === payer ? single.amount : 0) - (balances[index] as number);
                const exact = (single.amount * (weights[index] as number)) / total;
                expect(Math.abs(borne - exact)).toBeLessThan(1);
            });
        }
    });

    it('fixed amounts are taken over to the cent', () => {
        for (let round = 0; round < 300; round++) {
            const people = random.subset(EVERYONE);
            const amount = random.int(1, 50000);
            const { parts } = apportion(
                amount,
                people.map(() => random.int(1, 100)),
            );
            const result = plan([
                expense({
                    amount,
                    paidById: SAMU,
                    splitMode: 'BY_AMOUNT',
                    paidFor: people.map((participantId, index) => ({
                        participantId,
                        shares: parts[index] as number,
                    })),
                }),
            ]);
            const balances = planBalances(result);
            EVERYONE.forEach((id, index) => {
                const fixed = parts[people.indexOf(id)] ?? 0;
                expect(balances[index]).toBe((id === SAMU ? amount : 0) - fixed);
            });
            // Whole cents from the start: nothing to round.
            expect(result.notes.join(' ')).not.toContain('Rundungscent');
        }
    });

    it('whole groups: balances add up to zero and everything fits the rules of Splitti', () => {
        for (let round = 0; round < 60; round++) {
            const size = random.int(1, 4);
            const ids = EVERYONE.slice(0, size);
            const expenses = Array.from({ length: random.int(0, 40) }, () => randomExpense(ids));
            const result = planSpliitImport(
                exported(expenses, {
                    participants: ids.map((id) => ({ id, name: id })),
                }),
            );

            const balances = planBalances(result);
            expect(balances).toHaveLength(size);
            expect(balances.reduce((sum, cents) => sum + cents, 0)).toBe(0);

            // Nothing is lost: every expense with an effect is a receipt or payments.
            const receiptSum = result.receipts.reduce(
                (sum, receipt) =>
                    sum + receipt.items.reduce((inner, item) => inner + item.amountCents, 0),
                0,
            );
            const expenseSum = (expenses as { amount: number; isReimbursement: boolean }[])
                .filter((entry) => !entry.isReimbursement)
                .reduce((sum, entry) => sum + entry.amount, 0);
            expect(receiptSum).toBe(expenseSum);

            // What the import plans passes the same checks as entries made by hand.
            expect(renameGroupShape.safeParse({ name: result.groupName }).success).toBe(true);
            for (const member of result.members) {
                expect(newMemberShape.safeParse({ name: member.name }).success).toBe(true);
            }
            for (const receipt of result.receipts) {
                const checked = receiptShape.safeParse({
                    paidBy: receipt.paidBy + 1,
                    date: receipt.date,
                    merchant: receipt.merchant,
                    source: 'manual',
                    detectedTotalCents: null,
                    items: receipt.items.map((item) => ({
                        label: item.label,
                        amountCents: item.amountCents,
                        kind: item.kind,
                        memberIds: item.members.map((member) => member + 1),
                    })),
                });
                expect(checked.error?.issues ?? []).toEqual([]);
                expect(Number.isNaN(Date.parse(receipt.createdAt))).toBe(false);
            }
            for (const payment of result.payments) {
                const checked = paymentShape.safeParse({
                    from: payment.from + 1,
                    to: payment.to + 1,
                    amountCents: payment.amountCents,
                    date: payment.date,
                });
                expect(checked.error?.issues ?? []).toEqual([]);
            }
        }
    });

    it('longest names and titles still fit the rules of Splitti', () => {
        const result = planSpliitImport(
            exported([expense({ title: 'T'.repeat(200) })], {
                name: 'G'.repeat(50),
                participants: [
                    { id: SAMU, name: 'N'.repeat(50) },
                    { id: KARL, name: 'n'.repeat(50) },
                    { id: ROSI, name: `${'N'.repeat(39)}…` },
                    { id: TONI, name: 'Toni' },
                ],
            }),
        );
        expect(renameGroupShape.safeParse({ name: result.groupName }).success).toBe(true);
        const names = result.members.map((member) => member.name);
        for (const name of names) expect(newMemberShape.safeParse({ name }).success).toBe(true);
        expect(new Set(names.map((name) => name.toLocaleLowerCase('de'))).size).toBe(4);
        const receipt = result.receipts[0];
        expect(receipt?.merchant.length).toBeLessThanOrEqual(60);
        expect(receipt?.items[0]?.label.length).toBeLessThanOrEqual(80);
    });
});
