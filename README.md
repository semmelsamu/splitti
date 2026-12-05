# Splitti

Selbst gehostete Kostenaufteilungs-App für WGs: Kassenzettel scannen, Positionen per Antippen auf Mitglieder verteilen, Salden ausgleichen.

- Läuft als ein Docker-Container auf dem Home-Server, nur im Heimnetz.
- Keine Konten: Wer den Einladungslink einer Gruppe hat, gehört dazu.
- Die Texterkennung läuft auf dem Server (Tesseract), nichts verlässt das Heimnetz.
- Am Handy als App installierbar. Unterwegs zeigt sie den letzten Stand der Salden und merkt Fotos und Einträge vor; zurück im Heimnetz werden sie hochgeladen.

Version 0.3 besteht aus einem Server in Rust (Laravel Rust, JSON-API unter `/api/v1`) und einer React-App, die der Server mit ausliefert. Zur Laufzeit läuft kein Node.

## Installation

Voraussetzung: Docker mit Compose auf dem Home-Server (x86-64). Das Image baut GitHub Actions und legt es unter `ghcr.io/semmelsamu/splitti` ab; auf dem Server wird nichts kompiliert.

```sh
git clone https://github.com/semmelsamu/splitti.git
cd splitti
docker compose up -d
```

Danach ist Splitti unter `http://<adresse-des-servers>:3000` erreichbar. Beim ersten Start legt der Container die Datenbank an; Migrationen laufen bei jedem Start automatisch, und schlägt eine fehl, startet der Container nicht.

Ist das Paket in der Registry nicht öffentlich, braucht der Server einmalig eine Anmeldung: `docker login ghcr.io` mit einem GitHub-Token, das Pakete lesen darf (`read:packages`).

Wer das Image lieber selbst baut (dauert einige Minuten und braucht Platz): `docker compose up -d --build`.

### Port und Version ändern

Eine Datei `.env` neben der `compose.yaml` anlegen (sie gehört nicht zu Git):

```ini
# Port auf dem Home-Server, unter dem Splitti erreichbar ist
SPLITTI_PORT=3000
# Welches Image: latest (Standard, Stand von main), eine Version wie 0.3.0 oder eine Commit-Kennung
SPLITTI_TAG=latest
```

Dann `docker compose up -d`.

## HTTPS und eigene Adresse

Kamera, Teilen-Menü, die Installation als App und der Start ohne Verbindung funktionieren im Browser nur über HTTPS. Splitti selbst spricht nur HTTP; das Zertifikat stellt der vorhandene Nginx Proxy Manager, den Namen löst der DNS im Heimnetz auf (zum Beispiel Pi-hole). Ohne HTTPS lässt sich Splitti im Browser benutzen, Fotos kommen dann über „Aus Galerie“ oder die Kamera-App des Handys.

1. **DNS im Heimnetz:** einen Namen auf die Adresse des Servers zeigen lassen, zum Beispiel `splitti.<deine-domain>`.
2. **Nginx Proxy Manager:** einen „Proxy Host“ anlegen
   - Domain Names: der Name aus Schritt 1
   - Scheme: `http`
   - Forward Hostname / IP und Forward Port: siehe unten, je nach Anbindung
   - SSL: ein Zertifikat für den Namen wählen und „Force SSL“ einschalten
   - Unter „Advanced“ `client_max_body_size 25m;` eintragen, damit Handyfotos durchkommen
3. Es gibt keine Portfreigabe nach außen und es wird keine gebraucht.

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

Die Änderung an `compose.yaml` ist eine lokale Änderung im Repo. `git pull` behält sie, solange sich die Datei im Repo nicht an derselben Stelle ändert; sonst meldet Git den Konflikt, und die Zeilen werden noch einmal einkommentiert.

## Update

```sh
git pull
docker compose pull
docker compose up -d
```

`git pull` holt eine geänderte `compose.yaml`, `docker compose pull` das neue Image. Die Daten bleiben erhalten, auch nach `docker compose down`. Nach einem Update zeigt die App auf den Handys beim nächsten Öffnen den Hinweis „Neue Version verfügbar“.

## Sicherung

Alle Daten liegen im Ordner `data/` neben der `compose.yaml`; er gehört nicht zu Git und übersteht Updates und `docker compose down`.

| Inhalt | Bedeutung |
| --- | --- |
| `data/splitti.sqlite` | Datenbank (SQLite): Gruppen, Mitglieder, Belege, Zahlungen, Verlauf |
| `data/splitti.sqlite-wal`, `-shm` | Gehören zur Datenbank, solange der Container läuft |
| `data/images/` | Zettelbilder der gespeicherten Belege und Gruppenbilder, ein Ordner pro Gruppe |
| `data/drafts/` | Bilder von Scans, die noch nicht gespeichert sind; werden nach einem Tag gelöscht |
| `data/app.key` | Schlüssel des Servers, beim ersten Start erzeugt |

Nicht in `data/` liegt, was ein Handy unterwegs vorgemerkt und noch nicht hochgeladen hat: Diese Fotos und Einträge gibt es bis zum Upload nur auf dem Handy.

Eine Sicherung ist eine Kopie dieses Ordners, am sichersten bei kurz angehaltenem Container:

```sh
docker compose stop
cp -a data ../splitti-sicherung-$(date +%F)
docker compose start
```

Wiederherstellen: Container anhalten, den Ordner `data/` durch die Kopie ersetzen, Container starten.

```sh
docker compose stop
mv data data.alt && cp -a ../splitti-sicherung-2026-12-04 data
docker compose start
```

Die Dateien gehören dem Benutzer, dem auch der Ordner `data/` gehört; `sudo` ist dafür nicht nötig.

Wichtig: Der Einladungslink einer Gruppe ist ihr einziger Schlüssel und steht nur auf den Geräten der Mitglieder (und in der Datenbank). Heb ihn auf.

## Benutzung in Kürze

1. **Gruppe erstellen:** Name der Gruppe, eigener Name, weitere Mitglieder. Den Einladungslink teilen; wer ihn öffnet, wählt, wer er ist.
2. **Zettel scannen:** Foto aufnehmen oder aus der Galerie wählen. Die Erkennung dauert einige Sekunden. Danach jede Position antippen und den Personen zuordnen; Positionen dürfen offen bleiben und zählen dann für niemanden.
3. **Manueller Eintrag:** ein Betrag für mehrere Personen, oder ein Beleg mit eigenen Positionen.
4. **Begleichen:** Splitti schlägt die wenigsten Überweisungen vor; eine eingetragene Zahlung gleicht die Salden aus.
5. **Verlauf:** Jede Änderung steht mit Name und Zeit im Verlauf. Gelöschte Belege lassen sich wiederherstellen.

Gerechnet wird in ganzen Cent und zu gleichen Teilen. Geht ein Betrag nicht auf, weicht pro Beleg niemand um mehr als einen Cent ab, und der Restcent wandert von Beleg zu Beleg.

### Unterwegs

Der Server ist nur im Heimnetz erreichbar. Außerhalb startet die installierte App trotzdem und zeigt den Unterwegs-Modus:

- je bekannter Gruppe die Salden vom letzten Besuch im Heimnetz, mit „Stand von …“
- **Foto vormerken:** Der Zettel wird auf dem Handy abgelegt, erkannt wird er erst im Heimnetz.
- **Eintrag vormerken:** Bezeichnung, Betrag, Datum, wer bezahlt hat und wer sich den Betrag teilt.

Zurück im Heimnetz, sobald die App geöffnet ist: Vorgemerkte Einträge werden zu Belegen. Vorgemerkte Fotos werden erkannt und stehen in der Gruppenübersicht unter „Vorgemerkte Zettel“, bis sie aufgeteilt und gespeichert sind. Wird ein Upload unterbrochen, wiederholt ihn die App; doppelt entsteht dabei nichts. Lehnt der Server etwas ab (zum Beispiel, weil ein Mitglied inzwischen entfernt wurde), bleibt die Vormerkung mit der Begründung stehen und lässt sich bearbeiten oder verwerfen.

Alles andere (Belege ansehen, ändern, begleichen, Einstellungen) geht nur im Heimnetz. Bei geschlossener App wird nichts abgeglichen.

### Als App installieren

Über HTTPS (siehe oben) bietet der Browser die Installation an: in Chrome auf Android über „App installieren“ im Menü, in Safari auf dem iPhone über „Teilen → Zum Home-Bildschirm“.

## Fehlersuche

| Beobachtung | Was hilft |
| --- | --- |
| Der Container startet nicht | `docker compose logs splitti`: Eine fehlgeschlagene Migration steht dort mit ihrem Namen. Die Daten bleiben unverändert. |
| `docker compose pull` meldet „denied“ | Das Paket ist nicht öffentlich: `docker login ghcr.io` (siehe Installation). |
| „Keine Verbindung zum Server. Bist du im Heimnetz?“ | Das Handy erreicht den Server nicht: WLAN prüfen, `docker compose ps` zeigt, ob der Container läuft und „healthy“ ist. |
| Fotos werden über den Proxy abgelehnt (413) | `client_max_body_size 25m;` im Proxy Host eintragen (siehe oben). |
| Die Kamera öffnet sich nicht in der App | Ohne HTTPS gibt der Browser die Kamera nicht frei; „Aus Galerie“ geht immer. |
| Die Dateien in `data/` gehören root | Der Ordner `data/` gehörte beim ersten Start root. `sudo chown -R $USER: data`, dann `docker compose up -d`. |

## Entwicklung

Aufbau, Regeln und alle Befehle stehen in `CLAUDE.md`. Kurz:

```sh
cp .env.example .env && cargo run -- key:generate   # einmalig
cargo run -- migrate && cargo run                    # Server auf Port 8000
cd web && npm install && npm run dev                 # App auf Port 3000, reicht /api weiter
```

Tests: `cargo test --workspace` (Rechenkern, Erkennung, Server) und in `web/` `npm run test:e2e` (Browser- und API-Tests gegen das gebaute Binary, vorher `cargo build --release` und `npm run build`).

Unterlagen: Issue #9 ist die Vorgabe, `docs/api/v1.yaml` der API-Vertrag, `docs/DECISIONS.md` hält Entscheidungen fest, `docs/ABSCHLUSS.md` ist der Abschlussbericht, `docs/OCR-BERICHT-0.3.md` das Ergebnis der Texterkennung an den drei Testzetteln.

## Lizenzen von Dritten

- Das deutsche Sprachmodell unter `tessdata/` stammt aus dem Projekt Tesseract (Apache-Lizenz 2.0, siehe `tessdata/LICENSE`).
- Tesseract selbst wird im Image aus den Paketen von Debian installiert (Apache-Lizenz 2.0).
- Die Abhängigkeiten des Servers stehen in `Cargo.lock`, die der App in `web/package-lock.json`.
