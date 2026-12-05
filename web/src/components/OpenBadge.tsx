/** Marks a receipt in a list that still has items nobody is selected for. */
export function OpenBadge({ itemCount, openCount }: { itemCount: number; openCount: number }) {
    if (itemCount > 0 && openCount === 0) return null;
    return (
        <span className="shrink-0 whitespace-nowrap rounded bg-warn-bg px-1.5 py-0.5 text-xs font-semibold text-warn">
            {itemCount === 0 ? 'empty' : `${openCount} open`}
        </span>
    );
}
