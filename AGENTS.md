# Splitti

Self-hosted cost-splitting app for shared flats: scan receipts, assign items to members with a tap, settle balances. Runs as one Docker container in the home network. Nobody can reach the server from outside the home network. Away from home, the app shows the last known balances and queues photos and entries.

Version 0.3 is the rebuild after Issue #9. The server is **Laravel Rust as a pure JSON API**. In front of it is a **React app (Vite+, React Router)** in `web/`. You can install the app as a PWA, and it starts without the server.

## Language

- Everything is in English with American spelling (color, behavior, canceled, recognize): interface texts, API error messages, docs, READMEs, comments, identifiers and commits.
- Amounts and dates keep the German format in the interface: `12,34 €`, `05.12.2026`.
- These exceptions stay German:
  - receipt content: the Kaufland receipts in `tests/fixtures/`, the keywords that the Kaufland parser recognizes (such as "Summe" or "Pfandartikel"), and receipt lines quoted in docs
  - the German Tesseract model
  - Issue #9 on GitHub. The owner wrote it in German. Do not edit it.
- Load the `asd-ste100` skill before writing or changing English text, and apply it: Strict mode for API error messages, interface messages and instructions for agents. STE-flavored mode for docs, READMEs, comments and commit messages. `python3 .agents/skills/asd-ste100/scripts/ste-lint.py <file>` checks the structural rules.

## Authoritative documents

- **Issue #9** (`gh issue view 9`, in German) is the specification for scope, architecture, API contract, away mode and milestones. It replaces `docs/PLAN.md` where the two contradict each other.
- `docs/PLAN.md` still applies to the split rules, "Groups and access" and "Text recognition in detail".
- `docs/DECISIONS.md` records what the specifications left open. The section "Rebuild on Laravel Rust" and the sections after it apply to this version. The older sections describe the behavior of 0.2.
- `docs/HANDOFF.md` describes the current state for the next agent.
- `docs/api/v1.yaml` is the API contract (OpenAPI).
- `tests/fixtures/receipts/` contains three Kaufland receipts as photo, as typed text lines and as expected result. `docs/OCR-REPORT.md` is the benchmark for recognition.

## Structure

| Location | Content | More rules |
| --- | --- | --- |
| `src/`, `database/migrations/` | The server (Laravel Rust) and its migrations | `src/AGENTS.md` |
| `crates/core/` | Calculation core: split, rounding, balances, settle up, money amounts | |
| `crates/ocr/` | Text recognition and the Kaufland parser | |
| `tests/` | The server's feature tests and the specifications under `tests/fixtures/` | `src/AGENTS.md` |
| `web/` | The React app. It builds to `public/`, and the Rust server delivers it | `web/AGENTS.md` |

## Way of working

- If an acceptance check does not turn green: try other approaches. Only stop when there really is no way left, and then describe exactly where it is stuck.
- Never weaken or skip tests to turn green. `tests/fixtures/` stays unchanged.
- Decide gaps yourself and record them with reasons in `docs/DECISIONS.md`.
- Build nothing outside the specification: no accounts, no access from outside, no cloud services, no telemetry.
- Before a commit, a push or a release, read `docs/agents/delivery.md`. Push only when the owner tells you to.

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

| Purpose | Command |
| --- | --- |
| Server for development (port 8000, data in `./data`) | `cargo run -- migrate && cargo run` |
| Rust tests (calculation core, recognition, server) | `cargo test --workspace` |
| Single Rust test | `cargo test -p splitti-core <name>` or `cargo test --test <file> <name>` |
| Rust lint | `cargo clippy --workspace --all-targets -- -D warnings` |

The commands of the app are in `web/AGENTS.md`.
