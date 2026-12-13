#!/bin/sh
set -eu

cd "$(dirname "$0")"

[ "$(uname -s)" = "Linux" ] || { echo "preflight: Linux server required" >&2; exit 1; }
[ "$(uname -m)" = "x86_64" ] || { echo "preflight: x86_64 required by pinned images" >&2; exit 1; }
[ -f .env ] || { echo "preflight: create deploy/.env with init-secrets.sh" >&2; exit 1; }
[ "$(stat -c '%a' .env)" = "600" ] || { echo "preflight: deploy/.env must have mode 600" >&2; exit 1; }
docker compose version >/dev/null

set -a
. ./.env
set +a

for domain in "${APP_DOMAIN:-}" "${RELAY_DOMAIN:-}"; do
  case "$domain" in
    ""|*example*|*invalid*|*localhost*|*[!A-Za-z0-9.-]*)
      echo "preflight: replace placeholder or invalid domain values" >&2
      exit 1
      ;;
  esac
done
[ "$APP_DOMAIN" != "$RELAY_DOMAIN" ] || { echo "preflight: domains must differ" >&2; exit 1; }
[ "${#MANABREW_SERVER_KEY}" -ge 48 ] || { echo "preflight: relay key is missing or too short" >&2; exit 1; }
[ "$MANABREW_SERVER_KEY" != "forge" ] || { echo "preflight: replace the default relay key" >&2; exit 1; }
case "${PRIVATE_ACCESS_BCRYPT_HASH:-}" in
  '$2'*) ;;
  *) echo "preflight: bcrypt access hash is missing" >&2; exit 1 ;;
esac
[ "${#HUB_SECRET_KEY}" -ge 48 ] || { echo "preflight: Hub secret is missing or too short" >&2; exit 1; }
[ "${#RESEND_API_KEY}" -ge 20 ] || { echo "preflight: Resend API key is missing or too short" >&2; exit 1; }
case "${AUTH_EMAIL_FROM:-}" in
  *"<"*"@"*">"*) ;;
  *) echo "preflight: AUTH_EMAIL_FROM must be Name <address@domain>" >&2; exit 1 ;;
esac

docker compose --env-file .env -f compose.yml config --quiet
printf '%s\n' "preflight: configuration valid; secrets not displayed"
