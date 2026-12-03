# Übergabe: Issue #9

Für den nächsten Agenten. Vorgabe ist Issue #9 (`gh issue view 9`); es ersetzt `docs/PLAN.md` überall dort, wo sich beide widersprechen. `CLAUDE.md` beschreibt Aufbau, Regeln und Befehle der neuen Version. Entscheidungen stehen in `docs/DECISIONS.md` ab Nr. 106.

## Stand

| Nr. | Meilenstein | Stand |
| --- | --- | --- |
| M0 | Probelauf | bestanden, siehe `docs/PROBELAUF.md` |
| M1 | Gerüst | fertig |
| M2 | Rechenkern | fertig: `crates/core`, 53 Tests |
| M3 | Vertrag + API v1 | fertig |
| M4 | OCR-Port | fertig: `crates/ocr`, 124 Tests, Fotos 6/6, 14/14, 11/12; Bericht `docs/OCR-BERICHT-0.3.md` |
| M5 | React-App | fertig: elf Screens in `web/`, 111 Browser- und API-Tests, 11 Unit-Tests |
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

## M4: was steht

- `crates/ocr` (`splitti-ocr`): Vorverarbeitung, Zerlegung, Tesseract über `std::process::Command`, Zeilenbildung, Kaufland-Parser. Einstieg ist `recognize_receipt(bytes, &OcrConfig)`; der Parser allein ist `parse_kaufland_receipt(zeilen)`.
- `src/actions/scans.rs` und `src/http/handlers/scans.rs`: `POST …/scan` und `GET …/scan/:imageId`. Eine Erkennung gleichzeitig, im selben Prozess (Nr. 126), mit `Idempotency-Key` (Nr. 130).
- Tests: `cargo test -p splitti-ocr` (braucht `tesseract`), `web/e2e/api-scan.spec.ts`, Scan im Vertragstest und im Idempotenz-Test.
- Offen für echte Geräte: Erkennung an großen Handyfotos (Nr. 129).

## M5: was steht

- `web/src/app/App.tsx`: Routen mit React Router 8 (`BrowserRouter`, `/g/:token` als Eltern-Route, die die Gruppe einmal lädt: `group.tsx`).
- `web/src/app/api.ts`: einziger Weg zum Server, nur `/api/v1`, Typen aus `web/src/api/v1.d.ts` (Aliase in `api-types.ts`).
- `web/src/app/connection.ts`: ob der Server antwortet (Probe an `/up`, jede Anfrage meldet ihr Ergebnis). `web/src/components/OfflineBar.tsx` zeigt den Hinweis „Keine Verbindung zum Server. Bist du im Heimnetz?“ unter jeder Titelleiste.
- Gerätespeicher: `device.ts` (localStorage: bekannte Gruppen, eigenes Mitglied), `draft.ts` (sessionStorage: Entwurf eines Belegs).
- Keine Rechenlogik in der App; sie zeigt `shares`, `balances`, `transfers` aus den Antworten.
- Tests: `web/e2e/{groups,receipts,balances,scan-camera,smoke}.spec.ts` aus 0.2, `npm test` (Vitest) für `draft` und die Farbpalette.

## Was noch unter `legacy/` liegt

Nur noch `legacy/tests/e2e/{offline,pwa,background-sync}.spec.ts`: die Offline-Tests aus 0.2 als Vorlage für M6. Der Ordner wird mit M6 gelöscht.

## Hinweise

- Lokal baut Cargo in ein gemeinsames Verzeichnis (`.cargo/config.toml`, `build-dir`); das fertige Binary liegt trotzdem unter `target/`.
- Die Rust-Tests des Servers fragen die App-Hülle ab und brauchen deshalb `public/index.html` (`npm run build` in `web/`).
- Die Doku des Frameworks liegt im Crate: `~/.cargo/registry/src/*/laravel-rust-0.1.6/docs/`.
