// The frame of every screen, after the wireframes in docs/wireframes:
// - one column in phone format,
// - the title bar on top,
// - the main action in a gray bar at the bottom.

import { ChevronLeftIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { IconButton } from './IconButton';
import { OfflineBar } from './OfflineBar';
import { UpdateNotice } from './UpdateNotice';

interface ScreenProps {
    title: ReactNode;
    /** Path of the back button. Without it there is no back button. */
    back?: string;
    /** Called instead of going to `back`, e.g. to ask before unsaved work is lost. */
    onBack?: () => void;
    /** Name of the back button for screen readers, if it is not simply one level up. */
    backLabel?: string;
    /** Buttons at the right end of the title bar. */
    actions?: ReactNode;
    /** Gray bar below the title, e.g. the receipt summary. */
    banner?: ReactNode;
    /** Gray bar at the bottom with the main action. */
    footer?: ReactNode;
    /** The title is the page heading (h1) unless the body brings its own. */
    titleAs?: 'h1' | 'div';
    /** False where the body itself says that the server is out of reach. */
    offlineBar?: boolean;
    children: ReactNode;
}

export function Screen({
    title,
    back,
    onBack,
    backLabel = 'Back',
    actions,
    banner,
    footer,
    titleAs = 'h1',
    offlineBar = true,
    children,
}: ScreenProps) {
    const navigate = useNavigate();
    const Title = titleAs;
    return (
        <div className="mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-white text-ink shadow-sm">
            <header
                className={`flex min-h-[60px] shrink-0 items-center gap-2 border-b border-line py-2 pr-2 ${
                    back ? 'pl-2' : 'pl-4'
                }`}
            >
                {back && (
                    <IconButton
                        label={backLabel}
                        onClick={() => (onBack ? onBack() : navigate(back))}
                    >
                        <ChevronLeftIcon size={22} />
                    </IconButton>
                )}
                <Title className="m-0 min-w-0 flex-1 truncate text-[17px] font-semibold">
                    {title}
                </Title>
                {actions}
            </header>
            {offlineBar && <OfflineBar />}
            <UpdateNotice />
            {banner}
            <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
            {footer && (
                <footer className="flex shrink-0 flex-col gap-2.5 border-t border-line bg-panel px-4 pt-3 pb-[max(20px,env(safe-area-inset-bottom))]">
                    {footer}
                </footer>
            )}
        </div>
    );
}
