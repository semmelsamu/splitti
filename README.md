# Splitti

Selbst gehostete Kostenaufteilungs-App für WGs: Kassenzettel scannen, Positionen per Antippen auf Mitglieder verteilen, Salden ausgleichen. Splitti läuft als ein Docker-Container im Heimnetz; Texterkennung und Daten bleiben auf dem eigenen Server.

- Zettel fotografieren, Positionen werden lokal erkannt (Tesseract, Regelwerk für Kaufland)
- pro Position antippen, wer sie trägt; „alle“ und Mehrfachauswahl sparen Klicks
- Positionen korrigieren, ergänzen, löschen; manuelle Einträge ohne Zettel
- Salden pro Person, Vorschlag der wenigsten Überweisungen, Zahlungen eintragen
- mehrere Gruppen, Zugang ohne Konto über einen geheimen Link
- Umzug aus [Spliit](https://github.com/spliit-app/spliit): eine Gruppe samt Ausgaben und Rückzahlungen importieren
- als App auf dem Handy installierbar (PWA)
- unterwegs ohne Server: Gruppen, Belege und Verlauf ansehen, Zettel fotografieren und vormerken; hochgeladen wird, sobald das Handy wieder im Heimnetz ist

Umfang und Regeln stehen in [`docs/PLAN.md`](docs/PLAN.md), getroffene Entscheidungen in [`docs/DECISIONS.md`](docs/DECISIONS.md), der Stand zum Abschluss in [`docs/ABSCHLUSS.md`](docs/ABSCHLUSS.md).

## Installation

Voraussetzung: ein Server im Heimnetz mit Docker und Docker Compose.

```sh
git clone https://github.com/semmelsamu/splitti.git
cd splitti
docker compose up -d --build
```

Der erste Bau dauert einige Minuten (das Image ist etwa 560 MB groß). Danach läuft Splitti im Hintergrund und startet nach einem Neustart des Servers von selbst.

Prüfen, ob es läuft:

```sh
curl http://localhost:3000/api/health     # {"status":"ok"}
docker compose ps                         # Status "healthy"
```

Im Browser: `http://<Adresse-des-Servers>:3000`

### Port ändern

Der Port steht in der Datei `.env`:

```sh
SPLITTI_PORT=3000
```

Wert ändern, dann `docker compose up -d`. Der Nginx Proxy Manager zeigt auf diesen Port.

## HTTPS und eigene Adresse

Kamera, Teilen-Menü und die Installation als App funktionieren im Browser nur über HTTPS. Splitti selbst spricht nur HTTP; das Zertifikat stellt der vorhandene Nginx Proxy Manager, den Namen löst Pi-hole im Heimnetz auf. Ohne HTTPS lässt sich Splitti benutzen, Fotos kommen dann über „Aus Galerie“ oder die Kamera-App des Handys.

1. **Pi-hole:** unter „Local DNS → DNS Records“ einen Namen auf die Adresse des Servers zeigen lassen, zum Beispiel `splitti.<deine-domain>`.
2. **Nginx Proxy Manager:** einen „Proxy Host“ anlegen
   - Domain Names: der Name aus Schritt 1
   - Scheme: `http`
   - Forward Hostname / IP und Forward Port: siehe unten, je nach Anbindung
   - SSL: ein Zertifikat für den Namen wählen und „Force SSL“ einschalten
   - „Websockets Support“ wird nicht gebraucht
3. Es gibt keine Portfreigabe nach außen und es wird keine gebraucht.

Zwei Wege, wie der Proxy Splitti erreicht:

| Anbindung | Forward Hostname / IP | Forward Port |
| --- | --- | --- |
| über den Port am Server (ohne weitere Einrichtung) | Adresse des Servers | Wert von `SPLITTI_PORT` (Standard 3000) |
| über das Docker-Netzwerk des Proxys (nächster Abschnitt) | `splitti` | `3000` |

### Proxy-Netzwerk eintragen

Läuft der Nginx Proxy Manager auf demselben Server in Docker, kann Splitti direkt in dessen Netzwerk hängen. Die Stelle dafür ist in `compose.yaml` vorbereitet.

1. Den Namen des Proxy-Netzwerks herausfinden:

   ```sh
   docker network ls
   # oder gezielt, mit dem Namen des Proxy-Containers:
   docker inspect <proxy-container> --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{"\n"}}{{end}}'
   ```

2. In `compose.yaml` die zwei Zeilen unter „Proxy-Netzwerk“ und den Block ganz unten einkommentieren und den Netzwerknamen eintragen:

   ```yaml
       networks:
         - proxy

   networks:
     proxy:
       external: true
       name: <name-des-proxy-netzwerks>
   ```

3. `docker compose up -d`
4. Im Nginx Proxy Manager als Ziel `splitti` und Port `3000` eintragen.

Der Port am Server bleibt daneben erreichbar. Wer Splitti nur noch über den Proxy erreichen will, entfernt in `compose.yaml` den Block `ports`.

Hinweis: `compose.yaml` und `.env` gehören zum Repo. Eigene Änderungen daran bleiben bei `git pull` erhalten, solange sich dieselben Zeilen nicht auch im Repo ändern. Meldet `git pull` einen Konflikt: `git stash`, `git pull`, `git stash pop`.

## Update

```sh
git pull && docker compose up -d --build
```

Die Daten bleiben erhalten. Änderungen an der Datenbank (Migrationen) laufen beim Start automatisch, bevor Splitti Anfragen annimmt. Ein `docker compose down` vorher ist nicht nötig, schadet aber nicht.

## Sicherung

Alle Daten liegen im Ordner `data/` neben der `compose.yaml`; er gehört nicht zu Git und übersteht Updates und `docker compose down`.

| Inhalt | Bedeutung |
| --- | --- |
| `data/splitti.db` | Datenbank (SQLite): Gruppen, Mitglieder, Belege, Zahlungen, Verlauf |
| `data/images/` | Zettelbilder der gespeicherten Belege und Gruppenbilder, ein Ordner pro Gruppe |
| `data/drafts/` | Bilder von Scans, die noch nicht gespeichert sind; werden nach einem Tag gelöscht |

Nicht in `data/` liegt, was ein Handy unterwegs vorgemerkt und noch nicht hochgeladen hat: Diese Fotos gibt es bis zum Upload nur auf dem Handy.

Eine Sicherung ist eine Kopie dieses Ordners. Am sichersten bei kurz angehaltenem Container:

```sh
docker compose stop
cp -a data ../splitti-sicherung-$(date +%F)
docker compose start
```

Wiederherstellen: Container anhalten, den Ordner `data/` durch die Kopie ersetzen, Container starten.

```sh
docker compose stop
mv data data.alt && cp -a ../splitti-sicherung-2026-11-12 data
docker compose start
```

Die Dateien gehören dem Benutzer, dem auch der Ordner `data/` gehört; `sudo` ist dafür nicht nötig.

Wichtig: Der Einladungslink einer Gruppe ist ihr einziger Schlüssel und steht nur auf den Geräten der Mitglieder (und in der Datenbank). Heb ihn auf.

## Benutzung in Kürze

1. **Gruppe erstellen:** Name der Gruppe, eigener Name, weitere Mitglieder.
2. **Link teilen:** in der Gruppe oben „Link teilen“. Wer den Link öffnet, wählt seinen Namen oder legt sich neu an. Wer den Link hat, darf in der Gruppe alles.
3. **Zettel scannen:** Zettel aufrecht und vollständig fotografieren, von der ersten Position bis zur Summe. Die Erkennung dauert einige Sekunden.
4. **Aufteilen:** pro Position antippen, wer sie trägt. Positionen dürfen offen bleiben: Vor dem Speichern fragt die App nach, und was niemandem zugeordnet ist, zählt nicht für die Salden. Weicht die Summe der Positionen von der Zettelsumme ab, steht das über dem Speichern-Knopf.
5. **Begleichen:** zeigt die wenigsten Überweisungen, die alle Salden ausgleichen; eine erledigte Überweisung wird als Zahlung eingetragen.
6. **Verlauf:** „Alle Belege und Änderungsverlauf“ zeigt, wer was geändert hat; gelöschte Belege lassen sich dort wiederherstellen, Zahlungen löschen.
7. **Einstellungen:** Hinter dem Zahnrad stehen Name und Bild der Gruppe, die Mitglieder mit ihren Farben und der Einladungslink.

### Unterwegs ohne Verbindung

Der Server steht im Heimnetz und ist von außen nicht erreichbar. Die App funktioniert unterwegs trotzdem, wenn sie zu Hause einmal geöffnet war (am besten als installierte App, siehe unten):

- **Ansehen:** Gruppen, Salden, Belege mit Positionen, Zahlungen, Verlauf und Überweisungsvorschläge zeigt die App so, wie das Handy sie zuletzt vom Server bekommen hat. Unter der Titelzeile steht dann „Keine Verbindung zum Server“ und von wann der Stand ist. Die kleinen Zettelbilder sind immer dabei, ein großes Zettelfoto nur, wenn es auf dem Handy schon einmal angesehen wurde.
- **Zettel fotografieren:** „Zettel scannen“ geht auch ohne Server. Das Foto wird auf dem Handy vorgemerkt („Foto vorgemerkt“), und der Scan-Screen bleibt für den nächsten Zettel offen.
- **Was aussteht:** Die Gruppenübersicht zeigt unter „Vorgemerkte Fotos“, was noch hochgeladen werden muss; auf dem Startscreen steht bei der Gruppe, wie viele Fotos warten. Ein Foto lässt sich dort auch verwerfen.
- **Zu Hause:** Sobald die App geöffnet ist und den Server erreicht, lädt sie die Fotos der Reihe nach hoch. Aus jedem wird ein Beleg, dessen Positionen noch offen sind: Er zählt noch nicht für die Salden und steht für alle in der Gruppe unter „Noch aufzuteilen“. Die App meldet „Zettel erkannt“ und führt mit „Aufteilen“ zum Zuordnen.
- **Benachrichtigung:** Mit „Benachrichtigen, wenn ein Zettel erkannt ist“ (bei den vorgemerkten Fotos) meldet sich das Handy auch, wenn die App gerade nicht vorn ist.
- **Ändern braucht den Server:** Zuordnen, speichern, manuelle Einträge und Zahlungen gehen nur mit Verbindung; die App sagt sonst „Keine Verbindung zum Server“.

Gut zu wissen:

- Hochgeladen wird zuverlässig, wenn die App geöffnet ist. Chrome auf Android kann die installierte App zusätzlich im Hintergrund wecken und die Fotos abliefern, wenn das Handy wieder ein Netz hat; verlassen kann man sich darauf nicht, und auf dem iPhone gibt es das nicht. Im Zweifel zu Hause die App kurz öffnen.
- Vorgemerkte Fotos liegen bis zum Upload nur auf dem Handy. Wer die Daten des Browsers oder der App löscht oder die Gruppe vom Gerät entfernt, verliert sie.
- „Noch aufzuteilen“ zeigt alle Belege mit offenen Positionen, auch solche, die jemand mit offenen Positionen gespeichert hat.
- Der Offline-Betrieb setzt HTTPS voraus: Ohne HTTPS gibt es keinen Service Worker, und die App startet nicht ohne Server.

### Umzug von Spliit

Eine Gruppe aus [Spliit](https://github.com/spliit-app/spliit) lässt sich mit Mitgliedern, Ausgaben und Rückzahlungen übernehmen. In Splitti entsteht daraus eine neue Gruppe; in Spliit ändert sich nichts.

1. **In Spliit:** die Gruppe öffnen, zu „Ausgaben“ gehen, oben auf den Knopf mit dem Pfeil nach unten („Exportieren“) tippen und „Als JSON exportieren“ wählen. Der Browser lädt eine Datei „Spliit Export - Datum.json“ herunter.
2. **In Splitti:** auf dem Startscreen „Aus Spliit importieren“, dann die Datei auswählen.
3. **Vorschau prüfen:** Splitti zeigt die Mitglieder mit ihrem Saldo nach dem Import, die Zahl der Belege und Zahlungen und was angepasst wird. Die Salden sollten zu denen in Spliit passen. Antippen, wer du bist, dann „Importieren“.
4. **Link teilen:** Die neue Gruppe hat ihren eigenen Einladungslink; die anderen öffnen ihn und wählen ihren Namen.

Was dabei aus den Einträgen wird:

| In Spliit | In Splitti |
| --- | --- |
| Teilnehmende | Mitglieder; die Farben vergibt Splitti |
| Ausgabe, gleichmäßig geteilt | manueller Beleg mit einer Position für alle Beteiligten |
| Ausgabe nach Anteilen, Prozent oder festen Beträgen | Beleg mit einer Position je Größe des Anteils („je 2 Anteile“, „40 %“, „Fester Betrag“) |
| Erstattung | Zahlung vom Zahler an den Empfänger |
| Kategorien, Notizen, Gruppeninformationen, angehängte Bilder | bleiben in Spliit |
| wiederkehrende Ausgaben | was schon gebucht ist, kommt mit; neue Buchungen entstehen in Splitti nicht |

Gut zu wissen:

- Rundungscent verteilt Splitti nach eigenen Regeln. Geht eine Ausgabe nicht auf, können die Salden um einzelne Cent von Spliit abweichen.
- Der Import ist für den Umzug gedacht: einmal importieren und in Splitti weitermachen. Wer dieselbe Datei noch einmal importiert, bekommt eine zweite Gruppe; in eine bestehende Gruppe wird nicht importiert.
- Splitti rechnet nur in Euro. Steht die Gruppe in Spliit auf einer anderen Währung, übernimmt Splitti die Zahlen unverändert und zeigt sie als Euro; die Vorschau weist darauf hin.
- Die Datei wird nur an den eigenen Splitti-Server geschickt. Splitti selbst nimmt keine Verbindung zu Spliit auf.

### Als App installieren

- **Android (Chrome):** Menü → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.
- **iPhone (Safari):** Teilen → „Zum Home-Bildschirm“. Die installierte App hat einen eigenen Speicher: Gruppen kommen dort über „Einladungslink einfügen“ auf dem Startscreen hinein.

Beides setzt HTTPS voraus.

## Grenzen der ersten Version

- Erkannt wird das Layout von Kaufland; bei anderen Läden öffnet sich der Beleg mit dem Bild, und die Positionen werden von Hand eingetragen.
- Der Zettel muss aufrecht fotografiert sein. Falten und Schatten hält die Erkennung aus, Textmarker und Stift über den Preisen nicht immer.
- Kein Zugriff von außerhalb des Heimnetzes, keine Konten, nur Euro, immer gleiche Anteile.
- Ohne Verbindung zum Server lässt sich alles ansehen und ein Zettel fotografieren, aber nichts ändern: Zuordnen, Speichern, manuelle Einträge und Zahlungen brauchen den Server.

## Fehlersuche

| Beobachtung | Was hilft |
| --- | --- |
| Seite lädt nicht | `docker compose ps` und `docker compose logs --tail 50` ansehen; `curl http://localhost:3000/api/health` auf dem Server |
| Container startet immer wieder neu | In den Logs steht der Grund; meist ist `data/` nicht beschreibbar (Besitzer des Ordners prüfen) |
| „Kein Kamerabild“ auf dem Scan-Screen | Die Seite läuft nicht über HTTPS oder die Kamera-Erlaubnis fehlt; der Auslöser öffnet dann die Kamera-App |
| Der Auslöser öffnet die Galerie statt der Kamera | Dem Browser fehlt die Kamera-Berechtigung des Handys: Einstellungen → Apps → Browser → Berechtigungen → Kamera erlauben. Firefox öffnet ohne sie ohne Nachfrage die Fotoauswahl. Über HTTPS zeigt der Scan-Screen das Kamerabild selbst und fragt dabei nach der Erlaubnis |
| Kamerabild beim Ausprobieren ohne HTTPS (`http://<Rechner>:3000`) | Nur zum Testen: in Chrome auf dem Handy `chrome://flags/#unsafely-treat-insecure-origin-as-secure` öffnen, die Adresse eintragen und Chrome neu starten |
| „Link teilen“ kopiert nur | Das Teilen-Menü gibt es nur auf Handys und nur über HTTPS |
| Unterwegs startet die App nicht oder zeigt eine Gruppe nicht | Die App muss zu Hause über HTTPS einmal geöffnet gewesen sein, die Gruppe ebenfalls; danach merkt sich das Handy ihren Stand |
| Vorgemerkte Fotos werden zu Hause nicht hochgeladen | App öffnen und warten, bis „Keine Verbindung zum Server“ verschwindet (höchstens einige Sekunden); die Fotos gehen dann der Reihe nach los. Bleibt die Meldung, erreicht das Handy den Server nicht (WLAN, Pi-hole-Name) |
| Ein vorgemerktes Foto bleibt mit einer Meldung stehen | Der Server hat es abgelehnt oder es kam dreimal nicht an. „Erneut“ versucht es noch einmal. Nennt die Meldung den Proxy, kam das Foto nicht bis zum Server, obwohl er erreichbar ist: prüfen, welche Upload-Größe der Proxy erlaubt (bei nginx die Einstellung `client_max_body_size`; Splitti nimmt Fotos bis 20 MB an) |
| Keine Benachrichtigung, wenn ein Zettel erkannt ist | Benachrichtigungen müssen für Splitti erlaubt sein (Knopf bei den vorgemerkten Fotos, sonst in den Einstellungen des Handys bei der App bzw. beim Browser). Auf dem iPhone gibt es sie nur für die installierte App. In der geöffneten App erscheint der Hinweis immer |
| Erkennung liest schlecht | Zettel glatt streichen, aufrecht und formatfüllend fotografieren, auf dunklem oder farbigem Untergrund; Blitz vermeiden |
| „Das ist keine Exportdatei von Spliit“ beim Import | Spliit bietet zwei Exporte an; gebraucht wird „Als JSON exportieren“, nicht die CSV-Datei. Steht hinter der Meldung eine „Stelle“, passt dort ein Feld der Datei nicht zu dem, was Splitti erwartet |
| Genauer nachsehen, was die Erkennung liest | Container mit der Umgebungsvariable `SPLITTI_OCR_DEBUG_DIR=/data/ocr-debug` starten (in `.env` eintragen); dort landen die Textstreifen, die Tesseract zu lesen bekommt |

## Entwicklung

Voraussetzungen: Node.js ab 22.23 und das Programm `tesseract` (Paket `tesseract-ocr` bzw. `tesseract`). Das deutsche Sprachmodell liegt unter [`tessdata/`](tessdata/README.md) im Repo.

```sh
npm install
npx playwright install chromium   # einmalig, für die Browser-Tests
npm run dev                       # http://localhost:3000, Daten in ./data
```

| Zweck | Befehl |
| --- | --- |
| Lint und Formatprüfung | `npm run lint` |
| Typprüfung | `npm run check` |
| Unit-Tests (Rechenkern, Parser, Erkennung an den Testfotos, Import) | `npm test` |
| Browser-Tests (bauen vorher, eigener Port, eigene Daten unter `.tmp/`; auch ohne Netz und mit dem Service Worker) | `npm run test:e2e` |
| alles zusammen | `npm run test:all` |
| Bericht zur Texterkennung neu erzeugen | `npm run ocr:report` |

Aufbau:

| Ordner | Inhalt |
| --- | --- |
| `src/core/` | Rechenkern: Aufteilung, Rundung, Salden, Begleichen, Geldbeträge. Reine Funktionen. |
| `src/ocr/` | Texterkennung: Vorverarbeitung, Textfragmente, Tesseract, Zeilen, Kaufland-Regelwerk |
| `src/import/` | Import aus Spliit: macht aus der Exportdatei Mitglieder, Belege und Zahlungen. Reine Funktionen. |
| `src/server/` | Datenbank, Dienste für Gruppen, Belege, Zahlungen, Verlauf, Bildablage |
| `src/pages/api/` | API-Endpunkte; jeder hängt am Link-Code der Gruppe, außer denen, die eine Gruppe anlegen (neu oder aus Spliit) |
| `src/app/` | Oberfläche (React): Screens, Router, Gerätespeicher; dazu der Offline-Betrieb: Verbindungsstatus, gemerkte Antworten des Servers, vorgemerkte Fotos |
| `src/components/` | Bausteine der Oberfläche, je eine Datei: Screen-Rahmen, Knöpfe, Felder, Dialoge |
| `src/shared/` | Was Server, Oberfläche und Service Worker teilen: Formen der API, Mitgliederfarben, die Regeln für vorgemerkte Fotos (`outbox-core.js`, reines JavaScript) |
| `src/sw/` | Service Worker: App-Hülle, Bilder für den Offline-Betrieb, Upload vorgemerkter Fotos im Hintergrund |
| `drizzle/` | Datenbank-Migrationen |
| `tests/unit/`, `tests/e2e/` | Vitest- und Playwright-Tests |
| `tests/fixtures/receipts/` | drei Kaufland-Zettel als Foto, Text und erwartetes Ergebnis |
| `tests/fixtures/spliit/` | eine echte Exportdatei aus Spliit und die Salden, die Spliit dazu zeigt |

## Lizenzen von Dritten

Das deutsche Sprachmodell für Tesseract (`tessdata/deu.traineddata`) stammt unverändert aus [tesseract-ocr/tessdata](https://github.com/tesseract-ocr/tessdata) und steht unter der Apache-Lizenz 2.0 (`tessdata/LICENSE`).
