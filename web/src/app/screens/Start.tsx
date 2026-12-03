// Screen 1: the groups this device knows (wireframe start.html). Member count
// and own balance come fresh from the server. Without the server the app goes
// into the mode for the time on the way (Away.tsx).

import { ChevronRightIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { GroupAvatar } from '../../components/GroupAvatar';
import { Hint } from '../../components/Hint';
import { Screen } from '../../components/Screen';
import { SectionTitle } from '../../components/SectionTitle';
import { TextField } from '../../components/TextField';
import { ApiRequestError, api } from '../api';
import type { GroupDto } from '../api-types';
import { useAwayData } from '../away-store';
import { onUploaded } from '../away-sync';
import { onServerReturned, useReachability } from '../connection';
import { forgetGroup, type KnownGroup, useKnownGroups } from '../device';
import { memberCountText, ownBalanceText } from '../format';
import { tokenFromInput } from '../share';

type Summary =
    | { status: 'loading' }
    | { status: 'ready'; text: string }
    | { status: 'gone' }
    | { status: 'offline' };

function summarize(group: KnownGroup, data: GroupDto): string {
    const active = data.members.filter((member) => member.active);
    const count = memberCountText(active.length);
    const me = active.find((member) => member.id === group.memberId);
    if (!me) return count;
    const cents = data.balances.find((balance) => balance.memberId === me.id)?.cents ?? 0;
    return `${count} · ${ownBalanceText(cents)}`;
}

export function Start() {
    const navigate = useNavigate();
    const groups = useKnownGroups();
    const [summaries, setSummaries] = useState<Record<string, Summary>>({});
    const [names, setNames] = useState<Record<string, string>>({});
    /** Handle of the group picture per group as the server has it now; null = none. */
    const [images, setImages] = useState<Record<string, string | null>>({});
    const [joining, setJoining] = useState(false);
    /** Counts the returns of the server, after which the groups are asked for again. */
    const [returns, setReturns] = useState(0);

    const reach = useReachability();
    const queued = useAwayData()?.queue.length ?? 0;

    useEffect(() => onServerReturned(() => setReturns((count) => count + 1)), []);
    // Something queued on the way reached its group: the balances have changed.
    useEffect(() => onUploaded(() => setReturns((count) => count + 1)), []);

    // Without the server there is nothing to do here: the last state and what can
    // be queued are in the away mode. Back in reach, people stay where they are.
    useEffect(() => {
        if (reach === 'offline') navigate('/unterwegs', { replace: true });
    }, [reach, navigate]);

    // Member count and own balance come from the server, per group.
    // biome-ignore lint/correctness/useExhaustiveDependencies: `returns` asks again when the server is back
    useEffect(() => {
        let cancelled = false;
        for (const group of groups) {
            api.getGroup(group.token)
                .then((data) => {
                    if (cancelled) return;
                    setSummaries((old) => ({
                        ...old,
                        [group.token]: { status: 'ready', text: summarize(group, data) },
                    }));
                    setNames((old) => ({ ...old, [group.token]: data.group.name }));
                    setImages((old) => ({ ...old, [group.token]: data.group.image }));
                })
                .catch((error) => {
                    if (cancelled) return;
                    const gone = error instanceof ApiRequestError && error.status === 404;
                    setSummaries((old) => ({
                        ...old,
                        [group.token]: { status: gone ? 'gone' : 'offline' },
                    }));
                });
        }
        return () => {
            cancelled = true;
        };
    }, [groups, returns]);

    return (
        <Screen
            title="Splitti"
            footer={
                <Button tall onClick={() => navigate('/neu')}>
                    Gruppe erstellen
                </Button>
            }
        >
            <div className="flex flex-col gap-2 p-4">
                <div className="mb-1">
                    <SectionTitle>Deine Gruppen auf diesem Gerät</SectionTitle>
                </div>
                {groups.length === 0 ? (
                    <p className="m-0 rounded-lg border border-line px-3.5 py-4 text-sm text-muted">
                        Noch keine Gruppe auf diesem Gerät.
                    </p>
                ) : (
                    <Card>
                        {groups.map((group) => {
                            const summary = summaries[group.token] ?? { status: 'loading' };
                            if (summary.status === 'gone') {
                                return (
                                    <div
                                        key={group.token}
                                        className="flex min-h-16 items-center gap-3 px-3.5 py-2"
                                    >
                                        <GroupAvatar name={group.name} src={null} />
                                        <span className="flex flex-1 flex-col gap-0.5">
                                            <span className="font-semibold">{group.name}</span>
                                            <span className="text-[13px] text-muted">
                                                Diese Gruppe gibt es nicht mehr.
                                            </span>
                                        </span>
                                        <Button
                                            variant="text"
                                            onClick={() => forgetGroup(group.token)}
                                        >
                                            Entfernen
                                        </Button>
                                    </div>
                                );
                            }
                            const name = names[group.token] ?? group.name;
                            // Until the server answers: the picture this device saw last.
                            const image = group.token in images ? images[group.token] : group.image;
                            return (
                                <button
                                    key={group.token}
                                    type="button"
                                    onClick={() => navigate(`/g/${group.token}`)}
                                    className="flex min-h-16 cursor-pointer items-center gap-3 border-0 bg-transparent px-3.5 py-2 text-left text-[15px] text-ink"
                                >
                                    <GroupAvatar
                                        name={name}
                                        src={image ? api.groupImageUrl(group.token, image) : null}
                                    />
                                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                        <span className="truncate font-semibold">{name}</span>
                                        <span className="text-[13px] text-muted">
                                            {summary.status === 'ready' && summary.text}
                                            {summary.status === 'loading' && 'Lädt …'}
                                            {summary.status === 'offline' &&
                                                'Server nicht erreichbar'}
                                        </span>
                                    </span>
                                    <ChevronRightIcon size={18} />
                                </button>
                            );
                        })}
                    </Card>
                )}
                {queued > 0 && (
                    // Usually gone within seconds; what the server refused stays until someone decides.
                    <div className="flex items-center gap-2 text-[13px] text-muted">
                        <span className="min-w-0 flex-1">
                            {queued === 1
                                ? '1 Vormerkung ist noch nicht gesendet.'
                                : `${queued} Vormerkungen sind noch nicht gesendet.`}
                        </span>
                        <Button variant="text" onClick={() => navigate('/unterwegs')}>
                            Ansehen
                        </Button>
                    </div>
                )}
                <div className="mt-2">
                    <Hint>
                        Einladungslink bekommen? Öffne ihn auf diesem Gerät, dann erscheint die
                        Gruppe hier.
                    </Hint>
                </div>
                <Button variant="text" className="self-start" onClick={() => setJoining(true)}>
                    Einladungslink einfügen
                </Button>
            </div>
            {joining && <JoinDialog onClose={() => setJoining(false)} />}
        </Screen>
    );
}

/** For the installed app, where a link from a chat opens in the browser instead. */
function JoinDialog({ onClose }: { onClose: () => void }) {
    const navigate = useNavigate();
    const [link, setLink] = useState('');
    const [error, setError] = useState('');

    const join = () => {
        const token = tokenFromInput(link);
        if (!token) {
            setError('Das ist kein Einladungslink von Splitti.');
            return;
        }
        navigate(`/g/${token}`);
    };

    return (
        <Dialog title="Einladungslink einfügen" onClose={onClose}>
            <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    join();
                }}
            >
                <TextField
                    label="Einladungslink"
                    value={link}
                    onChange={(value) => {
                        setLink(value);
                        setError('');
                    }}
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                />
                <ErrorNote>{error}</ErrorNote>
                <Button type="submit" disabled={link.trim() === ''}>
                    Gruppe öffnen
                </Button>
            </form>
        </Dialog>
    );
}
