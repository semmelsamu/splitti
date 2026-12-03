// "Eintrag vormerken": the fields of "Manueller Eintrag · Ein Betrag", kept on
// the device until the app is open in the home network again. The members come
// from the last state of the group. The same screen changes a queued entry.

import { useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { AmountEntryFields } from '../../components/AmountEntryFields';
import { Button } from '../../components/Button';
import { ErrorNote } from '../../components/ErrorNote';
import { Hint } from '../../components/Hint';
import { Loading } from '../../components/Loading';
import { Screen } from '../../components/Screen';
import type { MemberDto } from '../api-types';
import type { QueuedEntry, QueuedEntryItem } from '../away-queue';
import {
    addQueued,
    newQueueId,
    ownMember,
    type StoredState,
    updateQueued,
    useAwayData,
} from '../away-store';
import { requestSync } from '../away-sync';
import { knownGroup } from '../device';
import type { ManualForm } from '../draft';
import { formatCents, parseAmount, perPersonText, todayIso } from '../format';
import { StoredGroup } from '../group';
import { showNotice } from '../notice';

export function AwayEntry() {
    const { id } = useParams();
    const [params] = useSearchParams();
    const away = useAwayData();

    if (!away) {
        return (
            <Screen title="Eintrag vormerken" back="/unterwegs" offlineBar={false}>
                <Loading />
            </Screen>
        );
    }

    const queued = id
        ? away.queue.find(
              (item): item is QueuedEntryItem => item.id === id && item.kind === 'entry',
          )
        : undefined;
    const token = queued?.token ?? params.get('g') ?? '';
    const group = knownGroup(token);
    const state = away.states.find((stored) => stored.token === token);
    const me = group && ownMember(group, state);
    // The entry is gone (sent meanwhile or discarded), or the device has no state to take members from.
    if ((id && !queued) || !state || !me) return <Navigate to="/unterwegs" replace />;

    return (
        <StoredGroup token={token} data={state.data} me={me}>
            {/* The key keeps the form as it is while the storage reports changes. */}
            <EntryForm key={id ?? 'new'} state={state} me={me} queued={queued} />
        </StoredGroup>
    );
}

function EntryForm({
    state,
    me,
    queued,
}: {
    state: StoredState;
    me: MemberDto;
    queued: QueuedEntryItem | undefined;
}) {
    const navigate = useNavigate();
    const known = (memberId: number) => state.data.members.some((member) => member.id === memberId);
    const [form, setForm] = useState<ManualForm>(() => ({
        label: queued?.entry.label ?? '',
        amount: queued ? formatCents(queued.entry.amountCents) : '',
        date: queued?.entry.date ?? todayIso(),
        // Someone the group does not know cannot have paid; the server said so.
        paidBy: queued && known(queued.entry.paidBy) ? queued.entry.paidBy : me.id,
        memberIds: queued?.entry.memberIds.filter(known) ?? [],
    }));
    // What the server said about the entry, until it is changed.
    const [refusal] = useState(queued?.status === 'failed' ? queued.error : undefined);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const cents = parseAmount(form.amount);
    const canSave =
        form.label.trim() !== '' &&
        cents !== null &&
        cents > 0 &&
        form.date !== '' &&
        form.memberIds.length > 0;

    const save = async () => {
        if (!canSave || cents === null || busy) return;
        setBusy(true);
        setError('');
        const entry: QueuedEntry = {
            label: form.label.trim(),
            amountCents: cents,
            date: form.date,
            paidBy: form.paidBy,
            memberIds: form.memberIds,
        };
        try {
            if (queued) {
                // The same key as before: the server remembers only what it accepted.
                const there = await updateQueued(queued.id, { entry, status: 'waiting' });
                showNotice(there ? 'Eintrag vorgemerkt' : 'Der Eintrag ist inzwischen gesendet.');
            } else {
                await addQueued({
                    id: newQueueId(),
                    kind: 'entry',
                    token: state.token,
                    memberId: me.id,
                    createdAt: new Date().toISOString(),
                    status: 'waiting',
                    entry,
                });
                showNotice('Eintrag vorgemerkt');
            }
            requestSync();
            navigate('/unterwegs', { replace: true });
        } catch {
            setError('Das Gerät konnte den Eintrag nicht speichern. Ist der Speicher voll?');
            setBusy(false);
        }
    };

    return (
        <Screen
            title={queued ? 'Vorgemerkten Eintrag bearbeiten' : 'Eintrag vormerken'}
            back="/unterwegs"
            offlineBar={false}
            footer={
                <>
                    <div className="text-[13px] text-muted" data-testid="per-person">
                        {perPersonText(cents, form.memberIds.length)}
                    </div>
                    <Button disabled={busy || !canSave} onClick={() => void save()}>
                        Vormerken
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
                <p className="m-0 text-sm text-muted">
                    Für die Gruppe{' '}
                    <span className="font-semibold text-ink">{state.data.group.name}</span>
                </p>
                <ErrorNote>{refusal}</ErrorNote>
                <AmountEntryFields form={form} onChange={setForm} />
                <Hint>
                    Der Eintrag bleibt auf diesem Gerät. Sobald du Splitti im Heimnetz wieder
                    öffnest, wird er ohne Nachfrage ein Beleg der Gruppe.
                </Hint>
                <ErrorNote>{error}</ErrorNote>
                {/* Lets the Enter key submit the form. */}
                <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
            </form>
        </Screen>
    );
}
