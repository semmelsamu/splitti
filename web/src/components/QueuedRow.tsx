import { NotebookPenIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { type Queued, queuedStatusText } from '../app/away-queue';
import { removeQueued } from '../app/away-store';
import { retryQueued } from '../app/away-sync';
import { formatEuro, formatShortDateTime } from '../app/format';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { ReceiptThumb } from './ReceiptThumb';

/** An address for the photo of a queued item, for as long as the row is shown. */
function usePhotoUrl(photo: Blob | null): string | null {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        if (!photo) return;
        const address = URL.createObjectURL(photo);
        setUrl(address);
        return () => {
            URL.revokeObjectURL(address);
            setUrl(null);
        };
    }, [photo]);
    return url;
}

/**
 * A photo or an entry that was queued on the way. The row shows what it is,
 * whether it waits for the home network or why the server refused it, and what
 * you can do.
 */
export function QueuedRow({ item, sending }: { item: Queued; sending: boolean }) {
    const navigate = useNavigate();
    const [discarding, setDiscarding] = useState(false);
    const photoUrl = usePhotoUrl(item.kind === 'photo' ? item.photo : null);
    const failed = item.status === 'failed';
    const when = formatShortDateTime(item.createdAt);
    const name = item.kind === 'photo' ? `Photo from ${when}` : item.entry.label;

    return (
        <div className="flex flex-col px-3.5 py-2" data-testid="queued" data-kind={item.kind}>
            <div className="flex min-h-12 items-center gap-3">
                {item.kind === 'photo' ? (
                    <ReceiptThumb src={photoUrl} />
                ) : (
                    <span
                        aria-hidden="true"
                        className="flex h-[42px] w-8 shrink-0 items-center justify-center rounded-[3px] bg-panel text-muted"
                    >
                        <NotebookPenIcon size={16} />
                    </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-medium">{name}</span>
                    <span
                        className={`text-[13px] ${failed ? 'font-semibold text-warn' : 'text-muted'}`}
                        data-testid="queued-status"
                    >
                        {item.kind === 'entry' && !failed && `Entry from ${when} · `}
                        {queuedStatusText(item, sending)}
                    </span>
                </span>
                {item.kind === 'entry' && (
                    <span className="font-semibold">{formatEuro(item.entry.amountCents)}</span>
                )}
            </div>
            {!sending && (
                <div className="flex flex-wrap justify-end gap-x-3">
                    {failed && (
                        <Button variant="text" onClick={() => void retryQueued(item.id)}>
                            Send again
                        </Button>
                    )}
                    {item.kind === 'entry' && (
                        <Button variant="text" onClick={() => navigate(`/away/entry/${item.id}`)}>
                            Edit
                        </Button>
                    )}
                    <Button variant="text" onClick={() => setDiscarding(true)}>
                        Discard
                    </Button>
                </div>
            )}
            {discarding && (
                <Dialog title="Discard queued entry?" onClose={() => setDiscarding(false)}>
                    <p className="m-0 text-sm text-muted">
                        {item.kind === 'photo'
                            ? 'This device deletes the photo and does not send it.'
                            : `This device deletes the entry “${item.entry.label}” and does not send it.`}
                    </p>
                    <Button onClick={() => void removeQueued(item.id)}>Discard</Button>
                    <Button variant="secondary" onClick={() => setDiscarding(false)}>
                        Cancel
                    </Button>
                </Dialog>
            )}
        </div>
    );
}
