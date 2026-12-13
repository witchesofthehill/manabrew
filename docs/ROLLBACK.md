# Rollback procedure

A rollback restores a previously recorded Compose file, Caddyfile, version lock, protected `.env`, and their pinned image references. It does not delete volumes, images, repositories, or release records.

The release rollback does not reverse Hub database migrations. Back up `hub-data` before upgrades, and do not start an older Hub image against a newer `hub.db` until compatibility is confirmed. Restore a matching database backup only through a separately verified recovery procedure.

## 1. Select a recorded release

On the server:

```bash
ls -1 /opt/my_mtg/state/releases
cat /opt/my_mtg/state/current-release
```

Choose a known-good release ID. Do not print the recorded `env` file; it contains the Relay key.

## 2. Restore

Run:

```bash
cd /opt/my_mtg/repo/deploy
./rollback.sh RELEASE_ID
```

The script first saves a `pre-rollback-*` safety record. It then restores the selected files, validates them without displaying secrets, pulls the exact digests if needed, and starts that configuration. Review the resulting Git diff; a rollback is an operational restoration, not a silent history rewrite.

## 3. Verify

Check container state, HTTPS, the private-access prompt, response isolation headers, Relay connectivity, and a real player-controlled game. Do not treat `docker compose ps` as gameplay acceptance.

```bash
docker compose --env-file .env -f compose.yml ps
curl --user owner -I "https://APP_DOMAIN/"
```

Use the real app domain. Enter the private-access password only at the interactive prompt. In the browser console, verify:

```js
window.crossOriginIsolated === true
```

If the rollback fails, stop further rollout. Preserve logs and the new safety record. Do not bypass TLS checks, disable authentication, expose Relay ports, or switch to `latest` as a recovery shortcut.
