# Splitti

Self-hosted cost-splitting app for shared flats: scan receipts, assign items to members with a tap, settle balances.

- Runs as one Docker container
- No accounts: whoever has a group's invite link belongs to it
- Text recognition for receipts with OCR running locally
- Installable as a PWA, offline support

## Installation

Make sure you have [Docker](https://www.docker.com/) and [Docker Compose](https://docs.docker.com/compose/) installed.

```sh
# Create an empty directory
mkdir splitti && cd splitti

# Get the current compose.yml or copy it from `compose.yml` of this repo
curl -fsSLO https://raw.githubusercontent.com/semmelsamu/splitti/main/compose.yaml

# Create the data directory
mkdir data
```

Create a file `.env` next to `compose.yaml`

```ini
# Port on the home server under which Splitti is reachable
SPLITTI_PORT=3000
# Which image: latest (default, state of main), a version like 1.0.0 or a commit ID
SPLITTI_TAG=latest
```

Then start Splitti with:

```sh
docker compose up -d
```

## HTTPS and your own address

The browser allows these functions only over HTTPS: camera, share menu, installation as an app, and start without a connection. Splitti itself speaks only HTTP, you will need to setup HTTPS youself, e.g. via a reverse proxy like [NPM](https://nginxproxymanager.com/).

## Update Splitti

Run these commands to update your Splitti container:

```sh
docker compose pull
docker compose up -d
```

## Backup

All application data is stored in `data/`. Make sure to back it up regularly, e.g. like so:

```sh
docker compose stop
cp -a data ../splitti-backup-$(date +%F)
docker compose start
```

## Troubleshooting

| Observation                                                  | What helps                                                                                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| The container does not start                                 | `docker compose logs splitti` shows the name of a failed migration. The data stays unchanged.                                         |
| `docker compose pull` reports "denied"                       | The package is not public: `docker login ghcr.io` (see Installation).                                                                 |
| "No connection to the server. Are you on your home network?" | The phone does not reach the server. Check the Wi-Fi. `docker compose ps` shows if the container runs and is "healthy".               |
| The proxy rejects photos (413)                               | Enter `client_max_body_size 25m;` in the proxy host (see above).                                                                      |
| The camera does not open in the app                          | Without HTTPS, the browser does not give access to the camera. "From gallery" always works.                                           |
| The container stops with "the folder data/ belongs to root"  | `data/` did not exist before the first start, so Docker created it as root. `sudo chown -R $USER: data`, then `docker compose up -d`. |

## Development

Splitti is purely Vibe-Coded, instructions can be found in `AGENTS.md`.

## Third-party licenses

- The German language model under `tessdata/` comes from the Tesseract project (Apache License 2.0, see `tessdata/LICENSE`).
- The image gets Tesseract itself from the Debian packages (Apache License 2.0).
- `Cargo.lock` lists the dependencies of the server. `web/package-lock.json` lists the dependencies of the app.
