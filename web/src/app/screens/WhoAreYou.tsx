// Screen 3: tell the device which member it is (wireframe who-are-you.html).
// Shown on the first visit of a group on this device, and from the settings.

import { useState } from 'react';

import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { Screen } from '../../components/Screen';
import { TextField } from '../../components/TextField';
import { api, errorMessage } from '../api';
import type { GroupDto } from '../api-types';
import { setIdentity } from '../device';

interface Props {
    token: string;
    group: GroupDto;
    /** Runs after the device stores the choice. It reloads the group. */
    onChosen: () => void | Promise<void>;
    /** Path for a back button. Only set when the settings open this screen. */
    back?: string;
}

export function WhoAreYou({ token, group, onChosen, back }: Props) {
    const [joining, setJoining] = useState(false);
    const members = group.members.filter((member) => member.active);

    const choose = (memberId: number) => {
        setIdentity(token, memberId);
        void onChosen();
    };

    return (
        <Screen
            title={group.group.name}
            titleAs="div"
            back={back}
            footer={
                <div className="text-[13px] text-muted">
                    You can change this later in the group settings.
                </div>
            }
        >
            <div className="flex flex-col gap-3 px-4 py-6">
                <h1 className="m-0 text-2xl font-semibold">Who are you?</h1>
                <p className="m-0 mb-2 text-sm text-muted">
                    This device remembers your choice. Splitti uses it for “Paid by” and in the
                    change history.
                </p>
                {members.map((member) => (
                    <button
                        key={member.id}
                        type="button"
                        onClick={() => choose(member.id)}
                        className="min-h-14 cursor-pointer rounded-lg border border-field bg-white px-4 text-left text-base font-medium text-ink"
                    >
                        {member.name}
                    </button>
                ))}
                <Button variant="dashed" className="min-h-14" onClick={() => setJoining(true)}>
                    + I'm new to the group
                </Button>
            </div>
            {joining && (
                <NewMemberDialog
                    token={token}
                    onClose={() => setJoining(false)}
                    onCreated={choose}
                />
            )}
        </Screen>
    );
}

function NewMemberDialog({
    token,
    onClose,
    onCreated,
}: {
    token: string;
    onClose: () => void;
    onCreated: (memberId: number) => void;
}) {
    const [name, setName] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async () => {
        setBusy(true);
        setError('');
        try {
            const { member } = await api.addMember(token, name);
            onCreated(member.id);
        } catch (failure) {
            setError(errorMessage(failure));
            setBusy(false);
        }
    };

    return (
        <Dialog title="I'm new to the group" onClose={onClose}>
            <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    void submit();
                }}
            >
                <TextField label="Your name" value={name} onChange={setName} maxLength={40} />
                <ErrorNote>{error}</ErrorNote>
                <Button type="submit" disabled={busy || name.trim() === ''}>
                    Join
                </Button>
            </form>
        </Dialog>
    );
}
