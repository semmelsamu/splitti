# Splitti

Self-hosted cost-splitting app for shared flats: scan receipts, assign items to members with a tap, settle balances.

- Runs as one Docker container on the home server, only in the home network.
- No accounts: whoever has a group's invite link belongs to it.
- Text recognition runs on the server (Tesseract). No data leaves the home network.
- You can install it as an app on the phone. Away from home, it shows the last known balances and queues photos and entries. Back in the home network, the app uploads them.

Version 0.3 consists of a server in Rust (Laravel Rust, JSON API under `/api/v1`) and a React app that the server delivers as well. No Node runs at runtime.

## Installation

Requirement: Docker with Compose on the home server (x86-64). GitHub Actions builds the image and stores it under `ghcr.io/semmelsamu/splitti`. The home server does not compile anything and needs only `compose.yaml`, not the repo.

```sh
mkdir splitti && cd splitti
curl -fsSLO https://raw.githubusercontent.com/semmelsamu/splitti/main/compose.yaml
mkdir data
docker compose up -d
```

Then Splitti is available at `http://<server-address>:3000`. At the first start, the container creates the database. Migrations run automatically at every start. If one migration fails, the container does not start.

Create `data/` as your own user before the first start. The container runs as the owner of this folder. If the folder is missing, Docker creates it as root, and the container stops with a message.

If the package in the registry is not public, the server needs a one-time login: `docker login ghcr.io` with a GitHub token that may read packages (`read:packages`).

To build the image yourself (takes a few minutes and needs space), run `docker build -t ghcr.io/semmelsamu/splitti:latest .` in the repo. Then `docker compose up -d` uses the local image. The next `docker compose pull` replaces it with the image from the registry.

### Change port and version

Create a file `.env` next to `compose.yaml` (it is not part of Git):

```ini
# Port on the home server under which Splitti is reachable
SPLITTI_PORT=3000
# Which image: latest (default, state of main), a version like 1.0.0 or a commit ID
SPLITTI_TAG=latest
```

Then `docker compose up -d`.

## HTTPS and your own address

The browser allows these functions only over HTTPS: camera, share menu, installation as an app, and start without a connection. Splitti itself speaks only HTTP. The existing Nginx Proxy Manager provides the certificate. The DNS in the home network (for example Pi-hole) resolves the name. Without HTTPS, you can still use Splitti in the browser. Then you add photos with "From gallery" or with the camera app of the phone.

1. **DNS in the home network:** point a name at the server's address, for example `splitti.<your-domain>`.
2. **Nginx Proxy Manager:** create a "Proxy Host"
   - Domain Names: the name from step 1
   - Scheme: `http`
   - Forward Hostname / IP and Forward Port: see below, depending on the connection
   - SSL: choose a certificate for the name and turn on "Force SSL"
   - Under "Advanced" enter `client_max_body_size 25m;` so that phone photos get through
3. Do not forward a port to the outside. Splitti does not need it.

| Connection | Forward Hostname / IP | Forward Port |
| --- | --- | --- |
| via the port on the server (no further setup) | server address | value of `SPLITTI_PORT` (default 3000) |
| via the proxy's Docker network (next section) | `splitti` | `3000` |

### Join the proxy network

If the Nginx Proxy Manager runs in Docker on the same server, Splitti can join its network directly. `compose.yaml` contains commented lines for this.

1. Find out the name of the proxy network:

   ```sh
   docker network ls
   # or specifically, with the name of the proxy container:
   docker inspect <proxy-container> --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{"\n"}}{{end}}'
   ```

2. In `compose.yaml`, uncomment the two lines under "Proxy network" and the block at the very bottom, and enter the network name:

   ```yaml
       networks:
         - proxy

   networks:
     proxy:
       external: true
       name: <proxy-network-name>
   ```

3. `docker compose up -d`
4. In Nginx Proxy Manager, enter `splitti` and port `3000` as the target.

The port on the server stays reachable alongside. If you want Splitti reachable only through the proxy, delete the `ports` block in `compose.yaml`.

The update does not touch your `compose.yaml`. Your changes stay.

## Update

```sh
docker compose pull
docker compose up -d
```

`docker compose pull` gets the new image. The data stays, also after `docker compose down`. Migrations run before the server starts. They only go forward: back up `data/` before an update if you want to return to an older version. The release notes on GitHub say when `compose.yaml` changes. After an update, the app on the phones shows the notice "New version available" when you open it the next time.

## Backup

All data is in the folder `data/` next to `compose.yaml`. The folder is not part of Git. It stays after updates and after `docker compose down`.

| Content | Meaning |
| --- | --- |
| `data/splitti.sqlite` | Database (SQLite): groups, members, receipts, payments, history |
| `data/splitti.sqlite-wal`, `-shm` | Belong to the database while the container runs |
| `data/images/` | Receipt images of saved receipts and group images, one folder per group |
| `data/drafts/` | Images of scans that are not saved yet. The server deletes them after one day |
| `data/app.key` | The server's key, created on first start |

`data/` does not contain the photos and entries that a phone queued away from home and did not upload yet. Until the upload, they exist only on the phone.

A backup is a copy of this folder, safest with the container briefly stopped:

```sh
docker compose stop
cp -a data ../splitti-backup-$(date +%F)
docker compose start
```

Restore: stop the container, replace the folder `data/` with the copy, start the container.

```sh
docker compose stop
mv data data.old && cp -a ../splitti-backup-2026-12-04 data
docker compose start
```

The files belong to the user who owns the folder `data/`. You do not need `sudo`.

Important: a group's invite link is its only key and exists only on the members' devices (and in the database). Keep it.

## Usage in brief

1. **Create a group:** name of the group, your own name, further members. Share the invite link. Each person who opens it selects who they are.
2. **Scan a receipt:** take a photo or choose one from the gallery. Recognition takes a few seconds. Then tap each item and assign it to people. Items can stay open. An open item counts for nobody.
3. **Manual entry:** one amount for several people, or a receipt with its own items.
4. **Settle up:** Splitti suggests the smallest number of transfers. A recorded payment makes the balances even.
5. **History:** every change appears in the history with name and time. You can restore deleted receipts.

Calculation is in whole cents and in equal shares. If an amount does not divide evenly, nobody deviates by more than one cent per receipt, and the leftover cent moves from receipt to receipt.

### Away mode

The server is only reachable in the home network. Outside it, the installed app still starts and shows away mode:

- for each known group, the balances from the last visit in the home network, with "As of …"
- **Queue photo:** the phone stores the receipt. The server recognizes it only when you are in the home network.
- **Queue entry:** description, amount, date, who paid and who shares the amount.

Back in the home network, when the app is open, queued entries become receipts. The server recognizes queued photos. They appear in the group overview under "Queued receipts" until somebody splits and saves them. If an upload stops, the app tries it again. The server does not create anything twice. The server can reject an entry, for example because somebody removed a member in the meantime. Then the queued entry stays with the reason, and you can edit or discard it.

All other functions (view receipts, change receipts, settle up, settings) work only in the home network. While the app is closed, it does not synchronize anything.

### Install as an app

Over HTTPS (see above), the browser lets you install the app. In Chrome on Android, use "Install app" in the menu. In Safari on the iPhone, use "Share → Add to Home Screen".

## Troubleshooting

| Observation | What helps |
| --- | --- |
| The container does not start | `docker compose logs splitti` shows the name of a failed migration. The data stays unchanged. |
| `docker compose pull` reports "denied" | The package is not public: `docker login ghcr.io` (see Installation). |
| "No connection to the server. Are you on your home network?" | The phone does not reach the server. Check the Wi-Fi. `docker compose ps` shows if the container runs and is "healthy". |
| The proxy rejects photos (413) | Enter `client_max_body_size 25m;` in the proxy host (see above). |
| The camera does not open in the app | Without HTTPS, the browser does not give access to the camera. "From gallery" always works. |
| The container stops with "the folder data/ belongs to root" | `data/` did not exist before the first start, so Docker created it as root. `sudo chown -R $USER: data`, then `docker compose up -d`. |

## Development

Requirements: Rust per `rust-toolchain.toml`, Node.js 22.23 or later and the program `tesseract` (package `tesseract-ocr` or `tesseract`).

The rules for agents are in `AGENTS.md`, `src/AGENTS.md` and `web/AGENTS.md`. In short:

```sh
cp .env.example .env && cargo run -- key:generate   # once
(cd web && npm install && npx playwright install chromium)   # once
cargo run -- migrate && cargo run                    # server on port 8000
cd web && npm install && npm run dev                 # app on port 3000, forwards /api
```

Tests: `cargo test --workspace` (calculation core, recognition, server) and `npm run test:e2e` in `web/`. The second command runs browser and API tests against the built binary. Run `cargo build --release` and `npm run build` first.

Documents:

- `docs/api/v1.yaml` is the API contract.
- `docs/split-rules.md`, `docs/text-recognition.md`, `docs/groups-and-access.md` and `docs/away-mode.md` describe the rules of each area.

## Third-party licenses

- The German language model under `tessdata/` comes from the Tesseract project (Apache License 2.0, see `tessdata/LICENSE`).
- The image gets Tesseract itself from the Debian packages (Apache License 2.0).
- `Cargo.lock` lists the dependencies of the server. `web/package-lock.json` lists the dependencies of the app.
