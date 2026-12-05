// The app: which screen belongs to which path. React Router runs as a library
// in the browser. The server sends the same shell for every app path.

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
        // Without transitions a tap shows the next screen at once, as the wireframes mean it.
        // With transitions React may keep the old screen on display for a moment.
        <BrowserRouter useTransitions={false}>
            <ScrollToTop />
            <Routes>
                <Route path="/" element={<Start />} />
                <Route path="/new" element={<CreateGroup />} />
                <Route path="/away" element={<Away />} />
                <Route path="/away/photo" element={<AwayPhoto />} />
                <Route path="/away/entry" element={<AwayEntry />} />
                <Route path="/away/entry/:id" element={<AwayEntry />} />
                <Route path="/g/:token" element={<GroupScreens />}>
                    <Route index element={<Overview />} />
                    <Route path="settings" element={<Settings />} />
                    <Route path="scan" element={<Scan />} />
                    <Route path="manual" element={<ManualEntry />} />
                    <Route path="history" element={<History />} />
                    <Route path="settle" element={<Settle />} />
                    <Route path="receipt/new" element={<SplitReceipt key="new" />} />
                    <Route path="receipt/:id" element={<ReceiptDetailScreen />} />
                    <Route path="receipt/:id/edit" element={<EditReceiptScreen />} />
                </Route>
                <Route path="*" element={<NotFound />} />
            </Routes>
            <NoticeToast />
        </BrowserRouter>
    );
}

/** A new screen starts at its top. Going back keeps the place the browser remembers. */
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
                <h1 className="m-0 text-2xl font-semibold">Page not found</h1>
                <p className="m-0 text-sm text-muted">This address does not exist in Splitti.</p>
                <Link to="/" className="font-semibold text-accent">
                    To the start page
                </Link>
            </div>
        </Screen>
    );
}
