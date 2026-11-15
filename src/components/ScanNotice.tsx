import { XIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { onScanSaved, type SavedScan } from '../app/outbox';
import { navigate } from '../app/router';
import { savedScanText, splitAddress } from '../shared/outbox-core.js';

/** How long the notice stays. Long enough to read and tap, short enough not to be in the way. */
const STAY_MS = 12_000;

/**
 * Tells, on whatever screen, that a waiting photo was uploaded and recognised,
 * and leads to splitting it. Several photos in a row are counted.
 */
export function ScanNotice() {
    const [saved, setSaved] = useState<SavedScan[]>([]);

    useEffect(() => onScanSaved((scan) => setSaved((list) => [...list, scan])), []);

    useEffect(() => {
        if (saved.length === 0) return;
        const timer = window.setTimeout(() => setSaved([]), STAY_MS);
        return () => window.clearTimeout(timer);
    }, [saved]);

    const latest = saved.at(-1);
    if (!latest) return null;
    const one = saved.length === 1;

    const open = () => {
        setSaved([]);
        // One receipt: straight to splitting it. Several: to the list of the open ones.
        navigate(
            one
                ? splitAddress(latest.token, latest.receipt.receiptId)
                : `/g/${encodeURIComponent(latest.token)}`,
        );
    };

    return (
        <div className="pointer-events-none fixed inset-x-0 bottom-28 z-40 flex justify-center px-4">
            <div
                role="status"
                data-testid="scan-notice"
                className="pointer-events-auto flex w-full max-w-[448px] items-center gap-1 rounded-xl bg-ink py-1 pr-1 pl-4 text-sm text-white shadow-lg"
            >
                <span className="min-w-0 flex-1 py-1.5">
                    {one
                        ? `Zettel erkannt: ${savedScanText(latest.receipt)}`
                        : `${saved.length} Zettel erkannt`}
                </span>
                <button
                    type="button"
                    onClick={open}
                    className="min-h-11 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent px-3 text-sm font-semibold text-white underline"
                >
                    {one ? 'Aufteilen' : 'Ansehen'}
                </button>
                <button
                    type="button"
                    aria-label="Hinweis schließen"
                    onClick={() => setSaved([])}
                    className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-white"
                >
                    <XIcon size={18} />
                </button>
            </div>
        </div>
    );
}
