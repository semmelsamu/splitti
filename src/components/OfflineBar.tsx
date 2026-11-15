import { WifiOffIcon } from 'lucide-react';
import { useContext } from 'react';
import { StoredAtContext, useReachability } from '../app/connection';
import { formatDateTime } from '../app/format';

/**
 * Says that the server is out of reach and, inside a group, from when the
 * data on the screen is. Shown below the title bar of every screen.
 */
export function OfflineBar() {
    const offline = useReachability() === 'offline';
    const storedAt = useContext(StoredAtContext);
    if (!offline) return null;
    return (
        <div
            role="status"
            data-testid="offline-bar"
            className="flex shrink-0 items-center gap-2 border-b border-line bg-warn-bg px-4 py-2 text-[13px] font-semibold text-warn"
        >
            <WifiOffIcon size={16} className="shrink-0" aria-hidden="true" />
            <span>
                Keine Verbindung zum Server
                {storedAt && ` · Stand vom ${formatDateTime(storedAt)}`}
            </span>
        </div>
    );
}
