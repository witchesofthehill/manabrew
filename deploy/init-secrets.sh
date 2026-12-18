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

printf 'Resend API key (not stored in Git): '
stty -echo
trap 'stty echo' EXIT INT TERM
read -r resend_api_key
stty echo
trap - EXIT INT TERM
printf '\n'
[ "${#resend_api_key}" -ge 20 ] || { echo "init: enter a valid Resend API key" >&2; exit 1; }
case "$resend_api_key" in *"'"*) echo "init: Resend API key cannot contain a single quote" >&2; exit 1 ;; esac

printf 'Auth email from (My MTG <login@mail.your-domain.tld>): '
read -r auth_email_from
case "$auth_email_from" in
  *"<"*"@"*">"*) ;;
  *) echo "init: use Name <address@domain>" >&2; exit 1 ;;
esac
case "$auth_email_from" in *"'"*) echo "init: email sender cannot contain a single quote" >&2; exit 1 ;; esac

relay_key=$(openssl rand -hex 32)
hub_secret=$(openssl rand -hex 32)

umask 077
{
  printf "APP_DOMAIN='%s'\n" "$app_domain"
  printf "RELAY_DOMAIN='%s'\n" "$relay_domain"
  printf "MANABREW_SERVER_KEY='%s'\n" "$relay_key"
  printf "HUB_SECRET_KEY='%s'\n" "$hub_secret"
  printf "RESEND_API_KEY='%s'\n" "$resend_api_key"
  printf "AUTH_EMAIL_FROM='%s'\n" "$auth_email_from"
} > .env
unset relay_key hub_secret resend_api_key auth_email_from
printf '%s\n' "init: wrote deploy/.env with mode 600; no secret was printed"
