// Screen 7: costs without a receipt (wireframe manual-entry.html).
// It is one amount that some people share, or a receipt whose items the user
// types on the split screen. The two are views of one entry. Both views show the
// switch at the top, and the entered data stays when the user switches.

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { AmountEntryFields } from '../../components/AmountEntryFields';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { ManualViewSwitch } from '../../components/ManualViewSwitch';
import { Screen } from '../../components/Screen';
import { api, errorMessage } from '../api';
import {
    clearManualEntry,
    DEFAULT_MERCHANT,
    emptyDraft,
    isNewManualDraft,
    loadDraft,
    loadManualForm,
    type ManualForm,
    storeDraft,
    storeManualForm,
} from '../draft';
import { parseAmount, perPersonText, todayIso } from '../format';
import { useGroup } from '../group';

export function ManualEntry() {
    const navigate = useNavigate();
    const group = useGroup();
    // The data the user entered before the switch to the items and back, if any.
    const [stored] = useState(() => loadManualForm(group.token));
    const known = (id: number) => group.members.some((member) => member.id === id);
    const [form, setForm] = useState<ManualForm>(() => ({
        label: stored?.label ?? '',
        amount: stored?.amount ?? '',
        date: stored?.date ?? todayIso(),
        paidBy: stored && known(stored.paidBy) ? stored.paidBy : group.me.id,
        memberIds: stored?.memberIds.filter(known) ?? [],
    }));
    const { label, amount, date, paidBy, memberIds } = form;
    const [leaving, setLeaving] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        storeManualForm(group.token, form);
    }, [group.token, form]);

    const cents = parseAmount(amount);
    const amountOk = cents !== null && cents > 0;
    const canSave = label.trim() !== '' && amountOk && date !== '' && memberIds.length > 0;
    const perPerson = perPersonText(cents, memberIds.length);

    const save = async () => {
        if (!canSave || cents === null) return;
        setBusy(true);
        setError('');
        try {
            // A manual entry is a receipt with a single item.
            await api.createReceipt(group.token, {
                paidBy,
                date,
                merchant: label.trim(),
                source: 'manual',
                detectedTotalCents: null,
                items: [{ label: label.trim(), amountCents: cents, kind: 'item', memberIds }],
            });
            clearManualEntry(group.token);
            await group.reload();
            void navigate(`/g/${group.token}`, { replace: true });
        } catch (failure) {
            setError(errorMessage(failure));
            setBusy(false);
        }
    };

    /** The receipt with items of this entry, if the other view started one. */
    const positionsDraft = () => {
        const draft = loadDraft(group.token);
        return draft && isNewManualDraft(draft) ? draft : null;
    };

    /**
     * Switches to the receipt with items on the split screen. Items that the user
     * entered there before are still there. The receipt takes name, date and payer.
     */
    const withPositions = () => {
        const merchant = label.trim() || DEFAULT_MERCHANT;
        const day = date || todayIso();
        const draft = positionsDraft() ?? emptyDraft(paidBy, merchant, day);
        storeDraft(group.token, { ...draft, paidBy, merchant, date: day });
        void navigate(`/g/${group.token}/receipt/new`, { replace: true });
    };

    const leave = () => {
        clearManualEntry(group.token);
        void navigate(`/g/${group.token}`, { replace: true });
    };

    /** Without this question, the user would lose the items typed on the other view. */
    const goBack = () => {
        if ((positionsDraft()?.items.length ?? 0) > 0) setLeaving(true);
        else leave();
    };

    return (
        <Screen
            title="Manual entry"
            back={`/g/${group.token}`}
            onBack={goBack}
            footer={
                <>
                    <div className="text-[13px] text-muted" data-testid="per-person">
                        {perPerson}
                    </div>
                    <Button disabled={busy || !canSave} onClick={() => void save()}>
                        Save
                    </Button>
                </>
            }
        >
            <form
                className="flex flex-col gap-4 p-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                }}
            >
                <ManualViewSwitch view="amount" onSwitch={withPositions} />

                <AmountEntryFields form={form} onChange={setForm} />

                <p className="m-0 text-[13px] text-muted">
                    "Receipt with items" opens an empty receipt on the split screen, where you enter
                    the items yourself.
                </p>
                <ErrorNote>{error}</ErrorNote>
                {/* Lets the Enter key submit the form. */}
                <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
            </form>

            {leaving && (
                <Dialog title="Discard receipt?" onClose={() => setLeaving(false)}>
                    <p className="m-0 text-sm text-muted">
                        Under "Receipt with items" there are items that are not saved yet. You lose
                        them.
                    </p>
                    <Button onClick={leave}>Discard</Button>
                    <Button variant="secondary" onClick={() => setLeaving(false)}>
                        Keep editing
                    </Button>
                </Dialog>
            )}
        </Screen>
    );
}
