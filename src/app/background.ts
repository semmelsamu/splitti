// What runs for as long as the app is open, whatever screen is shown: watching
// the connection, sending waiting photos, keeping the groups of this device
// current for times without the server.

import { forgetGroupData } from './answers';
import { onServerReached, reachability, watchConnection } from './connection';
import { forgetGroup } from './device';
import { discardGroupPhotos, loadOutbox, sendWaitingPhotos, watchOutbox } from './outbox';
import { navigate } from './router';
import { syncKnownGroups } from './sync';

export function startBackgroundWork(): () => void {
    void loadOutbox();
    const stopOutbox = watchOutbox();
    // Whenever the server comes into reach: first what waits to go out, then what is new there.
    const stopReached = onServerReached(() => {
        void sendWaitingPhotos().then(syncKnownGroups);
    });
    const stopWatching = watchConnection();
    // Back in front with the server already in reach: photos the server failed
    // on earlier get their next try.
    const shown = () => {
        if (document.visibilityState === 'visible' && reachability() === 'online') {
            void sendWaitingPhotos();
        }
    };
    document.addEventListener('visibilitychange', shown);

    // A tap on a notification: the service worker says where to go.
    const onMessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; url?: unknown } | null;
        if (data?.type === 'open' && typeof data.url === 'string' && data.url.startsWith('/')) {
            navigate(data.url);
        }
    };
    const worker = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    worker?.addEventListener('message', onMessage);

    return () => {
        stopOutbox();
        stopReached();
        stopWatching();
        document.removeEventListener('visibilitychange', shown);
        worker?.removeEventListener('message', onMessage);
    };
}

/** Removes a group from this device with everything the device kept of it. */
export function removeGroupFromDevice(token: string): void {
    forgetGroup(token);
    void forgetGroupData(token);
    void discardGroupPhotos(token);
}
