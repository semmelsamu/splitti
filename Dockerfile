# syntax=docker/dockerfile:1
# GitHub Actions builds this image and pushes it to ghcr.io/semmelsamu/splitti;
# the home server only pulls it.

# --- the React app -----------------------------------------------------------
FROM node:26-trixie-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts
COPY web ./
COPY docs/api /src/docs/api
RUN npm run build

# --- the Rust server ---------------------------------------------------------
FROM rust:1.100.1-slim-trixie AS server
WORKDIR /src
COPY Cargo.toml Cargo.lock build.rs rust-toolchain.toml rustfmt.toml ./
COPY crates ./crates
COPY src ./src
COPY database ./database
RUN --mount=type=cache,target=/usr/local/cargo/registry \
  --mount=type=cache,target=/src/target \
  cargo build --release --locked \
  && cp target/release/splitti /usr/local/bin/splitti

# --- the image that runs on the home server ----------------------------------
FROM debian:trixie-slim AS runtime

# The German language model comes from the repo (tessdata/), not from Debian:
# Debian ships the small "fast" model, which reads receipts noticeably worse.
RUN apt-get update \
  && apt-get install -y --no-install-recommends tesseract-ocr curl util-linux \
  && rm -rf /var/lib/apt/lists/*

ENV APP_NAME=Splitti \
  APP_ENV=production \
  APP_DEBUG=false \
  SERVER_HOST=0.0.0.0 \
  SERVER_PORT=3000 \
  DATA_DIR=/data \
  DB_CONNECTION=sqlite \
  DATABASE_URL="sqlite:///data/splitti.sqlite?mode=rwc&journal_mode=wal&synchronous=normal" \
  DB_MAX_CONNECTIONS=1 \
  QUEUE_CONNECTION=database \
  CACHE_STORE=database \
  LOG_CHANNEL=stderr \
  TESSDATA_DIR=/app/tessdata

WORKDIR /app
COPY --from=server /usr/local/bin/splitti /usr/local/bin/splitti
COPY --from=web /src/public ./public
COPY tessdata ./tessdata
COPY docker/entrypoint.sh /usr/local/bin/splitti-entrypoint

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/up || exit 1

ENTRYPOINT ["splitti-entrypoint"]
CMD ["splitti"]
