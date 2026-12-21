#!/bin/sh
set -eu

cd "$(dirname "$0")"
[ -f .env ] || { echo "object-storage sync: deploy/.env is missing" >&2; exit 1; }
set -a
. ./.env
set +a

bucket=${ROS_BUCKET:?set ROS_BUCKET in deploy/.env}
endpoint=${ROS_ENDPOINT:?set ROS_ENDPOINT in deploy/.env}
credentials=${ROS_CREDENTIALS_FILE:-/opt/my_mtg/state/ros-credentials.env}
aws_config=${ROS_AWS_CONFIG_FILE:-/opt/my_mtg/state/ros-aws.conf}
image=${ROS_AWS_IMAGE:-amazon/aws-cli:2.44.5}
cache_dir=${ART_CACHE_HOST_DIR:-/opt/my_mtg/art-cache}

[ -f "$credentials" ] || { echo "object-storage sync: credentials file is missing" >&2; exit 1; }
[ -f "$aws_config" ] || { echo "object-storage sync: AWS config file is missing" >&2; exit 1; }
[ -d "$cache_dir/image-cache" ] || { echo "object-storage sync: image cache is missing" >&2; exit 1; }

exec docker run --rm \
  --env-file "$credentials" \
  -e AWS_CONFIG_FILE=/etc/ros-aws.conf \
  -v "$aws_config:/etc/ros-aws.conf:ro" \
  -v "$cache_dir/image-cache:/data:ro" \
  "$image" \
  s3 sync /data/ "s3://$bucket/scryfall-img/" \
  --cache-control "public, max-age=31536000, immutable" \
  --no-progress \
  --endpoint-url "$endpoint" \
  --exclude "*.part" \
  --exclude "pinned.json" \
  --exclude "card-data/*" \
  --exclude "card-names.json" \
  --exclude "sets.json"
