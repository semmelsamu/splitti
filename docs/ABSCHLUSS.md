# Abschlussbericht

Stand: 12.11.2026. Splitti ist nach `docs/PLAN.md` gebaut; alle sieben Meilensteine sind abgenommen. Dieser Bericht hält fest, was erreicht ist, was entschieden wurde, wie die Texterkennung an den drei Testfotos abschneidet und was sich nicht automatisch prüfen ließ.

## Stand je Meilenstein

| Nr. | Meilenstein | Abnahme laut Plan | Ergebnis | Commit |
| --- | --- | --- | --- | --- |
| 1 | Gerüst | `docker compose up` startet, `/api/health` antwortet, Tests laufen | erfüllt: Container baut und startet, Health-Endpunkt antwortet, Status „healthy“ | `5c0a1b7` |
| 2 | Texterkennung | Parser liefert für die drei Text-Vorlagen genau die erwarteten Positionen; Ergebnis an den echten Fotos steht als Bericht im Repo | erfüllt: Parser-Tests vergleichen streng mit `*.expected.json`; Bericht in `docs/OCR-BERICHT.md` | `d159950` |
| 3 | Rechenkern | Summe der Anteile gleich Belegsumme, Abweichung höchstens ein Cent pro Person, Salden ergeben null, Begleichen bringt alle auf null, Rechenbeispiel Zettel A stimmt | erfüllt, zusätzlich über Zufallsbelege geprüft; die Zahl der Überweisungen ist gegen eine vollständige Suche als minimal geprüft | `d8d7a8e` |
| 4 | Gruppen | Browser-Test: Gruppe anlegen, Link öffnen, Mitglied wählen | erfüllt (`tests/e2e/groups.spec.ts`) | `93a4959` |
| 5 | Belege | Browser-Test: Testzettel hochladen, zuordnen, speichern, ändern, löschen, wiederherstellen | erfüllt mit dem echten Foto von Zettel A und der echten Erkennung (`tests/e2e/receipts.spec.ts`) | `f0b480c` |
| 6 | Salden | Browser-Test: Salden stimmen nach zwei Belegen und einer Zahlung | erfüllt, auf den Cent genau einschließlich Rundungscent (`tests/e2e/balances.spec.ts`) | `1f798d9` |
| 7 | PWA und Abschluss | Installierbarkeit geprüft, alle Tests grün, Anleitung für Installation und Update im README | erfüllt: Manifest, Icons und Service Worker getestet, Chromium meldet keine Installationshindernisse; README mit Installation, Update, Sicherung, Proxy-Netzwerk | `af7037f` |

Zahlen zum Schluss:

- 179 Unit-Tests (Vitest) in 10 Dateien: Rechenkern, Geldbeträge, Kaufland-Parser, Zerlegung in Textfragmente, Zeilenbildung, Erkennung an den drei Fotos, Migrationen
- 79 Browser- und API-Tests (Playwright) in 9 Dateien, im Handy-Format 390 × 844
- `npm run test:all` (Lint, Typprüfung, alle Tests) läuft lokal in unter einer Minute durch
- `npm ci` läuft mit npm 11 und npm 12 ohne Compiler durch (`.npmrc`, Entscheidung Nr. 6)
- 58 Entscheidungen in `docs/DECISIONS.md`

## Was am fertigen Container geprüft wurde

Von Hand am gebauten Image (`docker compose up -d --build`), nicht nur über die Tests:

| Prüfung | Ergebnis |
| --- | --- |
| Bau und Start mit einem Befehl, ohne vorherige Schritte | ja, auch aus einem frischen Klon des Repos: `.env` ist eingecheckt, `data/` wird mitgeliefert |
| `/api/health` | antwortet `{"status":"ok"}`, Container wird „healthy“ |
| Scan von Zettel A über die API des Containers | 6 von 6 Positionen, alle Beträge richtig, Summe 11,63 erkannt, knapp 2 Sekunden auf dem Entwicklungsrechner |
| Daten nach `docker compose down` und erneutem `up -d --build` | Gruppe, Beleg und Zettelbild unverändert vorhanden |
| Sicherung | Kopie von `data/` in einem zweiten Container geöffnet: Beleg vollständig lesbar |
| Dateirechte | Datenbank und Bilder gehören auf dem Host dem Benutzer des Ordners, nicht root; der Prozess im Container läuft unter dessen Benutzer-ID |
| Dauerbetrieb | Neustart-Regel `unless-stopped` gesetzt; `docker compose down` beendet den Container sofort |
| Proxy-Netzwerk | Vorbereitete Stelle einkommentiert und mit einem Test-Netzwerk gestartet: aus dem Netz als `http://splitti:3000` erreichbar, Port am Server weiterhin erreichbar |

## Ergebnis der Texterkennung an den drei Fotos

Erzeugt im Container-Image (Tesseract 5.5.0, deutsches Standardmodell aus `tessdata/`), Einzelheiten Zeile für Zeile in `docs/OCR-BERICHT.md`.

| Zettel | Zustand des Fotos | Positionen | Beträge richtig | Zettelsumme | Summenprüfung | Datum |
| --- | --- | --- | --- | --- | --- | --- |
| A | unmarkiert, stark zerknittert | 6 von 6 | 6 von 6 | 11,63 erkannt | stimmt | keines auf dem Foto, keines erkannt |
| B | sieben Preise unter Textmarker | 14 von 14 | 14 von 14 | 30,22 erkannt | stimmt | 27.10.2026 erkannt |
| C | fünf Preise von Hand eingerahmt | 12 von 12 | 11 von 12 laut Foto | 28,29 erkannt | weicht um 10,00 ab | 09.11.2026 erkannt |

Einordnung:

- **Zettel A** (der einzige ohne Markierungen, also der eigentliche Anwendungsfall): alle Beträge, Mengenzeilen, Summe und Steuertabelle stimmen. Fünf von sechs Bezeichnungen sind buchstabengenau, eine weicht ab („KVeg. N0 Milk“ statt „KVeg.No Milk“).
- **Zettel B:** alle Beträge stimmen, auch die übermalten. Zwei davon stimmen nur dank der Prüfwerte: Bei „Tradizion.Margher.“ war der Preis unlesbar und wurde aus der Zettelsumme ergänzt (die Position bleibt zur Prüfung markiert); beim zweiten Pfand las Tesseract „1,50“ statt „0,50“, und Menge × Einzelpreis zusammen mit der Steuertabelle haben das korrigiert. Beide Zeilen sind auf dem Foto nicht markiert; es sind also zwei echte Lesefehler, die nur dank der Prüfwerte nicht im Ergebnis stehen. Bei den Bezeichnungen weichen fünf ab, zwei davon nur, weil die Vorlage anders schreibt als das Foto („2,5kg“ statt „2,5Kg“, „10 st.“ statt „10 St.“).
- **Zettel C:** Die einzige Abweichung beim Betrag liegt an einer markierten Stelle: Beim eingerahmten „1,54“ wird der Rahmenstrich als Ziffer gelesen („11,54“). Die Summenprüfung zeigt die Abweichung von 10,00 € über dem Speichern-Knopf. Nach der Regel im Plan gilt das nicht als Fehler. Die Bezeichnungen sind auf diesem Foto am schwächsten (4 von 12 buchstabengenau, meist ein falscher Anfangsbuchstabe).
- **Vorlage C weicht vom Foto ab:** Die abgetippte Vorlage und das erwartete Ergebnis nennen „Teek.Türk.Apfel 1,19 / Teek.Strawb.Chees. 2,49 / K.Sandwichtoast VK 2,49“, das Foto zeigt „Teek.Strawb.Chees. 2,49 / Teek.Türk.Apfel 2,49 / K.Sandwichtoast VK 1,19“. Die Summe ist dieselbe. Die Vorlagen wurden nicht verändert; der Parser-Test erfüllt sie exakt, der Fototest prüft gegen das Foto. Der Bericht zählt in seiner Übersicht gegen die Vorlage und kommt deshalb bei C auf „9 von 12“.

Was die Zahlen nicht sagen: Drei Fotos sind eine kleine Stichprobe, und an ihnen wurde die Erkennung entwickelt. Wie gut sie an neuen Zetteln ist, zeigt erst der Betrieb (siehe unten).

## Die wichtigsten Entscheidungen

Alle 58 Entscheidungen stehen mit Begründung in `docs/DECISIONS.md`. Die mit der größten Tragweite:

1. **Eigene Zerlegung des Fotos statt Tesseracts Seitenanalyse** (Nr. 15, 16, 18). Auf zerknitterten Zetteln verband die Seitenanalyse Namen und Preise falsch. Splitti findet das Papier, gleicht Schatten aus, schneidet jedes Textstück einzeln gerade und lässt Tesseract nur noch einzelne Zeilen lesen, jede in drei Kontrastvarianten. Das ist deutlich mehr als die vier Vorverarbeitungsschritte im Plan, war aber nötig, damit Zettel A überhaupt lesbar wird.
2. **Sprachmodell im Repo** (Nr. 17). Das Modell aus dem Debian-Paket las an den Testzetteln spürbar schlechter. Das Standardmodell (15 MB) liegt deshalb unter `tessdata/`; Container, Entwicklung und Tests benutzen dasselbe.
3. **Prüfwerte beheben Lesefehler, statt sie nur anzuzeigen** (Nr. 20 bis 22). Ein einzelner unlesbarer Preis wird aus der Zettelsumme ergänzt, eine widersprüchliche Mengenzeile über Summe oder Steuertabelle entschieden. Ergänzte Positionen bleiben markiert.
4. **`.env` eingecheckt, Container läuft als Besitzer von `data/`** (Nr. 1, 2). So bleibt die Installation ein Befehl, die Compose-Datei entspricht der Vorlage, und die Sicherung ist wirklich nur eine Ordnerkopie.
5. **Zusätze zur API-Tabelle** (Nr. 36, 51): ein Endpunkt für das Bild eines noch nicht gespeicherten Scans, und die Zahlungen kommen mit dem Änderungsverlauf. Beides hängt wie alles andere am Link-Code.
6. **Zusätze zu den neun Screens** (Nr. 33, 42, 47): „Einladungslink einfügen“ auf dem Startscreen, die Leiste für „Mehrere markieren“, die Seite „Belege und Verlauf“.
7. **Kein Push** (Nr. 11). Alle Commits liegen lokal auf `main`.

## Was sich nicht automatisch prüfen ließ

Diese Punkte brauchen das echte Gerät oder den echten Server und sind offen, bis sie dort ausprobiert sind.

| Punkt | Was geprüft ist | Was offen ist |
| --- | --- | --- |
| **Kamera am echten Handy** | Der Kamera-Pfad läuft im Test mit der eingebauten Testkamera von Chromium: Live-Bild, Auslöser, Hochladen, Abschalten der Kamera beim Verlassen. Der Ausweichweg über die Kamera-App ist ebenfalls getestet. | Schärfe, Autofokus und Auflösung echter Handykameras im Live-Bild; die Erlaubnisabfrage auf iOS und Android; ob das Foto aus dem Live-Bild so gut lesbar ist wie eines aus der Kamera-App. Wenn nicht, ist „Aus Galerie“ der bessere Weg, und der Auslöser sollte gleich die Kamera-App öffnen. |
| **HTTPS über den Proxy** | Die App spricht HTTP, prüft keine Herkunft (Nr. 9) und baut Einladungslinks aus der Adresse im Browser, ist also auf den Betrieb hinter einem Proxy ausgelegt. Das Proxy-Netzwerk ist mit einem Test-Netzwerk geprüft. | Der Durchlauf über den echten Nginx Proxy Manager mit Zertifikat und Pi-hole-Namen: Upload eines Fotos über den Proxy, Teilen-Menü, Kamera-Erlaubnis, Installation als App. |
| **Erkennung an neuen Zetteln** | Drei Kaufland-Zettel; Rabattzeilen nur mit erfundenen Vorlagen. | Andere Kaufland-Zettel (Rabatte, Coupons, Leergut, lange Zettel, Barzahlung), andere Lichtverhältnisse und Untergründe (das Papier wird über seine helle, farblose Fläche gefunden; auf weißem Tisch gelingt das Zuschneiden nicht, die Erkennung läuft dann auf dem ganzen Bild). Zettel anderer Läden werden nicht erkannt und öffnen sich leer mit Bild. |
| **Installation als App** | Manifest, Icons, Service Worker, Start ohne Verbindung; Chromium meldet über seine Entwicklerschnittstelle keine Installationshindernisse. | Das Installieren selbst auf Android und iPhone, das Aussehen des Icons auf dem Startbildschirm, das Verhalten der installierten App auf dem iPhone (eigener Speicher, siehe „Einladungslink einfügen“). |
| **Geschwindigkeit auf dem Home-Server** | Knapp 2 bis 3 Sekunden pro Zettel auf dem Entwicklungsrechner (16 Kerne). | Die Dauer auf dem i5 mit 4 GB RAM. Erwartet werden einige Sekunden; es läuft immer nur eine Erkennung gleichzeitig. |
| **Neustart nach Server-Neustart** | Die Neustart-Regel ist gesetzt. | Ein echter Neustart des Servers. |
| **GitHub Actions** | Der Workflow (`.github/workflows/ci.yml`) führt dieselben Befehle aus wie lokal; die Fototests bestehen auch mit Tesseract 5.3 (Debian 12), der Version der GitHub-Runner am nächsten. | Ein echter Lauf: Er findet erst nach dem ersten `git push` statt. |

## Bekannte Grenzen

- Bezeichnungen sind nach der Erkennung nicht immer buchstabengenau; sie lassen sich im Aufteilungs-Screen überschreiben. Beträge werden über die Summenprüfung abgesichert, Bezeichnungen nicht.
- Stimmt die Summe der Positionen mit der Zettelsumme überein, ist das ein starkes, aber kein sicheres Zeichen: Zwei Lesefehler, die sich aufheben, oder ein ergänzter Preis neben einem zweiten Fehler fallen nicht auf. Ergänzte und unsichere Positionen sind deshalb mit „bitte prüfen“ markiert.
- Wer den Link hat, darf alles, auch Mitglieder entfernen und Belege löschen. Belege lassen sich wiederherstellen, entfernte Mitglieder wieder aufnehmen; eine gelöschte Zahlung muss neu eingetragen werden.
- Geht der Einladungslink auf allen Geräten verloren, steht er nur noch in der Datenbank (`data/splitti.db`, Tabelle `groups`, Spalte `token`).
- Das Image ist mit etwa 560 MB nicht klein; den größten Teil machen Node.js, Tesseract und das Sprachmodell aus.

## Nächste Schritte für den Betrieb

1. `git push`, damit der Workflow auf GitHub einmal läuft.
2. Auf dem Home-Server installieren (README, „Installation“), Proxy Host und Pi-hole-Namen einrichten.
3. Am Handy über HTTPS: Gruppe anlegen, einen frischen Kaufland-Zettel scannen, als App installieren. Die offenen Punkte aus der Tabelle oben dabei abhaken.
4. Liest die Erkennung einen Zettel schlecht: `SPLITTI_OCR_DEBUG_DIR` setzen (README, „Fehlersuche“) und das Foto samt abgetippter Vorlage als weiteren Testzettel unter `tests/fixtures/receipts/` ablegen.

## Nachtrag vom 13.11.2026

Der Bericht oben beschreibt den Stand von Version 0.1. Seitdem:

- Der Stand ist auf GitHub und als Version 0.1 veröffentlicht (Tag `v0.1.0`). Punkt 7 unter „Die wichtigsten Entscheidungen“ und Schritt 1 unter „Nächste Schritte“ sind damit erledigt.
- Der Workflow auf GitHub ist trotz Push noch nicht gelaufen: Die Jobs wurden nicht gestartet. Der Punkt „GitHub Actions“ bleibt offen.
- Aufgeräumt nach 0.1 (Entscheidungen Nr. 59 bis 61): Einrückung mit 4 Leerzeichen, Bausteine der Oberfläche unter `src/components/`, Icons aus `lucide-react`.
- Rückmeldungen aus dem ersten Ausprobieren umgesetzt (Issues #1 bis #8 auf GitHub, Entscheidungen Nr. 62 bis 67): Pfeil zurück zur Startseite, Zahnrad für die Gruppeneinstellungen, Farbwahl für Mitglieder aus einer festen Palette, Farbpunkte unter „Anteile“, Zettelfoto als Vorschau in der Belegliste, Pfeil am Feld „Bezahlt von“, Umschalter „Ein Betrag | Beleg mit Positionen“ in beiden Ansichten, keine Verwerfen-Abfrage beim leeren Beleg.
- Stand der Tests danach: 185 Unit-Tests, 92 Browser-Tests, Lint und Typprüfung grün; das Image baut, und Farbwahl, Scan und Bildvorschau wurden am Container geprüft.
- Dieser Stand ist als Version 0.2 veröffentlicht (Tag `v0.2.0`). Beide Versionen sind auf GitHub als Vorabversion (Pre-Release) markiert.

### Nach Version 0.2

Rückmeldungen vom 13.11.2026 aus dem Ausprobieren am Handy (Entscheidungen Nr. 68 bis 72), noch ohne neue Versionsnummer:

- **Anrede:** Der Verlauf und die anderen Sätze sprechen das eigene Mitglied in der zweiten Person an („Du hast den Beleg angelegt“, „bezahlt von dir“, „Karl zahlt an dich“, „Du · bekommst 6,55 €“).
- **Rosa:** Das Pink der Mitgliederfarben ist ein helleres Rosa; die Migration `0001_rosa` stellt vorhandene Mitglieder um.
- **Positionen ohne Zuordnung:** Ein Beleg lässt sich speichern, auch wenn Positionen niemandem zugeordnet sind. Vorher fragt ein Dialog nach; solche Positionen zählen nicht für die Salden. Das ändert eine Regel des Plans (Nr. 70).
- **Gruppenbilder:** Jede Gruppe kann ein Bild haben (Einstellungen, Titelleiste, Startseite); Migration `0002_group_image`, drei neue Endpunkte unter `/api/groups/:token/image`.
- **Kamera am echten Handy**, erste Beobachtung zum offenen Punkt oben: Ohne HTTPS, direkt am Port des Rechners, öffnete der Auslöser die Galerie statt der Kamera. Der Auslöser fordert die Kamera-App an, mehr kann eine Seite nicht. Nach dem Quelltext der Browser öffnet Firefox für Android ohne Kamera-Berechtigung ohne Nachfrage die Fotoauswahl. Der Scan-Screen nennt jetzt den Grund für das fehlende Kamerabild und den Weg zur Berechtigung. Ob das die Ursache auf dem Handy war, ist dort noch nicht bestätigt; der Punkt bleibt offen, ebenso das Kamerabild über HTTPS.
- Stand der Tests danach: 207 Unit-Tests in 14 Dateien, 107 Browser-Tests in 9 Dateien, Lint und Typprüfung grün. Die drei Migrationen liefen an einer Kopie der vorhandenen Datenbank unter `data/` ohne Verlust durch. Das Image wurde mit diesem Stand noch nicht neu gebaut.

### Import aus Spliit (15.11.2026)

Der Plan hatte die Übernahme der Daten aus der bisherigen App auf später verschoben; sie ist jetzt gebaut (Entscheidungen Nr. 73 bis 87), noch ohne neue Versionsnummer.

- **Was es gibt:** Auf dem Startscreen führt „Aus Spliit importieren“ zu einem neuen Screen. Dort wird die Datei ausgewählt, die Spliit unter „Ausgaben → Exportieren → Als JSON exportieren“ anbietet. Eine Vorschau zeigt Gruppe, Zahl der Belege und Zahlungen, Zeitraum, die Salden nach dem Import und Hinweise; nach der Wahl, wer man ist, entsteht daraus eine neue Gruppe.
- **Umrechnung:** Ausgaben werden manuelle Belege, Erstattungen werden Zahlungen. Gleichmäßig geteilte Ausgaben haben eine Position für alle Beteiligten; Ausgaben nach Anteilen, Prozent oder festen Beträgen eine Position je Größe des Anteils, weil Splitti nur gleiche Teile kennt. Kategorien, Notizen und Wiederholungen bleiben in Spliit.
- **Technik:** `src/import/spliit.ts` (reine Funktionen), `src/server/import.ts`, zwei Endpunkte unter `/api/import/spliit`, Screen `src/app/screens/ImportSpliit.tsx`. Keine Migration, keine neue Abhängigkeit; Splitti nimmt keine Verbindung zu Spliit auf.
- **Geprüft mit einer echten Datei:** Ein lokal gestartetes Spliit (Image `ghcr.io/spliit-app/spliit:latest` vom 11.10.2026) wurde über seine eigene Schnittstelle mit einer Gruppe aus vier Personen und zehn Einträgen in allen Aufteilungsarten gefüllt. Die exportierte Datei liegt unverändert unter `tests/fixtures/spliit/`, daneben die Salden, die Spliit anzeigt.

| Mitglied | Saldo in Spliit | Saldo in Splitti nach dem Import | Abweichung |
| --- | --- | --- | --- |
| Samu | −473,97 € | −473,98 € | 1 Cent |
| Karl | +982,83 € | +982,82 € | 1 Cent |
| Rosi | −382,90 € | −382,90 € | keine |
| Toni | −125,96 € | −125,94 € | 2 Cent |

Die Abweichungen sind Rundungscent: Fünf der zehn Einträge gehen nicht auf, und beide Apps geben den übrigen Cent nach eigenen Regeln weiter (Nr. 79). Die Summe ist in beiden null.

- **Stand der Tests danach:** 270 Unit-Tests in 16 Dateien, 119 Browser-Tests in 11 Dateien, Lint und Typprüfung grün. Neu sind 63 Unit-Tests (Umrechnung, auch an 1.500 Zufallsausgaben; Schreiben in die Datenbank) und 12 Browser- und API-Tests; der Test „alle Screens passen“ geht den neuen Screen in beiden Handy-Größen mit.
- **Am Container:** Das Image wurde mit diesem Stand gebaut und mit einem eigenen, leeren Datenordner gestartet: Vorschau und Import der Testdatei über die API des Containers liefern dieselben Salden wie die Tests. Der Stack im Repo-Ordner wurde dabei nicht gestartet.

Was sich dabei nicht automatisch prüfen ließ:

| Punkt | Was geprüft ist | Was offen ist |
| --- | --- | --- |
| **Die eigene Gruppe aus dem eigenen Spliit** | Eine Exportdatei des aktuellen Spliit mit erfundenen Einträgen; ältere Formen der Datei nur nach der Versionsgeschichte von Spliit nachgebaut. | Der Import der echten Gruppe: welche Spliit-Version im Heimnetz läuft, wie viele Einträge sie hat und ob dort Sonderfälle stehen, die hier niemand angelegt hat. Die Vorschau zeigt die Salden vor dem Import; weichen sie um mehr als einige Cent von Spliit ab, ist das ein Fehler. |
| **Datei am Handy auswählen** | Im Test bekommt das Dateifeld die Datei direkt. | Der Weg am echten Handy: Spliit lädt die Datei in den Download-Ordner, die Dateiauswahl von Android und iOS muss sie dort anbieten. Am Rechner geht es in jedem Fall. |

### Offline-Betrieb (15.11.2026)

Der Plan sah keine Erfassung ohne Server vor. Vorgabe vom 15.11.2026: Der Server bleibt von außen unerreichbar, deshalb soll Splitti unterwegs ohne ihn gut funktionieren (Entscheidungen Nr. 88 bis 105), noch ohne neue Versionsnummer.

- **Ansehen ohne Server:** Startscreen, Gruppenübersicht, Belege mit Positionen und Anteilen, Zahlungen, Änderungsverlauf und Überweisungsvorschläge zeigen den Stand, den das Gerät zuletzt vom Server bekommen hat, auch von Belegen, die dort nie geöffnet waren. Eine Leiste unter der Titelzeile sagt „Keine Verbindung zum Server“ und von wann der Stand ist. Mit Server kommt jede Antwort frisch von dort; kommt er zurück, laden die Screens von selbst neu.
- **Fotos vormerken:** Ohne Server legt der Scan-Screen das Foto auf dem Gerät ab und bleibt für den nächsten Zettel offen. Sobald die App den Server erreicht, lädt sie die Fotos der Reihe nach hoch; aus jedem wird ein Beleg mit offenen Positionen, der keinen Saldo bewegt. Bricht ein Upload ab, wird das Foto vorgemerkt statt verworfen.
- **Was aussteht:** „Vorgemerkte Fotos“ in der Gruppenübersicht (mit Zustand und „Verwerfen“), die Zahl wartender Fotos auf dem Startscreen, und „Noch aufzuteilen“ für alle Belege mit offenen Positionen; in den Beleglisten tragen sie eine Marke.
- **Benachrichtigung:** In der App der Hinweis „Zettel erkannt: Kaufland · 11,63 € · 6 Positionen“ mit „Aufteilen“; ist die App nicht vorn, auf Wunsch eine Benachrichtigung des Handys. Ohne Push-Dienst.
- **Technik:** Gerätespeicher in IndexedDB (`src/app/answers.ts`, `src/app/outbox.ts`), Verbindungsstatus über Lebenszeichen des Servers (`src/app/connection.ts`), Abgleich über den neuen Endpunkt `GET …/snapshot` (`src/app/sync.ts`), Upload über den neuen Endpunkt `PUT …/scan/:imageId`. Die Regeln der Warteschlange stehen einmal in `src/shared/outbox-core.js` und gelten für Seite und Service Worker; der Service Worker hält zusätzlich die Bilder und lädt Fotos hoch, wenn der Browser ihn im Hintergrund weckt. Migration `0003_item_review` (Markierung „bitte prüfen“ an gespeicherten Positionen). Keine neue Abhängigkeit.
- **Beim Testen gefunden:** Antwortet der Server, bevor ein Upload ganz angekommen ist (Ablehnung, oder das Foto ist schon ein Beleg), sieht der Client einen Verbindungsabbruch statt der Antwort. Der Server liest deshalb jeden Upload zu Ende, auch den des bisherigen Scan-Endpunkts bei einer unbekannten Gruppe.
- **Stand der Tests danach:** 301 Unit-Tests in 18 Dateien, 144 Browser-Tests in 14 Dateien, Lint und Typprüfung grün; die Browser-Tests liefen zweimal hintereinander durch. Neu sind 31 Unit-Tests (Regeln der Warteschlange mit einem Server und einer Ablage im Speicher, Anlegen aus einem vorgemerkten Foto, der Gesamtabzug im Vergleich mit den Einzelendpunkten, die Migration, der zusammengesetzte Service Worker) und 25 Browser- und API-Tests (lesen ohne Netz, vormerken, neu laden, hochladen, Hinweis, aufteilen, verwerfen, abgelehnte Fotos, abgebrochener Upload, doppelter und gleichzeitiger Upload, Service Worker im Hintergrund samt Benachrichtigung, beide Handy-Größen). Zwei Tests, die die aufgehobene Regel „ohne Verbindung keine Daten“ prüften, prüfen jetzt die neue (Nr. 104).
- **An den vorhandenen Daten:** Die Migration lief an einer Kopie der Datenbank unter `data/` durch: 2 Gruppen, 2 Belege, 26 Positionen und 37 Anteile unverändert, die neue Spalte überall leer. Die Datenbank selbst und der laufende Stack im Repo-Ordner wurden nicht angefasst; die Migration läuft dort beim nächsten `docker compose up -d --build`.
- **Am Container:** Das Image wurde mit diesem Stand unter eigenem Namen gebaut und mit einem leeren Datenordner auf einem anderen Port gestartet. Ein vorgemerktes Foto von Zettel A wird über die API des Containers in 2 Sekunden zu einem Beleg mit 6 offenen Positionen und der Summe 11,63; dasselbe Foto noch einmal geschickt liefert in wenigen Millisekunden denselben Beleg; ein Foto ohne Angabe, wer es aufgenommen hat, wird mit Begründung abgelehnt; der Gesamtabzug nennt den Beleg und unveränderte Salden und antwortet mit dem Fingerabdruck „unverändert“; der ausgelieferte Service Worker enthält die Regeln der Warteschlange. Datenbank und Bild gehören auf dem Host dem Benutzer.

Was sich dabei nicht automatisch prüfen ließ:

| Punkt | Was geprüft ist | Was offen ist |
| --- | --- | --- |
| **Upload bei geschlossener App** | Der Service Worker lädt wartende Fotos hoch und benachrichtigt, wenn Chromium ihn über seine Entwicklerschnittstelle weckt. | Ob und wann Chrome auf dem Handy wirklich weckt. Nach dem Stand der Browser: einmalig, wenn das Handy wieder ein Netz hat (egal welches), mit wenigen Wiederholungen; regelmäßig nur bei installierter, oft benutzter App und nach eigenem Ermessen. Auf dem iPhone und in Firefox gar nicht. Zuverlässig ist: zu Hause die App öffnen. |
| **Benachrichtigungen am Handy** | Text, Ziel und das Unterdrücken bei geöffneter App im Testbrowser. | Die Erlaubnisabfrage auf Android und iPhone (dort nur in der installierten App), das Aussehen, der Tipp auf die Benachrichtigung bei geschlossener App. |
| **Speicher des Handys** | Vorgemerkte Fotos und gemerkter Stand überstehen ein Neuladen; die App bittet um dauerhaften Speicher, sobald ein Foto wartet. | Ob das Handy den Speicher trotzdem räumt: Safari löscht die Daten von Seiten, die nicht installiert sind, nach etwa einer Woche ohne Besuch. Für unterwegs deshalb die installierte App benutzen. Wie viele Fotos ein Handy vormerken kann, hängt von seinem freien Speicher ab. |
| **Fremde Netze** | Netz ganz aus, und ein Upload, der mittendrin abbricht. | Netze, die Anfragen verschlucken statt abzulehnen (Hotel-WLAN, schwacher Mobilfunk): Dafür gibt es Fristen (3 Sekunden beim Start, 4 beim Lebenszeichen, 8 beim Lesen), ausprobiert sind sie nur im Test. |
| **Upload über den Proxy** | Fotos bis 20 MB direkt am Server; ein Foto, das dreimal nicht ankommt, bleibt mit Begründung stehen. | Ob der Nginx Proxy Manager Fotos in voller Handy-Auflösung durchlässt (Einstellung für die Upload-Größe). |
| **Langsamer Server** | Auf dem Entwicklungsrechner antwortet der Server während einer Erkennung in Millisekunden. | Ob der i5 während einer Erkennung so langsam antwortet, dass die App kurz „Keine Verbindung“ meldet (Frist 8 Sekunden). Das wäre harmlos, weil sie danach von selbst neu lädt, aber unschön. |
