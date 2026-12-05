// Member lists of a group and the texts built from them.

import type { ChangeDto, MemberDto, ReceiptSummaryDto } from './api-types';
import { formatShortDate } from './format';
import type { GroupState } from './group';

/** Members to offer for an item: the active ones plus anyone already selected. */
export function selectableMembers(group: GroupState, selected: readonly number[]): MemberDto[] {
    const wanted = new Set(selected);
    const list = group.members.filter((member) => member.active || wanted.has(member.id));
    // The device's own member comes first, as in the wireframes.
    return [...list].sort(
        (a, b) => Number(b.id === group.me.id) - Number(a.id === group.me.id) || a.id - b.id,
    );
}

/** "10.11. · paid by you · scan" */
export function receiptMeta(group: GroupState, receipt: ReceiptSummaryDto): string {
    return `${formatShortDate(receipt.date)} · paid by ${group.label(receipt.paidBy, 'dative')} · ${
        receipt.source === 'scan' ? 'scan' : 'manual'
    }`;
}

/**
 * A line of the change log as a sentence: "Karl added the receipt", and for
 * the device's own member "You added the receipt". The log stores the sentence
 * without its subject and in the third person.
 */
export function changeText(
    group: GroupState,
    change: Pick<ChangeDto, 'memberId' | 'summary'>,
): string {
    if (change.memberId === null) return `Someone ${change.summary}`;
    if (change.memberId !== group.me.id) return `${group.label(change.memberId)} ${change.summary}`;
    return `You ${change.summary.replace(/^has /, 'have ').replace(/^is /, 'are ').replace(/^was /, 'were ')}`;
}

/**
 * Names of the members of an item: "You, Rosi", "everyone" if everyone takes
 * part, or "nobody" for an item that was saved without anyone.
 */
export function sharersText(group: GroupState, memberIds: readonly number[]): string {
    if (memberIds.length === 0) return 'nobody';
    const active = group.activeMembers.map((member) => member.id);
    const everyone =
        active.length > 1 &&
        memberIds.length === active.length &&
        active.every((id) => memberIds.includes(id));
    if (everyone) return 'everyone';
    const order = selectableMembers(group, memberIds).filter((member) =>
        memberIds.includes(member.id),
    );
    return order.map((member) => group.label(member.id)).join(', ');
}
