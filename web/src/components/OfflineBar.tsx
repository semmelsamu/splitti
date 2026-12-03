import { WifiOffIcon } from 'lucide-react';
import { Link } from 'react-router';
import { UNREACHABLE_MESSAGE } from '../app/api';
import { probeServer, useReachability } from '../app/connection';

const ACTION =
    'inline-flex min-h-11 shrink-0 cursor-pointer items-center border-0 bg-transparent px-2 text-[13px] font-semibold text-warn underline';

/**
 * Says that the server is out of reach, with a way to ask it again and the way
 * into the mode for the time without it. Shown below the title bar of every screen.
 */
export function OfflineBar() {
    const offline = useReachability() === 'offline';
    if (!offline) return null;
    return (
        <div
            role="status"
            data-testid="offline-bar"
            className="flex shrink-0 flex-col border-b border-line bg-warn-bg pt-2 pr-2 pl-4 text-[13px] font-semibold text-warn"
        >
            <div className="flex items-center gap-2">
                <WifiOffIcon size={16} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">{UNREACHABLE_MESSAGE}</span>
            </div>
            <div className="flex justify-end gap-2">
                <button type="button" onClick={() => void probeServer()} className={ACTION}>
                    Erneut versuchen
                </button>
                <Link to="/unterwegs" className={ACTION}>
                    Unterwegs-Modus
                </Link>
            </div>
        </div>
    );
}
