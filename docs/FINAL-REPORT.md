# Final report version 0.3

As of: 4.12.2026, branch `rust`. Splitti is now rebuilt according to Issue #9. It has a server in Rust (Laravel Rust 0.1.6, JSON API under `/api/v1`) and a React app. You can install the app as a PWA, and it starts without the server. All milestones passed acceptance. Nobody changed `main`. The merge is the decision of the owner.

This report records:

- the results and the decisions
- the performance of text recognition on the three test receipts
- the points that only a real device can check

(Written in German at the time and translated on 2026-12-05. Quoted interface texts are as they read in the English app.)

## Status per milestone

| No. | Milestone | Acceptance per issue | Result | Commit |
| --- | --- | --- | --- | --- |
| M0 | Trial run | Image runs, `/up` answers, Tesseract reads the test photo, probe app installable and offline | passed, "continue" (`docs/TRIAL-RUN.md`). The two open points are done. The workflow builds and publishes, and the scaffold comes from the CLI | `ded08c0`, `c8068cd` |
| M1 | Scaffold | One command starts the container, migrations run at start, `cargo test`, `cargo clippy` and the type check of the app are green | met. `docker compose up -d` starts the image from the registry, status "healthy". The start script runs migrations before the server. CI with tests, lint and image build | `2f87b08` |
| M2 | Calculation core | All cases from `core-split`, `core-balances`, `core-settle` and `money` as Rust tests, including the random receipts. Receipt A is correct to the cent | met: `crates/core`, 53 tests. Checksums pin the random runs against the TypeScript original | `4f9ae99` |
| M3 | Contract + API v1 | `api-groups`, `api-receipts`, `api-payments` green with changed path. Contract test green. Objects of other groups not reachable. The same key creates nothing twice | met: `docs/api/v1.yaml`, eight tables, generated types. The contract test calls every endpoint and checks every answer against the file | `282d8ff` |
| M4 | OCR port | Text inputs give exactly `*.expected.json`. Photos A, B, C at least 6 of 6, 14 of 14, 11 of 12. New report | met: 6 of 6, 14 of 14, 11 of 12. Report: `docs/OCR-REPORT-0.3.md` | `27d1c64` |
| M5 | React app | `groups`, `receipts`, `balances`, `scan-camera`, `smoke` green against the new app, to the cent | met: all 49 cases of these five files run, none removed | `2a96945` |
| M6 | Away mode + PWA | Without network: balances visible, photo and entry queued. With network: both exactly once in the group, also with stopped and repeated upload. No installation blockers | met (`web/e2e/away.spec.ts`, `web/e2e/pwa.spec.ts`) | `026b916` |
| M7 | Wrap-up | An update keeps the data. Report | met, see "Update check" | this commit |

Numbers at the end:

- 197 Rust tests: calculation core 53, text recognition 124 (with real Tesseract on the three photos), server 20
- 132 browser and API tests (Playwright, phone format 390 × 844) in 14 files, three times in a row without flaky results
- 23 unit tests of the app (Vitest)
- Image: 236 MB. The "Image" workflow takes 4 to 6 minutes on GitHub, and about one minute with a warm cache. CI takes 4,5 to 7,5 minutes
- Recognition in the container on the development machine: about 2 seconds per receipt

## What we built

- **Server** (`src/`): routes in `src/routes/api.rs`, one handler per resource under `src/http/handlers/`, the logic under `src/actions/`. Every handler first loads group and acting member via the link code (`src/http/context.rs`). Every error under `/api/` has the form `{ error, message }` with a sentence for people.
- **Calculation core** (`crates/core`): split, rounding, balances, settle up, money amounts. No dependencies, no database. The app does no calculation itself.
- **Text recognition** (`crates/ocr`): preprocessing, segmentation, Tesseract as an external program, line building, Kaufland parser. The parser works on text lines. You can test it without Tesseract.
- **App** (`web/`): the eleven screens from 0.2 on Vite and React Router. In addition, "Away" with "Queue photo" and "Queue entry", and the section "Queued receipts" in the group overview.
- **Operation**: GitHub Actions builds the image on every push and stores it under `ghcr.io/semmelsamu/splitti`. On the server, `docker compose up -d` is sufficient. No Node runs at runtime.

## Update check

We checked the update with the images from the registry, the same way as the home server pulls them:

1. Start a container with the M5 image. Create a group, a receipt and a scan.
2. Run `docker compose pull` and `docker compose up -d` with the M6 image.
3. Run `docker compose down` and `up` again.

Results:

- Group, balances, receipts and history are identical character for character after the update and after `down`/`up`.
- The container reports "healthy". The second start reports "No pending migrations found".
- The process runs as the owner of `./data`. All files there belong to this user.

## Decisions

`docs/DECISIONS.md` records all decisions with reasons, in the section "Rebuild on Laravel Rust" (no. 106 to 162). The most important:

| Topic | Decision | No. |
| --- | --- | --- |
| Structure | Rust in the root directory, React app in `web/`, calculation core and recognition as separate crates | 106, 108 |
| Router | React Router 8 as a library in the browser | 107, 132 |
| Error shape | An own error type and a hook that rewrites every error answer under `/api/` | 110 |
| Inputs | The handlers check inputs by hand, not with `#[laravel::input]`. Thus the sentences from 0.2 and the shape of the contract are correct | 118 |
| Database | SQL via `db::query!`, WAL, exactly one connection (with more connections, SQLite reported "locked" under load) | 111, 119, 122 |
| Scope compared to 0.2 | The group image stays. The Spliit import, the snapshot and the queued photo as a saved receipt are gone | 116, 117 |
| Idempotency | Table `idempotency_keys`. The server remembers only successes. Thus you can correct a rejected queued entry and send it again under its key | 120, 130 |
| Scan | Recognition in the same process, one at a time, no queue worker ("one process, one port") | 126 |
| Away mode | Three stores in IndexedDB: last state, queued entries, recognized receipts. The device caches nothing else | 143 |
| New version | The new service worker waits until you tap "Update" in the notice | 159 |

Two decisions differ from notes in the issue, each with reasons: no "database" queue for the scan (no. 126), and no `#[laravel::input]` structs (no. 118). Both notes were under "check, do not assume".

## Text recognition result

The benchmark was `docs/OCR-REPORT.md` from 0.2. `cargo run --release -p splitti-ocr --example report` generates the new report `docs/OCR-REPORT-0.3.md`.

| Receipt | Items recognized | Amounts as counted in the test | Receipt total | Date |
| --- | --- | --- | --- | --- |
| A | 6 of 6 | 6 of 6 | 11,63 correct | none, as expected |
| B | 14 of 14 | 14 of 14 | 30,22 correct | 2026-10-27 correct |
| C | 12 of 12 | 11 of 12 | 28,29 correct | 2026-11-09 correct |

- On receipt C, the recognition misreads a price that somebody circled by hand (11,54 instead of 1,54), as in 0.2. The total check shows the difference.
- Against the typed input, receipt C gets 9 of 12, because the input differs from the photo in two lines. This is also the state from 0.2.
- The parser gives exactly `*.expected.json` for the three text inputs.
- The grayscale image and the ink mask of the three photos are identical byte for byte to the old pipeline. For this, the scaling of sharp is rebuilt in Rust (no. 128).

## What the tests could not check automatically

These points are open after the run. Check them on a real device and the real server:

- **Installation as an app** on iPhone and Android over HTTPS at Nginx Proxy Manager. Without HTTPS, there is no service worker and thus no start without network.
- **Start in airplane mode** on both systems, also after several days without use. iOS can clear the storage of web apps. The app asks the browser to keep it. It is open if iOS does this.
- **Camera in away mode**, especially in the installed app on the iPhone, and the **size of queued photos** in device storage. The app does not make photos smaller. They stay on the device until somebody saves the receipt.
- **Sending when you come home**: the browser test checks the switch. Only the device can show if the phone reports the events on the home Wi-Fi reliably. If not, the probe every 8 seconds with the app open starts the upload.
- **Recognition time on the i5**, also when several queued photos go up one after the other. Also check if the proxy lets large uploads through (`client_max_body_size`, see README).
- **Recognition on new receipts and on real phone photos.** The server scales photos over 2000 pixels differently than 0.2 (no. 129). The three test photos are smaller. On test receipts that we made larger, the old and the new pipeline read equally well, with errors in different places.
- **The notice "New version available" after a real update.** The test makes the service worker wait via a second script path, not via a new image.
- **Visibility of the package in the registry.** The development machine could pull the image. The setting of the package on GitHub decides if the home server needs `docker login ghcr.io` (README, "Installation").

Checked with limits:

- In the test, the stopped upload is a request that reaches the server. The test discards the answer. A real dead zone or a crash of the app during the upload has the same effect on the server. The test does not reproduce these cases directly.
- The first CI run with the photo tests failed on GitHub because Tesseract hit the time limit there. Since Tesseract runs with one thread (no. 142), CI is green. Thus the M4 state itself (`27d1c64`) is red on GitHub. On the local machine, it was green.

## Notes for the owner

- Merge: `rust` contains the whole new version. `main` is at the state of 0.2. After the merge, the workflow builds `latest` from `main`.
- The new version does not take the data from 0.2 (according to the issue, there is no real data). The database is now `data/splitti.sqlite`. The server does not read an old `data/splitti.db`.
- `docs/PLAN.md` still describes version 0.2. Now it applies only to the split rules, "Groups and access" and "Text recognition in detail". `tests/fixtures/spliit/` stays unchanged, and the tests do not use it now.
- Laravel Rust is a 0.x beta and pinned to `=0.1.6`. A version change is a separate task. The app uses the routing, middleware, error handling, `db::query!`, migrations and test helpers of the framework.
