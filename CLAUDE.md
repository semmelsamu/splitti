# Splitti

> **Stand 3.12.2026, Zweig `rust`:** Splitti wird nach Issue #9 auf Laravel Rust und eine React-PWA neu aufgebaut. Die alte App ist auf diesem Zweig entfernt; alles unterhalb dieses Hinweises beschreibt noch Version 0.2 und wird in Meilenstein M1 neu geschrieben. Zuerst `docs/HANDOFF.md` lesen. Das Laravel-Rust-Gerüst liegt unverändert im Wurzelverzeichnis; für Framework-Fragen `AGENTS.md` und die Skills unter `.agents/skills/` benutzen.

Selbst gehostete Kostenaufteilungs-App für WGs: Kassenzettel scannen, Positionen per Antippen auf Mitglieder verteilen, Salden ausgleichen. Läuft als ein Docker-Container im Heimnetz. Der Server ist von außen nicht erreichbar; unterwegs zeigt die App den gemerkten Stand und merkt Fotos vor.

## Maßgebliche Unterlagen

- `docs/PLAN.md` ist die Vorgabe für Umfang, Regeln, Technik-Stack, Datenbankschema, API und Meilensteine. Bei Widerspruch zwischen Plan und Wireframe gilt der Plan.
- `docs/DECISIONS.md` hält fest, was der Plan offen ließ und was nachträglich vorgegeben wurde. Wo eine nachträgliche Vorgabe dem Plan widerspricht (offene Positionen, Offline-Betrieb), gilt sie; der Plan ist nicht umgeschrieben.
- `docs/wireframes/*.html` legen Aufbau, Inhalte und deutsche Texte der neun Screens fest (Handy-Format 390 × 844).
- `docs/compose.vorlage.yaml` zeigt, wie die Compose-Datei samt Platzhalter für das Proxy-Netzwerk aussehen soll.
- `tests/fixtures/receipts/` enthält drei Kaufland-Zettel als Foto, als abgetippte Textzeilen und als erwartetes Ergebnis.
- `tests/fixtures/spliit/` enthält eine echte Exportdatei aus Spliit und die Salden, die Spliit dazu anzeigt (Testmaterial für den Import).

## Arbeitsweise

- Die sieben Meilensteine aus dem Plan der Reihe nach durcharbeiten, ohne Rückfrage, bis die App fertig ist.
- Wird eine Abnahme nicht grün: andere Lösungswege probieren. Erst anhalten, wenn wirklich kein Weg mehr bleibt, und dann genau beschreiben, woran es hängt.
- Nach jedem Meilenstein: alle Tests grün, dann auf den Hauptzweig committen. Issues sind freiwillig.
- Lücken im Plan selbst entscheiden und mit Begründung in `docs/DECISIONS.md` festhalten.
- Tests nie abschwächen oder überspringen, um grün zu werden.
- Nichts außerhalb des Plans bauen: keine Konten, kein Zugriff von außen, keine Cloud-Dienste, keine Telemetrie.

## Feste Regeln im Code

- Geldbeträge sind ganze Cent (Integer), nie Kommazahlen.
- Aufteilung, Rundung, Salden und Begleichen sind reine Funktionen ohne Datenbankzugriff und vollständig mit Vitest getestet.
- Der Kaufland-Parser arbeitet auf Textzeilen und ist von Tesseract getrennt testbar.
- Der Import aus Spliit (`src/import/spliit.ts`) rechnet die geparste Exportdatei als reine Funktion um; die Datenbank schreibt nur `src/server/import.ts`. Was er anlegt, muss die Prüfungen der normalen Endpunkte bestehen.
- Der Link-Code im Pfad ist die einzige Berechtigung; jeder Endpunkt prüft, dass angefragte Objekte zur Gruppe gehören.
- Oberfläche und Meldungen sind auf Deutsch; Code, Bezeichner und Commits auf Englisch.
- Daten liegen ausschließlich unter `/data` im Container (`./data` auf dem Host, von Git ausgenommen).
- Bausteine der Oberfläche liegen unter `src/components/`, eine Datei pro Komponente; Screens, Router und Gerätespeicher unter `src/app/`.
- Icons kommen aus `lucide-react`, nicht als eigene SVG-Pfade.
- Mit Verbindung kommt jede Antwort frisch vom Server. Nur wenn er nicht antwortet, zeigt die App, was das Gerät sich gemerkt hat (IndexedDB, `src/app/answers.ts`), und sagt, von wann es ist. Ändern braucht immer den Server; einzige Ausnahme sind vorgemerkte Fotos (`src/app/outbox.ts`).
- Wie vorgemerkte Fotos gesendet werden, steht einmal in `src/shared/outbox-core.js`: reines JavaScript ohne Importe und ohne DOM, weil die Seite die Datei importiert und der Service Worker sie vorangestellt bekommt. Was das Gerät vergibt (die Kennung des Fotos), macht wiederholtes Senden folgenlos.
- Ein Endpunkt, der einen Upload annimmt, liest ihn zu Ende, bevor er antwortet, auch bei einer Ablehnung.
- Einrückung: 4 Leerzeichen (Biome); YAML-Dateien und das Dockerfile bleiben bei 2.

## Betrieb (Zielbild)

- Installation: `docker compose up -d --build` im Repo-Ordner.
- Update: `git pull && docker compose up -d --build`; Daten bleiben erhalten, auch nach `docker compose down`.
- Migrationen laufen beim Start automatisch.

## Abschluss

Am Ende steht im README die Anleitung für Installation, Update, Sicherung und das Eintragen des Proxy-Netzwerks. Dazu ein Bericht `docs/ABSCHLUSS.md`: Stand je Meilenstein, getroffene Entscheidungen, Ergebnis der Texterkennung an den drei Fotos, und was sich nicht automatisch prüfen ließ (Kamera am echten Handy, HTTPS über den Proxy, Erkennung an neuen Zetteln).

## Befehle

Voraussetzungen für Entwicklung und Tests: Node.js ab 22.23 (im Container läuft Node 26) und das Programm `tesseract` (Paket `tesseract-ocr` bzw. `tesseract`). Das deutsche Sprachmodell liegt im Repo unter `tessdata/`. Einmalig: `npm install` und `npx playwright install chromium`.

| Zweck | Befehl |
| --- | --- |
| Entwicklungsserver (http://localhost:3000, Daten in `./data`) | `npm run dev` |
| Lint und Formatprüfung (Biome) | `npm run lint` |
| Format und sichere Lint-Korrekturen anwenden | `npm run format` |
| Typprüfung (TypeScript strikt, inkl. Astro-Dateien) | `npm run check` |
| Unit-Tests (Vitest: Rechenkern, Parser, Serverlogik) | `npm test` |
| Browser-Tests (Playwright; baut vorher, eigener Port 4317, Daten in `.tmp/`) | `npm run test:e2e` |
| Alles vor einem Commit | `npm run test:all` |
| Produktions-Build nach `dist/` | `npm run build` |
| Build starten (Migrationen laufen zuerst) | `npm start` |
| Neue Migration aus `src/server/db/schema.ts` erzeugen | `npm run db:generate -- --name <name>` |
| Texterkennung an den drei Testfotos laufen lassen und `docs/OCR-BERICHT.md` schreiben | `npm run ocr:report` |
| App-Icons aus der Zeichnung in `scripts/generate-icons.mjs` neu erzeugen | `npm run icons` |
| Container bauen und starten | `docker compose up -d --build` |

Hinweise:

- `npm run format` nur über die Quellordner laufen lassen (so ist Biome eingestellt); `docs/` und `tests/fixtures/` sind Vorgaben und bleiben unverändert.
- Einzelner Unit-Test: `npx vitest run tests/unit/<datei>.test.ts`. Einzelner Browser-Test: `npx playwright test tests/e2e/<datei>.spec.ts` (vorher `npm run build`).
