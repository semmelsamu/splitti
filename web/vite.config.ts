import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig, lazyPlugins } from 'vite-plus';

// The app builds into ../public, where the Rust server serves it. In development
// Vite serves the app and passes API calls on to `cargo run` on port 8000.
export default defineConfig({
    // `vp fmt` (Oxfmt): 4 spaces, single quotes, 100 columns, sorted imports.
    fmt: {
        tabWidth: 4,
        singleQuote: true,
        printWidth: 100,
        sortImports: true,
        ignorePatterns: ['package-lock.json', 'src/api/v1.d.ts', 'public/**', '.tmp/**'],
    },
    // `vp lint` (Oxlint) with type information. `vp check` also checks the types.
    lint: {
        plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'react', 'jsx-a11y', 'import'],
        jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
        rules: {
            'vite-plus/prefer-vite-plus-imports': 'error',
            // This rule is for the React Compiler, and the app does not use it. The effects
            // set their loading state on purpose.
            'react/set-state-in-effect': 'off',
            // False alarm: `reload` reads the ref only when it runs, not during the render.
            'react/refs': 'off',
            // `<output>` accepts only phrasing content. `<dialog>` brings its own modal
            // behavior. Thus the components use `role="status"` and `role="dialog"`.
            'jsx-a11y/prefer-tag-over-role': 'off',
        },
        ignorePatterns: ['src/api/v1.d.ts', 'public/**', '.tmp/**'],
        options: { typeAware: true, typeCheck: true },
    },
    plugins: lazyPlugins(() => [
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
    ]),
    // Unit tests of the app's own logic (draft, colors). The browser tests under
    // e2e/ belong to Playwright.
    test: {
        include: ['tests/unit/**/*.test.ts'],
    },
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
