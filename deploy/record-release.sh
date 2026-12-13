#!/bin/sh
set -eu

release_id=${1:?usage: record-release.sh RELEASE_ID}
case "$release_id" in
  ..|*[!A-Za-z0-9_.-]*) echo "record: invalid release id" >&2; exit 1 ;;
esac

repo_root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
state_dir=${MY_MTG_STATE_DIR:-"$(dirname "$repo_root")/state"}
record_dir="$state_dir/releases/$release_id"
umask 077
mkdir -p "$state_dir/releases"
mkdir "$record_dir"

cp "$repo_root/deploy/compose.yml" "$repo_root/deploy/Caddyfile" "$repo_root/deploy/VERSIONS.lock" "$record_dir/"
[ ! -f "$repo_root/deploy/.env" ] || cp "$repo_root/deploy/.env" "$record_dir/env"
git -C "$repo_root" rev-parse HEAD > "$record_dir/manabrew-commit"
git -C "$repo_root" submodule status forge > "$record_dir/forge-submodule"
date -u +%Y-%m-%dT%H:%M:%SZ > "$record_dir/recorded-at"

cd "$repo_root/deploy"
: > "$record_dir/images"
awk '/^[[:space:]]+image:/ {print $2}' compose.yml | while IFS= read -r image; do
  docker image inspect --format '{{json .RepoDigests}}' "$image" >> "$record_dir/images"
done
printf '%s\n' "$release_id" > "$state_dir/pending-release"
printf 'record: saved release %s without displaying secrets\n' "$release_id"
