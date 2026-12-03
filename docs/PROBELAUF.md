# Probelauf (M0)

Stand: 3.12.2026, Zweig `rust`. Geprüft wurde `laravel-rust` 0.1.6 mit Rust 1.100.1 im Container.

**Ergebnis: weiter**, mit zwei offenen Punkten (siehe unten). Nichts von dem, was der Probelauf klären sollte (SQLite, Upload, externer Prozess, Ausliefern der App), ist gescheitert.

## Was geprüft wurde

Die Probe liegt unter `probe/`: eine Laravel-Rust-App ohne Inertia (`default-features = false`, nur `database-sqlite`) und eine Vite-React-App unter `probe/web/`, die nach `probe/public/` baut.

| Punkt | Ergebnis |
| --- | --- |
| Image läuft per `docker compose up` | Ja: `docker compose -f probe/compose.yaml up -d --build` (Port über `SPLITTI_PORT`, getestet mit 3917) |
| `/up` antwortet | Ja, 200 |
| SQLite unter `/data` | Ja: `sqlite:///data/splitti.sqlite?mode=rwc&journal_mode=wal&synchronous=normal`; Migrationen laufen im Startskript vor dem Server (`splitti migrate --force`) |
| Besitzer der Daten | Dateien unter `./data` gehören dem Besitzer des Ordners, nicht root (Startskript wie in 0.2) |
| Datei-Upload | Ja: `POST /api/v1/probe/scans` mit `UploadedFile` und `#[validate(required, image, max_kilobytes(15360))]`; Foto A (2,4 MB) angenommen, eine Markdown-Datei mit 422 abgelehnt |
| Tesseract als externes Programm | Ja: `laravel::process::Process` ruft `tesseract` mit dem Sprachmodell aus `tessdata/` auf; Foto A in 0,9 s gelesen (23 Zeilen, ohne Vorverarbeitung erwartungsgemäß schlecht) |
| Rust-Server liefert die App aus | Ja: Dateien aus `public/` ohne Route, `index.html` für `/` und jeden unbekannten Pfad über die Fallback-Route |
| Unbekannter Pfad unter `/api/` | 404 als JSON (`{"message":"Not Found"}`; die Form `error`/`message` fehlt noch) |
| Installierbarkeit in Chromium | Keine Hindernisse (`Page.getInstallabilityErrors` leer, Manifest ohne Fehler); Prüfung: `node probe/pwa-check.mjs` |
| Öffnen ohne Netz | Ja: `/g/abc/scan` lädt offline aus dem Service Worker und zeigt den Hinweis „Keine Verbindung zum Server. Bist du im Heimnetz?“ |

## Messwerte

- Image-Größe: 233 MB (Debian trixie-slim, Tesseract, Sprachmodell 15 MB, Binary, App).
- Bauzeit lokal (16 Kerne): rund 190 s bis zum Ende des ersten Kompilierens aller 400 Crates; ein Neubau nach einer Änderung am App-Code mit warmem Cache 8 s. Ein vollständig kalter, fehlerfreier Durchlauf wurde nicht eigens gemessen. Auf den Runnern von GitHub ist mit deutlich mehr zu rechnen; nicht gemessen.

## Offen

1. **Workflow nicht gelaufen.** `.github/workflows/image.yml` ist geschrieben (baut `probe/Dockerfile`, legt das Image unter `ghcr.io/semmelsamu/splitti` ab), aber der Zweig wurde nicht gepusht. Ob Bau und Ablage in der Registry funktionieren, ist ungeprüft.
2. **Gerüst nicht mit der CLI erzeugt.** `laravel new --rust` braucht die neue Laravel-CLI (`curl -fsSL https://laravel.com/install.sh | sh`); der Composer-Installer 5.33 kennt `--rust` nicht. Die Probe wurde aus dem geklonten Gerüst `github.com/laravel/rust` (Commit 53c0ea1) von Hand abgeleitet. Das eigentliche Projekt legt der Besitzer selbst mit der CLI an.

## Beobachtungen für die weiteren Meilensteine

- Lokal ist Rust 1.96 installiert; Laravel Rust braucht 1.99. `probe/rust-toolchain.toml` nagelt 1.100.1 fest. `Cargo.lock` wurde im Container erzeugt.
- In Produktion beantwortet Laravel nur Anfragen für den Host aus `APP_URL`, alles andere mit 400. Splitti wird per IP, Hostname und Proxy erreicht; die Probe entfernt deshalb die Middleware `TrustHosts`.
- Ohne `APP_KEY` startet die App nicht sinnvoll; das Startskript erzeugt den Schlüssel einmal (`splitti key:generate --show`) und legt ihn als `/data/app.key` ab.
- Die Web-Gruppe setzt auf der App-Hülle Session- und XSRF-Cookies. Splitti braucht beides nicht; in M1 entfernen (`StartSession`, `EncryptCookies`, `PreventRequestForgery`) oder die Hülle außerhalb der Web-Gruppe ausliefern.
- Validierungsmeldungen kommen auf Englisch und in der Form `{ message, errors }`. Für den Vertrag (`{ error, message }`, deutsch) braucht es eine eigene Fehlerbehandlung (`docs/errors.md`, `docs/validation.md` im Crate).
- Die Dokumentation liegt dem Crate bei: `~/.cargo/registry/src/*/laravel-rust-0.1.6/docs/`.
- Auf Port 3000 läuft auf diesem Rechner die App aus 0.2 (Container `splitti-splitti-1`); für Tests einen anderen Port nehmen.
