import { RefreshCwIcon } from 'lucide-react';
import { applyUpdate, useUpdateWaiting } from '../app/update';

/**
 * Says that a new version of the app is installed and waits, with the button
 * that switches to it. Shown below the title bar of every screen.
 */
export function UpdateNotice() {
    const waiting = useUpdateWaiting();
    if (!waiting) return null;
    return (
        <div
            role="status"
            data-testid="update-notice"
            className="flex shrink-0 items-center gap-2 border-b border-line bg-panel py-1 pr-2 pl-4 text-[13px] font-semibold text-ink"
        >
            <RefreshCwIcon size={16} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">Neue Version verfügbar</span>
            <button
                type="button"
                onClick={applyUpdate}
                className="min-h-11 shrink-0 cursor-pointer border-0 bg-transparent px-2 text-[13px] font-semibold text-accent underline"
            >
                Aktualisieren
            </button>
        </div>
    );
}
