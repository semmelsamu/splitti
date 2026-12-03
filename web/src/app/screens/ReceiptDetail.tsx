// Screen 8: look at a receipt (wireframe beleg-detail.html): the photo, the
// positions with who shares them, what each person bears, and who changed what.

import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { Loading } from '../../components/Loading';
import { MemberDot } from '../../components/MemberDot';
import { ReceiptImageButton } from '../../components/ReceiptImageButton';
import { Screen } from '../../components/Screen';
import { SectionTitle } from '../../components/SectionTitle';
import { api, errorMessage } from '../api';
import type { ReceiptDetailDto } from '../api-types';
import { formatDate, formatDateTime, formatEuro } from '../format';
import { useGroup } from '../group';
import { changeText, selectableMembers, sharersText } from '../members';

export function ReceiptDetail({ receiptId }: { receiptId: number }) {
    const navigate = useNavigate();
    const group = useGroup();
    const [receipt, setReceipt] = useState<ReceiptDetailDto | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirming, setConfirming] = useState(false);

    const load = useCallback(async () => {
        try {
            setReceipt(await api.getReceipt(group.token, receiptId));
            setError('');
        } catch (failure) {
            setError(errorMessage(failure));
        }
    }, [group.token, receiptId]);

    // Loaded again whenever the group is, for example when the server is back.
    // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` is the signal to load again
    useEffect(() => {
        void load();
    }, [load, group.revision]);

    const overview = `/g/${group.token}`;

    if (!receipt) {
        return (
            <Screen title="Beleg" back={overview}>
                {error ? (
                    <div className="p-4">
                        <ErrorNote>{error}</ErrorNote>
                    </div>
                ) : (
                    <Loading />
                )}
            </Screen>
        );
    }

    const deleted = receipt.deletedAt !== null;

    const remove = async () => {
        setBusy(true);
        setError('');
        try {
            await api.deleteReceipt(group.token, receipt.id);
            await group.reload();
            navigate(overview, { replace: true });
        } catch (failure) {
            setError(errorMessage(failure));
            setBusy(false);
            setConfirming(false);
        }
    };

    const restore = async () => {
        setBusy(true);
        setError('');
        try {
            setReceipt(await api.restoreReceipt(group.token, receipt.id));
            await group.reload();
        } catch (failure) {
            setError(errorMessage(failure));
        } finally {
            setBusy(false);
        }
    };

    /** Positions nobody is selected for: part of the total, but of nobody's share. */
    const unassignedCents = receipt.items.reduce(
        (sum, item) => (item.memberIds.length === 0 ? sum + item.amountCents : sum),
        0,
    );
    const hasUnassigned = receipt.items.some((item) => item.memberIds.length === 0);

    const shareOrder = selectableMembers(
        group,
        receipt.shares.map((share) => share.memberId),
    ).filter((member) => receipt.shares.some((share) => share.memberId === member.id));

    return (
        <Screen
            title={receipt.merchant}
            back={overview}
            actions={
                !deleted && (
                    <Button
                        variant="text"
                        className="px-3"
                        onClick={() => navigate(`/g/${group.token}/beleg/${receipt.id}/bearbeiten`)}
                    >
                        Bearbeiten
                    </Button>
                )
            }
            banner={
                <div className="flex shrink-0 items-center gap-3 border-b border-line bg-panel px-4 py-3">
                    {receipt.hasImage && (
                        <ReceiptImageButton src={api.receiptImageUrl(group.token, receipt.id)} />
                    )}
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="text-xl font-semibold" data-testid="receipt-total">
                            {formatEuro(receipt.totalCents)}
                        </div>
                        <div className="text-[13px] text-muted">
                            {formatDate(receipt.date)} · bezahlt von{' '}
                            {group.label(receipt.paidBy, 'dative')} ·{' '}
                            {receipt.source === 'scan' ? 'Scan' : 'manuell'}
                        </div>
                    </div>
                </div>
            }
            footer={
                deleted ? (
                    <Button disabled={busy} onClick={() => void restore()}>
                        Beleg wiederherstellen
                    </Button>
                ) : (
                    <Button variant="secondary" disabled={busy} onClick={() => setConfirming(true)}>
                        Beleg löschen
                    </Button>
                )
            }
        >
            <div className="flex flex-col gap-4 px-4 py-3">
                {deleted && (
                    <p
                        className="m-0 rounded-lg bg-warn-bg px-3 py-2 text-sm font-semibold text-warn"
                        role="status"
                    >
                        Dieser Beleg ist gelöscht und zählt nicht mehr. Du kannst ihn
                        wiederherstellen.
                    </p>
                )}
                <ErrorNote>{error}</ErrorNote>
                {receipt.items.length === 0 && (
                    <p className="m-0 text-sm text-muted">
                        Auf dem Foto wurde nichts erkannt. Über „Bearbeiten“ trägst du die
                        Positionen von Hand ein.
                    </p>
                )}

                <ul
                    className="m-0 flex list-none flex-col divide-y divide-line-soft p-0"
                    aria-label="Positionen"
                >
                    {receipt.items.map((item) => (
                        <li key={item.id} className="flex gap-2 py-[7px]">
                            <span className="flex min-w-0 flex-1 flex-col gap-px">
                                <span className="font-medium">{item.label}</span>
                                <span
                                    className={`text-[13px] ${
                                        item.memberIds.length === 0
                                            ? 'font-semibold text-warn'
                                            : 'text-muted'
                                    }`}
                                >
                                    {sharersText(group, item.memberIds)}
                                </span>
                            </span>
                            <span className="font-semibold">{formatEuro(item.amountCents)}</span>
                        </li>
                    ))}
                </ul>

                <section className="flex flex-col gap-1.5" aria-label="Anteile">
                    <SectionTitle>Anteile</SectionTitle>
                    {shareOrder.length > 0 && (
                        <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg border border-line px-3.5 py-2.5 text-sm">
                            {shareOrder.map((member) => {
                                const cents =
                                    receipt.shares.find((share) => share.memberId === member.id)
                                        ?.cents ?? 0;
                                return (
                                    <div key={member.id} className="flex gap-2">
                                        <dt className="flex min-w-0 flex-1 items-center gap-2">
                                            <MemberDot color={member.color} />
                                            <span className="truncate">
                                                {group.label(member.id)}
                                            </span>
                                        </dt>
                                        <dd className="m-0 font-semibold">{formatEuro(cents)}</dd>
                                    </div>
                                );
                            })}
                        </dl>
                    )}
                    {hasUnassigned && (
                        <p className="m-0 text-[13px] text-muted" data-testid="unassigned">
                            Niemandem zugeordnet: {formatEuro(unassignedCents)}. Dieser Teil zählt
                            nicht für die Salden.
                        </p>
                    )}
                </section>

                <section className="flex flex-col gap-1.5" aria-label="Verlauf">
                    <SectionTitle>Verlauf</SectionTitle>
                    <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
                        {receipt.history.map((change) => (
                            <li key={change.id} className="text-[13px] text-ink">
                                {formatDateTime(change.at)} · {changeText(group, change)}
                            </li>
                        ))}
                    </ol>
                </section>
            </div>

            {confirming && (
                <Dialog title="Beleg löschen?" onClose={() => setConfirming(false)}>
                    <p className="m-0 text-sm text-muted">
                        Der Beleg zählt dann nicht mehr für die Salden. Unter „Alle Belege und
                        Änderungsverlauf“ lässt er sich wiederherstellen.
                    </p>
                    <Button disabled={busy} onClick={() => void remove()}>
                        Löschen
                    </Button>
                    <Button variant="secondary" onClick={() => setConfirming(false)}>
                        Abbrechen
                    </Button>
                </Dialog>
            )}
        </Screen>
    );
}
