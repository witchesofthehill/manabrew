#!/bin/sh
set -eu

cd "$(dirname "$0")"
[ -f .env ] || { echo "sync: deploy/.env is missing" >&2; exit 1; }
set -a
. ./.env
set +a
cache_dir=${ART_CACHE_HOST_DIR:-/opt/my_mtg/art-cache}
mkdir -p "$cache_dir"
exec /usr/bin/flock -n /tmp/my-mtg-art-cache-sync.lock \
  docker compose --env-file .env -f compose.yml run --rm --no-deps art-cache-sync
