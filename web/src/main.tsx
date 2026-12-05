import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './app/App';
import { registerServiceWorker } from './app/update';

import './styles/global.css';

// Not in development, where a kept shell would hide changes.
if (import.meta.env.PROD) registerServiceWorker();

const root = document.getElementById('root');
if (root) {
    createRoot(root).render(
        <StrictMode>
            <App />
        </StrictMode>,
    );
}
