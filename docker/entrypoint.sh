#!/bin/sh
# Runs the app as the owner of the mounted data folder, so the database and the
# receipt images on the host belong to the user who cloned the repo, not to root.
set -e

if [ "$(id -u)" = "0" ]; then
    mkdir -p "$DATA_DIR"
    owner_uid="$(stat -c %u "$DATA_DIR")"
    owner_gid="$(stat -c %g "$DATA_DIR")"
    if [ "$owner_uid" != "0" ]; then
        exec setpriv --reuid="$owner_uid" --regid="$owner_gid" --clear-groups "$0" "$@"
    fi
fi

# The script creates the key that encrypts cookies one time and keeps it with the data.
if [ -z "$APP_KEY" ]; then
    if [ ! -s "$DATA_DIR/app.key" ]; then
        (umask 077 && splitti key:generate --show > "$DATA_DIR/app.key")
    fi
    APP_KEY="$(cat "$DATA_DIR/app.key")"
    export APP_KEY
fi

mkdir -p storage/app storage/logs storage/framework 2>/dev/null || true

# A failed migration stops the container before it serves anything.
splitti migrate --force

exec "$@"
