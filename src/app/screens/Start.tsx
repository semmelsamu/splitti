// Screen 1: the groups this device knows (wireframe start.html). Without the
// server it shows them as the device remembers them.

import { ChevronRightIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { ErrorNote } from '../../components/ErrorNote';
import { GroupAvatar } from '../../components/GroupAvatar';
import { Hint } from '../../components/Hint';
import { Screen } from '../../components/Screen';
import { SectionTitle } from '../../components/SectionTitle';
import { TextField } from '../../components/TextField';
import type { GroupDto } from '../../shared/api-types';
import { ApiRequestError, api } from '../api';
import { removeGroupFromDevice } from '../background';
import { onServerReached, reachability } from '../connection';
import { type KnownGroup, useKnownGroups } from '../device';
import { memberCountText, ownBalanceText, waitingPhotosText } from '../format';
import { useOutbox, waitingCount } from '../outbox';
import { navigate } from '../router';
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
    const groups = useKnownGroups();
    const [summaries, setSummaries] = useState<Record<string, Summary>>({});
    const [names, setNames] = useState<Record<string, string>>({});
    /** Handle of the group picture per group as the server has it now; null = none. */
    const [images, setImages] = useState<Record<string, string | null>>({});
    const [joining, setJoining] = useState(false);
    const outbox = useOutbox();
    /** Counts the returns of the server after which the groups were asked for again. */
    const [returns, setReturns] = useState(0);
    /** Whether a line shows what the device remembers, or nothing, instead of the server's answer. */
    const outdated = useRef(false);

    useEffect(
        () =>
            onServerReached(() => {
                if (!outdated.current) return;
                outdated.current = false;
                setReturns((count) => count + 1);
            }),
        [],
    );

    // Member count and own balance come from the server, per group; without
    // the server, from what the device remembers of its last answer.
    // biome-ignore lint/correctness/useExhaustiveDependencies: `returns` asks again when the server is back
    useEffect(() => {
        let cancelled = false;
        for (const group of groups) {
            api.getGroupAnswer(group.token)
                .then(({ data, storedAt }) => {
                    if (cancelled) return;
                    if (storedAt !== null) {
                        // The server came back while the device looked up what it remembers.
                        if (reachability() === 'online') setReturns((count) => count + 1);
                        else outdated.current = true;
                    }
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
                    if (!gone) outdated.current = true;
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
                                            onClick={() => removeGroupFromDevice(group.token)}
                                        >
                                            Entfernen
                                        </Button>
                                    </div>
                                );
                            }
                            const name = names[group.token] ?? group.name;
                            // Until the server answers: the picture this device saw last.
                            const image = group.token in images ? images[group.token] : group.image;
                            const waiting = waitingCount(outbox, group.token);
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
                                        {waiting > 0 && (
                                            <span className="text-[13px] font-semibold text-warn">
                                                {waitingPhotosText(waiting)}
                                            </span>
                                        )}
                                    </span>
                                    <ChevronRightIcon size={18} />
                                </button>
                            );
                        })}
                    </Card>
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
                <Button
                    variant="text"
                    className="self-start"
                    onClick={() => navigate('/importieren')}
                >
                    Aus Spliit importieren
                </Button>
            </div>
            {joining && <JoinDialog onClose={() => setJoining(false)} />}
        </Screen>
    );
}

/** For the installed app, where a link from a chat opens in the browser instead. */
function JoinDialog({ onClose }: { onClose: () => void }) {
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
