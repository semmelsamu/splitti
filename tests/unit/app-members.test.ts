import { describe, expect, it } from 'vitest';
import { balanceText, ownBalanceText } from '../../src/app/format';
import type { GroupState, NameForm } from '../../src/app/group';
import { changeText, receiptMeta } from '../../src/app/members';

// Only what the texts need: this device is Samu (1), Karl is 2.
const OWN: Record<NameForm, string> = { nominative: 'Du', dative: 'dir', accusative: 'dich' };
const group = {
    me: { id: 1 },
    label: (id: number, form: NameForm = 'nominative') => (id === 1 ? OWN[form] : 'Karl'),
} as unknown as GroupState;

describe('lines of the change log', () => {
    it('keeps the third person for other members', () => {
        expect(changeText(group, { memberId: 2, summary: 'hat den Beleg angelegt' })).toBe(
            'Karl hat den Beleg angelegt',
        );
        expect(changeText(group, { memberId: 2, summary: 'ist der Gruppe beigetreten' })).toBe(
            'Karl ist der Gruppe beigetreten',
        );
    });

    it('addresses the own member in the second person', () => {
        expect(changeText(group, { memberId: 1, summary: 'hat die Gruppe erstellt' })).toBe(
            'Du hast die Gruppe erstellt',
        );
        expect(changeText(group, { memberId: 1, summary: 'ist der Gruppe beigetreten' })).toBe(
            'Du bist der Gruppe beigetreten',
        );
    });

    it('changes only the verb at the start of the sentence', () => {
        expect(
            changeText(group, {
                memberId: 1,
                summary: 'hat „Was hat Karl“ in „Wer ist da“ umbenannt',
            }),
        ).toBe('Du hast „Was hat Karl“ in „Wer ist da“ umbenannt');
    });

    it('says "Jemand" when nobody is known', () => {
        expect(changeText(group, { memberId: null, summary: 'hat den Beleg gelöscht' })).toBe(
            'Jemand hat den Beleg gelöscht',
        );
    });
});

describe('line below a receipt in a list', () => {
    const receipt = { date: '2026-11-10', source: 'scan' } as const;

    it('says "von dir" for the own member', () => {
        expect(receiptMeta(group, { ...receipt, paidBy: 1 } as never)).toBe(
            '10.11. · bezahlt von dir · Scan',
        );
        expect(receiptMeta(group, { ...receipt, paidBy: 2 } as never)).toBe(
            '10.11. · bezahlt von Karl · Scan',
        );
    });
});

describe('balance in the list of members', () => {
    it('is in the third person next to a name', () => {
        expect(balanceText(1240)).toMatch(/^bekommt 12,40\s€$/);
        expect(balanceText(-815)).toMatch(/^schuldet 8,15\s€$/);
        expect(balanceText(0)).toBe('ausgeglichen');
    });

    it('is in the second person next to "Du"', () => {
        expect(balanceText(1240, true)).toMatch(/^bekommst 12,40\s€$/);
        expect(balanceText(-815, true)).toMatch(/^schuldest 8,15\s€$/);
        expect(balanceText(0, true)).toBe('ausgeglichen');
        expect(ownBalanceText(-815)).toMatch(/^du schuldest 8,15\s€$/);
    });
});
