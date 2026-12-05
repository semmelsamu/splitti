# Handoff: Issue #9

All milestones from Issue #9 passed acceptance. `docs/FINAL-REPORT.md` is the final report. It names what only a real device can check. At that time, nobody changed `main`. The merge was the decision of the owner.

This file is for the next agent. The specification is Issue #9 (`gh issue view 9`, in German). It replaces `docs/PLAN.md` where the two contradict each other. `CLAUDE.md` describes the structure, rules and commands of the new version. Decisions are in `docs/DECISIONS.md` from no. 106 on.

## Switch to English (2026-12-05)

The owner asked for English in the whole application, the docs, the READMEs and the comments (American spelling). This change translated UI texts and API error messages. It renamed the routes (`/new`, `/away`, `/g/:token/settings`, `/receipt/:id` …) and the German file names in `docs/` and `web/e2e/`. It also translated the wireframes. Amounts and dates keep the German format (`12,34 €`, `05.12.2026`). Receipt content and the Kaufland parser's keywords stay German. Details: `docs/DECISIONS.md` no. 166 to 172.

## STE pass (2026-12-05)

The owner installed the `asd-ste100` skill under `.agents/skills/asd-ste100/` (see `CLAUDE.md`, section "Language", and `docs/DECISIONS.md` no. 173). One pass rewrote the existing English text where it broke the rules:

- Strict mode: API error messages, history summaries and interface texts. The wireframes follow the interface texts.
- STE-flavored mode: README, `CLAUDE.md`, `AGENTS.md`, `docs/*.md`, comments and the descriptions in `docs/api/v1.yaml`.

`python3 .claude/skills/asd-ste100/scripts/ste-lint.py <file>` checks the structural rules. The docs have no hard findings except a few domain terms ("remove" a member is not "delete"). Many passive sentences in `docs/DECISIONS.md` and `docs/PLAN.md` stay. The linter reports them only as advice.

## Agent files (2026-12-05)

The owner asked for one place for agent rules and skills. Decision: `docs/DECISIONS.md` no. 179.

- `AGENTS.md` holds all agent rules. It contains the old `CLAUDE.md` and, in the section "Laravel Rust", the framework rules. `CLAUDE.md` is a symlink to `AGENTS.md`.
- All skills are in `.agents/skills/`. `.claude/skills` is a symlink to `.agents/skills`.
- Edit only `AGENTS.md` and `.agents/skills/`. Do not replace the symlinks with copies.
- `AGENTS.md` holds only the rules for every task. `src/AGENTS.md` (server), `web/AGENTS.md` (app) and `docs/agents/delivery.md` (commit, push, release) hold the rest. Each nested `AGENTS.md` has a `CLAUDE.md` symlink next to it. Decision: no. 180.

## Vite+ (2026-12-05)

The owner asked for Vite+ and for the removal of Biome. The app now uses Vite+ 1.9.0. Decisions: `docs/DECISIONS.md` no. 174 to 178.

- `web/vite.config.ts` holds build, `test`, `lint` and `fmt`. `vitest.config.ts` and `biome.json` are gone.
- `npm run lint` runs `vp check` (Oxfmt, Oxlint with type information). `npm run format` runs `vp check --fix`. The commands in `CLAUDE.md` stay the same.
- Lint fixes: the app marks calls of `navigate` and `loadAway` with `void`. The avatar takes its first letter with `Intl.Segmenter`. The browser tests sort numbers with `byNumber` (`e2e/helpers/api.ts`).
- The import sorting of Oxfmt is different from Biome. It added blank lines between import groups in many files.

## Status

| No. | Milestone | Status |
| --- | --- | --- |
| M0 | Trial run | passed, see `docs/TRIAL-RUN.md` |
| M1 | Scaffold | done |
| M2 | Calculation core | done: `crates/core`, 53 tests |
| M3 | Contract + API v1 | done |
| M4 | OCR port | done: `crates/ocr`, 124 tests, photos 6/6, 14/14, 11/12. Report: `docs/OCR-REPORT-0.3.md` |
| M5 | React app | done: eleven screens in `web/`, 111 browser and API tests, 11 unit tests |
| M6 | Away mode + PWA | done: 132 browser and API tests, 23 unit tests of the app |
| M7 | Wrap-up | done: `README.md`, `docs/FINAL-REPORT.md` |

## M1: what is in place

- Workspace: server in the root directory (`splitti`, library `app`), `crates/core` and `crates/ocr` as empty crates, React app in `web/`.
- `laravel-rust` is pinned to `=0.1.6`, only `database-sqlite`. M1 deleted Inertia, Auth, `User`, the seeders and the examples of the scaffold.
- `src/app.rs`: API under `/api/v1`, app shell for every other path without web middleware (no cookies), `/up` as the sign of life.
- `src/support/api_error.rs`: error type and the hook that rewrites every error answer under `/api/` into `{ error, message }`.
- `Dockerfile` (Node stage, Rust stage, Debian with Tesseract), `docker/entrypoint.sh` (owner of `/data`, key, migrations), `compose.yaml` with the image from the registry and the spot for the proxy network.
- `.github/workflows/ci.yml` (lint, type check, tests, browser tests) and `release.yml` (push to `main`: image `latest` to `ghcr.io/semmelsamu/splitti`. Tag `vX.Y.Z` on `main`: image `X.Y.Z` and GitHub release).
- `web/`: Vite, React 19, React Router 8, Tailwind 4, Biome, Playwright. `web/scripts/e2e-server.mjs` starts the built binary with a fresh data folder. The app itself was still the probe page at that point.
- M1 used the probe (`probe/`) as the base and then deleted it.

## M3: what is in place

- `docs/api/v1.yaml` is the contract. `npm run api:types` generates `web/src/api/v1.d.ts` from it, and `npm run api:check` checks it.
- Migration `database/migrations/2026_12_04_000000_create_splitti_tables.rs`: the seven tables from 0.2 and `idempotency_keys`.
- `src/http/handlers/` per resource, `src/actions/` for the logic (groups, members, receipts, payments, balances, history, images, idempotency), `src/support/` for error type, input checks, colors, time. `src/http/context.rs` loads group and acting member. Every handler starts with it.
- The handlers check inputs by hand (no. 118). SQL runs via `db::query!` (no. 119). The database has one connection (no. 122).
- Tests: `web/e2e/api-groups`, `api-receipts`, `api-payments` (from 0.2, path adjusted), `api-idempotency`, `contract` (every answer against the contract), plus `tests/*.rs`.

## M4: what is in place

- `crates/ocr` (`splitti-ocr`): preprocessing, segmentation, Tesseract via `std::process::Command`, line building, Kaufland parser. The entry point is `recognize_receipt(bytes, &OcrConfig)`. The parser alone is `parse_kaufland_receipt(lines)`.
- `src/actions/scans.rs` and `src/http/handlers/scans.rs`: `POST …/scan` and `GET …/scan/:imageId`. One recognition at a time, in the same process (no. 126), with `Idempotency-Key` (no. 130).
- Tests: `cargo test -p splitti-ocr` (needs `tesseract`), `web/e2e/api-scan.spec.ts`, scan in the contract test and in the idempotency test.
- Open for real devices: recognition on large phone photos (no. 129).

## M5: what is in place

- `web/src/app/App.tsx`: routes with React Router 8 (`BrowserRouter`, `/g/:token` as the parent route that loads the group once: `group.tsx`).
- `web/src/app/api.ts`: the only way to the server, only `/api/v1`, types from `web/src/api/v1.d.ts` (aliases in `api-types.ts`).
- `web/src/app/connection.ts`: whether the server answers (probe at `/up`, every request reports its result). `web/src/components/OfflineBar.tsx` shows the "no connection to the server" notice below every title bar.
- Device storage: `device.ts` (localStorage: known groups, your own member), `draft.ts` (sessionStorage: draft of a receipt).
- The app has no calculation logic. It shows `shares`, `balances` and `transfers` from the answers.
- Tests: `web/e2e/{groups,receipts,balances,scan-camera,smoke}.spec.ts` from 0.2, `npm test` (Vitest) for `draft` and the color palette.

## M6: what is in place

- Device storage in `web/src/app/away-store.ts` (IndexedDB `splitti`) has three stores:
  - `states`: last state per group from `GET /groups/:token`
  - `queue`: queued photos and entries. The ID is the `Idempotency-Key`.
  - `scans`: recognized receipts with photo, until somebody splits and saves them
- Upload `web/src/app/away-sync.ts` (rules in `away-queue.ts`): runs while the app is open, when the server answers. It sends one item after the other. Entries become receipts, photos become drafts under "Queued receipts" in the group overview. Rejected items stay with the server's message.
- Screens `Away.tsx` (`/away`), `AwayPhoto.tsx`, `AwayEntry.tsx`. Without the server, the start page goes there. `OfflineBar` and "Scan receipt" also show the way.
- `web/src/sw.ts`: app precached, `index.html` for every app path, nothing from `/api/` or `/up`. A new version waits until you tap "Update" in the `UpdateNotice` (`update.ts`).
- Tests: `web/e2e/away.spec.ts` (without network, upload exactly once, aborted upload, rejection), `web/e2e/pwa.spec.ts` (installability, without network, new version), `web/tests/unit/away-queue.test.ts`.
- M6 deleted `legacy/`.

## Notes

- On the local machine, Cargo builds into a shared directory (`.cargo/config.toml`, `build-dir`). The finished binary is still under `target/`.
- The Rust tests of the server request the app shell and thus need `public/index.html` (`npm run build` in `web/`).
- The framework's docs live in the crate: `~/.cargo/registry/src/*/laravel-rust-0.1.6/docs/`.
