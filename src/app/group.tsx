// Everything below /g/:token: loads the group once, shares it with the
// screens, and makes sure the device knows who it is before anything else.
// Without the server it shows the group as the device remembers it, and loads
// it again as soon as the server is back.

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
import { Button } from '../components/Button';
import { ErrorNote } from '../components/ErrorNote';
import { Loading } from '../components/Loading';
import { Screen } from '../components/Screen';
import type { GroupDto, MemberDto } from '../shared/api-types';
import { ApiRequestError, api, errorMessage } from './api';
import { removeGroupFromDevice } from './background';
import { onServerReached, reachability, StoredAtContext } from './connection';
import { rememberGroup, useKnownGroups } from './device';
import { onScanSaved } from './outbox';
import { navigate } from './router';
import { WhoAreYou } from './screens/WhoAreYou';
import { scheduleSync } from './sync';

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
    /** Balance per member id in cents. */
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
     * group load them again when it changes: the server came back, or a
     * waiting photo became a receipt.
     */
    revision: number;
}

const GroupContext = createContext<GroupState | null>(null);

export function useGroup(): GroupState {
    const state = useContext(GroupContext);
    if (!state) throw new Error('useGroup() outside of a group screen');
    return state;
}

type Load =
    | { status: 'loading' }
    /** storedAt: when the device stored the data, or null if it is fresh from the server. */
    | { status: 'ready'; data: GroupDto; storedAt: string | null }
    | { status: 'missing' }
    | { status: 'error'; message: string };

export function GroupRoot({ token, children }: { token: string; children: ReactNode }) {
    const [load, setLoad] = useState<Load>({ status: 'loading' });
    const [revision, setRevision] = useState(0);
    const known = useKnownGroups().find((group) => group.token === token);
    /** Whether what is shown is not the server's current state: remembered data, or an error. */
    const outdated = useRef(false);

    const reload = useCallback(async () => {
        try {
            const { data, storedAt } = await api.getGroupAnswer(token);
            // Opening the link is what makes the group appear on this device.
            rememberGroup(token, data.group.name, data.group.image);
            outdated.current = storedAt !== null;
            setLoad({ status: 'ready', data, storedAt });
            setRevision((count) => count + 1);
            if (storedAt === null) {
                // Fresh from the server: fetch the rest of the group for times without it.
                scheduleSync(token);
            } else if (reachability() === 'online') {
                // The server came back while the device looked up what it remembers.
                void reload();
            }
        } catch (error) {
            if (error instanceof ApiRequestError && error.status === 404) {
                outdated.current = false;
                setLoad({ status: 'missing' });
            } else {
                outdated.current = true;
                setLoad({ status: 'error', message: errorMessage(error) });
            }
        }
    }, [token]);

    useEffect(() => {
        setLoad({ status: 'loading' });
        void reload();
    }, [reload]);

    useEffect(() => {
        // The server is back: replace what the device remembered by the current state.
        const stopReached = onServerReached(() => {
            if (outdated.current) void reload();
        });
        // A waiting photo of this group became a receipt.
        const stopSaved = onScanSaved((saved) => {
            if (saved.token === token) void reload();
        });
        return () => {
            stopReached();
            stopSaved();
        };
    }, [reload, token]);

    const data = load.status === 'ready' ? load.data : null;
    const me = data?.members.find((member) => member.id === known?.memberId && member.active);

    const state = useMemo<GroupState | null>(() => {
        if (!data || !me) return null;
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
    }, [data, me, token, reload, revision]);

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
                            removeGroupFromDevice(token);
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
            <Screen title={known?.name ?? 'Splitti'} titleAs="div">
                <div className="flex flex-col gap-4 p-4">
                    <ErrorNote>{load.message}</ErrorNote>
                    <Button onClick={() => void reload()}>Erneut versuchen</Button>
                    <Button variant="secondary" onClick={() => navigate('/')}>
                        Zur Startseite
                    </Button>
                </div>
            </Screen>
        );
    }

    return (
        <StoredAtContext.Provider value={load.storedAt}>
            {state ? (
                <GroupContext.Provider value={state}>{children}</GroupContext.Provider>
            ) : (
                // First visit on this device, or the remembered member was removed.
                <WhoAreYou token={token} group={load.data} onChosen={reload} />
            )}
        </StoredAtContext.Provider>
    );
}
