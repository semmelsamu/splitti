# Splitti

Selbst gehostete Kostenaufteilungs-App für WGs: Kassenzettel scannen, Positionen per Antippen auf Mitglieder verteilen, Salden ausgleichen. Läuft als ein Docker-Container im Heimnetz. Der Server ist von außen nicht erreichbar; unterwegs zeigt die App den letzten Stand der Salden und merkt Fotos und Einträge vor.

Version 0.3 ist der Neuaufbau nach Issue #9: **Laravel Rust als reines JSON-API**, davor eine **React-App (Vite, React Router)**, die als PWA installierbar ist und ohne Server startet.

## Maßgebliche Unterlagen

- **Issue #9** (`gh issue view 9`) ist die Vorgabe für Umfang, Architektur, API-Vertrag, Unterwegs-Modus und Meilensteine. Es ersetzt `docs/PLAN.md`, wo sich beide widersprechen.
- `docs/PLAN.md` gilt weiter für die Aufteilungsregeln, „Gruppen und Zugriff“ und „Texterkennung im Detail“.
- `docs/DECISIONS.md` hält fest, was die Vorgaben offen ließen. Der Abschnitt „Neuaufbau auf Laravel Rust“ gilt für diese Version; die älteren Abschnitte sind Nachschlagewerk für das Verhalten aus 0.2.
- `docs/HANDOFF.md` beschreibt den Stand je Meilenstein für den nächsten Agenten. Nach jedem Meilenstein aktualisieren.
- `docs/api/v1.yaml` ist der API-Vertrag (OpenAPI). Die TypeScript-Typen der App werden daraus erzeugt.
- `docs/wireframes/*.html` legen Aufbau, Inhalte und deutsche Texte der Screens fest (Handy-Format 390 × 844).
- `docs/compose.vorlage.yaml` zeigt den Platzhalter für das Proxy-Netzwerk, der in `compose.yaml` erhalten bleiben muss.
- `tests/fixtures/receipts/` enthält drei Kaufland-Zettel als Foto, als abgetippte Textzeilen und als erwartetes Ergebnis. `docs/OCR-BERICHT.md` ist die Messlatte für die Erkennung.
- Für Laravel Rust nichts raten: `AGENTS.md`, die Skills unter `.agents/skills/` und die Doku im Crate (`.agents/skills/writing-laravel-rust-apps/scripts/docs-path.sh`) benutzen.

## Aufbau

| Ort | Inhalt |
| --- | --- |
| `src/` | Der Server nach Laravel-Konvention: `app.rs` (Routen, Middleware, Fehler), `routes/`, `http/handlers/`, `actions/`, `support/`, `config/`, `jobs/` |
| `database/migrations/` | Migrationen als Rust-Dateien, ins Binary kompiliert, nur vorwärts |
| `crates/core/` | Rechenkern (`splitti-core`): Aufteilung, Rundung, Salden, Begleichen, Geldbeträge. Reine Funktionen, keine Datenbank |
| `crates/ocr/` | Texterkennung (`splitti-ocr`): Vorverarbeitung, Zerlegung, Tesseract-Aufruf, Zeilenbildung, Kaufland-Parser |
| `tests/` | Feature-Tests des Servers (`#[laravel::test]`) und die Vorgaben unter `tests/fixtures/` |
| `web/` | Die React-App mit eigener `package.json`; baut nach `public/` |
| `web/src/components/` | Bausteine der Oberfläche, eine Datei pro Komponente |
| `web/src/app/` | Screens, Router, API-Zugriff, Gerätespeicher (`device.ts`, `draft.ts`, `away-store.ts`), Upload der Vormerkungen (`away-sync.ts`) |
| `web/e2e/` | Playwright-Tests für API und Oberfläche; sie sind die Abnahme |
| `public/` | Die gebaute App (von Git ausgenommen); der Rust-Server liefert sie aus |
| `tessdata/` | Deutsches Sprachmodell für Tesseract |

## Arbeitsweise

- Die Meilensteine aus Issue #9 der Reihe nach durcharbeiten, ohne Rückfrage, bis die App fertig ist.
- Wird eine Abnahme nicht grün: andere Lösungswege probieren. Erst anhalten, wenn wirklich kein Weg mehr bleibt, und dann genau beschreiben, woran es hängt.
- Vor jedem Commit: alle Tests grün. Ein Push auf `main` baut das Image `latest` neu, das der Home-Server holt; gepusht wird deshalb nur auf Anweisung des Besitzers.
- Lücken selbst entscheiden und mit Begründung in `docs/DECISIONS.md` festhalten.
- Tests nie abschwächen oder überspringen, um grün zu werden. `tests/fixtures/` und `docs/wireframes/` bleiben unverändert.
- Nichts außerhalb der Vorgabe bauen: keine Konten, kein Zugriff von außen, keine Cloud-Dienste, keine Telemetrie.

## Feste Regeln im Code

- Geldbeträge sind ganze Cent (Integer), nie Kommazahlen. Zeitpunkte sind ISO-8601 in UTC, Kalenderdaten `JJJJ-MM-TT`.
- Gerechnet wird nur auf dem Server, in `crates/core`: reine Funktionen ohne Datenbankzugriff, vollständig mit Rust-Tests belegt. Kein WASM, keine zweite Implementierung in der App.
- Der Kaufland-Parser arbeitet auf Textzeilen und ist von Tesseract getrennt testbar.
- Der Link-Code im Pfad ist die einzige Berechtigung; jeder Endpunkt prüft, dass angefragte Objekte zur Gruppe gehören.
- Fehler der API haben immer die Form `{ "error": "<code>", "message": "<deutscher Satz>" }` (`src/support/api_error.rs`). Unbekannte Pfade unter `/api/` antworten mit 404 als JSON.
- Der Vertrag `docs/api/v1.yaml` ändert sich innerhalb von v1 nur durch Hinzufügen. Die Typen in `web/src/api/v1.d.ts` werden erzeugt (`npm run api:types`), nie von Hand geschrieben.
- `POST …/receipts`, `POST …/payments` und `POST …/scan` nehmen `Idempotency-Key` an: derselbe Schlüssel in derselben Gruppe liefert die ursprüngliche Antwort und legt nichts neu an.
- Oberfläche und Meldungen sind auf Deutsch; Code, Bezeichner und Commits auf Englisch.
- Daten liegen ausschließlich unter `/data` im Container (`./data` auf dem Host, von Git ausgenommen): Datenbank und Zettelbilder.
- Zur Laufzeit läuft kein Node. Der Rust-Server liefert die gebaute App aus und für jeden App-Pfad die `index.html`.
- Icons kommen aus `lucide-react`, nicht als eigene SVG-Pfade.
- Mit Verbindung kommt jede Antwort frisch vom Server. Ohne Server gibt es nur den Unterwegs-Modus: letzter Stand der Salden, Foto vormerken, Eintrag vormerken. Alles andere braucht den Server.
- Was das Gerät beim Vormerken vergibt (der Schlüssel), macht wiederholtes Senden folgenlos. Das Gerät merkt sich nur drei Dinge in IndexedDB: den letzten Stand je Gruppe, die Vormerkungen und erkannte, noch nicht gespeicherte Zettel. Belege, Verlauf und Bilder werden nicht zwischengespeichert.
- Der Service Worker beantwortet nur Navigationen und die vorab gespeicherte App, nie `/api/` oder `/up`. Eine neue Version übernimmt erst nach „Aktualisieren“.
- Einrückung: 4 Leerzeichen (Biome, rustfmt); YAML-Dateien und das Dockerfile bleiben bei 2.

## Betrieb (Zielbild)

- GitHub Actions (`.github/workflows/release.yml`) baut bei jedem Push auf `main` das Image und legt es als `latest` unter `ghcr.io/semmelsamu/splitti` ab. Ein Tag `vX.Y.Z` auf `main` legt es zusätzlich als `X.Y.Z` ab und erstellt ein GitHub-Release; die Version in `Cargo.toml` muss zum Tag passen. Auf dem Server wird nicht kompiliert.
- Installation: Repo klonen, `docker compose up -d`. Update: `docker compose pull && docker compose up -d`.
- Daten bleiben bei Updates und nach `docker compose down` erhalten. Migrationen laufen beim Start; schlägt eine fehl, startet der Container nicht.
- Der Container läuft unter dem Besitzer von `./data`, nicht als root.

## Befehle

Voraussetzungen: Rust laut `rust-toolchain.toml`, Node.js ab 22.23 und das Programm `tesseract` (Paket `tesseract-ocr` bzw. `tesseract`). Einmalig: `cp .env.example .env`, `cargo run -- key:generate`, in `web/`: `npm install` und `npx playwright install chromium`.

Die Laravel-CLI liegt unter `~/.laravel/bin/laravel`; `laravel` ohne Pfad kann der alte Composer-Installer sein. `cargo run -- <befehl>` geht immer.

| Zweck | Befehl |
| --- | --- |
| Server für die Entwicklung (Port 8000, Daten in `./data`) | `cargo run -- migrate && cargo run` |
| App für die Entwicklung (Port 3000, reicht `/api` an Port 8000 weiter) | `npm run dev` in `web/` |
| Rust formatieren | `cargo fmt --all` |
| Rust-Lint | `cargo clippy --workspace --all-targets -- -D warnings` |
| Rust-Tests (Rechenkern, Erkennung, Server) | `cargo test --workspace` |
| Einzelner Rust-Test | `cargo test -p splitti-core <name>` bzw. `cargo test --test <datei> <name>` |
| Neue Migration | `cargo run -- make:migration <name>` |
| Lint und Format der App prüfen / anwenden (Biome) | `npm run lint` / `npm run format` in `web/` |
| Typprüfung der App | `npm run check` in `web/` |
| Unit-Tests der App (Vitest) | `npm test` in `web/` |
| Typen aus dem Vertrag erzeugen / prüfen | `npm run api:types` / `npm run api:check` in `web/` |
| App bauen (nach `public/`) | `npm run build` in `web/` |
| Browser-Tests (brauchen `cargo build --release` und die gebaute App; Port 4317, Daten in `web/.tmp/`) | `npm run test:e2e` in `web/` |
| Einzelner Browser-Test | `npx playwright test e2e/<datei>.spec.ts` in `web/` |
| Container bauen und starten | `docker compose up -d --build` |

Alles vor einem Commit: `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace && cargo build --release && (cd web && npm run lint && npm run check && npm run api:check && npm test && npm run build && npm run test:e2e)`.
