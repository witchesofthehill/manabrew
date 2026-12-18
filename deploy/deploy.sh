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
  host_caddy_sum=$(sha256sum Caddyfile | awk '{print $1}')
  container_caddy_sum=$(docker compose --env-file .env -f compose.yml exec -T caddy \
    sha256sum /etc/caddy/Caddyfile | awk '{print $1}')
  if [ "$host_caddy_sum" != "$container_caddy_sum" ]; then
    docker compose --env-file .env -f compose.yml up -d --force-recreate --no-deps caddy
  else
    docker compose --env-file .env -f compose.yml exec -T caddy \
      caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
  fi
fi

printf '%s\n' "$release_id" > "$state_dir/current-release"
docker compose --env-file .env -f compose.yml ps
printf 'deploy: release %s started; browser gameplay still requires acceptance\n' "$release_id"
