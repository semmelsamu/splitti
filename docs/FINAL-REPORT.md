# Final report version 0.3

As of: 4.12.2026, branch `rust`. Splitti has been rebuilt according to Issue #9: a server in Rust (Laravel Rust 0.1.6, JSON API under `/api/v1`) and a React app that is installable as a PWA and starts without the server. All milestones have passed acceptance. `main` is untouched; merging is the owner's decision.

This report records what has been achieved, what was decided, how text recognition performs on the three test receipts, and what can only be checked on a real device.

(Written in German at the time and translated on 2026-12-05; quoted interface texts are given as they read in the English app.)

## Status per milestone

| No. | Milestone | Acceptance per issue | Result | Commit |
| --- | --- | --- | --- | --- |
| M0 | Trial run | Image runs, `/up` answers, test photo is read by Tesseract, probe app installable and offline | passed, "go on" (`docs/TRIAL-RUN.md`). The two open points are done: the workflow builds and publishes, and the scaffold comes from the CLI | `ded08c0`, `c8068cd` |
| M1 | Scaffold | One command starts the container, migrations run on start, `cargo test`, `cargo clippy` and the app's type check are green | met: `docker compose up -d` starts the image from the registry, status "healthy", migrations run in the start script before the server; CI with tests, lint and image build | `2f87b08` |
| M2 | Calculation core | All cases from `core-split`, `core-balances`, `core-settle` and `money` as Rust tests, including the random receipts; receipt A is correct to the cent | met: `crates/core`, 53 tests. The random runs are pinned against the TypeScript original via checksums | `4f9ae99` |
| M3 | Contract + API v1 | `api-groups`, `api-receipts`, `api-payments` green with adjusted path; contract test green; objects of other groups unreachable; the same key creates nothing twice | met: `docs/api/v1.yaml`, eight tables, generated types. The contract test calls every endpoint and checks every answer against the file | `282d8ff` |
| M4 | OCR port | Text inputs yield exactly `*.expected.json`; photos A, B, C at least 6 of 6, 14 of 14, 11 of 12; new report | met: 6 of 6, 14 of 14, 11 of 12; `docs/OCR-REPORT-0.3.md` | `27d1c64` |
| M5 | React app | `groups`, `receipts`, `balances`, `scan-camera`, `smoke` green against the new app, to the cent | met: all 49 cases of these five files run, none removed | `2a96945` |
| M6 | Away mode + PWA | Without network: balances visible, photo and entry queued. With network: both exactly once in the group, also with aborted and repeated upload. No installation blockers | met (`web/e2e/away.spec.ts`, `web/e2e/pwa.spec.ts`) | `026b916` |
| M7 | Wrap-up | An update keeps the data; report | met, see "Update check" | this commit |

Numbers at the end:

- 197 Rust tests: calculation core 53, text recognition 124 (with real Tesseract on the three photos), server 20
- 132 browser and API tests (Playwright, phone format 390 × 844) in 14 files, three times in a row without flakes; 23 unit tests of the app (Vitest)
- Image: 236 MB. The "Image" workflow takes 4 to 6 minutes on GitHub, with a warm cache about one minute; CI 4,5 to 7,5 minutes
- Recognition in the container on the development machine: about 2 seconds per receipt

## What was built

- **Server** (`src/`): routes in `src/routes/api.rs`, one handler per resource under `src/http/handlers/`, the logic under `src/actions/`. Every handler first loads group and acting member via the link code (`src/http/context.rs`). Every error under `/api/` has the form `{ error, message }` with a human-readable sentence.
- **Calculation core** (`crates/core`): split, rounding, balances, settle up, money amounts. No dependencies, no database. The app calculates nothing itself.
- **Text recognition** (`crates/ocr`): preprocessing, segmentation, Tesseract as an external program, line building, Kaufland parser. The parser works on text lines and is testable without Tesseract.
- **App** (`web/`): the eleven screens from 0.2 on Vite and React Router, plus "Away" with "Queue photo" and "Queue entry" and the section "Queued receipts" in the group overview.
- **Operation**: GitHub Actions builds the image on every push and stores it under `ghcr.io/semmelsamu/splitti`. On the server `docker compose up -d` is enough; no Node runs at runtime.

## Update check

Checked with the images from the registry, the way the home server pulls them: started a container with the M5 image, created a group, a receipt and a scan; then `docker compose pull` and `docker compose up -d` with the M6 image; afterwards `docker compose down` and `up` again.

- Group, balances, receipts and history are identical character for character after the update and after `down`/`up`.
- The container reports "healthy"; "No pending migrations found" on the second start.
- The process runs as the owner of `./data`; all files there belong to this user.

## Decisions

All decisions are recorded with reasons in `docs/DECISIONS.md`, section "Rebuild on Laravel Rust" (no. 106 to 162). The most important:

| Topic | Decision | No. |
| --- | --- | --- |
| Structure | Rust in the root directory, React app in `web/`, calculation core and recognition as separate crates | 106, 108 |
| Router | React Router 8 as a library in the browser | 107, 132 |
| Error shape | An own error type and a hook that rewrites every error answer under `/api/` | 110 |
| Inputs | Checked by hand instead of with `#[laravel::input]`, so that the sentences from 0.2 and the contract's shape are right | 118 |
| Database | SQL via `db::query!`, WAL, exactly one connection (otherwise SQLite reported "locked" under load) | 111, 119, 122 |
| Scope compared to 0.2 | Group image stays; Spliit import, snapshot and the queued photo as a saved receipt are dropped | 116, 117 |
| Idempotency | Table `idempotency_keys`; only successes are remembered, so that a rejected queued entry can be corrected and re-sent under its key | 120, 130 |
| Scan | Recognition in the same process, one at a time, no queue worker ("one process, one port") | 126 |
| Away mode | Three stores in IndexedDB: last state, queued entries, recognized receipts; nothing else is cached | 143 |
| New version | The new service worker waits until "Update" is tapped in the notice | 159 |

Deviations from notes in the issue, each with reasons: no "database" queue for the scan (no. 126), no `#[laravel::input]` structs (no. 118). Both notes were under "check, do not assume".

## Text recognition result

The benchmark was `docs/OCR-REPORT.md` from 0.2. The new report `docs/OCR-REPORT-0.3.md` is generated with `cargo run --release -p splitti-ocr --example report`.

| Receipt | Items recognized | Amounts as counted in the test | Receipt total | Date |
| --- | --- | --- | --- | --- |
| A | 6 of 6 | 6 of 6 | 11,63 correct | none, as expected |
| B | 14 of 14 | 14 of 14 | 30,22 correct | 2026-10-27 correct |
| C | 12 of 12 | 11 of 12 | 28,29 correct | 2026-11-09 correct |

- On receipt C, as in 0.2, a price circled by hand is misread (11,54 instead of 1,54); the total check shows the difference. Counted against the typed input it is 9 of 12, because the input differs from the photo in two lines; that too is the state from 0.2.
- The three text inputs yield exactly `*.expected.json` through the parser.
- The grayscale image and ink mask of the three photos are byte-identical to the old pipeline; sharp's scaling is rebuilt in Rust for this (no. 128).

## What could not be checked automatically

Open after the run, to be checked on a real device and the real server:

- **Installation as an app** on iPhone and Android over HTTPS at Nginx Proxy Manager. Without HTTPS there is no service worker and thus no start without network.
- **Start in airplane mode** on both systems, also after several days without opening. iOS can clear web apps' storage; the app asks the browser to keep it, whether iOS complies is open.
- **Camera in away mode**, especially in the installed app on the iPhone, and the **size of queued photos** in device storage. Photos are not downscaled and stay on the device until the receipt is saved.
- **Sending on coming home**: the switch is tested in the browser. Whether the phone reliably reports the events on the home Wi-Fi shows on the device; otherwise the probe every 8 seconds with the app open kicks in.
- **Recognition time on the i5**, also when several queued photos go up one after the other, and whether the proxy lets large uploads through (`client_max_body_size`, see README).
- **Recognition on new receipts and on real phone photos.** Photos over 2000 pixels are downscaled differently than in 0.2 (no. 129); the three test photos are smaller. On artificially enlarged test receipts the old and new pipelines read similarly well, with errors in different places.
- **The notice "New version available" after a real update.** The test brings about the waiting service worker via a second script path, not via a new image.
- **Visibility of the package in the registry.** The image could be pulled from the development machine; whether the home server needs `docker login ghcr.io` for it depends on the package's setting on GitHub (README, "Installation").

Checked with limitations:

- In the test, the aborted upload is a request that reaches the server and whose answer is discarded. A real dead zone or a crash of the app in the middle of the upload behaves the same for the server, but is not reproduced that way.
- The first CI run with the photo tests failed on GitHub because Tesseract ran into the time limit there. Since Tesseract runs with one thread (no. 142), CI is green; the M4 state itself (`27d1c64`) is therefore red on GitHub, locally it was green.

## Notes for the owner

- Merging: `rust` contains the whole new version; `main` is at the state of 0.2. After merging, the workflow builds `latest` from `main`.
- The data from 0.2 is not taken over (according to the issue there is no real data). The database is now called `data/splitti.sqlite`; an old `data/splitti.db` is not read.
- `docs/PLAN.md` still describes version 0.2 and now only applies to the split rules, "Groups and access" and "Text recognition in detail". `tests/fixtures/spliit/` stays unchanged and is no longer needed.
- Laravel Rust is a 0.x beta and pinned to `=0.1.6`. A version jump is a task of its own: the app uses the framework's routing, middleware, error handling, `db::query!`, migrations and test helpers.
