// Screen 4: the state of the group (wireframe group-overview.html).

import { SettingsIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { GroupAvatar } from '../../components/GroupAvatar';
import { IconButton } from '../../components/IconButton';
import { OpenBadge } from '../../components/OpenBadge';
import { QueuedRow } from '../../components/QueuedRow';
import { QueuedScanRow } from '../../components/QueuedScanRow';
import { ReceiptThumb } from '../../components/ReceiptThumb';
import { Screen } from '../../components/Screen';
import { SectionTitle } from '../../components/SectionTitle';
import { useToast } from '../../components/useToast';
import { api, errorMessage } from '../api';
import type { ReceiptSummaryDto } from '../api-types';
import { removeScan, replaceScan, type StoredScan, useAwayData } from '../away-store';
import { useSendingId } from '../away-sync';
import { clearManualEntry, draftFromScan, loadDraft, storeDraft } from '../draft';
import {
    balanceText,
    formatEuro,
    formatShortDate,
    needsSplitting,
    openPositionsText,
} from '../format';
import { useGroup } from '../group';
import { receiptMeta } from '../members';
import { invitationLink, shareInvitation } from '../share';

/** How many receipts the overview shows; the rest is one tap away. */
const LATEST = 3;
/** How many receipts with open items it lists; the others are marked under "All receipts". */
const OPEN = 5;

export function Overview() {
    const navigate = useNavigate();
    const group = useGroup();
    const [toast, showToast] = useToast();
    const [showLink, setShowLink] = useState(false);
    const [receipts, setReceipts] = useState<ReceiptSummaryDto[] | null>(null);
    const [error, setError] = useState('');

    // Loaded again whenever the group is, for example when the server is back.
    // The list on the screen stays until the new one is there.
    // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` is the signal to load again
    useEffect(() => {
        let canceled = false;
        api.listReceipts(group.token)
            .then((list) => {
                if (canceled) return;
                setReceipts(list.receipts.filter((receipt) => !receipt.deletedAt));
                setError('');
            })
            .catch((failure) => {
                if (!canceled) setError(errorMessage(failure));
            });
        return () => {
            canceled = true;
        };
    }, [group.token, group.revision]);

    // What was queued on the way for this group: photos the server has recognized
    // wait here until they are split and saved; the rest is still to be sent.
    const away = useAwayData();
    const sendingId = useSendingId();
    const scans = away?.scans.filter((stored) => stored.token === group.token) ?? [];
    const queued = away?.queue.filter((item) => item.token === group.token) ?? [];
    /** Id of the recognized photo that is being opened. */
    const [opening, setOpening] = useState<string | null>(null);
    const [discarding, setDiscarding] = useState<StoredScan | null>(null);
    const [queuedError, setQueuedError] = useState('');

    /** Opens a recognized photo on the split screen, like a scan that just came back. */
    const split = async (stored: StoredScan) => {
        setOpening(stored.id);
        setQueuedError('');
        try {
            let scan = stored.scan;
            // The server drops the picture of a draft after a day. The photo is still
            // on the device: recognize it again, under a new key, since the old one
            // would only answer the draft whose picture is gone.
            if (!(await api.hasDraftImage(group.token, scan.imageId))) {
                scan = await api.scanQueued(group.token, stored.photo, {
                    key: `${stored.id}-${Date.now()}`,
                    memberId: group.me.id,
                });
                await replaceScan(stored.id, scan);
            }
            // Work on this receipt that was left behind goes on where it stopped.
            const started = loadDraft(group.token);
            storeDraft(
                group.token,
                started?.queuedScanId === stored.id
                    ? { ...started, imageId: scan.imageId }
                    : { ...draftFromScan(scan, group.me.id), queuedScanId: stored.id },
            );
            navigate(`/g/${group.token}/receipt/new`);
        } catch (failure) {
            setQueuedError(errorMessage(failure));
            setOpening(null);
        }
    };

    /** Receipts that still wait for someone to split them, newest first. */
    const open = receipts?.filter(needsSplitting) ?? [];

    const share = async () => {
        const result = await shareInvitation(group.token, group.name);
        if (result === 'copied') showToast('Link copied');
        if (result === 'unavailable') setShowLink(true);
    };

    // People who are even and no longer in the group need no line.
    const rows = group.members.filter(
        (member) => member.active || (group.balances.get(member.id) ?? 0) !== 0,
    );

    return (
        <Screen
            title={
                // The picture only where there is one: the title bar is narrow.
                group.imageUrl ? (
                    <span className="flex items-center gap-2">
                        <GroupAvatar name={group.name} src={group.imageUrl} size={32} />
                        <span className="min-w-0 truncate">{group.name}</span>
                    </span>
                ) : (
                    group.name
                )
            }
            // One level up from a group are the groups of this device.
            back="/"
            backLabel="To the start page"
            footer={
                <div className="flex gap-2.5">
                    <Button
                        tall
                        className="flex-[2]"
                        onClick={() => navigate(`/g/${group.token}/scan`)}
                    >
                        Scan receipt
                    </Button>
                    <Button
                        variant="secondary"
                        tall
                        className="flex-1 text-base"
                        onClick={() => {
                            // A manual entry starts empty, whatever was left behind earlier.
                            clearManualEntry(group.token);
                            navigate(`/g/${group.token}/manual`);
                        }}
                    >
                        Manual
                    </Button>
                </div>
            }
            actions={
                <>
                    <Button variant="text" className="px-3" onClick={() => void share()}>
                        Share link
                    </Button>
                    <IconButton
                        label="Group settings"
                        onClick={() => navigate(`/g/${group.token}/settings`)}
                    >
                        <SettingsIcon size={22} />
                    </IconButton>
                </>
            }
        >
            <div className="flex flex-col gap-5 p-4">
                <section className="flex flex-col gap-2" aria-label="Balances">
                    <div className="flex min-h-11 items-center">
                        <div className="flex-1">
                            <SectionTitle>Balances</SectionTitle>
                        </div>
                        <Button variant="text" onClick={() => navigate(`/g/${group.token}/settle`)}>
                            Settle up
                        </Button>
                    </div>
                    <Card>
                        {rows.map((member) => {
                            const cents = group.balances.get(member.id) ?? 0;
                            const isMe = member.id === group.me.id;
                            return (
                                <div key={member.id} className="flex gap-3 px-3.5 py-3">
                                    <span
                                        className={`min-w-0 flex-1 truncate ${isMe ? 'font-semibold' : ''}`}
                                    >
                                        {group.label(member.id)}
                                        {!member.active && (
                                            <span className="text-muted"> (removed)</span>
                                        )}
                                    </span>
                                    <span className={cents > 0 ? 'font-semibold' : 'text-muted'}>
                                        {balanceText(cents, isMe)}
                                    </span>
                                </div>
                            );
                        })}
                    </Card>
                </section>

                {scans.length + queued.length > 0 && (
                    <section className="flex flex-col gap-2" aria-label="Queued receipts">
                        <SectionTitle>Queued receipts</SectionTitle>
                        <ErrorNote>{queuedError}</ErrorNote>
                        <Card>
                            {scans.map((stored) => (
                                <QueuedScanRow
                                    key={stored.id}
                                    stored={stored}
                                    imageUrl={api.draftImageUrl(group.token, stored.scan.imageId)}
                                    busy={opening === stored.id}
                                    onSplit={() => void split(stored)}
                                    onDiscard={() => setDiscarding(stored)}
                                />
                            ))}
                            {queued.map((item) => (
                                <QueuedRow
                                    key={item.id}
                                    item={item}
                                    sending={item.id === sendingId}
                                />
                            ))}
                        </Card>
                    </section>
                )}

                {open.length > 0 && (
                    <section className="flex flex-col gap-2" aria-label="Still to split">
                        <SectionTitle>Still to split</SectionTitle>
                        <Card>
                            {open.slice(0, OPEN).map((receipt) => (
                                <button
                                    key={receipt.id}
                                    type="button"
                                    // Straight to where the items are assigned.
                                    onClick={() =>
                                        navigate(`/g/${group.token}/receipt/${receipt.id}/edit`)
                                    }
                                    className="flex min-h-16 cursor-pointer items-center gap-3 border-0 bg-transparent px-3.5 py-2 text-left text-[15px] text-ink"
                                >
                                    <ReceiptThumb
                                        src={
                                            receipt.hasImage
                                                ? api.receiptThumbUrl(group.token, receipt.id)
                                                : null
                                        }
                                    />
                                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                        <span className="truncate font-medium">
                                            {receipt.merchant}
                                        </span>
                                        <span className="text-[13px] text-muted">
                                            {formatShortDate(receipt.date)} ·{' '}
                                            {openPositionsText(
                                                receipt.itemCount,
                                                receipt.openCount,
                                            )}
                                        </span>
                                    </span>
                                    <span className="font-semibold">
                                        {formatEuro(receipt.totalCents)}
                                    </span>
                                </button>
                            ))}
                        </Card>
                        {open.length > OPEN && (
                            <p className="m-0 text-[13px] text-muted">
                                And {open.length - OPEN} more, marked under “All receipts”.
                            </p>
                        )}
                    </section>
                )}

                <section className="flex flex-col gap-2" aria-label="Latest receipts">
                    <SectionTitle>Latest receipts</SectionTitle>
                    <ErrorNote>{error}</ErrorNote>
                    {receipts && receipts.length === 0 && (
                        <p className="m-0 rounded-lg border border-line px-3.5 py-4 text-sm text-muted">
                            No receipts yet. Scan a receipt or enter an amount by hand.
                        </p>
                    )}
                    {receipts && receipts.length > 0 && (
                        <Card>
                            {receipts.slice(0, LATEST).map((receipt) => (
                                <button
                                    key={receipt.id}
                                    type="button"
                                    onClick={() =>
                                        navigate(`/g/${group.token}/receipt/${receipt.id}`)
                                    }
                                    className="flex min-h-16 cursor-pointer items-center gap-3 border-0 bg-transparent px-3.5 py-2 text-left text-[15px] text-ink"
                                >
                                    <ReceiptThumb
                                        src={
                                            receipt.hasImage
                                                ? api.receiptThumbUrl(group.token, receipt.id)
                                                : null
                                        }
                                    />
                                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                        <span className="truncate font-medium">
                                            {receipt.merchant}
                                        </span>
                                        <span className="text-[13px] text-muted">
                                            {receiptMeta(group, receipt)}
                                        </span>
                                    </span>
                                    <OpenBadge
                                        itemCount={receipt.itemCount}
                                        openCount={receipt.openCount}
                                    />
                                    <span className="font-semibold">
                                        {formatEuro(receipt.totalCents)}
                                    </span>
                                </button>
                            ))}
                        </Card>
                    )}
                    <Button variant="text" onClick={() => navigate(`/g/${group.token}/history`)}>
                        All receipts and change history
                    </Button>
                </section>
            </div>
            {toast}
            {discarding && (
                <Dialog title="Discard receipt?" onClose={() => setDiscarding(null)}>
                    <p className="m-0 text-sm text-muted">
                        The recognized receipt will be deleted from this device. No receipt will be
                        saved from it.
                    </p>
                    <Button
                        onClick={() => {
                            void removeScan(discarding.id);
                            setDiscarding(null);
                        }}
                    >
                        Discard
                    </Button>
                    <Button variant="secondary" onClick={() => setDiscarding(null)}>
                        Cancel
                    </Button>
                </Dialog>
            )}
            {showLink && (
                <Dialog title="Share link" onClose={() => setShowLink(false)}>
                    <p className="m-0 text-sm text-muted">
                        Whoever has this link can do everything in the group. Only pass it on to
                        members.
                    </p>
                    <p className="m-0 select-all break-all rounded-lg border border-line bg-panel p-3 text-sm">
                        {invitationLink(group.token)}
                    </p>
                </Dialog>
            )}
        </Screen>
    );
}
