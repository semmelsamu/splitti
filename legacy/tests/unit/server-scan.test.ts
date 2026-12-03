// A photo that waited on a device becomes a receipt whose positions are open,
// and everything about a group is handed out in one answer for devices that
// keep it. Both without the recognition, which has tests of its own.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { answersFromSnapshot } from '../../src/app/answers';
import { paths } from '../../src/app/paths';
import { groupBalances } from '../../src/server/balances';
import { listChanges } from '../../src/server/changes';
import { type Db, openDb, schema } from '../../src/server/db';
import { createGroup, listMembers } from '../../src/server/groups';
import { ApiError, type Group } from '../../src/server/http';
import { receiptImagePathFor } from '../../src/server/images';
import { createPayment, listPayments, proposeSettlement } from '../../src/server/payments';
import {
    createReceipt,
    createScannedReceipt,
    deleteReceipt,
    findReceiptByImage,
    getReceipt,
    listReceipts,
    receiptShape,
    updateReceipt,
} from '../../src/server/receipts';
import { entityTag, groupSnapshot, groupState } from '../../src/server/snapshot';
import type { ScanItemDto } from '../../src/shared/api-types';

let dir: string;
let db: Db;
let group: Group;
let samu: number;
let karl: number;
let rosi: number;

const PHOTO = '0b6f2c1e-7a55-4e0e-9d5c-3f1a2b4c5d6e';

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'splitti-scan-'));
    db = openDb(path.join(dir, 'splitti.db'), path.resolve('drizzle'));
    const created = createGroup(db, { name: 'WG', ownName: 'Samu', members: ['Karl', 'Rosi'] });
    const row = db.select().from(schema.groups).where(eq(schema.groups.token, created.token)).get();
    if (!row) throw new Error('group not found');
    group = row;
    [samu, karl, rosi] = listMembers(db, group.id).map((member) => member.id) as [
        number,
        number,
        number,
    ];
});

afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
});

const line = (label: string, amountCents: number, needsReview = false): ScanItemDto => ({
    label,
    amountCents,
    kind: 'item',
    needsReview,
});

function scanned(items: ScanItemDto[], imageId = PHOTO): number {
    return createScannedReceipt(
        db,
        group,
        {
            paidBy: samu,
            date: '2026-11-14',
            merchant: 'Kaufland',
            detectedTotalCents: 1163,
            imagePath: receiptImagePathFor(group.id, imageId),
            items,
        },
        samu,
    );
}

const zeroBalances = () => [...groupBalances(db, group.id).values()].every((cents) => cents === 0);

describe('a waiting photo becomes a receipt', () => {
    it('with every position open, paid by whoever took the photo', () => {
        const id = scanned([line('KLC.Nougat Pockets', 279), line('KVeg.No Milk', 95)]);
        const receipt = getReceipt(db, group, id);
        expect(receipt).toMatchObject({
            merchant: 'Kaufland',
            date: '2026-11-14',
            source: 'scan',
            paidBy: samu,
            totalCents: 374,
            detectedTotalCents: 1163,
            hasImage: true,
            itemCount: 2,
            openCount: 2,
            deletedAt: null,
        });
        expect(receipt.items.map((item) => item.memberIds)).toEqual([[], []]);
        // Nobody bears an open position.
        expect(receipt.shares).toEqual([]);
        expect(zeroBalances()).toBe(true);
        expect(receipt.history).toHaveLength(1);
        expect(receipt.history[0]).toMatchObject({
            memberId: samu,
            action: 'created',
            summary: 'hat den Beleg aus einem vorgemerkten Foto angelegt',
        });
    });

    it('keeps the positions in the order of the receipt', () => {
        const labels = ['Erste', 'Zweite', 'Dritte', 'Vierte'];
        const id = scanned(labels.map((label, index) => line(label, 100 + index)));
        expect(getReceipt(db, group, id).items.map((item) => item.label)).toEqual(labels);
    });

    it('keeps the marks of the recognition until someone saves the receipt', () => {
        const id = scanned([line('Sicher', 279), line('Unsicher', 95, true)]);
        const before = getReceipt(db, group, id);
        expect(before.items.map((item) => item.needsReview)).toEqual([false, true]);

        // Assigning the positions by hand is a look at the receipt.
        updateReceipt(
            db,
            group,
            id,
            receiptShape.parse({
                paidBy: samu,
                date: before.date,
                merchant: before.merchant,
                source: 'scan',
                detectedTotalCents: before.detectedTotalCents,
                items: before.items.map((item) => ({
                    id: item.id,
                    label: item.label,
                    amountCents: item.amountCents,
                    kind: item.kind,
                    memberIds: [samu, karl],
                })),
            }),
            karl,
        );
        const after = getReceipt(db, group, id);
        expect(after.items.map((item) => item.needsReview)).toEqual([false, false]);
        expect(after.openCount).toBe(0);
        expect(zeroBalances()).toBe(false);
    });

    it('may have a position without a price, which then has to be fixed before saving', () => {
        const id = scanned([line('Lesbar', 279), line('Preis unlesbar', 0, true)]);
        const receipt = getReceipt(db, group, id);
        expect(receipt).toMatchObject({ totalCents: 279, itemCount: 2, openCount: 2 });
        expect(zeroBalances()).toBe(true);

        // The rules for saving by hand are unchanged: no position without a price.
        const input = {
            paidBy: samu,
            date: receipt.date,
            merchant: receipt.merchant,
            source: 'scan',
            detectedTotalCents: receipt.detectedTotalCents,
            items: receipt.items.map((item) => ({
                id: item.id,
                label: item.label,
                amountCents: item.amountCents,
                kind: item.kind,
                memberIds: [samu],
            })),
        };
        expect(() => receiptShape.parse(input)).toThrow(/keinen Preis/);
    });

    it('may have no positions at all when nothing was recognised', () => {
        const id = scanned([]);
        const receipt = getReceipt(db, group, id);
        expect(receipt).toMatchObject({
            totalCents: 0,
            itemCount: 0,
            openCount: 0,
            hasImage: true,
        });
        expect(receipt.items).toEqual([]);
        expect(receipt.shares).toEqual([]);
        expect(zeroBalances()).toBe(true);
        expect(listReceipts(db, group).map((item) => item.id)).toEqual([id]);
    });

    it('is found again by its photo, also when it was deleted, but only in its own group', () => {
        const imagePath = receiptImagePathFor(group.id, PHOTO);
        expect(findReceiptByImage(db, group, imagePath)).toBeNull();
        const id = scanned([line('Position', 100)]);
        expect(findReceiptByImage(db, group, imagePath)).toBe(id);

        deleteReceipt(db, group, id, samu);
        expect(findReceiptByImage(db, group, imagePath)).toBe(id);

        const other = createGroup(db, { name: 'Andere', ownName: 'Toni', members: [] });
        const otherGroup = db
            .select()
            .from(schema.groups)
            .where(eq(schema.groups.token, other.token))
            .get() as Group;
        expect(findReceiptByImage(db, otherGroup, imagePath)).toBeNull();
        // The same handle in another group is another file.
        expect(receiptImagePathFor(otherGroup.id, PHOTO)).not.toBe(imagePath);
    });

    it('takes only a UUID as the handle of the photo', () => {
        expect(receiptImagePathFor(group.id, PHOTO)).toBe(
            path.join('images', String(group.id), `${PHOTO}.jpg`),
        );
        for (const bad of [
            '',
            'abc',
            '../../etc/passwd',
            `${PHOTO}/..`,
            `${PHOTO}.jpg`,
            'x'.repeat(36),
        ]) {
            expect(() => receiptImagePathFor(group.id, bad), bad).toThrow(ApiError);
        }
    });
});

describe('the counts of open positions in the list of receipts', () => {
    it('tell what is still to be split', () => {
        const half = createReceipt(
            db,
            group,
            receiptShape.parse({
                paidBy: karl,
                date: '2026-11-10',
                merchant: 'REWE',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    { label: 'Käse', amountCents: 249, kind: 'item', memberIds: [samu, karl] },
                    { label: 'Süßes', amountCents: 199, kind: 'item', memberIds: [] },
                    { label: 'Pfand', amountCents: 25, kind: 'deposit', memberIds: [] },
                ],
            }),
            karl,
        );
        const open = scanned([line('A', 100), line('B', 200)]);
        const counts = Object.fromEntries(
            listReceipts(db, group).map((receipt) => [
                receipt.id,
                [receipt.itemCount, receipt.openCount],
            ]),
        );
        expect(counts).toEqual({ [half]: [3, 2], [open]: [2, 2] });
    });
});

describe('everything about a group in one answer', () => {
    /** A group with what every screen shows: receipts of both kinds, a deleted one, payments. */
    function fill(): number[] {
        const manual = createReceipt(
            db,
            group,
            receiptShape.parse({
                paidBy: samu,
                date: '2026-11-10',
                merchant: 'REWE',
                source: 'manual',
                detectedTotalCents: null,
                items: [
                    {
                        label: 'Käse',
                        amountCents: 250,
                        kind: 'item',
                        memberIds: [samu, karl, rosi],
                    },
                    { label: 'Süßes', amountCents: 199, kind: 'item', memberIds: [karl] },
                ],
            }),
            samu,
        );
        const open = scanned([line('Offen', 1000, true)]);
        const gone = createReceipt(
            db,
            group,
            receiptShape.parse({
                paidBy: rosi,
                date: '2026-11-12',
                merchant: 'Bäcker',
                source: 'manual',
                detectedTotalCents: null,
                items: [{ label: 'Brot', amountCents: 400, kind: 'item', memberIds: [samu, rosi] }],
            }),
            rosi,
        );
        deleteReceipt(db, group, gone, karl);
        createPayment(
            db,
            group,
            { from: karl, to: samu, amountCents: 500, date: '2026-11-13' },
            karl,
        );
        return [manual, open, gone];
    }

    it('holds what each endpoint of its own answers', () => {
        const ids = fill();
        const snapshot = groupSnapshot(db, group);

        expect(snapshot.group).toEqual(groupState(db, group));
        expect(snapshot.history).toEqual({
            changes: listChanges(db, group.id),
            payments: listPayments(db, group),
        });
        expect(snapshot.transfers).toEqual(proposeSettlement(db, group));
        // Same receipts in the same order as the list, each as its own endpoint gives it.
        expect(snapshot.receipts.map((receipt) => receipt.id)).toEqual(
            listReceipts(db, group).map((receipt) => receipt.id),
        );
        expect(snapshot.receipts).toHaveLength(ids.length);
        for (const receipt of snapshot.receipts) {
            expect(receipt).toEqual(getReceipt(db, group, receipt.id));
        }
    });

    it('is split on the device into the answers of the single endpoints', () => {
        fill();
        // As the device gets it: through JSON.
        const snapshot = JSON.parse(JSON.stringify(groupSnapshot(db, group)));
        const answers = new Map(
            answersFromSnapshot('tok', snapshot).map((answer) => [answer.path, answer.data]),
        );
        const wire = (value: unknown) => JSON.parse(JSON.stringify(value));

        expect(answers.get(paths.group('tok'))).toEqual(wire(groupState(db, group)));
        expect(answers.get(paths.receipts('tok'))).toEqual(
            wire({ receipts: listReceipts(db, group) }),
        );
        for (const receipt of listReceipts(db, group)) {
            expect(answers.get(paths.receipt('tok', receipt.id))).toEqual(
                wire(getReceipt(db, group, receipt.id)),
            );
        }
        expect(answers.get(paths.changes('tok'))).toEqual(
            wire({ changes: listChanges(db, group.id), payments: listPayments(db, group) }),
        );
        expect(answers.get(paths.settlement('tok'))).toEqual(
            wire({ transfers: proposeSettlement(db, group) }),
        );
        // Group, list, one per receipt, history, settlement: nothing else.
        expect(answers.size).toBe(4 + listReceipts(db, group).length);
    });

    it('has a fingerprint that changes exactly when the group does', () => {
        fill();
        const tag = () => entityTag(JSON.stringify(groupSnapshot(db, group)));
        const before = tag();
        expect(before).toMatch(/^"[\w-]+"$/);
        expect(tag()).toBe(before);

        createPayment(
            db,
            group,
            { from: rosi, to: samu, amountCents: 100, date: '2026-11-14' },
            rosi,
        );
        expect(tag()).not.toBe(before);
    });

    it('contains nothing of another group', () => {
        fill();
        const other = createGroup(db, { name: 'Andere', ownName: 'Toni', members: ['Uli'] });
        const otherGroup = db
            .select()
            .from(schema.groups)
            .where(eq(schema.groups.token, other.token))
            .get() as Group;
        const snapshot = groupSnapshot(db, otherGroup);
        expect(snapshot.receipts).toEqual([]);
        expect(snapshot.history.payments).toEqual([]);
        expect(snapshot.group.members.map((member) => member.name)).toEqual(['Toni', 'Uli']);
        expect(snapshot.history.changes.every((change) => change.action === 'created')).toBe(true);
    });
});
