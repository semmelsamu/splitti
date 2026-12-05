import { describe, expect, it } from 'vite-plus/test';

import {
    ASSIGNMENT_ORDER,
    MEMBER_COLOR_VALUES,
    MEMBER_COLORS,
    memberColorName,
    nextMemberColor,
} from '../../src/app/member-colors';

describe('member colors', () => {
    it('is a palette of distinct colors with distinct names', () => {
        expect(MEMBER_COLORS.length).toBeGreaterThanOrEqual(10);
        for (const color of MEMBER_COLORS) expect(color.value).toMatch(/^#[0-9a-f]{6}$/);
        expect(new Set(MEMBER_COLOR_VALUES).size).toBe(MEMBER_COLORS.length);
        expect(new Set(MEMBER_COLORS.map((color) => color.name)).size).toBe(MEMBER_COLORS.length);
    });

    it('keeps the colors valid that were handed out before there was a choice', () => {
        // The fourth one was a dark pink; migration 0001 turns stored values into the pink.
        const before = [
            '#1d4ed8',
            '#b45309',
            '#047857',
            '#ec4899',
            '#6d28d9',
            '#0e7490',
            '#b91c1c',
            '#4d7c0f',
            '#a21caf',
            '#475569',
        ];
        for (const color of before) expect(MEMBER_COLOR_VALUES).toContain(color);
        // New groups still start with the same colors in the same order.
        expect(ASSIGNMENT_ORDER.slice(0, before.length)).toEqual(before);
    });

    it('has a pink that is lighter than the magenta next to it', () => {
        expect(memberColorName('#ec4899')).toBe('Pink');
        expect(MEMBER_COLOR_VALUES).not.toContain('#be185d');
    });

    it('hands out every color of the palette exactly once before repeating', () => {
        expect([...ASSIGNMENT_ORDER].sort()).toEqual([...MEMBER_COLOR_VALUES].sort());
    });

    it('gives a new member the first color nobody has yet', () => {
        expect(nextMemberColor([])).toBe('#1d4ed8');
        expect(nextMemberColor(['#1d4ed8'])).toBe('#b45309');
        // Someone chose the second color for themselves: skip it.
        expect(nextMemberColor(['#b45309'])).toBe('#1d4ed8');
        expect(nextMemberColor(['#1d4ed8', '#b45309', '#ec4899'])).toBe('#047857');
    });

    it('repeats the colors in turn once all are taken', () => {
        const all = [...ASSIGNMENT_ORDER];
        expect(nextMemberColor(all)).toBe(ASSIGNMENT_ORDER[0]);
        expect(nextMemberColor([...all, ASSIGNMENT_ORDER[0] as string])).toBe(ASSIGNMENT_ORDER[1]);
    });

    it('names a color for screen readers and the history', () => {
        expect(memberColorName('#b91c1c')).toBe('Red');
        expect(memberColorName('#1d4ed8')).toBe('Blue');
        expect(memberColorName('#123456')).toBe('Color');
    });
});
