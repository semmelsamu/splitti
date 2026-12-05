// The colors a member can have. One fixed palette for server and UI: the
// server accepts only these values, the group settings offer them to choose.

/** In the order of the picker, by hue. The names are for screen readers and the history. */
export const MEMBER_COLORS = [
    { value: '#b91c1c', name: 'Red' },
    { value: '#b45309', name: 'Orange' },
    { value: '#ca8a04', name: 'Yellow' },
    { value: '#4d7c0f', name: 'Olive' },
    { value: '#047857', name: 'Green' },
    { value: '#0e7490', name: 'Teal' },
    { value: '#1d4ed8', name: 'Blue' },
    { value: '#6d28d9', name: 'Violet' },
    { value: '#a21caf', name: 'Magenta' },
    { value: '#ec4899', name: 'Pink' },
    { value: '#78350f', name: 'Brown' },
    { value: '#475569', name: 'Gray' },
] as const;

export type MemberColor = (typeof MEMBER_COLORS)[number]['value'];

export const MEMBER_COLOR_VALUES = MEMBER_COLORS.map((color) => color.value) as [
    MemberColor,
    ...MemberColor[],
];

/** Order in which new members get a color: neighbors in the list differ clearly. */
export const ASSIGNMENT_ORDER: readonly MemberColor[] = [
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
    '#ca8a04',
    '#78350f',
];

/**
 * The color for a new member: the first one nobody in the group has yet.
 * In a group with more members than colors they repeat in turn.
 */
export function nextMemberColor(taken: readonly string[]): MemberColor {
    const free = ASSIGNMENT_ORDER.find((color) => !taken.includes(color));
    return free ?? (ASSIGNMENT_ORDER[taken.length % ASSIGNMENT_ORDER.length] as MemberColor);
}

/** "Red" for "#b91c1c". */
export function memberColorName(value: string): string {
    return MEMBER_COLORS.find((color) => color.value === value)?.name ?? 'Color';
}
