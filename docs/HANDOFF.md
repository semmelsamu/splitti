# Übergabe: Issue #9, Stand nach dem Probelauf

Für den nächsten Agenten. Vorgabe ist Issue #9 (`gh issue view 9`); es ersetzt `docs/PLAN.md` überall dort, wo sich beide widersprechen. `CLAUDE.md` beschreibt noch Version 0.2 und wird in M1 neu geschrieben.

## Stand

- Zweig `rust`, von `main` abgezweigt. Nicht gepusht. `main` ist unberührt.
- **M0 (Probelauf): lokal bestanden, Ergebnis „weiter“.** Einzelheiten und Messwerte in `docs/PROBELAUF.md`. Offen: der Workflow `.github/workflows/image.yml` ist ungetestet (kein Push).
- **Alte App entfernt.** Astro, Drizzle, Eigenbau-Router, Service Worker, Spliit-Import, Gerätespeicher, Dockerfile, Compose-Datei, npm-Projekt und alte CI sind gelöscht. Es gibt im Wurzelverzeichnis derzeit kein lauffähiges Projekt.
- M1 bis M7: nicht begonnen.

## Vor dem Weiterarbeiten: Sache des Besitzers

Der Besitzer installiert Laravel Rust selbst. Nicht selbst installieren, nicht das Installationsskript ausführen. Nötig sind:

1. Rust ab 1.99 (`rustup update stable`; lokal war 1.96 aktiv).
2. Die neue Laravel-CLI und das Gerüst (`laravel new <name> --rust`). Auf dem Rechner liegt unter `~/.config/composer/vendor/bin/laravel` der alte Composer-Installer, der `--rust` nicht kennt (PATH-Konflikt, siehe `docs/installation.md` im Crate).

Wo das Gerüst liegt, wenn es da ist, beim Besitzer erfragen oder im Repo nachsehen. Erst dann M1 beginnen.

## Was noch im Repo liegt

Das Wurzelverzeichnis ist frei für das Laravel-Gerüst (`src/`, `public/`, `database/`, `tests/*.rs`) und für das neue Frontend. Mit dem Gerüst kollidieren nur noch `CLAUDE.md`, `README.md`, `.gitignore`, `.env` und `.github/workflows/`; beim Zusammenführen von Hand abgleichen.

Unverändert als Vorgabe: `docs/wireframes/`, `tests/fixtures/receipts/`, `tessdata/`, `docs/OCR-BERICHT.md`, `docs/DECISIONS.md`, `docs/PLAN.md`, `docs/compose.vorlage.yaml`. `tests/fixtures/spliit/` liegt noch da (Vorgaben unter `tests/fixtures/` werden nicht verändert), wird aber nicht mehr gebraucht: es gibt keinen Import.

Alles alte TypeScript liegt unter `legacy/`. Der Ordner wird nach und nach geleert und am Ende gelöscht:

- Ausgangspunkt für die React-App (M5): `legacy/src/app/screens/`, `legacy/src/components/`, `legacy/src/app/draft.ts`, `legacy/src/app/device.ts`, `legacy/src/app/format.ts`, `legacy/src/shared/member-colors.ts`, `legacy/src/shared/item-kind.ts` (wird von `draft.ts` gebraucht), `legacy/src/styles/`, `legacy/public/` (Manifest, Icons), `legacy/tests/e2e/` (Abnahme für API und Oberfläche).
- Vorlage für den Port, nach dem Port entfernen: `legacy/src/core/`, `legacy/src/ocr/`, `legacy/src/server/`, `legacy/src/pages/api/`, `legacy/src/shared/api-types.ts` (Formen für `docs/api/v1.yaml`), dazu `legacy/tests/unit/` (Rechenkern, Parser, OCR, Serverlogik).

Die Screens importieren Dateien, die gelöscht sind (`api.ts`, `group.tsx`, `paths.ts`, `members.ts`, `connection.ts`, `share.ts`, `App.tsx`). Wer sie als Vorlage braucht: `git show main:src/app/<datei>`. Dasselbe gilt für `Dockerfile`, `docker/entrypoint.sh`, `compose.yaml`, `playwright.config.ts`, `scripts/` und `biome.json`.

Vorschlag für den Aufbau (nicht entschieden, gehört in `docs/DECISIONS.md`): Rust im Wurzelverzeichnis nach Laravel-Konvention, die React-App in einem eigenen Ordner `web/` mit eigener `package.json`, die nach `public/` baut. So ist es in der Probe gelöst.

## Die Probe (`probe/`)

Wegwerf-Code, der zeigt, dass es geht; in M1 in das echte Gerüst übernehmen und dann löschen. Brauchbar daraus:

- `probe/Cargo.toml`: `laravel-rust = { version = "=0.1.6", default-features = false, features = ["database-sqlite"] }` kompiliert ohne Inertia.
- `probe/src/app.rs`: Routing mit `/up`, `TrustHosts` entfernt.
- `probe/src/http/handlers/app_shell.rs` und `probe/src/routes/web.rs`: `index.html` für jeden App-Pfad.
- `probe/src/http/handlers/probe_scans.rs`: Upload, Tesseract über `laravel::process`, `db::query!`.
- `probe/Dockerfile`, `probe/docker/entrypoint.sh`, `probe/compose.yaml`: drei Stufen (Node, Rust, Debian mit Tesseract), Schlüssel und Migrationen beim Start, Besitzer von `/data`. Der Build-Kontext ist das Repo-Wurzelverzeichnis.
- `probe/web/`: Vite 8, React 19, `vite-plugin-pwa` mit eigenem Service Worker (`injectManifest`).
- `probe/pwa-check.mjs`: Installierbarkeit und Offline-Start in Chromium. Braucht `@playwright/test`, das derzeit nirgends installiert ist (das `node_modules` der alten App ist gelöscht).

Probe starten: `docker compose -f probe/compose.yaml up -d --build` (Port 3000, anders über `SPLITTI_PORT`). Der Container der App aus 0.2 ist entfernt, seine Daten unter `./data` sind auf Wunsch des Besitzers gelöscht.

## Bekannte Lücken der Probe

- Session- und XSRF-Cookies auf der App-Hülle; die Web-Middleware muss weg.
- Fehlerform und Sprache: bisher `{ message, errors }` auf Englisch statt `{ error, message }` auf Deutsch.
- Kein Queue-Worker im Container; der Scan-Job (Treiber „database“, eine Erkennung gleichzeitig) braucht einen zweiten Prozess oder einen Worker im selben Prozess.
- `cargo test`, `cargo clippy` und `cargo fmt` sind nie gelaufen (lokal fehlte Rust 1.99).
- Welche Router-Bibliothek die App bekommt, ist nicht entschieden.
