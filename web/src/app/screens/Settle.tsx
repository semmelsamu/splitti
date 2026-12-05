// Screen 9 shows who owes whom how much. The user records payments here (wireframe settle-up.html).

import { useCallback, useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { DateField } from '../../components/DateField';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { Loading } from '../../components/Loading';
import { Screen } from '../../components/Screen';
import { INPUT_STYLE, TextField } from '../../components/TextField';
import { useToast } from '../../components/useToast';
import { api, errorMessage } from '../api';
import type { TransferDto } from '../api-types';
import { formatEuro, parseAmount, todayIso } from '../format';
import { useGroup } from '../group';
import { selectableMembers } from '../members';

export function Settle() {
    const group = useGroup();
    const [toast, showToast] = useToast();
    const [transfers, setTransfers] = useState<TransferDto[] | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [entering, setEntering] = useState(false);

    const load = useCallback(async () => {
        try {
            setTransfers((await api.getSettlement(group.token)).transfers);
            setError('');
        } catch (failure) {
            setError(errorMessage(failure));
        }
    }, [group.token]);

    // The screen loads the transfers again each time the group loads, for example when the server is back.
    // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` is the signal to load again
    useEffect(() => {
        void load();
    }, [load, group.revision]);

    /** Records a payment and loads proposals and balances again. */
    const pay = async (from: number, to: number, amountCents: number, date: string) => {
        setBusy(true);
        setError('');
        try {
            await api.createPayment(group.token, { from, to, amountCents, date });
            await Promise.all([load(), group.reload()]);
            showToast('Payment recorded');
            return true;
        } catch (failure) {
            setError(errorMessage(failure));
            return false;
        } finally {
            setBusy(false);
        }
    };

    let intro = '';
    if (transfers) {
        if (transfers.length === 0)
            intro = 'All balances are settled. There is nothing to transfer.';
        else if (transfers.length === 1) intro = 'This transfer settles all balances.';
        else intro = `These ${transfers.length} transfers settle all balances.`;
    }

    return (
        <Screen
            title="Settle up"
            back={`/g/${group.token}`}
            footer={
                <Button
                    variant="secondary"
                    tall
                    className="text-base"
                    onClick={() => setEntering(true)}
                >
                    Record another payment
                </Button>
            }
        >
            <div className="flex flex-col gap-4 p-4">
                <ErrorNote>{error}</ErrorNote>
                {!transfers && !error && <Loading />}
                {transfers && <p className="m-0 text-sm text-muted">{intro}</p>}

                {transfers?.map((transfer) => (
                    <article
                        key={`${transfer.from}-${transfer.to}`}
                        className="flex flex-col gap-2.5 rounded-lg border border-line p-3.5"
                    >
                        <div className="flex items-baseline gap-3">
                            <span className="min-w-0 flex-1">
                                <strong>{group.label(transfer.from)}</strong>{' '}
                                {transfer.from === group.me.id ? 'pay' : 'pays'}{' '}
                                <strong>{group.label(transfer.to, 'accusative')}</strong>
                            </span>
                            <span className="text-[17px] font-semibold">
                                {formatEuro(transfer.amountCents)}
                            </span>
                        </div>
                        <Button
                            variant="secondary"
                            className="min-h-11 text-sm"
                            disabled={busy}
                            onClick={() =>
                                void pay(
                                    transfer.from,
                                    transfer.to,
                                    transfer.amountCents,
                                    todayIso(),
                                )
                            }
                        >
                            Mark as paid
                        </Button>
                    </article>
                ))}

                {transfers && (
                    <p className="m-0 text-[13px] text-muted">
                        A recorded payment appears in the history. You can delete it there.
                    </p>
                )}
            </div>

            {entering && (
                <PaymentDialog
                    busy={busy}
                    onClose={() => setEntering(false)}
                    onSave={async (from, to, amountCents, date) => {
                        if (await pay(from, to, amountCents, date)) setEntering(false);
                    }}
                />
            )}
            {toast}
        </Screen>
    );
}

/** Any payment between two members, for example a part of a debt. */
function PaymentDialog({
    busy,
    onSave,
    onClose,
}: {
    busy: boolean;
    onSave: (from: number, to: number, amountCents: number, date: string) => void | Promise<void>;
    onClose: () => void;
}) {
    const group = useGroup();
    const members = selectableMembers(group, []);
    const [from, setFrom] = useState(group.me.id);
    const [to, setTo] = useState(members.find((member) => member.id !== group.me.id)?.id ?? 0);
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(todayIso());
    const [error, setError] = useState('');

    const submit = () => {
        const cents = parseAmount(amount);
        if (from === to) {
            setError('Choose two different people.');
        } else if (cents === null || cents <= 0) {
            setError('Enter an amount above zero, for example 8,15.');
        } else if (date === '') {
            setError('The date is missing.');
        } else {
            setError('');
            void onSave(from, to, cents, date);
        }
    };

    const select = (label: string, value: number, onChange: (id: number) => void) => (
        <label className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-muted">{label}</span>
            <select
                value={value}
                onChange={(event) => onChange(Number(event.target.value))}
                className={INPUT_STYLE}
            >
                {members.map((member) => (
                    <option key={member.id} value={member.id}>
                        {group.label(member.id)}
                    </option>
                ))}
            </select>
        </label>
    );

    return (
        <Dialog title="Record payment" onClose={onClose}>
            <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    submit();
                }}
            >
                <div className="flex gap-3">
                    {select('From', from, setFrom)}
                    {select('To', to, setTo)}
                </div>
                <div className="flex gap-3">
                    <TextField
                        label="Amount in €"
                        value={amount}
                        onChange={setAmount}
                        inputMode="decimal"
                        autoComplete="off"
                        className="flex-1"
                    />
                    <DateField label="Date" value={date} onChange={setDate} />
                </div>
                <ErrorNote>{error}</ErrorNote>
                <Button type="submit" disabled={busy}>
                    Record payment
                </Button>
            </form>
        </Dialog>
    );
}
