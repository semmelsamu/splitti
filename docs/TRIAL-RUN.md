# Trial run (M0)

As of: 3.12.2026, branch `rust`. Checked was `laravel-rust` 0.1.6 with Rust 1.100.1 in the container.

**Result: go on**, with two open points (see below). None of the things the trial run was to clarify (SQLite, upload, external process, delivering the app) failed.

## What was checked

The probe lives under `probe/`: a Laravel Rust app without Inertia (`default-features = false`, only `database-sqlite`) and a Vite React app under `probe/web/` that builds to `probe/public/`.

| Point | Result |
| --- | --- |
| Image runs via `docker compose up` | Yes: `docker compose -f probe/compose.yaml up -d --build` (port via `SPLITTI_PORT`, tested with 3917) |
| `/up` answers | Yes, 200 |
| SQLite under `/data` | Yes: `sqlite:///data/splitti.sqlite?mode=rwc&journal_mode=wal&synchronous=normal`; migrations run in the start script before the server (`splitti migrate --force`) |
| Owner of the data | Files under `./data` belong to the owner of the folder, not root (start script as in 0.2) |
| File upload | Yes: `POST /api/v1/probe/scans` with `UploadedFile` and `#[validate(required, image, max_kilobytes(15360))]`; photo A (2,4 MB) accepted, a Markdown file rejected with 422 |
| Tesseract as an external program | Yes: `laravel::process::Process` calls `tesseract` with the language model from `tessdata/`; photo A read in 0,9 s (23 lines, poor without preprocessing, as expected) |
| Rust server delivers the app | Yes: files from `public/` without a route, `index.html` for `/` and every unknown path via the fallback route |
| Unknown path under `/api/` | 404 as JSON (`{"message":"Not Found"}`; the `error`/`message` shape is still missing) |
| Installability in Chromium | No blockers (`Page.getInstallabilityErrors` empty, manifest without errors); check: `node probe/pwa-check.mjs` |
| Opening without network | Yes: `/g/abc/scan` loads offline from the service worker and shows the "no connection to the server" notice |

## Measurements

- Image size: 233 MB (Debian trixie-slim, Tesseract, language model 15 MB, binary, app).
- Local build time (16 cores): about 190 s until the end of the first compilation of all 400 crates; a rebuild after a change to the app code with a warm cache 8 s. A completely cold, error-free run was not measured separately. Considerably more is to be expected on GitHub's runners; not measured.

## Open

1. **Workflow has not run.** `.github/workflows/image.yml` is written (builds `probe/Dockerfile`, stores the image under `ghcr.io/semmelsamu/splitti`), but the branch was not pushed. Whether building and storing in the registry work is unchecked.
2. **Scaffold not generated with the CLI.** `laravel new --rust` needs the new Laravel CLI (`curl -fsSL https://laravel.com/install.sh | sh`); the Composer installer 5.33 does not know `--rust`. The probe was derived by hand from the cloned scaffold `github.com/laravel/rust` (commit 53c0ea1). The owner creates the actual project with the CLI.

## Observations for the further milestones

- Rust 1.96 is installed locally; Laravel Rust needs 1.99. `probe/rust-toolchain.toml` pins 1.100.1. `Cargo.lock` was generated in the container.
- In production Laravel only answers requests for the host from `APP_URL`, everything else with 400. Splitti is reached via IP, hostname and proxy; the probe therefore removes the `TrustHosts` middleware.
- Without `APP_KEY` the app does not start sensibly; the start script creates the key once (`splitti key:generate --show`) and stores it as `/data/app.key`.
- The web group sets session and XSRF cookies on the app shell. Splitti needs neither; remove them in M1 (`StartSession`, `EncryptCookies`, `PreventRequestForgery`) or deliver the shell outside the web group.
- Validation messages come in English and in the form `{ message, errors }`. The contract (`{ error, message }`, then German) needs its own error handling (`docs/errors.md`, `docs/validation.md` in the crate).
- The documentation ships with the crate: `~/.cargo/registry/src/*/laravel-rust-0.1.6/docs/`.
