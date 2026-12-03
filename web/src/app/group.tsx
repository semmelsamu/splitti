// Everything below /g/:token: loads the group once, shares it with the
// screens, and makes sure the device knows who it is before anything else.
// Without the server it says so, and loads the group again as soon as the
// server is back.

import {
    createContext,
    type ReactNode,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../components/Button';
import { ErrorNote } from '../components/ErrorNote';
import { Loading } from '../components/Loading';
import { Screen } from '../components/Screen';
import { ApiRequestError, api, errorMessage, isUnreachable } from './api';
import type { GroupDto, MemberDto } from './api-types';
import { onUploaded } from './away-sync';
import { onServerReturned } from './connection';
import { forgetGroup, rememberGroup, useKnownGroups } from './device';
import { WhoAreYou } from './screens/WhoAreYou';

/** How a name stands in a sentence. Only the device's own member changes with it. */
export type NameForm = 'nominative' | 'dative' | 'accusative';

const OWN_NAME: Record<NameForm, string> = { nominative: 'Du', dative: 'dir', accusative: 'dich' };

export interface GroupState {
    token: string;
    name: string;
    /** Address of the group picture, or null without one. */
    imageUrl: string | null;
    /** All members, including removed ones that still appear in old entries. */
    members: MemberDto[];
    /** Members that can be selected for new entries. */
    activeMembers: MemberDto[];
    /** The member this device acts as. */
    me: MemberDto;
    /** Balance per member id in cents, as the server calculated it. */
    balances: Map<number, number>;
    member: (id: number) => MemberDto | undefined;
    /**
     * Name for display. The device's own member is "Du", or "dir" and "dich"
     * where the sentence asks for it ("bezahlt von dir", "Karl zahlt an dich").
     */
    label: (id: number, form?: NameForm) => string;
    /** Fetches the group again after a change. */
    reload: () => Promise<void>;
    /**
     * Counts the times the group was loaded. Screens that show lists of the
     * group load them again when it changes, for example when the server is back.
     */
    revision: number;
}

const GroupContext = createContext<GroupState | null>(null);

export function useGroup(): GroupState {
    const state = useContext(GroupContext);
    if (!state) throw new Error('useGroup() outside of a group screen');
    return state;
}

function groupState(
    token: string,
    data: GroupDto,
    me: MemberDto,
    reload: () => Promise<void>,
    revision: number,
): GroupState {
    const byId = new Map(data.members.map((member) => [member.id, member]));
    return {
        token,
        name: data.group.name,
        imageUrl: data.group.image ? api.groupImageUrl(token, data.group.image) : null,
        members: data.members,
        activeMembers: data.members.filter((member) => member.active),
        me,
        balances: new Map(data.balances.map((balance) => [balance.memberId, balance.cents])),
        member: (id) => byId.get(id),
        label: (id, form = 'nominative') =>
            id === me.id ? OWN_NAME[form] : (byId.get(id)?.name ?? 'Unbekannt'),
        reload,
        revision,
    };
}

const nothingToReload = async () => undefined;

/**
 * The group as the device saw it last, for the screens that work without the
 * server ("Eintrag vormerken"): the same building blocks, fed from the last state.
 */
export function StoredGroup({
    token,
    data,
    me,
    children,
}: {
    token: string;
    data: GroupDto;
    me: MemberDto;
    children: ReactNode;
}) {
    const state = useMemo(
        // Pictures are not kept on the device.
        () => ({ ...groupState(token, data, me, nothingToReload, 0), imageUrl: null }),
        [token, data, me],
    );
    return <GroupContext.Provider value={state}>{children}</GroupContext.Provider>;
}

type Load =
    | { status: 'loading' }
    | { status: 'ready'; data: GroupDto }
    | { status: 'missing' }
    | { status: 'error'; message: string; offline: boolean };

export function GroupRoot({ token, children }: { token: string; children: ReactNode }) {
    const navigate = useNavigate();
    const [load, setLoad] = useState<Load>({ status: 'loading' });
    const [revision, setRevision] = useState(0);
    const known = useKnownGroups().find((group) => group.token === token);
    /** Whether the group is on the screen: a failed refresh then leaves it there. */
    const shown = useRef(false);

    const reload = useCallback(async () => {
        try {
            const data = await api.getGroup(token);
            // Opening the link is what makes the group appear on this device.
            rememberGroup(token, data.group.name, data.group.image);
            shown.current = true;
            setLoad({ status: 'ready', data });
            setRevision((count) => count + 1);
        } catch (error) {
            if (error instanceof ApiRequestError && error.status === 404) {
                shown.current = false;
                setLoad({ status: 'missing' });
            } else if (shown.current && isUnreachable(error)) {
                // The server went away while a screen of the group is open: the screen
                // stays, with the bar that says so, and is refreshed when the server is back.
            } else {
                shown.current = false;
                setLoad({
                    status: 'error',
                    message: errorMessage(error),
                    offline: isUnreachable(error),
                });
            }
        }
    }, [token]);

    useEffect(() => {
        shown.current = false;
        setLoad({ status: 'loading' });
        void reload();
    }, [reload]);

    // The server is back: show its current state.
    useEffect(() => onServerReturned(() => void reload()), [reload]);

    // Something queued on the way reached this group: balances and lists have changed.
    useEffect(
        () =>
            onUploaded((uploaded) => {
                if (uploaded.token === token) void reload();
            }),
        [reload, token],
    );

    const data = load.status === 'ready' ? load.data : null;
    const me = data?.members.find((member) => member.id === known?.memberId && member.active);

    const state = useMemo<GroupState | null>(
        () => (data && me ? groupState(token, data, me, reload, revision) : null),
        [data, me, token, reload, revision],
    );

    if (load.status === 'loading') {
        return (
            <Screen title={known?.name ?? 'Splitti'} titleAs="div">
                <Loading />
            </Screen>
        );
    }

    if (load.status === 'missing') {
        return (
            <Screen title="Splitti" titleAs="div">
                <div className="flex flex-col gap-4 p-4">
                    <h1 className="m-0 text-2xl font-semibold">Gruppe nicht gefunden</h1>
                    <p className="m-0 text-sm text-muted">
                        Zu diesem Link gibt es keine Gruppe. Prüfe, ob der Link vollständig ist.
                    </p>
                    <Button
                        variant="secondary"
                        onClick={() => {
                            forgetGroup(token);
                            navigate('/', { replace: true });
                        }}
                    >
                        Zur Startseite
                    </Button>
                </div>
            </Screen>
        );
    }

    if (load.status === 'error') {
        return (
            // Without the server the hint stands here, with the way to try again;
            // the bar below the title would only repeat it.
            <Screen title={known?.name ?? 'Splitti'} titleAs="div" offlineBar={!load.offline}>
                <div className="flex flex-col gap-4 p-4">
                    <ErrorNote>{load.message}</ErrorNote>
                    <Button onClick={() => void reload()}>Erneut versuchen</Button>
                    {load.offline ? (
                        // Without the server the start page would only lead back here.
                        <Button variant="secondary" onClick={() => navigate('/unterwegs')}>
                            Unterwegs-Modus
                        </Button>
                    ) : (
                        <Button variant="secondary" onClick={() => navigate('/')}>
                            Zur Startseite
                        </Button>
                    )}
                </div>
            </Screen>
        );
    }

    return state ? (
        <GroupContext.Provider value={state}>{children}</GroupContext.Provider>
    ) : (
        // First visit on this device, or the remembered member was removed.
        <WhoAreYou token={token} group={load.data} onChosen={reload} />
    );
}
