# Splitti

Self-hosted cost-splitting app for shared flats: scan receipts, assign items to members with a tap, settle balances. Runs as one Docker container in the home network.

## Language

- Load the `asd-ste100` skill before writing or changing English text. STE-flavored mode for docs, READMEs, comments and commit messages. `python3 .agents/skills/asd-ste100/scripts/ste-lint.py <file>` checks the structural rules.
- Do not change the `README.md`. If changes are needed, tell a human to change it.

## Docs

Read the doc of an area before you change it. If you change a rule, update its doc.

| Doc | Area |
| --- | --- |
| `docs/api/v1.yaml` | API contract (OpenAPI) |
| `docs/split-rules.md` | Split, rounding, saving rules, balances, settle up |
| `docs/text-recognition.md` | OCR pipeline, Kaufland parser, test receipts |
| `docs/groups-and-access.md` | Link code, devices, members, group image, history |
| `docs/away-mode.md` | Device storage, queue, upload, new app version |
| `docs/wireframes/*.html` | Structure and texts of the screens |
| `docs/delivery.md` | Commit, push, release |

## Structure

| Location                       | Content                                                                   | More rules      |
| ------------------------------ | ------------------------------------------------------------------------- | --------------- |
| `src/`, `database/migrations/` | The server (Laravel Rust) and its migrations                              | `src/AGENTS.md` |
| `crates/core/`                 | Calculation core: split, rounding, balances, settle up, money amounts     |                 |
| `crates/ocr/`                  | Text recognition and the Kaufland parser                                  |                 |
| `tests/`                       | The server's feature tests and the specifications under `tests/fixtures/` | `src/AGENTS.md` |
| `web/`                         | The React app. It builds to `public/`, and the Rust server delivers it    | `web/AGENTS.md` |

## Way of working

- If an acceptance check does not turn green: try other approaches. Only stop when there really is no way left, and then describe exactly where it is stuck.
- Never weaken or skip tests to turn green. `tests/fixtures/` stays unchanged.
- Decide gaps yourself.
- Build nothing outside the scope: no accounts, no access from outside, no cloud services, no telemetry.
- Before a commit, a push or a release, read `docs/delivery.md`. Push only when the owner tells you to.

## Fixed rules in the code

- Money amounts are whole cents (integers), never decimals. Timestamps are ISO-8601 in UTC, calendar dates `YYYY-MM-DD`.
- Calculation happens only on the server, in `crates/core`: pure functions without database access, fully covered by Rust tests. No WASM, no second implementation in the app.
- The Kaufland parser works on text lines and is testable separately from Tesseract.
- The link code in the path is the only authorization. Every endpoint checks that the requested objects belong to the group.
- Within v1 the contract `docs/api/v1.yaml` changes only by adding.
- With a connection every answer comes fresh from the server. Without the server there is only away mode: last state of the balances, queue a photo, queue an entry. Everything else needs the server.
- Data lives exclusively under `/data` in the container (`./data` on the host, excluded from Git): database and receipt images.
- Indentation: 4 spaces (Oxfmt, rustfmt). YAML files and the Dockerfile use 2.

## Commands

| Purpose                                              | Command                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| Server for development (port 8000, data in `./data`) | `cargo run -- migrate && cargo run`                                      |
| Rust tests (calculation core, recognition, server)   | `cargo test --workspace`                                                 |
| Single Rust test                                     | `cargo test -p splitti-core <name>` or `cargo test --test <file> <name>` |
| Rust lint                                            | `cargo clippy --workspace --all-targets -- -D warnings`                  |

The commands of the app are in `web/AGENTS.md`.
