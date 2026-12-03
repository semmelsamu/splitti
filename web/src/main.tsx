import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

type ServerState = 'unknown' | 'reachable' | 'unreachable';

function Probe() {
    const [server, setServer] = useState<ServerState>('unknown');
    const [result, setResult] = useState('');

    useEffect(() => {
        fetch('/up')
            .then((response) => setServer(response.ok ? 'reachable' : 'unreachable'))
            .catch(() => setServer('unreachable'));
    }, []);

    async function upload(file: File) {
        const body = new FormData();
        body.append('image', file);
        const response = await fetch('/api/v1/probe/scans', { method: 'POST', body });
        setResult(JSON.stringify(await response.json(), null, 2));
    }

    return (
        <main>
            <h1>Splitti Probelauf</h1>
            <p data-testid="server">
                {server === 'unknown' && 'Prüfe Verbindung …'}
                {server === 'reachable' && 'Server erreichbar.'}
                {server === 'unreachable' && 'Keine Verbindung zum Server. Bist du im Heimnetz?'}
            </p>
            <input
                type="file"
                accept="image/*"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void upload(file);
                }}
            />
            <pre data-testid="result">{result}</pre>
        </main>
    );
}

if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js');
}

const root = document.getElementById('root');
if (root) {
    createRoot(root).render(
        <StrictMode>
            <Probe />
        </StrictMode>,
    );
}
