// The state of a group as the client gets it: the short form for the group
// screens, and everything at once for devices that keep it for times without
// the server.

import { createHash } from 'node:crypto';
import type { GroupDto, GroupSnapshotDto } from '../shared/api-types';
import { groupBalances } from './balances';
import { listChanges } from './changes';
import type { Db } from './db';
import { groupView, listMembers, memberView } from './groups';
import type { Group } from './http';
import { listPayments, proposeSettlement } from './payments';
import { listReceiptDetails } from './receipts';

/** The group, its members and their balances. */
export function groupState(db: Db, group: Group): GroupDto {
    const balances = groupBalances(db, group.id);
    return {
        group: groupView(group),
        members: listMembers(db, group.id).map(memberView),
        balances: [...balances.entries()].map(([memberId, cents]) => ({ memberId, cents })),
    };
}

/**
 * Everything about the group in one answer. Each part equals what its own
 * endpoint answers, so a device can put the parts where those answers go.
 */
export function groupSnapshot(db: Db, group: Group): GroupSnapshotDto {
    return {
        group: groupState(db, group),
        receipts: listReceiptDetails(db, group),
        history: { changes: listChanges(db, group.id), payments: listPayments(db, group) },
        transfers: proposeSettlement(db, group),
    };
}

/** A fingerprint of an answer: equal text, equal tag. */
export function entityTag(body: string): string {
    return `"${createHash('sha1').update(body).digest('base64url')}"`;
}
