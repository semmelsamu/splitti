import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { planBalances, planSpliitImport } from '../../src/import/spliit';
import { groupBalances } from '../../src/server/balances';
import { listChanges } from '../../src/server/changes';
import { type Db, openDb, schema } from '../../src/server/db';
import { listMembers } from '../../src/server/groups';
import { ApiError, type Group } from '../../src/server/http';
import { importSpliitGroup, previewSpliitImport } from '../../src/server/import';
import { listPayments } from '../../src/server/payments';
import { getReceipt, listReceipts, receiptShape, updateReceipt } from '../../src/server/receipts';
import { seeded } from './helpers/random';
import {
    EVERYONE,
    evenly,
    expense,
    exported,
    KARL,
    ROSI,
    SAMU,
    TONI,
    weighted,
} from './helpers/spliit-export';

let dir: string;
let db: Db;

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'splitti-import-'));
    db = openDb(path.join(dir, 'splitti.db'), path.resolve('drizzle'));
});

afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
});

function groupByToken(token: string): Group {
    const group = db.select().from(schema.groups).where(eq(schema.groups.token, token)).get();
    if (!group) throw new Error('group not found');
    return group;
}

const count = (table: string): number =>
    db.get<{ n: number }>(sql.raw(`select count(*) as n from ${table}`))?.n ?? -1;

/** A week in the shared flat: three expenses and one reimbursement. */
function week(): unknown {
    return exported(
        [
            expense({
                id: 'e-kaufland',
                title: 'Kaufland',
                amount: 4000,
                paidById: SAMU,
                paidFor: evenly(EVERYONE),
                expenseDate: '2026-11-02T00:00:00.000Z',
                createdAt: '2026-11-02T17:05:00.000Z',
            }),
            expense({
                id: 'e-ferienhaus',
                title: 'Ferienhaus',
                amount: 60000,
                paidById: KARL,
                splitMode: 'BY_SHARES',
                paidFor: weighted({ [SAMU]: 200, [KARL]: 200, [ROSI]: 100, [TONI]: 100 }),
                expenseDate: '2026-11-05T00:00:00.000Z',
                createdAt: '2026-11-05T09:30:00.000Z',
            }),
            expense({
                id: 'e-pizza',
                title: 'Pizza',
                amount: 2500,
                paidById: ROSI,
                paidFor: evenly([SAMU, KARL, ROSI]),
                expenseDate: '2026-11-07T00:00:00.000Z',
                createdAt: '2026-11-07T20:15:00.000Z',
            }),
            expense({
                id: 'e-zurueck',
                title: 'Rückzahlung',
                amount: 5000,
                paidById: TONI,
                paidFor: evenly([KARL]),
                isReimbursement: true,
                expenseDate: '2026-11-08T00:00:00.000Z',
                createdAt: '2026-11-08T08:00:00.000Z',
            }),
        ],
        {
            activities: [
                {
                    id: 'a-1',
                    time: '2026-11-02T17:05:00.000Z',
                    activityType: 'CREATE_EXPENSE',
                    participantId: ROSI,
                    expenseId: 'e-kaufland',
                    data: 'Kaufland',
                },
            ],
        },
    );
}

describe('importing a group from Spliit', () => {
    it('creates the group with its members, like a group made in Splitti', () => {
        const { token, memberId } = importSpliitGroup(db, week(), KARL);
        expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);

        const group = groupByToken(token);
        expect(group.name).toBe('WG Sonnenallee');
        expect(group.imagePath).toBeNull();
        const members = listMembers(db, group.id);
        expect(members.map((member) => member.name)).toEqual(['Samu', 'Karl', 'Rosi', 'Toni']);
        expect(members.every((member) => member.active)).toBe(true);
        // The colours a new group hands out, one after the other.
        expect(members.map((member) => member.color)).toEqual([
            '#1d4ed8',
            '#b45309',
            '#047857',
            '#ec4899',
        ]);
        // The importing device is the participant it named.
        expect(memberId).toBe(members[1]?.id);
    });

    it('stores every expense as a manual receipt with positions and shares', () => {
        const { token } = importSpliitGroup(db, week(), SAMU);
        const group = groupByToken(token);
        const [samu, karl, rosi, toni] = listMembers(db, group.id).map((member) => member.id);

        const list = listReceipts(db, group);
        expect(list.map((receipt) => [receipt.merchant, receipt.date, receipt.totalCents])).toEqual(
            [
                ['Pizza', '2026-11-07', 2500],
                ['Ferienhaus', '2026-11-05', 60000],
                ['Kaufland', '2026-11-02', 4000],
            ],
        );
        expect(
            list.every((r) => r.source === 'manual' && !r.hasImage && r.deletedAt === null),
        ).toBe(true);

        const byName = (name: string) =>
            getReceipt(db, group, list.find((receipt) => receipt.merchant === name)?.id ?? 0);

        const kaufland = byName('Kaufland');
        expect(kaufland).toMatchObject({
            paidBy: samu,
            createdAt: '2026-11-02T17:05:00.000Z',
            detectedTotalCents: null,
        });
        expect(kaufland.items.map(({ id: _id, ...item }) => item)).toEqual([
            {
                label: 'Kaufland',
                amountCents: 4000,
                kind: 'item',
                memberIds: [samu, karl, rosi, toni],
                needsReview: false,
            },
        ]);
        expect(kaufland.shares).toEqual([
            { memberId: samu, cents: 1000 },
            { memberId: karl, cents: 1000 },
            { memberId: rosi, cents: 1000 },
            { memberId: toni, cents: 1000 },
        ]);

        const house = byName('Ferienhaus');
        expect(house.paidBy).toBe(karl);
        expect(house.items.map(({ id: _id, ...item }) => item)).toEqual([
            {
                label: 'je 2 Anteile',
                amountCents: 40000,
                kind: 'item',
                memberIds: [samu, karl],
                needsReview: false,
            },
            {
                label: 'je 1 Anteil',
                amountCents: 20000,
                kind: 'item',
                memberIds: [rosi, toni],
                needsReview: false,
            },
        ]);
        expect(house.shares).toEqual([
            { memberId: samu, cents: 20000 },
            { memberId: karl, cents: 20000 },
            { memberId: rosi, cents: 10000 },
            { memberId: toni, cents: 10000 },
        ]);
    });

    it('starts the history of a receipt where it was entered in Spliit', () => {
        const { token } = importSpliitGroup(db, week(), SAMU);
        const group = groupByToken(token);
        const rosi = listMembers(db, group.id)[2]?.id;
        const list = listReceipts(db, group);
        const history = (name: string) =>
            getReceipt(
                db,
                group,
                list.find((receipt) => receipt.merchant === name)?.id ?? 0,
            ).history.map(({ memberId, at, action, summary }) => ({
                memberId,
                at,
                action,
                summary,
            }));

        // The activity log of Spliit names who entered it.
        expect(history('Kaufland')).toEqual([
            {
                memberId: rosi,
                at: '2026-11-02T17:05:00.000Z',
                action: 'imported',
                summary: 'hat den Beleg in Spliit angelegt',
            },
        ]);
        // Without that, nobody is named.
        expect(history('Pizza')).toEqual([
            {
                memberId: null,
                at: '2026-11-07T20:15:00.000Z',
                action: 'imported',
                summary: 'hat den Beleg in Spliit angelegt',
            },
        ]);
        const createdBy = db
            .select({ merchant: schema.receipts.merchant, createdBy: schema.receipts.createdBy })
            .from(schema.receipts)
            .orderBy(asc(schema.receipts.id))
            .all();
        expect(createdBy).toEqual([
            { merchant: 'Kaufland', createdBy: rosi },
            { merchant: 'Ferienhaus', createdBy: null },
            { merchant: 'Pizza', createdBy: null },
        ]);
    });

    it('stores reimbursements as payments', () => {
        const { token } = importSpliitGroup(db, week(), SAMU);
        const group = groupByToken(token);
        const [, karl, , toni] = listMembers(db, group.id).map((member) => member.id);
        expect(listPayments(db, group).map(({ id: _id, ...payment }) => payment)).toEqual([
            {
                from: toni,
                to: karl,
                amountCents: 5000,
                date: '2026-11-08',
                createdAt: '2026-11-08T08:00:00.000Z',
                deletedAt: null,
            },
        ]);
    });

    it('ends with the balances the preview promised', () => {
        const preview = previewSpliitImport(week());
        expect(preview).toMatchObject({
            groupName: 'WG Sonnenallee',
            receiptCount: 3,
            paymentCount: 1,
            firstDate: '2026-11-02',
            lastDate: '2026-11-08',
        });
        expect(preview.members.map(({ id, name, color }) => [id, name, color])).toEqual([
            [SAMU, 'Samu', '#1d4ed8'],
            [KARL, 'Karl', '#b45309'],
            [ROSI, 'Rosi', '#047857'],
            [TONI, 'Toni', '#ec4899'],
        ]);
        // Samu: +4000 − 1000 − 20000 − 833|834; Toni: −1000 − 10000 + 5000.
        const promised = preview.members.map((member) => member.balanceCents);
        expect(promised.reduce((sum, cents) => sum + cents, 0)).toBe(0);
        expect(promised[3]).toBe(-6000);
        expect([-17833, -17834]).toContain(promised[0]);

        const { token } = importSpliitGroup(db, week(), SAMU);
        const group = groupByToken(token);
        const stored = groupBalances(db, group.id);
        expect(listMembers(db, group.id).map((member) => stored.get(member.id))).toEqual(promised);
    });

    it('puts the import on top of the change log, in the name of who imported', () => {
        const { token, memberId } = importSpliitGroup(db, week(), TONI);
        const group = groupByToken(token);
        const log = listChanges(db, group.id);
        expect(log[0]).toMatchObject({
            memberId,
            entity: 'group',
            entityId: group.id,
            action: 'imported',
            summary: 'hat die Gruppe aus Spliit importiert: 3 Belege, 1 Zahlung',
        });
        expect(Date.now() - Date.parse(log[0]?.at ?? '')).toBeLessThan(60_000);
        // Below it the receipts, the newest first.
        expect(log.slice(1).map((change) => [change.entity, change.at])).toEqual([
            ['receipt', '2026-11-07T20:15:00.000Z'],
            ['receipt', '2026-11-05T09:30:00.000Z'],
            ['receipt', '2026-11-02T17:05:00.000Z'],
        ]);
    });

    it('lets an imported receipt be changed like any other', () => {
        const { token, memberId } = importSpliitGroup(db, week(), SAMU);
        const group = groupByToken(token);
        const pizza = listReceipts(db, group).find((receipt) => receipt.merchant === 'Pizza');
        const before = getReceipt(db, group, pizza?.id ?? 0);

        const input = receiptShape.parse({
            paidBy: before.paidBy,
            date: before.date,
            merchant: 'Pizza und Bier',
            source: before.source,
            detectedTotalCents: before.detectedTotalCents,
            items: before.items.map((item) => ({ ...item, amountCents: 3000 })),
        });
        updateReceipt(db, group, before.id, input, memberId);

        const after = getReceipt(db, group, before.id);
        expect(after.merchant).toBe('Pizza und Bier');
        expect(after.totalCents).toBe(3000);
        expect(after.history.map((change) => change.summary)).toEqual([
            'hat den Beleg in Spliit angelegt',
            'hat den Beleg in „Pizza und Bier“ umbenannt',
            'hat den Preis von „Pizza“ von 25,00 € auf 30,00 € geändert',
        ]);
    });

    it('imports the same file twice into two groups that share nothing', () => {
        const first = importSpliitGroup(db, week(), SAMU);
        const second = importSpliitGroup(db, week(), SAMU);
        expect(second.token).not.toBe(first.token);
        expect(second.memberId).not.toBe(first.memberId);
        expect(count('groups')).toBe(2);
        expect(count('members')).toBe(8);
        expect(count('receipts')).toBe(6);
        expect(count('payments')).toBe(2);
        const one = groupByToken(first.token);
        const two = groupByToken(second.token);
        expect(listReceipts(db, one)).toHaveLength(3);
        expect(listReceipts(db, two)).toHaveLength(3);
        const ids = (group: Group) => listMembers(db, group.id).map((member) => member.id);
        expect(ids(one).some((id) => ids(two).includes(id))).toBe(false);
    });

    it('writes nothing when the file or the own participant is not right', () => {
        const attempt = (run: () => unknown): ApiError => {
            try {
                run();
            } catch (error) {
                expect(error).toBeInstanceOf(ApiError);
                return error as ApiError;
            }
            throw new Error('was accepted');
        };

        const stranger = attempt(() => importSpliitGroup(db, week(), 'p-fremd'));
        expect(stranger.status).toBe(400);
        expect(stranger.message).toBe('Wähle aus, wer du in der Gruppe bist.');

        const noFile = attempt(() => importSpliitGroup(db, { foo: 'bar' }, SAMU));
        expect(noFile.status).toBe(400);
        expect(noFile.message).toContain('Das ist keine Exportdatei von Spliit.');

        const broken = attempt(() => previewSpliitImport(exported([expense({ paidById: 'x' })])));
        expect(broken.status).toBe(400);
        expect(broken.message).toContain('nennt jemanden, der nicht zu den Teilnehmenden gehört');

        for (const table of ['groups', 'members', 'receipts', 'items', 'shares', 'payments']) {
            expect(count(table), table).toBe(0);
        }
        expect(count('changes')).toBe(0);
    });

    it('stores random groups with exactly the balances of the plan', () => {
        const random = seeded(7);
        for (let round = 0; round < 15; round++) {
            const expenses = Array.from({ length: random.int(1, 30) }, () => {
                const people = random.subset(EVERYONE);
                const byShares = random.next() < 0.4;
                return expense({
                    amount: random.int(1, 20000),
                    paidById: EVERYONE[random.int(0, 3)],
                    splitMode: byShares ? 'BY_SHARES' : 'EVENLY',
                    paidFor: byShares
                        ? people.map((participantId) => ({
                              participantId,
                              shares: random.int(1, 4) * 100,
                          }))
                        : evenly(people),
                    isReimbursement: random.next() < 0.2,
                    expenseDate: `2026-10-${String(random.int(1, 28)).padStart(2, '0')}T00:00:00.000Z`,
                });
            });
            const data = exported(expenses);
            const promised = planBalances(planSpliitImport(data));

            const { token } = importSpliitGroup(db, data, SAMU);
            const group = groupByToken(token);
            const stored = groupBalances(db, group.id);
            expect(listMembers(db, group.id).map((member) => stored.get(member.id))).toEqual(
                promised,
            );
        }
    });
});
