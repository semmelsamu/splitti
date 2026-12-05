# Splitti

Self-hosted cost-splitting app for shared flats: scan receipts, assign items to members with a tap, settle balances.

- Runs as one Docker container on the home server, only in the home network.
- No accounts: whoever has a group's invite link belongs to it.
- Text recognition runs on the server (Tesseract); nothing leaves the home network.
- Installable as an app on the phone. On the way it shows the last known balances and queues photos and entries; back in the home network they are uploaded.

Version 0.3 consists of a server in Rust (Laravel Rust, JSON API under `/api/v1`) and a React app that the server delivers as well. No Node runs at runtime.

## Installation

Requirement: Docker with Compose on the home server (x86-64). GitHub Actions builds the image and stores it under `ghcr.io/semmelsamu/splitti`; nothing is compiled on the server.

```sh
git clone https://github.com/semmelsamu/splitti.git
cd splitti
docker compose up -d
```

Splitti is then reachable at `http://<server-address>:3000`. On first start the container creates the database; migrations run automatically on every start, and if one fails, the container does not start.

If the package in the registry is not public, the server needs a one-time login: `docker login ghcr.io` with a GitHub token that may read packages (`read:packages`).

If you prefer to build the image yourself (takes a few minutes and needs space): `docker compose up -d --build`.

### Change port and version

Create a file `.env` next to `compose.yaml` (it is not part of Git):

```ini
# Port on the home server under which Splitti is reachable
SPLITTI_PORT=3000
# Which image: latest (default, state of main), a version like 0.3.0 or a commit ID
SPLITTI_TAG=latest
```

Then `docker compose up -d`.

## HTTPS and your own address

Camera, share menu, installing as an app and starting without a connection only work in the browser over HTTPS. Splitti itself only speaks HTTP; the existing Nginx Proxy Manager provides the certificate, and the DNS in the home network resolves the name (for example Pi-hole). Without HTTPS Splitti can still be used in the browser; photos then come via "From gallery" or the phone's camera app.

1. **DNS in the home network:** point a name at the server's address, for example `splitti.<your-domain>`.
2. **Nginx Proxy Manager:** create a "Proxy Host"
   - Domain Names: the name from step 1
   - Scheme: `http`
   - Forward Hostname / IP and Forward Port: see below, depending on the connection
   - SSL: choose a certificate for the name and turn on "Force SSL"
   - Under "Advanced" enter `client_max_body_size 25m;` so that phone photos get through
3. There is no port forwarding to the outside and none is needed.

| Connection | Forward Hostname / IP | Forward Port |
| --- | --- | --- |
| via the port on the server (no further setup) | server address | value of `SPLITTI_PORT` (default 3000) |
| via the proxy's Docker network (next section) | `splitti` | `3000` |

### Join the proxy network

If the Nginx Proxy Manager runs in Docker on the same server, Splitti can join its network directly. The spot for this is prepared in `compose.yaml`.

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

The port on the server stays reachable alongside. If you want Splitti reachable only through the proxy, remove the `ports` block in `compose.yaml`.

The change to `compose.yaml` is a local change in the repo. `git pull` keeps it as long as the file in the repo does not change at the same spot; otherwise Git reports the conflict and the lines are uncommented once more.

## Update

```sh
git pull
docker compose pull
docker compose up -d
```

`git pull` fetches a changed `compose.yaml`, `docker compose pull` the new image. The data is kept, also after `docker compose down`. After an update the app on the phones shows the notice "New version available" the next time it is opened.

## Backup

All data lives in the folder `data/` next to `compose.yaml`; it is not part of Git and survives updates and `docker compose down`.

| Content | Meaning |
| --- | --- |
| `data/splitti.sqlite` | Database (SQLite): groups, members, receipts, payments, history |
| `data/splitti.sqlite-wal`, `-shm` | Belong to the database while the container runs |
| `data/images/` | Receipt images of saved receipts and group images, one folder per group |
| `data/drafts/` | Images of scans that are not saved yet; deleted after one day |
| `data/app.key` | The server's key, created on first start |

Not in `data/` is what a phone has queued on the way and not uploaded yet: until the upload, these photos and entries exist only on the phone.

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

The files belong to the user who also owns the folder `data/`; `sudo` is not needed.

Important: a group's invite link is its only key and exists only on the members' devices (and in the database). Keep it.

## Usage in brief

1. **Create a group:** name of the group, your own name, further members. Share the invite link; whoever opens it chooses who they are.
2. **Scan a receipt:** take a photo or choose one from the gallery. Recognition takes a few seconds. Then tap each item and assign it to people; items may stay open and then count for nobody.
3. **Manual entry:** one amount for several people, or a receipt with its own items.
4. **Settle up:** Splitti suggests the fewest transfers; a recorded payment evens out the balances.
5. **History:** every change appears in the history with name and time. Deleted receipts can be restored.

Calculation is in whole cents and in equal shares. If an amount does not divide evenly, nobody deviates by more than one cent per receipt, and the leftover cent moves from receipt to receipt.

### Away mode

The server is only reachable in the home network. Outside it, the installed app still starts and shows away mode:

- for each known group, the balances from the last visit in the home network, with "As of …"
- **Queue a photo:** the receipt is stored on the phone; it is recognized only in the home network.
- **Queue an entry:** description, amount, date, who paid and who shares the amount.

Back in the home network, as soon as the app is open: queued entries become receipts. Queued photos are recognized and appear in the group overview under "Queued receipts" until they are split and saved. If an upload is interrupted, the app repeats it; nothing is created twice. If the server rejects something (for example because a member was removed in the meantime), the queued entry stays with the reason and can be edited or discarded.

Everything else (viewing receipts, changing them, settling up, settings) works only in the home network. Nothing is synchronized while the app is closed.

### Install as an app

Over HTTPS (see above) the browser offers installation: in Chrome on Android via "Install app" in the menu, in Safari on the iPhone via "Share → Add to Home Screen".

## Troubleshooting

| Observation | What helps |
| --- | --- |
| The container does not start | `docker compose logs splitti`: a failed migration is listed there by name. The data stays unchanged. |
| `docker compose pull` reports "denied" | The package is not public: `docker login ghcr.io` (see Installation). |
| "No connection to the server. Are you on your home network?" | The phone does not reach the server: check the Wi-Fi; `docker compose ps` shows whether the container runs and is "healthy". |
| Photos are rejected via the proxy (413) | Enter `client_max_body_size 25m;` in the proxy host (see above). |
| The camera does not open in the app | Without HTTPS the browser does not grant the camera; "From gallery" always works. |
| The files in `data/` belong to root | The folder `data/` belonged to root on first start. `sudo chown -R $USER: data`, then `docker compose up -d`. |

## Development

Structure, rules and all commands are in `CLAUDE.md`. In short:

```sh
cp .env.example .env && cargo run -- key:generate   # once
cargo run -- migrate && cargo run                    # server on port 8000
cd web && npm install && npm run dev                 # app on port 3000, forwards /api
```

Tests: `cargo test --workspace` (calculation core, recognition, server) and in `web/` `npm run test:e2e` (browser and API tests against the built binary; run `cargo build --release` and `npm run build` first).

Documents: Issue #9 is the specification (written in German), `docs/api/v1.yaml` the API contract, `docs/DECISIONS.md` records decisions, `docs/FINAL-REPORT.md` is the final report, `docs/OCR-REPORT-0.3.md` the text recognition result on the three test receipts.

## Third-party licenses

- The German language model under `tessdata/` comes from the Tesseract project (Apache License 2.0, see `tessdata/LICENSE`).
- Tesseract itself is installed in the image from Debian's packages (Apache License 2.0).
- The server's dependencies are listed in `Cargo.lock`, the app's in `web/package-lock.json`.
