// The one React island: decides from the path which screen to show.

import { type ReactNode, useEffect } from 'react';
import { ScanNotice } from '../components/ScanNotice';
import { Screen } from '../components/Screen';
import { startBackgroundWork } from './background';
import { GroupRoot } from './group';
import { Link, matchPath, usePath } from './router';
import { CreateGroup } from './screens/CreateGroup';
import { History } from './screens/History';
import { ImportSpliit } from './screens/ImportSpliit';
import { ManualEntry } from './screens/ManualEntry';
import { Overview } from './screens/Overview';
import { ReceiptDetail } from './screens/ReceiptDetail';
import { Scan } from './screens/Scan';
import { Settings } from './screens/Settings';
import { Settle } from './screens/Settle';
import { SplitReceipt } from './screens/SplitReceipt';
import { Start } from './screens/Start';

/** Screens inside a group, by the path below /g/:token. */
const GROUP_SCREENS: { pattern: string; render: (params: Record<string, string>) => ReactNode }[] =
    [
        { pattern: '/g/:token', render: () => <Overview /> },
        { pattern: '/g/:token/einstellungen', render: () => <Settings /> },
        { pattern: '/g/:token/scan', render: () => <Scan /> },
        { pattern: '/g/:token/manuell', render: () => <ManualEntry /> },
        { pattern: '/g/:token/verlauf', render: () => <History /> },
        { pattern: '/g/:token/begleichen', render: () => <Settle /> },
        // The fixed word "neu" must be tried before the receipt number.
        { pattern: '/g/:token/beleg/neu', render: () => <SplitReceipt key="neu" /> },
        {
            pattern: '/g/:token/beleg/:id',
            render: ({ id }) => <ReceiptDetail key={id} receiptId={Number(id)} />,
        },
        {
            pattern: '/g/:token/beleg/:id/bearbeiten',
            render: ({ id }) => <SplitReceipt key={id} receiptId={Number(id)} />,
        },
    ];

export default function App() {
    // Watches the connection, sends waiting photos, keeps the groups for offline use.
    useEffect(() => startBackgroundWork(), []);
    return (
        <>
            <CurrentScreen />
            <ScanNotice />
        </>
    );
}

function CurrentScreen() {
    const path = usePath();

    if (path === '/') return <Start />;
    if (matchPath('/neu', path)) return <CreateGroup />;
    if (matchPath('/importieren', path)) return <ImportSpliit />;

    for (const screen of GROUP_SCREENS) {
        const params = matchPath(screen.pattern, path);
        if (params?.token) {
            // The key makes switching between two groups start from a clean state.
            return (
                <GroupRoot key={params.token} token={params.token}>
                    {screen.render(params)}
                </GroupRoot>
            );
        }
    }

    return (
        <Screen title="Splitti" titleAs="div">
            <div className="flex flex-col gap-4 p-4">
                <h1 className="m-0 text-2xl font-semibold">Seite nicht gefunden</h1>
                <p className="m-0 text-sm text-muted">Diese Adresse gibt es in Splitti nicht.</p>
                <Link to="/" className="font-semibold text-accent">
                    Zur Startseite
                </Link>
            </div>
        </Screen>
    );
}
