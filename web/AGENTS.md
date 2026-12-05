# App (React, Vite+)

The React app with its own `package.json`. It builds to `public/` in the repository root, and the Rust server delivers it. The rules in the `AGENTS.md` of the repository root also apply.

## Rules

- Load the `modern-web-guidance` skill before you write or change HTML, CSS or client-side code. Search the guides first. Then apply them. Put `DISABLE_TELEMETRY=1` before each call of its CLI. `npx -y skills@latest update modern-web-guidance -p -y` updates the skill.
- `docs/wireframes/*.html` show structure, content and texts of the screens (phone format 390 × 844). When a screen text changes, update the wireframe too.
- `npm run api:types` generates the types in `src/api/v1.d.ts` from `docs/api/v1.yaml`. Never write them by hand.
- Interface components are in `src/components/`, one file per component. Screens, router, API access and device storage are in `src/app/`.
- Icons come from `lucide-react`, not as custom SVG paths.
- What the device assigns when queuing (the key) makes repeated sending harmless. The device remembers only three things in IndexedDB: the last state per group, the queued entries and recognized receipts not yet saved. The device does not cache receipts, history or images.
- The service worker only answers navigations and the precached app, never `/api/` or `/up`. A new version only takes over after "Update".
- The Playwright tests in `e2e/` are the acceptance tests.
- Away mode, device storage and the service worker follow `docs/away-mode.md`.
- The app does no calculation. It shows `shares`, `balances` and `transfers` from the server. The hint "10,00 € each" only shows a rounded value.
- React Router runs as a library (`BrowserRouter`, `useTransitions={false}`), without framework mode. `ScrollToTop` in `App.tsx` replaces `ScrollRestoration`.
- `src/app/api-types.ts` gives the generated schemas the old names (`GroupDto` etc.). `src/app/api.ts` is the only way to the server.

## Commands

All commands run in `web/`. Vite+ 1.9.0 (`vp`) comes from `node_modules`. Use `npm exec -- vp <command>`, not a global installation.

| Purpose                                                                                        | Command                                   |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------- |
| App for development (port 3000, forwards `/api` to port 8000)                                  | `npm run dev`                             |
| Check / apply lint and format (`vp check`: Oxlint, Oxfmt)                                      | `npm run lint` / `npm run format`         |
| Type check                                                                                     | `npm run check`                           |
| Unit tests (Vitest through `vp test`)                                                          | `npm test`                                |
| Generate / check types from the contract                                                       | `npm run api:types` / `npm run api:check` |
| Build the app (to `public/`)                                                                   | `npm run build`                           |
| Browser tests (need `cargo build --release` and the built app. Port 4317, data in `web/.tmp/`) | `npm run test:e2e`                        |
| Single browser test                                                                            | `npx playwright test e2e/<file>.spec.ts`  |
