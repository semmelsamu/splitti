import { WifiOffIcon } from 'lucide-react';
import { UNREACHABLE_MESSAGE } from '../app/api';
import { probeServer, useReachability } from '../app/connection';

/**
 * Says that the server is out of reach, with a way to ask it again. Shown
 * below the title bar of every screen.
 */
export function OfflineBar() {
    const offline = useReachability() === 'offline';
    if (!offline) return null;
    return (
        <div
            role="status"
            data-testid="offline-bar"
            className="flex shrink-0 items-center gap-2 border-b border-line bg-warn-bg py-1 pr-2 pl-4 text-[13px] font-semibold text-warn"
        >
            <WifiOffIcon size={16} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">{UNREACHABLE_MESSAGE}</span>
            <button
                type="button"
                onClick={() => void probeServer()}
                className="min-h-11 shrink-0 cursor-pointer border-0 bg-transparent px-2 text-[13px] font-semibold text-warn underline"
            >
                Erneut versuchen
            </button>
        </div>
    );
}
