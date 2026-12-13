#!/bin/sh
set -eu

tag=${1:?usage: scripts/update-from-upstream.sh vX.Y.Z}
case "$tag" in
  v[0-9]*.[0-9]*.[0-9]*) ;;
  *) echo "update: use an explicit upstream release tag" >&2; exit 1 ;;
esac

repo_root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$repo_root"
[ -z "$(git status --porcelain)" ] || {
  echo "update: commit or otherwise preserve working-tree changes first" >&2
  exit 1
}

git fetch upstream main --tags
git rev-parse --verify "$tag^{commit}" >/dev/null
git switch -c "update/$tag" "$tag"
git submodule update --init --recursive

printf 'update: on update/%s at %s\n' "$tag" "$(git rev-parse HEAD)"
git submodule status forge
printf '%s\n' "update: build, test, and check the card pool before any production merge"
