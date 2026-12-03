import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// The app builds into ../public, where the Rust server serves it. In development
// Vite serves the app and passes API calls on to `cargo run` on port 8000.
export default defineConfig({
    plugins: [
        react(),
        tailwindcss(),
        VitePWA({
            strategies: 'injectManifest',
            srcDir: 'src',
            filename: 'sw.ts',
            injectRegister: false,
            manifest: false,
            injectManifest: {
                globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
            },
        }),
    ],
    build: {
        outDir: '../public',
        emptyOutDir: true,
    },
    server: {
        port: 3000,
        proxy: {
            '/api': 'http://127.0.0.1:8000',
            '/up': 'http://127.0.0.1:8000',
        },
    },
});
