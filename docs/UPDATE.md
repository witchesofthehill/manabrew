# Update procedure

Production must not follow `latest` or an untested upstream branch.

## 1. Create an update branch

Keep the working tree clean, then run this command yourself:

```bash
scripts/update-from-upstream.sh vX.Y.Z
```

The script fetches `upstream`, creates `update/vX.Y.Z` from that exact tag, and restores the Forge submodule recorded by the tag. It does not update production `main`, push, or deploy.

Record the old and new values in `deploy/VERSIONS.lock`:

```bash
git rev-parse HEAD
git submodule status forge
```

## 2. Pin new images

Inspect the release images without pulling them:

```bash
for image in manabrew-web manabrew-server manabrew-node; do
  docker buildx imagetools inspect "ghcr.io/witchesofthehill/${image}:X.Y.Z"
done
```

The edge Caddy and web client share the pinned `manabrew-web` image, so no separate Caddy image or Docker Hub pull is required. Record the embedded Caddy version with `docker run --rm --entrypoint caddy PINNED_WEB_IMAGE version`.

Put the exact linux/amd64 manifest digests in `deploy/compose.yml`. Record both index and amd64 digests in `deploy/VERSIONS.lock`. Do not use an attestation-manifest digest as the runnable image.

## 3. Build and test

Use the toolchain required by the new checkout. Review `.nvmrc`, `rust-toolchain.toml`, `package.json`, and the README before installing or building anything.

Before a Hub update, back up the `hub-data` volume, including `hub.db` and `jwt-ed25519.pkcs8`. Verify email sign-in, account-deck loading, and a second-device deck check. Do not run an older Hub image against a newer database until migration compatibility is confirmed.

Run the relevant build and lint checks, then:

```bash
python3 scripts/check-card-pool.py
```

Reconcile MTGJSON using temporary per-set files. Complete the browser checks in `docs/CARD_POOL.md` with Forge, including a player-controlled game against AI. Static scripts and successful page loads are not gameplay verification.

## 4. Test deployment

Deploy the pinned candidate to an isolated test environment first. Use a separate Compose project, domains, secrets, and state directory. Do not point a test stack at the production Relay or production ports.

Verify HTTPS, public access and email sign-in, `window.crossOriginIsolated`, Relay connectivity, deck import, a complete manual game against AI, card images, and the Marvel acceptance cards. Measure memory with one active game and during any tested rewind operation.

If no isolated test environment is available, stop after local verification. Do not promote an untested candidate directly to production.

## 5. Promote

After acceptance, review the diff, create the commits yourself, merge the update branch into `main`, and create an annotated tag. Push the reviewed branch and tag explicitly. Then deploy the same reviewed commit and digests on the server:

```bash
cd /opt/my_mtg/repo/deploy
./deploy.sh vX.Y.Z-YYYYMMDDTHHMMSSZ
```

The deploy command saves the pinned configuration, source commits, image RepoDigests, and protected `.env` under `/opt/my_mtg/state/releases/`. It never prints the Relay key or access password.

Keep the previous release record and images. Use `docs/ROLLBACK.md` when acceptance fails.
