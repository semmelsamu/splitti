// A group taken over from Spliit. What to store is planned by the pure
// functions in src/import/spliit.ts; this file shows the plan (preview) and
// writes it down as a new group.

import { z } from 'zod';
import {
    planBalances,
    planSpliitImport,
    SpliitImportError,
    type SpliitImportPlan,
} from '../import/spliit';
import type { CreatedGroupDto, SpliitPreviewDto } from '../shared/api-types';
import { nextMemberColor } from '../shared/member-colors';
import { logChange } from './changes';
import { type Db, schema } from './db';
import { newToken } from './groups';
import { invalid, nowIso } from './http';

const { groups, members, receipts, items, shares, payments } = schema;

/**
 * The parsed export file travels as it is; src/import/spliit.ts checks it, and
 * says in German what is wrong, also when the file is missing altogether.
 */
const exportFile = z.unknown().optional();

const NO_FILE = { error: 'Die Anfrage enthält keine Exportdatei.' };

export const spliitPreviewShape = z.object({ export: exportFile }, NO_FILE);

export const spliitImportShape = z.object(
    {
        export: exportFile,
        /** Id of the participant in Spliit that this device is. */
        me: z
            .string({ error: 'Wähle aus, wer du in der Gruppe bist.' })
            .min(1, 'Wähle aus, wer du in der Gruppe bist.'),
    },
    NO_FILE,
);

/** The plan for an export; a file that cannot be taken over is the user's error (400). */
function planFor(data: unknown): SpliitImportPlan {
    try {
        return planSpliitImport(data);
    } catch (error) {
        if (error instanceof SpliitImportError) throw invalid(error.message);
        throw error;
    }
}

/** The colours new members get one after the other, as when a group is created. */
function memberColors(count: number): string[] {
    const colors: string[] = [];
    for (let index = 0; index < count; index++) colors.push(nextMemberColor(colors));
    return colors;
}

/** What importing this export would create. Stores nothing. */
export function previewSpliitImport(data: unknown): SpliitPreviewDto {
    const plan = planFor(data);
    const balances = planBalances(plan);
    const colors = memberColors(plan.members.length);
    const days = [...plan.receipts, ...plan.payments].map((entry) => entry.date).sort();
    return {
        groupName: plan.groupName,
        members: plan.members.map((member, index) => ({
            id: member.sourceId,
            name: member.name,
            color: colors[index] as string,
            balanceCents: balances[index] as number,
        })),
        receiptCount: plan.receipts.length,
        paymentCount: plan.payments.length,
        firstDate: days[0] ?? null,
        lastDate: days.at(-1) ?? null,
        notes: plan.notes,
    };
}

/**
 * Creates a new group from an export of Spliit: its members, a manual receipt
 * per expense and a payment per reimbursement, all or nothing.
 *
 * @param me Id of the participant in Spliit that the importing device is; it
 *   becomes the device's member, as the own name does when a group is created.
 */
export function importSpliitGroup(db: Db, data: unknown, me: string): CreatedGroupDto {
    const plan = planFor(data);
    const own = plan.members.findIndex((member) => member.sourceId === me);
    if (own === -1) throw invalid('Wähle aus, wer du in der Gruppe bist.');
    const colors = memberColors(plan.members.length);
    const now = nowIso();

    return db.transaction((tx) => {
        const token = newToken();
        const group = tx
            .insert(groups)
            .values({ name: plan.groupName, token, createdAt: now })
            .returning({ id: groups.id })
            .get();
        const memberIds = plan.members.map(
            (member, index) =>
                tx
                    .insert(members)
                    .values({
                        groupId: group.id,
                        name: member.name,
                        color: colors[index] as string,
                        active: true,
                        createdAt: now,
                    })
                    .returning({ id: members.id })
                    .get().id,
        );
        const memberId = (index: number) => memberIds[index] as number;

        // In the order of the plan: the running number of a receipt within its
        // group decides who gets an odd cent (see receiptRotations).
        for (const receipt of plan.receipts) {
            const createdBy = receipt.createdBy === null ? null : memberId(receipt.createdBy);
            const row = tx
                .insert(receipts)
                .values({
                    groupId: group.id,
                    paidBy: memberId(receipt.paidBy),
                    date: receipt.date,
                    merchant: receipt.merchant,
                    detectedTotalCents: null,
                    imagePath: null,
                    source: 'manual',
                    createdBy,
                    createdAt: receipt.createdAt,
                })
                .returning({ id: receipts.id })
                .get();
            receipt.items.forEach((item, position) => {
                const itemRow = tx
                    .insert(items)
                    .values({
                        receiptId: row.id,
                        label: item.label,
                        amountCents: item.amountCents,
                        kind: item.kind,
                        position,
                    })
                    .returning({ id: items.id })
                    .get();
                for (const member of item.members) {
                    tx.insert(shares)
                        .values({ itemId: itemRow.id, memberId: memberId(member) })
                        .run();
                }
            });
            // The history of the receipt starts where it was really entered.
            logChange(tx, {
                groupId: group.id,
                memberId: createdBy,
                entity: 'receipt',
                entityId: row.id,
                action: 'imported',
                summary: 'hat den Beleg in Spliit angelegt',
                at: receipt.createdAt,
            });
        }

        for (const payment of plan.payments) {
            tx.insert(payments)
                .values({
                    groupId: group.id,
                    fromMember: memberId(payment.from),
                    toMember: memberId(payment.to),
                    amountCents: payment.amountCents,
                    date: payment.date,
                    createdBy: null,
                    createdAt: payment.createdAt,
                })
                .run();
        }

        const counted = [
            plan.receipts.length === 1 ? '1 Beleg' : `${plan.receipts.length} Belege`,
            plan.payments.length === 1 ? '1 Zahlung' : `${plan.payments.length} Zahlungen`,
        ].join(', ');
        // Last, so that it stands on top of the change log.
        logChange(tx, {
            groupId: group.id,
            memberId: memberId(own),
            entity: 'group',
            entityId: group.id,
            action: 'imported',
            summary: `hat die Gruppe aus Spliit importiert: ${counted}`,
        });
        return { token, memberId: memberId(own) };
    });
}
