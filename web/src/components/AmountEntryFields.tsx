import { ChevronDownIcon } from 'lucide-react';
import { useState } from 'react';
import type { ManualForm } from '../app/draft';
import { parseAmount } from '../app/format';
import { useGroup } from '../app/group';
import { selectableMembers } from '../app/members';
import { DateField } from './DateField';
import { ErrorNote } from './ErrorNote';
import { MemberChips } from './MemberChips';
import { PayerDialog } from './PayerDialog';
import { TextField } from './TextField';

/**
 * The fields of an entry with one amount: name, amount, date, who paid and who
 * shares it. Used by "Manueller Eintrag" and by "Eintrag vormerken".
 */
export function AmountEntryFields({
    form,
    onChange,
}: {
    form: ManualForm;
    onChange: (form: ManualForm) => void;
}) {
    const group = useGroup();
    const [choosingPayer, setChoosingPayer] = useState(false);
    const members = selectableMembers(group, [form.paidBy]);
    const cents = parseAmount(form.amount);
    const amountOk = cents !== null && cents > 0;

    return (
        <>
            <TextField
                label="Bezeichnung"
                value={form.label}
                onChange={(label) => onChange({ ...form, label })}
                maxLength={60}
            />
            <div className="flex gap-3">
                <TextField
                    label="Betrag in €"
                    value={form.amount}
                    onChange={(amount) => onChange({ ...form, amount })}
                    inputMode="decimal"
                    autoComplete="off"
                    className="flex-1"
                />
                <DateField
                    label="Datum"
                    value={form.date}
                    onChange={(date) => onChange({ ...form, date })}
                />
            </div>
            {form.amount.trim() !== '' && !amountOk && (
                <ErrorNote>Der Betrag ist kein Betrag über null, zum Beispiel 40,00.</ErrorNote>
            )}

            <div className="flex flex-col gap-1.5">
                <div className="text-[13px] font-semibold text-muted">Bezahlt von</div>
                <button
                    type="button"
                    onClick={() => setChoosingPayer(true)}
                    aria-label={`Bezahlt von ${group.label(form.paidBy)}, ändern`}
                    className="flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border border-field bg-white px-3 text-left text-base text-ink"
                >
                    <span className="min-w-0 flex-1 truncate">{group.label(form.paidBy)}</span>
                    {/* Tells that a choice opens. */}
                    <ChevronDownIcon size={18} className="shrink-0 text-muted" />
                </button>
            </div>

            <div className="flex flex-col gap-1.5">
                <div className="text-[13px] font-semibold text-muted">Aufteilen auf</div>
                <MemberChips
                    label="Aufteilen auf"
                    members={members}
                    selected={form.memberIds}
                    onChange={(memberIds) => onChange({ ...form, memberIds })}
                />
            </div>

            {choosingPayer && (
                <PayerDialog
                    selected={form.paidBy}
                    onSelect={(paidBy) => onChange({ ...form, paidBy })}
                    onClose={() => setChoosingPayer(false)}
                />
            )}
        </>
    );
}
