# Abschlussbericht Version 0.3

Stand: 4.12.2026, Zweig `rust`. Splitti ist nach Issue #9 neu aufgebaut: ein Server in Rust (Laravel Rust 0.1.6, JSON-API unter `/api/v1`) und eine React-App, die als PWA installierbar ist und ohne Server startet. Alle Meilensteine sind abgenommen. `main` ist unberührt; das Zusammenführen entscheidet der Besitzer.

Dieser Bericht hält fest, was erreicht ist, was entschieden wurde, wie die Texterkennung an den drei Testzetteln abschneidet und was sich nur am echten Gerät prüfen lässt.

## Stand je Meilenstein

| Nr. | Meilenstein | Abnahme laut Issue | Ergebnis | Commit |
| --- | --- | --- | --- | --- |
| M0 | Probelauf | Image läuft, `/up` antwortet, Testfoto wird von Tesseract gelesen, Probe-App installierbar und offline | bestanden, „weiter“ (`docs/PROBELAUF.md`). Die zwei offenen Punkte sind erledigt: Der Workflow baut und legt ab, und das Gerüst stammt aus der CLI | `ded08c0`, `c8068cd` |
| M1 | Gerüst | Ein Befehl startet den Container, Migrationen laufen beim Start, `cargo test`, `cargo clippy` und die Typprüfung der App sind grün | erfüllt: `docker compose up -d` startet das Image aus der Registry, Status „healthy“, Migrationen laufen im Startskript vor dem Server; CI mit Tests, Lint und Image-Bau | `2f87b08` |
| M2 | Rechenkern | Alle Fälle aus `core-split`, `core-balances`, `core-settle` und `money` als Rust-Tests, einschließlich der Zufallsbelege; Zettel A stimmt auf den Cent | erfüllt: `crates/core`, 53 Tests. Die Zufallsläufe sind über Prüfsummen gegen das TypeScript-Original festgenagelt | `4f9ae99` |
| M3 | Vertrag + API v1 | `api-groups`, `api-receipts`, `api-payments` grün mit angepasstem Pfad; Vertragstest grün; Objekte fremder Gruppen nicht erreichbar; gleicher Schlüssel legt nichts doppelt an | erfüllt: `docs/api/v1.yaml`, acht Tabellen, erzeugte Typen. Der Vertragstest ruft jeden Endpunkt auf und prüft jede Antwort gegen die Datei | `282d8ff` |
| M4 | OCR-Port | Text-Vorlagen ergeben exakt `*.expected.json`; Fotos A, B, C mindestens 6 von 6, 14 von 14, 11 von 12; neuer Bericht | erfüllt: 6 von 6, 14 von 14, 11 von 12; `docs/OCR-BERICHT-0.3.md` | `27d1c64` |
| M5 | React-App | `groups`, `receipts`, `balances`, `scan-camera`, `smoke` grün gegen die neue App, auf den Cent | erfüllt: alle 49 Fälle dieser fünf Dateien laufen, keiner entfernt | `2a96945` |
| M6 | Unterwegs + PWA | Ohne Netz: Salden sichtbar, Foto und Eintrag vorgemerkt. Mit Netz: beides genau einmal in der Gruppe, auch bei abgebrochenem und wiederholtem Upload. Keine Installationshindernisse | erfüllt (`web/e2e/unterwegs.spec.ts`, `web/e2e/pwa.spec.ts`) | `026b916` |
| M7 | Abschluss | Ein Update behält die Daten; Bericht | erfüllt, siehe „Update-Probe“ | dieser Commit |

Zahlen zum Schluss:

- 197 Rust-Tests: Rechenkern 53, Texterkennung 124 (mit echtem Tesseract an den drei Fotos), Server 20
- 132 Browser- und API-Tests (Playwright, Handy-Format 390 × 844) in 14 Dateien, dreimal hintereinander ohne Wackler; 23 Unit-Tests der App (Vitest)
- Image: 236 MB. Der Workflow „Image“ braucht auf GitHub 4 bis 6 Minuten, mit warmem Cache rund eine Minute; die CI 4,5 bis 7,5 Minuten
- Erkennung im Container auf dem Entwicklungsrechner: rund 2 Sekunden je Zettel

## Was gebaut wurde

- **Server** (`src/`): Routen in `src/routes/api.rs`, je Ressource ein Handler unter `src/http/handlers/`, die Logik unter `src/actions/`. Jeder Handler lädt zuerst Gruppe und handelndes Mitglied über den Link-Code (`src/http/context.rs`). Jeder Fehler unter `/api/` hat die Form `{ error, message }` mit deutschem Satz.
- **Rechenkern** (`crates/core`): Aufteilung, Rundung, Salden, Begleichen, Geldbeträge. Keine Abhängigkeiten, keine Datenbank. Die App rechnet nichts selbst.
- **Texterkennung** (`crates/ocr`): Vorverarbeitung, Zerlegung, Tesseract als externes Programm, Zeilenbildung, Kaufland-Parser. Der Parser arbeitet auf Textzeilen und ist ohne Tesseract testbar.
- **App** (`web/`): die elf Screens aus 0.2 auf Vite und React Router, dazu „Unterwegs“ mit „Foto vormerken“ und „Eintrag vormerken“ und der Abschnitt „Vorgemerkte Zettel“ in der Gruppenübersicht.
- **Betrieb**: GitHub Actions baut bei jedem Push das Image und legt es unter `ghcr.io/semmelsamu/splitti` ab. Auf dem Server reicht `docker compose up -d`; zur Laufzeit läuft kein Node.

## Update-Probe

Geprüft mit den Images aus der Registry, so wie der Home-Server sie lädt: Container mit dem Image von M5 gestartet, Gruppe, Beleg und einen Scan angelegt; dann `docker compose pull` und `docker compose up -d` mit dem Image von M6; danach `docker compose down` und wieder `up`.

- Gruppe, Salden, Belege und Verlauf sind nach dem Update und nach `down`/`up` Zeichen für Zeichen gleich.
- Der Container meldet „healthy“; „No pending migrations found“ beim zweiten Start.
- Der Prozess läuft unter dem Besitzer von `./data`; alle Dateien dort gehören diesem Benutzer.

## Entscheidungen

Alle Entscheidungen stehen mit Begründung in `docs/DECISIONS.md`, Abschnitt „Neuaufbau auf Laravel Rust“ (Nr. 106 bis 162). Die wichtigsten:

| Thema | Entscheidung | Nr. |
| --- | --- | --- |
| Aufbau | Rust im Wurzelverzeichnis, React-App in `web/`, Rechenkern und Erkennung als eigene Crates | 106, 108 |
| Router | React Router 8 als Bibliothek im Browser | 107, 132 |
| Fehlerform | Ein eigener Fehlertyp und ein Haken, der jede Fehlerantwort unter `/api/` umschreibt | 110 |
| Eingaben | Von Hand geprüft statt mit `#[laravel::input]`, damit die deutschen Sätze aus 0.2 und die Form des Vertrags stimmen | 118 |
| Datenbank | SQL über `db::query!`, WAL, genau eine Verbindung (SQLite meldete sonst unter Last „locked“) | 111, 119, 122 |
| Umfang gegenüber 0.2 | Gruppenbild bleibt; Spliit-Import, Snapshot und das vorgemerkte Foto als gespeicherter Beleg entfallen | 116, 117 |
| Idempotenz | Tabelle `idempotency_keys`; nur Erfolge werden gemerkt, damit sich eine abgelehnte Vormerkung berichtigen und unter ihrem Schlüssel erneut senden lässt | 120, 130 |
| Scan | Erkennung im selben Prozess, eine gleichzeitig, kein Queue-Worker („ein Prozess, ein Port“) | 126 |
| Unterwegs | Drei Ablagen in IndexedDB: letzter Stand, Vormerkungen, erkannte Zettel; sonst wird nichts zwischengespeichert | 143 |
| Neue Version | Der neue Service Worker wartet, bis im Hinweis „Aktualisieren“ getippt wird | 159 |

Abweichungen von Hinweisen des Issues, jeweils begründet: keine Warteschlange „database“ für den Scan (Nr. 126), keine `#[laravel::input]`-Structs (Nr. 118). Beide Hinweise standen unter „prüfen, nicht voraussetzen“.

## Ergebnis der Texterkennung

Messlatte war `docs/OCR-BERICHT.md` aus 0.2. Der neue Bericht `docs/OCR-BERICHT-0.3.md` wird mit `cargo run --release -p splitti-ocr --example report` erzeugt.

| Zettel | Positionen erkannt | Beträge wie im Test gezählt | Zettelsumme | Datum |
| --- | --- | --- | --- | --- |
| A | 6 von 6 | 6 von 6 | 11,63 richtig | keines, wie erwartet |
| B | 14 von 14 | 14 von 14 | 30,22 richtig | 2026-10-27 richtig |
| C | 12 von 12 | 11 von 12 | 28,29 richtig | 2026-11-09 richtig |

- Bei Zettel C wird wie in 0.2 ein von Hand eingerahmter Preis falsch gelesen (11,54 statt 1,54); die Summenprüfung zeigt die Abweichung an. Gegen die abgetippte Vorlage gezählt sind es 9 von 12, weil die Vorlage in zwei Zeilen vom Foto abweicht; auch das ist der Stand aus 0.2.
- Die drei Text-Vorlagen ergeben über den Parser exakt `*.expected.json`.
- Graustufenbild und Tintenmaske der drei Fotos sind bytegleich zur alten Pipeline; die Skalierung von sharp ist dafür in Rust nachgebaut (Nr. 128).

## Was sich nicht automatisch prüfen ließ

Offen nach dem Lauf, am echten Gerät und am echten Server zu prüfen:

- **Installation als App** auf iPhone und Android über HTTPS am Nginx Proxy Manager. Ohne HTTPS gibt es keinen Service Worker und damit keinen Start ohne Netz.
- **Start im Flugmodus** auf beiden Systemen, auch nach mehreren Tagen ohne Öffnen. iOS kann den Speicher von Web-Apps räumen; die App bittet den Browser, ihn zu behalten, ob iOS dem folgt, ist offen.
- **Kamera im Unterwegs-Modus**, besonders in der installierten App auf dem iPhone, und die **Größe vorgemerkter Fotos** im Gerätespeicher. Fotos werden nicht verkleinert und bleiben auf dem Gerät, bis der Beleg gespeichert ist.
- **Senden beim Heimkommen**: Getestet ist der Wechsel im Browser. Ob das Handy im WLAN zu Hause die Ereignisse zuverlässig meldet, zeigt sich am Gerät; sonst greift die Probe alle 8 Sekunden bei offener App.
- **Dauer der Erkennung auf dem i5**, auch wenn mehrere vorgemerkte Fotos nacheinander hochgehen, und ob der Proxy große Uploads durchlässt (`client_max_body_size`, siehe README).
- **Erkennung an neuen Zetteln und an echten Handyfotos.** Fotos über 2000 Pixel werden anders verkleinert als in 0.2 (Nr. 129); die drei Testfotos sind kleiner. An künstlich vergrößerten Testzetteln lesen alte und neue Pipeline ähnlich gut, mit Fehlern an verschiedenen Stellen.
- **Der Hinweis „Neue Version verfügbar“ nach einem echten Update.** Der Test führt den wartenden Service Worker über einen zweiten Skriptpfad herbei, nicht über ein neues Image.
- **Sichtbarkeit des Pakets in der Registry.** Vom Entwicklungsrechner ließ sich das Image laden; ob der Home-Server dafür `docker login ghcr.io` braucht, hängt an der Einstellung des Pakets bei GitHub (README, „Installation“).

Eingeschränkt geprüft:

- Der abgebrochene Upload ist im Test eine Anfrage, die den Server erreicht und deren Antwort verworfen wird. Ein echtes Funkloch oder ein Absturz der App mitten im Upload verhält sich für den Server gleich, ist aber so nicht nachgestellt.
- Der erste CI-Lauf mit den Fototests schlug auf GitHub fehl, weil Tesseract dort ins Zeitlimit lief. Seit Tesseract mit einem Thread läuft (Nr. 142), ist die CI grün; der Stand von M4 selbst (`27d1c64`) ist auf GitHub deshalb rot, lokal war er grün.

## Hinweise für den Besitzer

- Zusammenführen: `rust` enthält die ganze neue Version; `main` ist auf dem Stand von 0.2. Nach dem Zusammenführen baut der Workflow `latest` aus `main`.
- Die Daten von 0.2 werden nicht übernommen (laut Issue gibt es keine echten Daten). Die Datenbank heißt jetzt `data/splitti.sqlite`; eine alte `data/splitti.db` wird nicht gelesen.
- `docs/PLAN.md` beschreibt weiter Version 0.2 und gilt nur noch für die Aufteilungsregeln, „Gruppen und Zugriff“ und „Texterkennung im Detail“. `tests/fixtures/spliit/` liegt unverändert da und wird nicht mehr gebraucht.
- Laravel Rust ist eine 0.x-Beta und auf `=0.1.6` festgeschrieben. Ein Versionssprung ist eine eigene Aufgabe: Die App benutzt vom Framework Routing, Middleware, die Fehlerbehandlung, `db::query!`, Migrationen und die Test-Helfer.
