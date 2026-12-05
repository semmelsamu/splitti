#!/bin/sh
# Runs the app as the owner of the mounted data folder, so the database and the
# receipt images on the host belong to the user who created the folder, not to root.
set -e

if [ "$(id -u)" = "0" ]; then
    mkdir -p "$DATA_DIR"
    owner_uid="$(stat -c %u "$DATA_DIR")"
    owner_gid="$(stat -c %g "$DATA_DIR")"
    if [ "$owner_uid" != "0" ]; then
        exec setpriv --reuid="$owner_uid" --regid="$owner_gid" --clear-groups "$0" "$@"
    fi

    # Root in the container is root on the host only without a user namespace.
    # With rootless Docker, uid 0 here is the user on the host, and that is correct.
    host_uid="$(awk 'NR == 1 { print ($1 == 0 ? $2 : -1) }' /proc/self/uid_map)"
    if [ "$host_uid" = "0" ]; then
        echo "Error: the folder data/ belongs to root." >&2
        echo "Docker creates the folder as root if it does not exist before the first start." >&2
        echo "Run 'sudo chown -R \$USER: data' next to compose.yaml. Then run 'docker compose up -d'." >&2
        exit 1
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
