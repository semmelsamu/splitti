# Splitti

Self-hosted cost-splitting app for shared flats: scan receipts, assign items to members with a tap, settle balances. Runs as one Docker container in the home network. Nobody can reach the server from outside the home network. Away from home, the app shows the last known balances and queues photos and entries.

Version 0.3 is the rebuild after Issue #9. The server is **Laravel Rust as a pure JSON API**. In front of it is a **React app (Vite+, React Router)**. You can install the app as a PWA, and it starts without the server.

## Language

- Everything is in English with American spelling (color, behavior, canceled, recognize): interface texts, API error messages, docs, READMEs, comments, identifiers and commits.
- Amounts and dates keep the German format in the interface: `12,34 €`, `05.12.2026`.
- These exceptions stay German:
  - receipt content: the Kaufland receipts in `tests/fixtures/`, the keywords that the Kaufland parser recognizes (such as "Summe" or "Pfandartikel"), and receipt lines quoted in docs
  - the German Tesseract model
  - Issue #9 on GitHub. The owner wrote it in German. Do not edit it.
- Load the `asd-ste100` skill (`.agents/skills/asd-ste100/`) before writing or changing English text, and apply it: Strict mode for API error messages, interface messages and instructions for agents. STE-flavored mode for docs, READMEs, comments and commit messages. `python3 .agents/skills/asd-ste100/scripts/ste-lint.py <file>` checks the structural rules.

## Authoritative documents

- **Issue #9** (`gh issue view 9`, in German) is the specification for scope, architecture, API contract, away mode and milestones. It replaces `docs/PLAN.md` where the two contradict each other.
- `docs/PLAN.md` still applies to the split rules, "Groups and access" and "Text recognition in detail".
- `docs/DECISIONS.md` records what the specifications left open. The section "Rebuild on Laravel Rust" and the sections after it apply to this version. The older sections describe the behavior of 0.2.
- `docs/HANDOFF.md` describes the state per milestone for the next agent. Update it after every milestone.
- `docs/api/v1.yaml` is the API contract (OpenAPI). `npm run api:types` generates the TypeScript types of the app from it.
- `docs/wireframes/*.html` show structure, content and texts of the screens (phone format 390 × 844). When a screen text changes, update the wireframe too.
- `docs/compose.template.yaml` shows the placeholder for the proxy network, which must be kept in `compose.yaml`.
- `tests/fixtures/receipts/` contains three Kaufland receipts as photo, as typed text lines and as expected result. `docs/OCR-REPORT.md` is the benchmark for recognition.
- For Laravel Rust, guess nothing: use the section "Laravel Rust" in this file, the skills under `.agents/skills/` and the docs in the crate (`.agents/skills/writing-laravel-rust-apps/scripts/docs-path.sh`).

## Structure

| Location | Content |
| --- | --- |
| `src/` | The server by Laravel convention: `app.rs` (routes, middleware, errors), `routes/`, `http/handlers/`, `actions/`, `support/`, `config/`, `jobs/` |
| `database/migrations/` | Migrations as Rust files, compiled into the binary, forward only |
| `crates/core/` | Calculation core (`splitti-core`): split, rounding, balances, settle up, money amounts. Pure functions, no database |
| `crates/ocr/` | Text recognition (`splitti-ocr`): preprocessing, segmentation, Tesseract call, line building, Kaufland parser |
| `tests/` | The server's feature tests (`#[laravel::test]`) and the specifications under `tests/fixtures/` |
| `web/` | The React app with its own `package.json`. It builds to `public/`. `vite.config.ts` holds the configuration for build, test, lint and format (Vite+) |
| `web/src/components/` | Interface components, one file per component |
| `web/src/app/` | Screens, router, API access, device storage (`device.ts`, `draft.ts`, `away-store.ts`), upload of queued entries (`away-sync.ts`) |
| `web/e2e/` | Playwright tests for API and interface. They are the acceptance tests |
| `public/` | The built app (excluded from Git). The Rust server delivers it |
| `tessdata/` | German language model for Tesseract |

## Way of working

- Do the milestones from Issue #9 in order, without questions, until the app is complete.
- If an acceptance check does not turn green: try other approaches. Only stop when there really is no way left, and then describe exactly where it is stuck.
- Before every commit, all tests must be green. A push to `main` builds the image `latest` again, and the home server pulls that image. Thus push only when the owner tells you to.
- Decide gaps yourself and record them with reasons in `docs/DECISIONS.md`.
- Never weaken or skip tests to turn green. `tests/fixtures/` stays unchanged.
- Build nothing outside the specification: no accounts, no access from outside, no cloud services, no telemetry.
- Load the `modern-web-guidance` skill (`.agents/skills/modern-web-guidance/`) before you write or change HTML, CSS or client-side code in `web/`. Search the guides first. Then apply them. Put `DISABLE_TELEMETRY=1` before each call of its CLI. Use `npx -y skills@latest update modern-web-guidance -p -y` to update the skill.

## Fixed rules in the code

- Money amounts are whole cents (integers), never decimals. Timestamps are ISO-8601 in UTC, calendar dates `YYYY-MM-DD`.
- Calculation happens only on the server, in `crates/core`: pure functions without database access, fully covered by Rust tests. No WASM, no second implementation in the app.
- The Kaufland parser works on text lines and is testable separately from Tesseract.
- The link code in the path is the only authorization. Every endpoint checks that the requested objects belong to the group.
- API errors always have the form `{ "error": "<code>", "message": "<English sentence>" }` (`src/support/api_error.rs`). Unknown paths under `/api/` answer with 404 as JSON.
- Within v1 the contract `docs/api/v1.yaml` changes only by adding. `npm run api:types` generates the types in `web/src/api/v1.d.ts`. Never write them by hand.
- `POST …/receipts`, `POST …/payments` and `POST …/scan` accept `Idempotency-Key`. The same key in the same group returns the original answer and creates nothing new.
- Data lives exclusively under `/data` in the container (`./data` on the host, excluded from Git): database and receipt images.
- No Node runs at runtime. The Rust server delivers the built app and the `index.html` for every app path.
- Icons come from `lucide-react`, not as custom SVG paths.
- With a connection every answer comes fresh from the server. Without the server there is only away mode: last state of the balances, queue a photo, queue an entry. Everything else needs the server.
- What the device assigns when queuing (the key) makes repeated sending harmless. The device remembers only three things in IndexedDB: the last state per group, the queued entries and recognized receipts not yet saved. The device does not cache receipts, history or images.
- The service worker only answers navigations and the precached app, never `/api/` or `/up`. A new version only takes over after "Update".
- Indentation: 4 spaces (Oxfmt, rustfmt). YAML files and the Dockerfile use 2.

## Operation (target picture)

- GitHub Actions (`.github/workflows/release.yml`) builds the image on every push to `main` and stores it as `latest` under `ghcr.io/semmelsamu/splitti`. A tag `vX.Y.Z` on `main` also stores it as `X.Y.Z` and creates a GitHub release. The version in `Cargo.toml` must match the tag. The home server does not compile anything.
- Installation: clone the repo, `docker compose up -d`. Update: `docker compose pull && docker compose up -d`.
- The data stays after updates and after `docker compose down`. Migrations run at start. If one migration fails, the container does not start.
- The container runs as the owner of `./data`, not as root.

## Commands

Requirements: Rust per `rust-toolchain.toml`, Node.js 22.23 or later and the program `tesseract` (package `tesseract-ocr` or `tesseract`). Once: `cp .env.example .env`, `cargo run -- key:generate`, in `web/`: `npm install` and `npx playwright install chromium`.

The Laravel CLI is at `~/.laravel/bin/laravel`. The command `laravel` without a path may be the old Composer installer. `cargo run -- <command>` always works.

The app uses Vite+ 1.9.0 (`vp`) from `web/node_modules`. You do not need a global installation. Use `npm exec -- vp <command>` in `web/`, for example `vp dev`, `vp test`, `vp check` or `vp run <script>`.

| Purpose | Command |
| --- | --- |
| Server for development (port 8000, data in `./data`) | `cargo run -- migrate && cargo run` |
| App for development (port 3000, forwards `/api` to port 8000) | `npm run dev` in `web/` |
| Format Rust | `cargo fmt --all` |
| Rust lint | `cargo clippy --workspace --all-targets -- -D warnings` |
| Rust tests (calculation core, recognition, server) | `cargo test --workspace` |
| Single Rust test | `cargo test -p splitti-core <name>` or `cargo test --test <file> <name>` |
| New migration | `cargo run -- make:migration <name>` |
| Check / apply lint and format of the app (Vite+: `vp check`, Oxlint, Oxfmt) | `npm run lint` / `npm run format` in `web/` |
| Type check of the app | `npm run check` in `web/` |
| Unit tests of the app (Vitest through `vp test`) | `npm test` in `web/` |
| Generate / check types from the contract | `npm run api:types` / `npm run api:check` in `web/` |
| Build the app (to `public/`) | `npm run build` in `web/` |
| Browser tests (need `cargo build --release` and the built app. Port 4317, data in `web/.tmp/`) | `npm run test:e2e` in `web/` |
| Single browser test | `npx playwright test e2e/<file>.spec.ts` in `web/` |
| Build and start the container | `docker compose up -d --build` |

Everything before a commit: `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace && cargo build --release && (cd web && npm run lint && npm run check && npm run api:check && npm test && npm run build && npm run test:e2e)`.

## Laravel Rust

The server is a Laravel for Rust app. It serves only a JSON API (no Inertia, no server-side views, no auth) and the built React app from `public/`.

- Check the installed framework docs first. Never guess Laravel for Rust APIs from Laravel PHP or other Rust frameworks. Use the `writing-laravel-rust-apps` skill to find and read the Markdown docs for the installed `laravel-rust` version.
- Check sibling files before adding new code and match the application's existing patterns. Create new folders only when necessary. Organize the code by domain. Keep the factory and policy of a model in the same file as the model. Put small sets of events or listeners together, not each type in its own file.
- Keep handlers lean and resource-oriented, using standard CRUD actions (`index`, `show`, `create`, `store`, `edit`, `update`, `destroy`). When an operation does not fit those verbs, create a focused handler module for a sub-resource. Do not add custom verb functions to an existing resource.
- Write expressive, direct, idiomatic Rust. Favor clear domain names, short cohesive functions, and shallow structure over layers of indirection (no speculative repositories or abstract wrappers). Use comments sparingly. Write them only for a non-obvious *why*, never to narrate what the code does.
- Keep tests straightforward and focused on app behavior. Write HTTP feature tests (`app.get`, `app.post`, etc.) with subsystem fakes (`queue::fake`, `mail::fake`, etc.), and test jobs, listeners, and scheduled logic directly in their own test files. Check changes with real tests, not with throwaway scripts, and do not test framework behavior itself.

### Skills

Load the relevant skill under `.agents/skills/` when working on these areas:

- `writing-laravel-rust-apps` — Locating version-matched framework docs, application structure, resource handlers, action functions, and Rust style.
- `database-and-models` — Models, typed queries, relationships, forward-only migrations, schema builder, and factories.
- `validation-and-input` — Typed request bodies (`Valid<T>`), query structs (`Query<T>`), authorization hooks, and custom rules.
- `auth-and-authorization` — Session/request authentication, auth pages, `#[policy]` structs, and permission checks.
- `queues-and-workflows` — Queued jobs, durable workflows, events, listeners, and scheduled tasks.
- `testing-laravel-rust-apps` — Writing feature tests, database/factory/seeder setup, faking subsystems, and testing jobs and scheduled code directly.
