# Trial run (M0)

As of: 3.12.2026, branch `rust`. The trial run checked `laravel-rust` 0.1.6 with Rust 1.100.1 in the container.

**Result: continue**, with two open points (see below). None of the things the trial run was to clarify (SQLite, upload, external process, delivering the app) failed.

## What the trial run checked

The probe lives under `probe/`: a Laravel Rust app without Inertia (`default-features = false`, only `database-sqlite`) and a Vite React app under `probe/web/` that builds to `probe/public/`.

| Point | Result |
| --- | --- |
| Image runs via `docker compose up` | Yes: `docker compose -f probe/compose.yaml up -d --build` (port via `SPLITTI_PORT`, tested with 3917) |
| `/up` answers | Yes, 200 |
| SQLite under `/data` | Yes: `sqlite:///data/splitti.sqlite?mode=rwc&journal_mode=wal&synchronous=normal`. The start script runs migrations before the server (`splitti migrate --force`) |
| Owner of the data | Files under `./data` belong to the owner of the folder, not root (start script as in 0.2) |
| File upload | Yes: `POST /api/v1/probe/scans` with `UploadedFile` and `#[validate(required, image, max_kilobytes(15360))]`. The server accepted photo A (2,4 MB) and rejected a Markdown file with 422 |
| Tesseract as an external program | Yes: `laravel::process::Process` calls `tesseract` with the language model from `tessdata/`. It read photo A in 0,9 s (23 lines, poor without preprocessing, as expected) |
| Rust server delivers the app | Yes: files from `public/` without a route, `index.html` for `/` and every unknown path via the fallback route |
| Unknown path under `/api/` | 404 as JSON (`{"message":"Not Found"}`). The `error`/`message` shape is still missing |
| Installability in Chromium | No blockers (`Page.getInstallabilityErrors` empty, manifest without errors). Check: `node probe/pwa-check.mjs` |
| Opening without network | Yes: `/g/abc/scan` loads offline from the service worker and shows the "no connection to the server" notice |

## Measurements

- Image size: 233 MB (Debian trixie-slim, Tesseract, language model 15 MB, binary, app).
- Local build time (16 cores): about 190 s for the first compilation of all 400 crates. A rebuild after a change to the app code with a warm cache took 8 s. We did not measure a fully cold run without errors separately. The runners of GitHub probably need considerably more time. We did not measure that.

## Open

1. **The workflow did not run.** `.github/workflows/image.yml` exists. It builds `probe/Dockerfile` and stores the image under `ghcr.io/semmelsamu/splitti`. But nobody pushed the branch. Thus we did not check the build and the storage in the registry.
2. **Scaffold not generated with the CLI.** `laravel new --rust` needs the new Laravel CLI (`curl -fsSL https://laravel.com/install.sh | sh`). The Composer installer 5.33 does not know `--rust`. We made the probe by hand from the cloned scaffold `github.com/laravel/rust` (commit 53c0ea1). The owner creates the actual project with the CLI.

## Observations for the further milestones

- The local machine has Rust 1.96. Laravel Rust needs 1.99. `probe/rust-toolchain.toml` pins 1.100.1. The container generated `Cargo.lock`.
- In production, Laravel answers only requests for the host from `APP_URL`. It answers all other requests with 400. People reach Splitti via IP, hostname and proxy. Thus the probe removes the `TrustHosts` middleware.
- Without `APP_KEY`, the app does not start correctly. The start script creates the key one time (`splitti key:generate --show`) and stores it as `/data/app.key`.
- The web group sets session and XSRF cookies on the app shell. Splitti needs neither. Remove them in M1 (`StartSession`, `EncryptCookies`, `PreventRequestForgery`), or deliver the shell outside the web group.
- Validation messages come in English and in the form `{ message, errors }`. The contract (`{ error, message }`, then German) needs its own error handling (`docs/errors.md`, `docs/validation.md` in the crate).
- The documentation ships with the crate: `~/.cargo/registry/src/*/laravel-rust-0.1.6/docs/`.
