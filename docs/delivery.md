# Commit, push and release

Read this file before a commit, a push or a release.

## Before every commit

All tests must be green. Run the full chain:

```sh
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace && cargo build --release && (cd web && npm run lint && npm run check && npm run api:check && npm test && npm run build && npm run test:e2e)
```

- If the change changes a rule, update the doc of its area (see the table "Docs" in `AGENTS.md`).
- The Rust tests of the server request the app shell. They need `public/index.html` from `npm run build`.

## Push

Push only when the owner tells you to. A push to `main` builds the image `latest` again, and the home server pulls that image.

## Release and operation

- GitHub Actions (`.github/workflows/release.yml`) builds the image on every push to `main` and stores it as `latest` under `ghcr.io/semmelsamu/splitti`. A tag `vX.Y.Z` on `main` also stores it as `X.Y.Z` and creates a GitHub release. The version in `Cargo.toml` must match the tag. The home server does not compile anything.
- Installation needs only `compose.yaml` and a folder `data/`, not the repo (see README). Update: `docker compose pull && docker compose up -d`. A change to `compose.yaml` must be named in the release notes, because the update does not get it.
- The data stays after updates and after `docker compose down`. Migrations run at start. If one migration fails, the container does not start.
- The container runs as the owner of `./data`. If `./data` belongs to root on the host, the entrypoint stops with a message. Rootless Docker is allowed.
- `compose.yaml` keeps the commented lines for the proxy network with the placeholder `YOUR_PROXY_NETWORK_NAME`.
- The SQLite database runs in WAL mode with one connection. Back up `data/` with the container stopped.
