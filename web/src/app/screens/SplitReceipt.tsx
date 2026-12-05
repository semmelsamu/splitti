// Screen 6, the heart of the app: assign the items of a receipt to people
// (wireframe split-receipt.html). The app uses it for a new scan, for a manual
// receipt with items, and to change a saved receipt.

import { ChevronDownIcon, PencilIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';

import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { DateField } from '../../components/DateField';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { IconButton } from '../../components/IconButton';
import { Loading } from '../../components/Loading';
import { ManualViewSwitch } from '../../components/ManualViewSwitch';
import { MemberChips } from '../../components/MemberChips';
import { PayerDialog } from '../../components/PayerDialog';
import { ReceiptImageButton } from '../../components/ReceiptImageButton';
import { Screen } from '../../components/Screen';
import { TextField } from '../../components/TextField';
import { api, errorMessage } from '../api';
import { removeScan } from '../away-store';
import {
    clearDraft,
    clearManualEntry,
    DEFAULT_MERCHANT,
    type DraftItem,
    draftFromReceipt,
    draftStatus,
    isNewManualDraft,
    kindFor,
    loadDraft,
    loadManualForm,
    newKey,
    type ReceiptDraft,
    storeDraft,
    storeManualForm,
    toReceiptInput,
} from '../draft';
import { formatCents, formatDate, formatEuro, parseAmount, todayIso } from '../format';
import { useGroup } from '../group';
import { selectableMembers } from '../members';

interface Props {
    /** Id of the saved receipt to change. Without it, the screen shows the new receipt in progress. */
    receiptId?: number;
}

export function SplitReceipt({ receiptId }: Props) {
    const navigate = useNavigate();
    const group = useGroup();
    const editing = receiptId !== undefined;
    const [draft, setDraftState] = useState<ReceiptDraft | null>(() =>
        editing ? null : loadDraft(group.token),
    );
    const [original, setOriginal] = useState('');
    const [loadError, setLoadError] = useState('');

    // Changing a saved receipt starts from what the server has.
    useEffect(() => {
        if (!editing) return;
        let canceled = false;
        api.getReceipt(group.token, receiptId)
            .then((receipt) => {
                if (canceled) return;
                const loaded = draftFromReceipt(receipt);
                setDraftState(loaded);
                setOriginal(JSON.stringify(toReceiptInput(loaded)));
            })
            .catch((failure) => {
                if (!canceled) setLoadError(errorMessage(failure));
            });
        return () => {
            canceled = true;
        };
    }, [editing, receiptId, group.token]);

    // Without a receipt in progress there is nothing to split.
    useEffect(() => {
        if (!editing && !draft) void navigate(`/g/${group.token}`, { replace: true });
    }, [editing, draft, group.token, navigate]);

    const backPath = editing ? `/g/${group.token}/receipt/${receiptId}` : `/g/${group.token}`;

    if (loadError) {
        return (
            <Screen title="Split receipt" back={backPath}>
                <div className="p-4">
                    <ErrorNote>{loadError}</ErrorNote>
                </div>
            </Screen>
        );
    }
    if (!draft) {
        return (
            <Screen title="Split receipt" back={backPath}>
                <Loading />
            </Screen>
        );
    }

    const setDraft = (next: ReceiptDraft) => {
        setDraftState(next);
        if (!editing) storeDraft(group.token, next);
    };

    return (
        <Editor
            draft={draft}
            setDraft={setDraft}
            backPath={backPath}
            changed={
                editing
                    ? JSON.stringify(toReceiptInput(draft)) !== original
                    : // A new receipt has something to lose when it has an item or a photo.
                      draft.items.length > 0 || draft.imageId !== null
            }
        />
    );
}

interface EditorProps {
    draft: ReceiptDraft;
    setDraft: (draft: ReceiptDraft) => void;
    backPath: string;
    /** Whether leaving would lose something. */
    changed: boolean;
}

function Editor({ draft, setDraft, backPath, changed }: EditorProps) {
    const navigate = useNavigate();
    const group = useGroup();
    const editing = draft.receiptId !== null;
    /** The second view of the manual entry: it can return to the single amount. */
    const manual = isNewManualDraft(draft);
    const status = draftStatus(draft);

    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [editingItem, setEditingItem] = useState<DraftItem | 'new' | null>(null);
    const [choosingPayer, setChoosingPayer] = useState(false);
    const [editingHead, setEditingHead] = useState(false);
    const [leaving, setLeaving] = useState(false);
    /** True while the dialog asks whether to save items that nobody shares. */
    const [confirmingOpen, setConfirmingOpen] = useState(false);
    /** Keys of the marked items while the user assigns several at once. null means the mode is off. */
    const [marked, setMarked] = useState<Set<string> | null>(null);

    const allSelected = useMemo(
        () => draft.items.flatMap((item) => item.memberIds).concat(draft.paidBy),
        [draft.items, draft.paidBy],
    );
    const members = selectableMembers(group, allSelected);

    const updateItem = (key: string, change: Partial<DraftItem>) => {
        setDraft({
            ...draft,
            items: draft.items.map((item) => (item.key === key ? { ...item, ...change } : item)),
        });
    };

    /** Deletes the new receipt in progress, together with the other view of a manual entry. */
    const forget = () => {
        if (manual) clearManualEntry(group.token);
        clearDraft(group.token);
    };

    const save = async () => {
        setBusy(true);
        setError('');
        try {
            const input = toReceiptInput(draft);
            if (draft.receiptId === null) {
                await api.createReceipt(group.token, input);
                forget();
                // A photo queued on the way is a receipt now and no longer waits on the device.
                if (draft.queuedScanId) await removeScan(draft.queuedScanId).catch(() => undefined);
            } else {
                await api.updateReceipt(group.token, draft.receiptId, input);
            }
            await group.reload();
            void navigate(backPath, { replace: true });
        } catch (failure) {
            setError(errorMessage(failure));
            setBusy(false);
        }
    };

    const leave = () => {
        if (!editing) forget();
        void navigate(backPath, { replace: true });
    };

    /** Returns to the single amount. The items stay. The single amount takes name, date and payer. */
    const toAmountView = () => {
        const form = loadManualForm(group.token);
        storeManualForm(group.token, {
            amount: form?.amount ?? '',
            memberIds: form?.memberIds ?? [],
            // "Receipt" only replaces a name that nobody typed.
            label: draft.merchant === DEFAULT_MERCHANT ? (form?.label ?? '') : draft.merchant,
            date: draft.date || todayIso(),
            paidBy: draft.paidBy,
        });
        void navigate(`/g/${group.token}/manual`, { replace: true });
    };

    const imageSrc =
        draft.receiptId !== null && draft.source === 'scan'
            ? api.receiptImageUrl(group.token, draft.receiptId)
            : draft.imageId
              ? api.draftImageUrl(group.token, draft.imageId)
              : null;

    const countText =
        draft.recognized !== null
            ? draft.recognized === 0
                ? 'Nothing recognized. Enter the items by hand'
                : `${draft.recognized} ${draft.recognized === 1 ? 'item' : 'items'} recognized`
            : // A photo that waited on a device, and the server recognized nothing on it.
              draft.items.length === 0 && draft.source === 'scan'
              ? 'Nothing recognized. Enter the items by hand'
              : `${draft.items.length} ${draft.items.length === 1 ? 'item' : 'items'}`;

    // --- several items at once -------------------------------------------------
    const markedItems = marked ? draft.items.filter((item) => marked.has(item.key)) : [];
    const toggleMarked = (key: string) => {
        if (!marked) return;
        const next = new Set(marked);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        setMarked(next);
    };
    /** A member is "on" for the marked items if all of them have it. */
    const onForAllMarked = (memberId: number) =>
        markedItems.length > 0 && markedItems.every((item) => item.memberIds.includes(memberId));
    const assignToMarked = (memberIds: number[], add: boolean) => {
        if (!marked) return;
        setDraft({
            ...draft,
            items: draft.items.map((item) => {
                if (!marked.has(item.key)) return item;
                const kept = item.memberIds.filter((id) => !memberIds.includes(id));
                return { ...item, memberIds: add ? [...kept, ...memberIds] : kept };
            }),
        });
    };

    return (
        <Screen
            title="Split receipt"
            back={backPath}
            onBack={() => (changed ? setLeaving(true) : leave())}
            actions={
                draft.items.length > 1 && (
                    <Button
                        variant="text"
                        className="px-3"
                        aria-pressed={marked !== null}
                        onClick={() => setMarked(marked ? null : new Set())}
                    >
                        {marked ? 'Done' : 'Select'}
                    </Button>
                )
            }
            banner={
                <>
                    {manual && (
                        <div className="shrink-0 px-4 pt-4 pb-3">
                            <ManualViewSwitch view="positions" onSwitch={toAmountView} />
                        </div>
                    )}
                    <div
                        className={`flex shrink-0 items-center gap-3 border-b border-line bg-panel px-4 py-3 ${
                            manual ? 'border-t' : ''
                        }`}
                    >
                        {imageSrc && <ReceiptImageButton src={imageSrc} />}
                        <button
                            type="button"
                            onClick={() => setEditingHead(true)}
                            aria-label={`Change description and date: ${draft.merchant}, ${formatDate(draft.date)}`}
                            className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col justify-center gap-1 border-0 bg-transparent p-0 text-left text-ink"
                        >
                            <span className="truncate font-semibold">
                                {draft.merchant || 'No description'} · {formatDate(draft.date)}
                            </span>
                            <span className="text-[13px] text-muted">{countText}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setChoosingPayer(true)}
                            className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-field bg-white px-3 text-left text-[13px] text-ink"
                        >
                            <span>
                                Paid by
                                <br />
                                <strong>{group.label(draft.paidBy)}</strong>
                            </span>
                            {/* Shows that a choice opens. */}
                            <ChevronDownIcon size={16} className="shrink-0 text-muted" />
                        </button>
                    </div>
                </>
            }
            footer={
                <>
                    {marked && (
                        <fieldset className="m-0 flex flex-col gap-2 rounded-lg border border-line bg-white p-2.5">
                            <legend className="sr-only">Assign marked items</legend>
                            <div className="flex items-center text-[13px]">
                                <span className="flex-1 font-semibold">
                                    {markedItems.length === 0
                                        ? 'Tap items to mark them'
                                        : `${markedItems.length} marked – assign to:`}
                                </span>
                                <Button
                                    variant="text"
                                    className="px-2 text-[13px]"
                                    onClick={() =>
                                        setMarked(
                                            markedItems.length === draft.items.length
                                                ? new Set()
                                                : new Set(draft.items.map((item) => item.key)),
                                        )
                                    }
                                >
                                    {markedItems.length === draft.items.length
                                        ? 'Mark none'
                                        : 'Mark all'}
                                </Button>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                                {members.map((member) => (
                                    <Chip
                                        key={member.id}
                                        pressed={onForAllMarked(member.id)}
                                        disabled={markedItems.length === 0}
                                        onClick={() =>
                                            assignToMarked([member.id], !onForAllMarked(member.id))
                                        }
                                    >
                                        {group.label(member.id)}
                                    </Chip>
                                ))}
                                <div className="flex-1" />
                                <Button
                                    variant="text"
                                    className="px-2.5 text-[13px]"
                                    disabled={markedItems.length === 0}
                                    onClick={() =>
                                        assignToMarked(
                                            members.map((member) => member.id),
                                            true,
                                        )
                                    }
                                >
                                    everyone
                                </Button>
                            </div>
                        </fieldset>
                    )}
                    <div className="flex justify-between gap-3 text-[13px] text-muted">
                        <span>Items total {formatEuro(status.itemsSumCents)}</span>
                        {draft.detectedTotalCents !== null && (
                            <span
                                className={
                                    status.deviationCents === 0 ? '' : 'font-semibold text-warn'
                                }
                                data-testid="total-check"
                            >
                                Receipt total {formatEuro(draft.detectedTotalCents)} ·{' '}
                                {status.deviationCents === 0
                                    ? 'matches'
                                    : `off by ${formatEuro(Math.abs(status.deviationCents ?? 0))}`}
                            </span>
                        )}
                    </div>
                    {status.unpriced > 0 && (
                        <div className="text-[13px] font-semibold text-warn">
                            {status.unpriced === 1
                                ? '1 item has no price yet'
                                : `${status.unpriced} items have no price yet`}
                        </div>
                    )}
                    {status.unassigned > 0 && (
                        <div className="text-[13px] font-semibold text-warn">
                            {status.unassigned === 1
                                ? '1 item is not assigned to anyone yet'
                                : `${status.unassigned} items are not assigned to anyone yet`}
                        </div>
                    )}
                    {draft.items.length === 0 && (
                        <div className="text-[13px] font-semibold text-warn">
                            The receipt has no items yet
                        </div>
                    )}
                    <ErrorNote>{error}</ErrorNote>
                    <Button
                        disabled={busy || !status.canSave}
                        // Items without a person are allowed, but the app asks first.
                        onClick={() =>
                            status.unassigned > 0 ? setConfirmingOpen(true) : void save()
                        }
                    >
                        Save
                    </Button>
                </>
            }
        >
            <ul className="m-0 flex list-none flex-col px-4 py-0">
                {draft.items.map((item) => {
                    const open = item.memberIds.length === 0;
                    const isMarked = marked?.has(item.key) ?? false;
                    return (
                        <li
                            key={item.key}
                            aria-label={item.label}
                            className="flex flex-col gap-1.5 border-b border-line-soft py-2.5"
                        >
                            <div className="flex items-center gap-2">
                                {marked && (
                                    // The label gives the small box a touch target of 44 px.
                                    <label className="-ml-2.5 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
                                        <input
                                            type="checkbox"
                                            checked={isMarked}
                                            onChange={() => toggleMarked(item.key)}
                                            aria-label={`Mark ${item.label}`}
                                            className="h-6 w-6 accent-accent"
                                        />
                                    </label>
                                )}
                                <div className="min-w-0 flex-1 font-medium">
                                    {item.label}{' '}
                                    {item.amountCents === 0 ? (
                                        <Badge>no price</Badge>
                                    ) : item.needsReview ? (
                                        <Badge>please check</Badge>
                                    ) : null}{' '}
                                    {open && <Badge>unassigned</Badge>}
                                </div>
                                <div className="font-semibold">{formatEuro(item.amountCents)}</div>
                                <IconButton
                                    label={`Edit item ${item.label}`}
                                    className="text-muted"
                                    onClick={() => setEditingItem(item)}
                                >
                                    <PencilIcon size={18} />
                                </IconButton>
                            </div>
                            <MemberChips
                                label={`Who shares ${item.label}?`}
                                members={members}
                                selected={item.memberIds}
                                onChange={(memberIds) => updateItem(item.key, { memberIds })}
                            />
                        </li>
                    );
                })}
            </ul>
            <div className="px-4 pt-2 pb-4">
                <Button
                    variant="dashed"
                    className="w-full text-center text-sm"
                    onClick={() => setEditingItem('new')}
                >
                    + Add item
                </Button>
            </div>

            {editingItem && (
                <ItemDialog
                    item={editingItem === 'new' ? null : editingItem}
                    onClose={() => setEditingItem(null)}
                    onSave={(label, amountCents) => {
                        if (editingItem === 'new') {
                            const item: DraftItem = {
                                key: newKey(),
                                label,
                                amountCents,
                                kind: kindFor(label, amountCents),
                                memberIds: [],
                                needsReview: false,
                            };
                            setDraft({ ...draft, items: [...draft.items, item] });
                        } else {
                            updateItem(editingItem.key, {
                                label,
                                amountCents,
                                kind: kindFor(label, amountCents),
                                // The person who corrected the line checked it.
                                needsReview: false,
                            });
                        }
                        setEditingItem(null);
                    }}
                    onDelete={() => {
                        if (editingItem !== 'new') {
                            setDraft({
                                ...draft,
                                items: draft.items.filter((item) => item.key !== editingItem.key),
                            });
                        }
                        setEditingItem(null);
                    }}
                />
            )}

            {choosingPayer && (
                <PayerDialog
                    selected={draft.paidBy}
                    onSelect={(paidBy) => setDraft({ ...draft, paidBy })}
                    onClose={() => setChoosingPayer(false)}
                />
            )}

            {editingHead && (
                <HeadDialog
                    merchant={draft.merchant}
                    date={draft.date}
                    onClose={() => setEditingHead(false)}
                    onSave={(merchant, date) => {
                        setDraft({ ...draft, merchant, date });
                        setEditingHead(false);
                    }}
                />
            )}

            {confirmingOpen && (
                <Dialog title="Save without assigning?" onClose={() => setConfirmingOpen(false)}>
                    <p className="m-0 text-sm text-muted">
                        {status.unassigned === 1
                            ? `1 item (${formatEuro(status.unassignedCents)}) is not assigned to anyone. It is not split and does not count towards the balances.`
                            : `${status.unassigned} items (${formatEuro(status.unassignedCents)}) are not assigned to anyone. They are not split and do not count towards the balances.`}
                    </p>
                    <Button
                        disabled={busy}
                        onClick={() => {
                            setConfirmingOpen(false);
                            void save();
                        }}
                    >
                        Save anyway
                    </Button>
                    <Button variant="secondary" onClick={() => setConfirmingOpen(false)}>
                        Keep assigning
                    </Button>
                </Dialog>
            )}

            {leaving && (
                <Dialog
                    title={editing ? 'Discard changes?' : 'Discard receipt?'}
                    onClose={() => setLeaving(false)}
                >
                    <p className="m-0 text-sm text-muted">
                        {editing
                            ? 'You lose your changes to this receipt.'
                            : 'The receipt is not saved yet. You lose its items and assignments.'}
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

function Badge({ children }: { children: string }) {
    return (
        <span className="whitespace-nowrap rounded bg-warn-bg px-1.5 py-0.5 text-xs font-semibold text-warn">
            {children}
        </span>
    );
}

/** Correct, add or delete an item. The user can overwrite name and price. */
function ItemDialog({
    item,
    onSave,
    onDelete,
    onClose,
}: {
    item: DraftItem | null;
    onSave: (label: string, amountCents: number) => void;
    onDelete: () => void;
    onClose: () => void;
}) {
    const [label, setLabel] = useState(item?.label ?? '');
    const [price, setPrice] = useState(
        item && item.amountCents !== 0 ? formatCents(item.amountCents) : '',
    );
    const [error, setError] = useState('');

    const submit = () => {
        const amountCents = parseAmount(price);
        if (label.trim() === '') {
            setError('The description is missing.');
        } else if (amountCents === null) {
            setError('The price is not a valid amount. Enter an amount, for example 2,49.');
        } else if (amountCents === 0) {
            setError('The price cannot be 0,00.');
        } else {
            onSave(label.trim(), amountCents);
        }
    };

    return (
        <Dialog title={item ? 'Edit item' : 'Add item'} onClose={onClose}>
            <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    submit();
                }}
            >
                <TextField label="Description" value={label} onChange={setLabel} maxLength={80} />
                <TextField
                    label="Price in €"
                    value={price}
                    onChange={setPrice}
                    inputMode="decimal"
                    autoComplete="off"
                    hint="Use a minus for deductions, for example -0,25 for a returned deposit."
                />
                <ErrorNote>{error}</ErrorNote>
                <Button type="submit">Apply</Button>
                {item && (
                    <Button variant="secondary" onClick={onDelete}>
                        Delete item
                    </Button>
                )}
            </form>
        </Dialog>
    );
}

/** Name of the shop (or what the receipt is for) and its date. */
function HeadDialog({
    merchant,
    date,
    onSave,
    onClose,
}: {
    merchant: string;
    date: string;
    onSave: (merchant: string, date: string) => void;
    onClose: () => void;
}) {
    const [name, setName] = useState(merchant);
    const [day, setDay] = useState(date);
    return (
        <Dialog title="Description and date" onClose={onClose}>
            <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    if (name.trim() !== '' && day !== '') onSave(name.trim(), day);
                }}
            >
                <TextField
                    label="Shop or description"
                    value={name}
                    onChange={setName}
                    maxLength={60}
                />
                <DateField label="Date" value={day} onChange={setDay} />
                <Button type="submit" disabled={name.trim() === '' || day === ''}>
                    Apply
                </Button>
            </form>
        </Dialog>
    );
}
