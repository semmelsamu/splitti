// The app: which screen belongs to which path. React Router runs as a library
// in the browser; the server sends the same shell for every app path.

import { useEffect } from 'react';
import {
    BrowserRouter,
    Link,
    Outlet,
    Route,
    Routes,
    useLocation,
    useNavigationType,
    useParams,
} from 'react-router';
import { NoticeToast } from '../components/NoticeToast';
import { Screen } from '../components/Screen';
import { startAwaySync } from './away-sync';
import { watchConnection } from './connection';
import { GroupRoot } from './group';
import { Away } from './screens/Away';
import { AwayEntry } from './screens/AwayEntry';
import { AwayPhoto } from './screens/AwayPhoto';
import { CreateGroup } from './screens/CreateGroup';
import { History } from './screens/History';
import { ManualEntry } from './screens/ManualEntry';
import { Overview } from './screens/Overview';
import { ReceiptDetail } from './screens/ReceiptDetail';
import { Scan } from './screens/Scan';
import { Settings } from './screens/Settings';
import { Settle } from './screens/Settle';
import { SplitReceipt } from './screens/SplitReceipt';
import { Start } from './screens/Start';

export default function App() {
    // Watches whether the server is in reach, for as long as the app is open.
    useEffect(() => watchConnection(), []);
    // Sends what was queued on the way whenever the server is in reach.
    useEffect(() => startAwaySync(), []);
    return (
        // Without transitions a tap shows the next screen at once, as the wireframes mean it;
        // with them React may keep the old screen on display for a moment.
        <BrowserRouter useTransitions={false}>
            <ScrollToTop />
            <Routes>
                <Route path="/" element={<Start />} />
                <Route path="/neu" element={<CreateGroup />} />
                <Route path="/unterwegs" element={<Away />} />
                <Route path="/unterwegs/foto" element={<AwayPhoto />} />
                <Route path="/unterwegs/eintrag" element={<AwayEntry />} />
                <Route path="/unterwegs/eintrag/:id" element={<AwayEntry />} />
                <Route path="/g/:token" element={<GroupScreens />}>
                    <Route index element={<Overview />} />
                    <Route path="einstellungen" element={<Settings />} />
                    <Route path="scan" element={<Scan />} />
                    <Route path="manuell" element={<ManualEntry />} />
                    <Route path="verlauf" element={<History />} />
                    <Route path="begleichen" element={<Settle />} />
                    <Route path="beleg/neu" element={<SplitReceipt key="neu" />} />
                    <Route path="beleg/:id" element={<ReceiptDetailScreen />} />
                    <Route path="beleg/:id/bearbeiten" element={<EditReceiptScreen />} />
                </Route>
                <Route path="*" element={<NotFound />} />
            </Routes>
            <NoticeToast />
        </BrowserRouter>
    );
}

/** A new screen starts at its top; going back keeps the place the browser remembers. */
function ScrollToTop() {
    const { pathname } = useLocation();
    const type = useNavigationType();
    // biome-ignore lint/correctness/useExhaustiveDependencies: the path is the signal
    useEffect(() => {
        if (type !== 'POP') window.scrollTo(0, 0);
    }, [pathname, type]);
    return null;
}

/** Everything below /g/:token shares the loaded group. */
function GroupScreens() {
    const { token = '' } = useParams();
    return (
        // The key makes switching between two groups start from a clean state.
        <GroupRoot key={token} token={token}>
            <Outlet />
        </GroupRoot>
    );
}

function ReceiptDetailScreen() {
    const { id } = useParams();
    return <ReceiptDetail key={id} receiptId={Number(id)} />;
}

function EditReceiptScreen() {
    const { id } = useParams();
    return <SplitReceipt key={id} receiptId={Number(id)} />;
}

function NotFound() {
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
