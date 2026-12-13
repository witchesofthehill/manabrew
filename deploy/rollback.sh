#!/bin/sh
set -eu

release_id=${1:?usage: rollback.sh RELEASE_ID}
case "$release_id" in
  ..|*[!A-Za-z0-9_.-]*) echo "rollback: invalid release id" >&2; exit 1 ;;
esac

repo_root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
state_dir=${MY_MTG_STATE_DIR:-"$(dirname "$repo_root")/state"}
record_dir="$state_dir/releases/$release_id"
[ -d "$record_dir" ] || { echo "rollback: release record not found" >&2; exit 1; }
[ -f "$record_dir/env" ] || { echo "rollback: recorded env is missing" >&2; exit 1; }

cd "$repo_root/deploy"
./record-release.sh "pre-rollback-$(date -u +%Y%m%dT%H%M%SZ)"
cp "$record_dir/compose.yml" "$record_dir/Caddyfile" "$record_dir/VERSIONS.lock" .
cp "$record_dir/env" .env
chmod 600 .env
./preflight.sh
docker compose --env-file .env -f compose.yml pull
docker compose --env-file .env -f compose.yml up -d --remove-orphans
printf '%s\n' "$release_id" > "$state_dir/current-release"
docker compose --env-file .env -f compose.yml ps
printf 'rollback: restored release %s; review the resulting Git diff\n' "$release_id"
