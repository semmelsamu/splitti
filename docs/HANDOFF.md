# Übergabe: Issue #9

Für den nächsten Agenten. Vorgabe ist Issue #9 (`gh issue view 9`); es ersetzt `docs/PLAN.md` überall dort, wo sich beide widersprechen. `CLAUDE.md` beschreibt Aufbau, Regeln und Befehle der neuen Version. Entscheidungen stehen in `docs/DECISIONS.md` ab Nr. 106.

## Stand

| Nr. | Meilenstein | Stand |
| --- | --- | --- |
| M0 | Probelauf | bestanden, siehe `docs/PROBELAUF.md` |
| M1 | Gerüst | fertig |
| M2 | Rechenkern | offen |
| M3 | Vertrag + API v1 | offen |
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

## Was noch unter `legacy/` liegt

Alles alte TypeScript. Der Ordner wird nach und nach geleert und am Ende gelöscht:

- Ausgangspunkt für die React-App (M5): `legacy/src/app/screens/`, `legacy/src/components/`, `legacy/src/app/draft.ts`, `legacy/src/app/device.ts`, `legacy/src/app/format.ts`, `legacy/src/shared/member-colors.ts`, `legacy/src/shared/item-kind.ts`, `legacy/src/styles/`, `legacy/public/`, `legacy/tests/e2e/`.
- Vorlage für den Port, danach entfernen: `legacy/src/core/` (M2), `legacy/src/ocr/` (M4), `legacy/src/server/`, `legacy/src/pages/api/`, `legacy/src/shared/api-types.ts` (M3), dazu `legacy/tests/unit/`.

Die Screens importieren Dateien, die gelöscht sind (`api.ts`, `group.tsx`, `paths.ts`, `members.ts`, `connection.ts`, `share.ts`, `App.tsx`). Wer sie als Vorlage braucht: `git show main:src/app/<datei>`. Dasselbe gilt für `scripts/` und `playwright.config.ts`.

## Hinweise

- Lokal baut Cargo in ein gemeinsames Verzeichnis (`.cargo/config.toml`, `build-dir`); das fertige Binary liegt trotzdem unter `target/`.
- Die Rust-Tests des Servers fragen die App-Hülle ab und brauchen deshalb `public/index.html` (`npm run build` in `web/`).
- Die Doku des Frameworks liegt im Crate: `~/.cargo/registry/src/*/laravel-rust-0.1.6/docs/`.
