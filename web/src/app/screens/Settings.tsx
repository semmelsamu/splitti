// Group settings, a sub-page of the overview: name, members, invitation link,
// and which member this device is.

import { CheckIcon, PencilIcon, XIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { GroupAvatar } from '../../components/GroupAvatar';
import { Hint } from '../../components/Hint';
import { IconButton } from '../../components/IconButton';
import { MemberDot } from '../../components/MemberDot';
import { Screen } from '../../components/Screen';
import { SectionTitle } from '../../components/SectionTitle';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/useToast';
import { api, errorMessage } from '../api';
import type { MemberDto } from '../api-types';
import { useAwayData } from '../away-store';
import { forgetGroup, setIdentity } from '../device';
import { useGroup } from '../group';
import { MEMBER_COLORS } from '../member-colors';
import { invitationLink, shareInvitation } from '../share';
import { WhoAreYou } from './WhoAreYou';

export function Settings() {
    const navigate = useNavigate();
    const group = useGroup();
    const [toast, showToast] = useToast();
    const away = useAwayData();
    /** What is queued for this group, or recognized and not split yet. It leaves the device with the group. */
    const waiting = away
        ? away.queue.filter((item) => item.token === group.token).length +
          away.scans.filter((stored) => stored.token === group.token).length
        : 0;
    const [name, setName] = useState(group.name);
    const [newMember, setNewMember] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [renaming, setRenaming] = useState<MemberDto | null>(null);
    const [coloring, setColoring] = useState<MemberDto | null>(null);
    const [removing, setRemoving] = useState<MemberDto | null>(null);
    const [choosingIdentity, setChoosingIdentity] = useState(false);
    const [forgetting, setForgetting] = useState(false);
    const pictureInput = useRef<HTMLInputElement>(null);

    /** Runs a change, shows what went wrong, and refreshes the group afterwards. */
    const run = async (action: () => Promise<unknown>, done?: string): Promise<boolean> => {
        setBusy(true);
        setError('');
        try {
            await action();
            await group.reload();
            if (done) showToast(done);
            return true;
        } catch (failure) {
            setError(errorMessage(failure));
            return false;
        } finally {
            setBusy(false);
        }
    };

    const share = async () => {
        const result = await shareInvitation(group.token, group.name);
        if (result === 'copied') showToast('Link copied');
        if (result === 'unavailable') showToast('Please copy the link by hand');
    };

    const choosePicture = (input: HTMLInputElement) => {
        const file = input.files?.[0];
        // The same file can be chosen again after an error.
        input.value = '';
        if (file) void run(() => api.setGroupImage(group.token, file), 'Group picture saved');
    };

    if (choosingIdentity) {
        return (
            <WhoAreYou
                token={group.token}
                group={{
                    group: { name: group.name, createdAt: '', image: null },
                    members: group.members,
                    balances: [],
                }}
                back={`/g/${group.token}/settings`}
                onChosen={async () => {
                    await group.reload();
                    setChoosingIdentity(false);
                }}
            />
        );
    }

    const removed = group.members.filter((member) => !member.active);

    return (
        <Screen title="Group settings" back={`/g/${group.token}`}>
            <div className="flex flex-col gap-6 p-4">
                <ErrorNote>{error}</ErrorNote>

                <section className="flex items-center gap-4" aria-label="Group picture">
                    <GroupAvatar
                        name={group.name}
                        src={group.imageUrl}
                        size={72}
                        alt="Group picture"
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <SectionTitle>Group picture</SectionTitle>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={() => pictureInput.current?.click()}
                            >
                                {group.imageUrl ? 'Change picture' : 'Choose picture'}
                            </Button>
                            {group.imageUrl && (
                                <Button
                                    variant="text"
                                    disabled={busy}
                                    onClick={() =>
                                        void run(
                                            () => api.removeGroupImage(group.token),
                                            'Group picture removed',
                                        )
                                    }
                                >
                                    Remove picture
                                </Button>
                            )}
                        </div>
                    </div>
                    <input
                        ref={pictureInput}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        aria-label="Choose group picture"
                        onChange={(event) => choosePicture(event.currentTarget)}
                    />
                </section>

                <form
                    className="flex flex-col gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void run(() => api.renameGroup(group.token, name), 'Name saved');
                    }}
                >
                    <div className="flex items-end gap-2">
                        <TextField
                            label="Group name"
                            value={name}
                            onChange={setName}
                            maxLength={40}
                            className="flex-1"
                        />
                        <Button
                            type="submit"
                            variant="secondary"
                            disabled={busy || name.trim() === '' || name.trim() === group.name}
                        >
                            Save
                        </Button>
                    </div>
                </form>

                <section className="flex flex-col gap-2">
                    <SectionTitle>Members</SectionTitle>
                    <Card>
                        {group.activeMembers.map((member) => (
                            <div key={member.id} className="flex items-center pr-1 pl-0.5">
                                <IconButton
                                    label={`Choose color for ${member.name}`}
                                    onClick={() => setColoring(member)}
                                >
                                    <MemberDot color={member.color} size={20} />
                                </IconButton>
                                <span className="min-w-0 flex-1 truncate">
                                    {member.name}
                                    {member.id === group.me.id && (
                                        <span className="text-muted"> (you)</span>
                                    )}
                                </span>
                                <IconButton
                                    label={`Rename ${member.name}`}
                                    className="text-muted"
                                    onClick={() => setRenaming(member)}
                                >
                                    <PencilIcon size={18} />
                                </IconButton>
                                {/* Nobody removes themselves by accident: change the identity first. */}
                                {member.id === group.me.id ? (
                                    <span className="w-11" />
                                ) : (
                                    <IconButton
                                        label={`Remove ${member.name}`}
                                        className="text-muted"
                                        onClick={() => setRemoving(member)}
                                    >
                                        <XIcon size={18} />
                                    </IconButton>
                                )}
                            </div>
                        ))}
                    </Card>
                    <form
                        className="flex gap-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void run(() => api.addMember(group.token, newMember)).then((ok) => {
                                if (ok) setNewMember('');
                            });
                        }}
                    >
                        <TextField
                            label="Name of the new member"
                            hideLabel
                            placeholder="Name"
                            value={newMember}
                            onChange={setNewMember}
                            maxLength={40}
                            className="flex-1"
                        />
                        <Button
                            type="submit"
                            variant="secondary"
                            disabled={busy || newMember.trim() === ''}
                        >
                            Add
                        </Button>
                    </form>
                    <Hint>
                        When you remove a member who appears in receipts or payments, Splitti only
                        hides that member. Old receipts and balances stay as they are.
                    </Hint>
                </section>

                {removed.length > 0 && (
                    <section className="flex flex-col gap-2">
                        <SectionTitle>Removed members</SectionTitle>
                        <Card>
                            {removed.map((member) => (
                                <div key={member.id} className="flex items-center pr-2 pl-3.5">
                                    <span className="min-w-0 flex-1 truncate text-muted">
                                        {member.name}
                                    </span>
                                    <Button
                                        variant="text"
                                        disabled={busy}
                                        onClick={() =>
                                            void run(() =>
                                                api.updateMember(group.token, member.id, {
                                                    active: true,
                                                }),
                                            )
                                        }
                                    >
                                        Restore
                                    </Button>
                                </div>
                            ))}
                        </Card>
                    </section>
                )}

                <section className="flex flex-col gap-2">
                    <SectionTitle>This device</SectionTitle>
                    <div className="flex items-center gap-3 rounded-lg border border-line py-1 pr-2 pl-3.5">
                        <span className="min-w-0 flex-1 truncate">
                            You are <strong>{group.me.name}</strong>
                        </span>
                        <Button variant="text" onClick={() => setChoosingIdentity(true)}>
                            Change
                        </Button>
                    </div>
                </section>

                <section className="flex flex-col gap-2">
                    <SectionTitle>Invite link</SectionTitle>
                    <p
                        className="m-0 select-all break-all rounded-lg border border-line bg-panel p-3 text-sm"
                        data-testid="invitation-link"
                    >
                        {invitationLink(group.token)}
                    </p>
                    <Button variant="secondary" onClick={() => void share()}>
                        Share link
                    </Button>
                    <Hint>
                        Whoever has the link can do everything in the group: change receipts, remove
                        members. Give it only to members.
                    </Hint>
                </section>

                <section className="flex flex-col gap-2">
                    <Button
                        variant="text"
                        className="self-start"
                        onClick={() => setForgetting(true)}
                    >
                        Remove group from this device
                    </Button>
                </section>
            </div>

            {renaming && (
                <RenameDialog
                    member={renaming}
                    onClose={() => setRenaming(null)}
                    onSave={async (newName) => {
                        const ok = await run(() =>
                            api.updateMember(group.token, renaming.id, { name: newName }),
                        );
                        if (ok) setRenaming(null);
                    }}
                    busy={busy}
                    error={error}
                />
            )}

            {coloring && (
                <ColorDialog
                    member={coloring}
                    onClose={() => setColoring(null)}
                    onSelect={async (color) => {
                        const ok = await run(() =>
                            api.updateMember(group.token, coloring.id, { color }),
                        );
                        if (ok) setColoring(null);
                    }}
                    busy={busy}
                    error={error}
                />
            )}

            {removing && (
                <Dialog title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
                    <p className="m-0 text-sm text-muted">
                        You can then no longer choose {removing.name} for new receipts. Existing
                        receipts, payments and the balance stay.
                    </p>
                    <Button
                        disabled={busy}
                        onClick={() =>
                            void run(() =>
                                api.updateMember(group.token, removing.id, { active: false }),
                            ).then(() => setRemoving(null))
                        }
                    >
                        Remove
                    </Button>
                    <Button variant="secondary" onClick={() => setRemoving(null)}>
                        Cancel
                    </Button>
                </Dialog>
            )}

            {forgetting && (
                <Dialog title="Remove group from this device?" onClose={() => setForgetting(false)}>
                    <p className="m-0 text-sm text-muted">
                        The group itself stays. It only disappears from the start page of this
                        device. With the invite link you can open the group again. Keep the link
                        before you remove the group.
                    </p>
                    {waiting > 0 && (
                        <ErrorNote>
                            {waiting === 1
                                ? 'Something is still queued for this group. Removing the group deletes it.'
                                : `${waiting} photos or entries are still queued for this group. Removing the group deletes them.`}
                        </ErrorNote>
                    )}
                    <Button
                        onClick={() => {
                            setIdentity(group.token, null);
                            forgetGroup(group.token);
                            void navigate('/', { replace: true });
                        }}
                    >
                        Remove from this device
                    </Button>
                    <Button variant="secondary" onClick={() => setForgetting(false)}>
                        Cancel
                    </Button>
                </Dialog>
            )}
            {toast}
        </Screen>
    );
}

/** The fixed palette to choose from. A tap saves. */
function ColorDialog({
    member,
    onClose,
    onSelect,
    busy,
    error,
}: {
    member: MemberDto;
    onClose: () => void;
    onSelect: (color: string) => void | Promise<void>;
    busy: boolean;
    error: string;
}) {
    return (
        <Dialog title={`Color for ${member.name}`} onClose={onClose}>
            <div className="grid grid-cols-6 justify-items-center gap-y-2">
                {MEMBER_COLORS.map((color) => {
                    const current = color.value === member.color;
                    return (
                        <button
                            key={color.value}
                            type="button"
                            aria-label={color.name}
                            aria-pressed={current}
                            disabled={busy}
                            onClick={() => (current ? onClose() : void onSelect(color.value))}
                            className="flex h-12 w-12 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0"
                        >
                            <span
                                className={`flex h-9 w-9 items-center justify-center rounded-full text-white ${
                                    current ? 'outline-2 outline-offset-2 outline-ink' : ''
                                }`}
                                style={{ backgroundColor: color.value }}
                            >
                                {current && <CheckIcon size={18} strokeWidth={3} />}
                            </span>
                        </button>
                    );
                })}
            </div>
            <ErrorNote>{error}</ErrorNote>
        </Dialog>
    );
}

function RenameDialog({
    member,
    onClose,
    onSave,
    busy,
    error,
}: {
    member: MemberDto;
    onClose: () => void;
    onSave: (name: string) => void | Promise<void>;
    busy: boolean;
    error: string;
}) {
    const [name, setName] = useState(member.name);
    return (
        <Dialog title={`Rename ${member.name}`} onClose={onClose}>
            <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    void onSave(name);
                }}
            >
                <TextField label="Name" value={name} onChange={setName} maxLength={40} />
                <ErrorNote>{error}</ErrorNote>
                <Button
                    type="submit"
                    disabled={busy || name.trim() === '' || name.trim() === member.name}
                >
                    Save
                </Button>
            </form>
        </Dialog>
    );
}
