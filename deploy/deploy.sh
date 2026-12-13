#!/bin/sh
set -eu

release_id=${1:-$(date -u +%Y%m%dT%H%M%SZ)}
cd "$(dirname "$0")"
./preflight.sh
docker compose --env-file .env -f compose.yml pull
./record-release.sh "$release_id"
docker compose --env-file .env -f compose.yml up -d --remove-orphans

repo_root=$(CDPATH= cd -- .. && pwd)
state_dir=${MY_MTG_STATE_DIR:-"$(dirname "$repo_root")/state"}
if [ -f "$state_dir/current-release" ]; then
  docker compose --env-file .env -f compose.yml exec -T caddy \
    caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
fi

printf '%s\n' "$release_id" > "$state_dir/current-release"
docker compose --env-file .env -f compose.yml ps
printf 'deploy: release %s started; browser gameplay still requires acceptance\n' "$release_id"
