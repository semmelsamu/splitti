// Screen 7: costs without a receipt (wireframe manueller-eintrag.html).
// Either one amount shared by some people, or a receipt whose positions are
// typed in on the split screen. The two are views of one entry: the switch at
// the top is on both, and what is filled in survives switching.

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
    // What was filled in before switching to the positions and back, if anything.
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
            // A manual entry is a receipt with a single position.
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
            navigate(`/g/${group.token}`, { replace: true });
        } catch (failure) {
            setError(errorMessage(failure));
            setBusy(false);
        }
    };

    /** The receipt with positions of this entry, if the other view has started one. */
    const positionsDraft = () => {
        const draft = loadDraft(group.token);
        return draft && isNewManualDraft(draft) ? draft : null;
    };

    /**
     * Switches to the receipt with positions on the split screen. Positions
     * entered there before are still there; name, date and payer go along.
     */
    const withPositions = () => {
        const merchant = label.trim() || DEFAULT_MERCHANT;
        const day = date || todayIso();
        const draft = positionsDraft() ?? emptyDraft(paidBy, merchant, day);
        storeDraft(group.token, { ...draft, paidBy, merchant, date: day });
        navigate(`/g/${group.token}/beleg/neu`, { replace: true });
    };

    const leave = () => {
        clearManualEntry(group.token);
        navigate(`/g/${group.token}`, { replace: true });
    };

    /** Positions typed in on the other view would be lost without a word. */
    const goBack = () => {
        if ((positionsDraft()?.items.length ?? 0) > 0) setLeaving(true);
        else leave();
    };

    return (
        <Screen
            title="Manueller Eintrag"
            back={`/g/${group.token}`}
            onBack={goBack}
            footer={
                <>
                    <div className="text-[13px] text-muted" data-testid="per-person">
                        {perPerson}
                    </div>
                    <Button disabled={busy || !canSave} onClick={() => void save()}>
                        Speichern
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
                    „Beleg mit Positionen“ öffnet einen leeren Beleg im Aufteilungs-Screen, in dem
                    du die Positionen selbst einträgst.
                </p>
                <ErrorNote>{error}</ErrorNote>
                {/* Lets the Enter key submit the form. */}
                <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
            </form>

            {leaving && (
                <Dialog title="Beleg verwerfen?" onClose={() => setLeaving(false)}>
                    <p className="m-0 text-sm text-muted">
                        Unter „Beleg mit Positionen“ sind Positionen eingetragen, die noch nicht
                        gespeichert sind. Sie gehen verloren.
                    </p>
                    <Button onClick={leave}>Verwerfen</Button>
                    <Button variant="secondary" onClick={() => setLeaving(false)}>
                        Weiter bearbeiten
                    </Button>
                </Dialog>
            )}
        </Screen>
    );
}
