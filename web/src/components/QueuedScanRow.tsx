import { scanCountText, scanTotalCents } from '../app/away-queue';
import type { StoredScan } from '../app/away-store';
import { formatEuro } from '../app/format';
import { Button } from './Button';
import { ReceiptThumb } from './ReceiptThumb';

/**
 * A photo queued on the way that the server has recognised: it waits on the
 * device until someone splits and saves it.
 */
export function QueuedScanRow({
    stored,
    imageUrl,
    busy,
    onSplit,
    onDiscard,
}: {
    stored: StoredScan;
    /** Address of the picture on the server. */
    imageUrl: string;
    /** The draft is being opened. */
    busy: boolean;
    onSplit: () => void;
    onDiscard: () => void;
}) {
    const { scan } = stored;
    return (
        <div className="flex flex-col px-3.5 py-2" data-testid="queued-scan">
            <div className="flex min-h-12 items-center gap-3">
                <ReceiptThumb src={imageUrl} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-medium">{scan.merchant || 'Zettel'}</span>
                    <span className="text-[13px] text-muted">
                        {busy ? 'Wird geöffnet …' : scanCountText(scan)}
                    </span>
                </span>
                {scan.items.length > 0 && (
                    <span className="font-semibold">{formatEuro(scanTotalCents(scan))}</span>
                )}
            </div>
            <div className="flex flex-wrap justify-end gap-x-3">
                <Button variant="text" disabled={busy} onClick={onDiscard}>
                    Verwerfen
                </Button>
                <Button variant="text" disabled={busy} onClick={onSplit}>
                    Aufteilen
                </Button>
            </div>
        </div>
    );
}
