# Übergabe: Issue #9

Für den nächsten Agenten. Vorgabe ist Issue #9 (`gh issue view 9`); es ersetzt `docs/PLAN.md` überall dort, wo sich beide widersprechen. `CLAUDE.md` beschreibt Aufbau, Regeln und Befehle der neuen Version. Entscheidungen stehen in `docs/DECISIONS.md` ab Nr. 106.

## Stand

| Nr. | Meilenstein | Stand |
| --- | --- | --- |
| M0 | Probelauf | bestanden, siehe `docs/PROBELAUF.md` |
| M1 | Gerüst | fertig |
| M2 | Rechenkern | fertig: `crates/core`, 53 Tests |
| M3 | Vertrag + API v1 | fertig bis auf die Scan-Endpunkte (kommen mit M4) |
| M4 | OCR-Port | offen |
| M5 | React-App | offen |
| M6 | Unterwegs + PWA | offen |
| M7 | Abschluss | offen |

## M1: was steht

- Workspace: Server im Wurzelverzeichnis (`splitti`, Bibliothek `app`), `crates/core` und `crates/ocr` als leere Crates, React-App in `web/`.
- `laravel-rust` ist auf `=0.1.6` festgeschrieben, nur `database-sqlite`. Inertia, Auth, `User`, Seeder und die Beispiele des Gerüsts sind entfernt.
- `src/app.rs`: API unter `/api/v1`, App-Hülle für jeden anderen Pfad ohne Web-Middleware (keine Cookies), `/up` als Lebenszeichen.
- `src/support/api_error.rs`: Fehlertyp und der Haken, der jede Fehlerantwort unter `/api/` in `{ error, message }` umschreibt.
- `Dockerfile` (Node-Stufe, Rust-Stufe, Debian mit Tesseract), `docker/entrypoint.sh` (Besitzer von `/data`, Schlüssel, Migrationen), `compose.yaml` mit dem Image aus der Registry und dem Platz für das Proxy-Netzwerk.
- `.github/workflows/ci.yml` (Lint, Typprüfung, Tests, Browser-Tests) und `image.yml` (Image nach `ghcr.io/semmelsamu/splitti`).
- `web/`: Vite, React 19, React Router 8, Tailwind 4, Biome, Playwright; `web/scripts/e2e-server.mjs` startet das gebaute Binary mit frischem Datenordner. Die App selbst ist noch die Probe-Seite.
- Die Probe (`probe/`) ist übernommen und gelöscht.

## M3: was steht

- `docs/api/v1.yaml` ist der Vertrag; `web/src/api/v1.d.ts` wird daraus erzeugt (`npm run api:types`, geprüft mit `npm run api:check`).
- Migration `database/migrations/2026_12_04_000000_create_splitti_tables.rs`: die sieben Tabellen aus 0.2 und `idempotency_keys`.
- `src/http/handlers/` je Ressource, `src/actions/` für die Logik (Gruppen, Mitglieder, Belege, Zahlungen, Salden, Verlauf, Bilder, Idempotenz), `src/support/` für Fehlertyp, Eingabeprüfung, Farben, Zeit. `src/http/context.rs` lädt Gruppe und handelndes Mitglied; jeder Handler beginnt damit.
- Eingaben werden von Hand geprüft (Nr. 118), SQL läuft über `db::query!` (Nr. 119), die Datenbank hat eine Verbindung (Nr. 122).
- Tests: `web/e2e/api-groups`, `api-receipts`, `api-payments` (aus 0.2, Pfad angepasst), `api-idempotency`, `contract` (jede Antwort gegen den Vertrag), dazu `tests/*.rs`.
- Die Scan-Tests aus `api-receipts` liegen bis M4 als `legacy/tests/e2e/api-scan.spec.ts`.

## Was noch unter `legacy/` liegt

Alles alte TypeScript. Der Ordner wird nach und nach geleert und am Ende gelöscht:

- Ausgangspunkt für die React-App (M5): `legacy/src/app/screens/`, `legacy/src/components/`, `legacy/src/app/draft.ts`, `legacy/src/app/device.ts`, `legacy/src/app/format.ts`, `legacy/src/shared/member-colors.ts`, `legacy/src/shared/item-kind.ts`, `legacy/src/styles/`, `legacy/public/`, `legacy/tests/e2e/`.
- Vorlage für den Port, danach entfernen: `legacy/src/ocr/` und `legacy/src/server/scan.ts`, `images.ts` (M4), dazu `legacy/tests/unit/`.

Die Screens importieren Dateien, die gelöscht sind (`shared/api-types.ts`, `api.ts`, `group.tsx`, `paths.ts`, `members.ts`, `connection.ts`, `share.ts`, `App.tsx`). Wer sie als Vorlage braucht: `git show main:src/app/<datei>`. Dasselbe gilt für `scripts/` und `playwright.config.ts`.

## Hinweise

- Lokal baut Cargo in ein gemeinsames Verzeichnis (`.cargo/config.toml`, `build-dir`); das fertige Binary liegt trotzdem unter `target/`.
- Die Rust-Tests des Servers fragen die App-Hülle ab und brauchen deshalb `public/index.html` (`npm run build` in `web/`).
- Die Doku des Frameworks liegt im Crate: `~/.cargo/registry/src/*/laravel-rust-0.1.6/docs/`.
