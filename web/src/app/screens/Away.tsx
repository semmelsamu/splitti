// On the way: the server lives in the home network, so away from it the app
// shows what the device saw last and collects photos and entries for later.
// Per group of this device: the balances of the last state with its time, what
// is queued, and the two ways to queue something.

import { WifiIcon, WifiOffIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Loading } from '../../components/Loading';
import { QueuedRow } from '../../components/QueuedRow';
import { Screen } from '../../components/Screen';
import { SectionTitle } from '../../components/SectionTitle';
import { api } from '../api';
import type { Queued } from '../away-queue';
import { ownMember, type StoredState, useAwayData } from '../away-store';
import { onUploaded, requestSync, useSendingId } from '../away-sync';
import { useReachability } from '../connection';
import { type KnownGroup, useKnownGroups } from '../device';
import { balanceText, formatDateTime } from '../format';

export function Away() {
    const navigate = useNavigate();
    const groups = useKnownGroups();
    const away = useAwayData();
    const reach = useReachability();
    const sendingId = useSendingId();
    /** Counts the uploads that went through; the states are fetched again after each. */
    const [uploads, setUploads] = useState(0);

    useEffect(() => onUploaded(() => setUploads((count) => count + 1)), []);

    // With the server in reach the queue is sent and the states are brought up to date.
    // biome-ignore lint/correctness/useExhaustiveDependencies: `uploads` asks again after an upload
    useEffect(() => {
        if (reach !== 'online') return;
        requestSync();
        for (const group of groups) {
            // Every answer is kept as the last state (api.ts), which shows up here.
            api.getGroup(group.token).catch(() => undefined);
        }
    }, [reach, groups, uploads]);

    return (
        // The screen itself says that the server is out of reach.
        <Screen title="Unterwegs" offlineBar={false}>
            <div className="flex flex-col gap-6 p-4">
                {reach === 'online' ? (
                    <div
                        role="status"
                        className="flex items-center gap-2 rounded-lg border border-line bg-panel py-1 pr-2 pl-3 text-sm"
                    >
                        <WifiIcon size={16} className="shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1">Der Server ist erreichbar.</span>
                        <Button variant="text" className="px-2" onClick={() => navigate('/')}>
                            Zur App
                        </Button>
                    </div>
                ) : (
                    reach === 'offline' && (
                        <div
                            role="status"
                            className="flex items-start gap-2 rounded-lg bg-warn-bg px-3 py-2 text-sm font-semibold text-warn"
                        >
                            <WifiOffIcon size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                            <span>
                                Keine Verbindung zum Server. Unterwegs siehst du den letzten Stand
                                und kannst Fotos und Einträge vormerken.
                            </span>
                        </div>
                    )
                )}

                {groups.length === 0 && (
                    <p className="m-0 rounded-lg border border-line px-3.5 py-4 text-sm text-muted">
                        Noch keine Gruppe auf diesem Gerät. Öffne Splitti im Heimnetz, um eine
                        Gruppe zu erstellen oder ihr beizutreten.
                    </p>
                )}
                {groups.length > 0 && !away && <Loading />}
                {away &&
                    groups.map((group) => (
                        <GroupSection
                            key={group.token}
                            group={group}
                            state={away.states.find((state) => state.token === group.token)}
                            queue={away.queue.filter((item) => item.token === group.token)}
                            sendingId={sendingId}
                        />
                    ))}
            </div>
        </Screen>
    );
}

function GroupSection({
    group,
    state,
    queue,
    sendingId,
}: {
    group: KnownGroup;
    state: StoredState | undefined;
    queue: Queued[];
    sendingId: string | null;
}) {
    const navigate = useNavigate();
    const name = state?.data.group.name ?? group.name;
    const me = ownMember(group, state);
    const balances = new Map(
        state?.data.balances.map((balance) => [balance.memberId, balance.cents]),
    );
    // As on the overview: people who are even and no longer in the group need no line.
    const rows =
        state?.data.members.filter(
            (member) => member.active || (balances.get(member.id) ?? 0) !== 0,
        ) ?? [];
    const target = `?g=${encodeURIComponent(group.token)}`;

    return (
        <section className="flex flex-col gap-2" aria-label={name}>
            <h2 className="m-0 truncate text-[17px] font-semibold">{name}</h2>
            {state ? (
                <>
                    <Card>
                        {rows.map((member) => {
                            const cents = balances.get(member.id) ?? 0;
                            const isMe = member.id === me?.id;
                            return (
                                <div
                                    key={member.id}
                                    className="flex gap-3 px-3.5 py-3"
                                    data-testid="away-balance"
                                >
                                    <span
                                        className={`min-w-0 flex-1 truncate ${isMe ? 'font-semibold' : ''}`}
                                    >
                                        {isMe ? 'Du' : member.name}
                                        {!member.active && (
                                            <span className="text-muted"> (entfernt)</span>
                                        )}
                                    </span>
                                    <span className={cents > 0 ? 'font-semibold' : 'text-muted'}>
                                        {balanceText(cents, isMe)}
                                    </span>
                                </div>
                            );
                        })}
                    </Card>
                    <p className="m-0 text-[13px] text-muted" data-testid="away-stored-at">
                        Stand von {formatDateTime(state.storedAt)}
                    </p>
                </>
            ) : (
                <p className="m-0 rounded-lg border border-line px-3.5 py-4 text-sm text-muted">
                    Noch kein Stand auf diesem Gerät.
                </p>
            )}

            {queue.length > 0 && (
                <div className="mt-2 flex flex-col gap-2">
                    <SectionTitle>Vorgemerkt</SectionTitle>
                    <Card>
                        {queue.map((item) => (
                            <QueuedRow key={item.id} item={item} sending={item.id === sendingId} />
                        ))}
                    </Card>
                </div>
            )}

            <div className="mt-2 flex gap-2.5">
                <Button className="flex-1" onClick={() => navigate(`/unterwegs/foto${target}`)}>
                    Foto vormerken
                </Button>
                <Button
                    variant="secondary"
                    className="flex-1"
                    // The members of an entry come from the last state.
                    disabled={!me}
                    onClick={() => navigate(`/unterwegs/eintrag${target}`)}
                >
                    Eintrag vormerken
                </Button>
            </div>
            {!me && (
                <p className="m-0 text-[13px] text-muted">
                    Einträge kannst du vormerken, sobald du die Gruppe einmal im Heimnetz geöffnet
                    hast.
                </p>
            )}
        </section>
    );
}
