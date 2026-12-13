#!/bin/sh
set -eu

[ "$(id -u)" -eq 0 ] || { echo "install: root required" >&2; exit 1; }
. /etc/os-release
[ "$ID" = "debian" ] && [ "$VERSION_ID" = "12" ] || { echo "install: Debian 12 required" >&2; exit 1; }
[ "$(dpkg --print-architecture)" = "amd64" ] || { echo "install: amd64 required" >&2; exit 1; }
! command -v docker >/dev/null 2>&1 || { echo "install: Docker already exists; refusing to replace it" >&2; exit 1; }
[ ! -e /etc/apt/keyrings/docker.asc ] || { echo "install: Docker key already exists; review it manually" >&2; exit 1; }
[ ! -e /etc/apt/sources.list.d/docker.sources ] || { echo "install: Docker APT source already exists; review it manually" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl git
install -m 0755 -d /etc/apt/keyrings
curl --fail --silent --show-error --location \
  --connect-timeout 10 --max-time 60 \
  --retry 3 --retry-all-errors --retry-delay 5 \
  https://download.docker.com/linux/debian/gpg \
  --output /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: $VERSION_CODENAME
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
EOF

apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

docker version
docker compose version
docker info --format 'server={{.ServerVersion}} os={{.OSType}} arch={{.Architecture}} driver={{.Driver}}'
printf '%s\n' "install: Docker and Git installed; no Manabrew container or public port was created"
