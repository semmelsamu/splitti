import { useState } from 'react';
import { askForNotifications, canAskForNotifications } from '../app/outbox';
import { Button } from './Button';

/**
 * Asks for the phone's notifications, so that it can tell when a waiting photo
 * was recognised while the app is not in front. Shown only where the browser
 * can notify at all and the user has not decided yet.
 */
export function NotifyButton() {
    const [possible, setPossible] = useState(canAskForNotifications);
    if (!possible) return null;
    return (
        <Button
            variant="text"
            className="self-start text-left"
            onClick={() => void askForNotifications().then(() => setPossible(false))}
        >
            Benachrichtigen, wenn ein Zettel erkannt ist
        </Button>
    );
}
