#!/bin/sh
set -eu

cd "$(dirname "$0")"
[ ! -e .env ] || { echo "init: deploy/.env already exists; refusing to overwrite" >&2; exit 1; }
command -v openssl >/dev/null || { echo "init: openssl is required" >&2; exit 1; }

printf 'Public app domain: '
read -r app_domain
printf 'Public relay domain: '
read -r relay_domain
for domain in "$app_domain" "$relay_domain"; do
  case "$domain" in
    ""|*example*|*invalid*|*localhost*|*[!A-Za-z0-9.-]*)
      echo "init: enter real DNS hostnames" >&2
      exit 1
      ;;
  esac
done

printf 'Private access username [owner]: '
read -r access_user
access_user=${access_user:-owner}
case "$access_user" in
  *[!A-Za-z0-9_.-]*) echo "init: invalid username" >&2; exit 1 ;;
esac

printf 'Private access password (not stored): '
stty -echo
trap 'stty echo' EXIT INT TERM
read -r access_password
stty echo
trap - EXIT INT TERM
printf '\n'
[ "${#access_password}" -ge 16 ] || { echo "init: use at least 16 characters" >&2; exit 1; }

relay_key=$(openssl rand -hex 32)
access_hash=$(printf '%s\n' "$access_password" | docker run --rm -i --entrypoint caddy \
  ghcr.io/witchesofthehill/manabrew-web:3.102.1@sha256:89aeb7253b733189c69fb75eb8273668640acb4f852641d9b66b68b8eb8ebab3 \
  hash-password)
unset access_password

umask 077
{
  printf "APP_DOMAIN='%s'\n" "$app_domain"
  printf "RELAY_DOMAIN='%s'\n" "$relay_domain"
  printf "MANABREW_SERVER_KEY='%s'\n" "$relay_key"
  printf "PRIVATE_ACCESS_USERNAME='%s'\n" "$access_user"
  printf "PRIVATE_ACCESS_BCRYPT_HASH='%s'\n" "$access_hash"
} > .env
unset relay_key access_hash
printf '%s\n' "init: wrote deploy/.env with mode 600; no secret was printed"
