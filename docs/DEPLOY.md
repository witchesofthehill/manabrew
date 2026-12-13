# Deployment Guide

## Private single-server deployment (`my_MTG`)

**Status: local runtime checks completed with the approved reduced scope; production is not deployed.** Two player-controlled Forge Web Image games verified deck import, manual actions, AI responses, and normal concession endings on the Mac. Full source rebuilding, hosted-node gameplay, production HTTPS, and cross-device acceptance remain unverified. A real domain is required before production deployment. See `docs/VALIDATION.md` for evidence and exact local commands.

### Pinned release

- Manabrew `v3.102.1`, commit `eae43ad3586eb9a965ed32b04fcca36d5e109b3f`.
- Forge submodule `9e2a4032f7bbdaf2d5fa50b4d323534d1da45bec`.
- Runnable linux/amd64 image digests are in `deploy/VERSIONS.lock` and `deploy/compose.yml`.
- Personal fork: `https://github.com/xuchengvcc/my_MTG`.

### Target and current blockers

The initial authorized read-only server check found Debian 12, x86_64, 2 CPUs, 3,562 MiB RAM, no swap, and 45 GB free on `/`. No service listened on 80 or 443. After separate explicit approval, Docker Engine 29.10.2, Compose 5.8.1, containerd 2.4.3, and Git 2.39.5 were installed. Docker and containerd are active; there are still no containers and no listeners on 80/443. Do not assume the earlier arm64 guess is correct.

Docker installation, firewall/security-group changes, DNS changes, and service creation require separate approval. No domain is currently available. Do not deploy with a placeholder domain or self-signed certificate.

A later read-only predeployment audit confirmed NTP synchronization and the AVX2/BMI2/FMA/F16C CPU features needed by the current amd64 runtime. GHCR and Scryfall were reachable. Docker Hub timed out from this server, so the edge Caddy now shares the pinned GHCR `manabrew-web` image (embedded Caddy v2.11.9); no Docker Hub pull is required. The audit also found Git absent and APT package candidates unpopulated, which the subsequent approved bootstrap addressed with an APT index refresh and Git installation.

The current Forge node starts an independent engine worker and card database for each active game. `SELF_HOSTED_NODE_MAX_GAMES=1` and `FORGE_MAX_ROOMS=1` prevent multiple full card databases. A rewind can temporarily double one game's footprint. The initial node container limit is 2,560 MiB; actual headroom and rewind behavior remain unverified on this no-swap server.

### Required DNS and exposure

Choose two real hostnames, for example `play-mtg.your-domain.tld` and `relay-mtg.your-domain.tld`. Create both A records only through the authorized DNS provider and point them to the server. Keep cloud security-group/firewall changes separate and explicit.

Only Caddy publishes 80/443. Web, Relay, health, and Forge-node ports remain on the Compose network. Caddy obtains publicly trusted certificates after DNS and inbound HTTP/HTTPS access work.

The app hostname requires Basic Auth. The Relay hostname proxies only WebSocket traffic and requires the strong shared Relay key. Basic Auth protects `/config.js`, which contains that shared key for an authenticated browser. The Relay key is not an account system, per-user identity, or authorization database.

### Optional server bootstrap while DNS is pending

`deploy/install-docker-debian12.sh` prepares Docker, Compose, Buildx, and Git before DNS is ready. It requires Debian 12 amd64 and refuses to replace an existing Docker installation, key, or APT source. It refreshes APT metadata, installs packages, adds Docker's official signed APT repository, and starts the package-managed Docker service. Docker creates its bridge and managed iptables/NAT rules. It does not change DNS, security groups, or UFW and does not start Manabrew or publish 80/443.

Run only after explicit approval:

```bash
ssh root@SERVER_IP 'bash -s' < deploy/install-docker-debian12.sh
```

The initial execution stopped when the Docker key download reset its connection. The same official HTTPS key was fetched on the Mac, its SHA-256 was recorded, and it was transferred over the verified SSH connection before the signed Docker repository was installed. The current host is fully installed. This script refuses to replace that existing installation and must not be blindly rerun.

### Server commands after approval and Mac acceptance

The following commands are a runbook, not a record of executed deployment:

```bash
mkdir -p /opt/my_mtg
git clone --recurse-submodules https://github.com/xuchengvcc/my_MTG.git /opt/my_mtg/repo
cd /opt/my_mtg/repo
git switch --detach eae43ad3586eb9a965ed32b04fcca36d5e109b3f
git submodule update --init --recursive
cd deploy
./init-secrets.sh
./preflight.sh
./deploy.sh v3.102.1-initial
```

`init-secrets.sh` prompts for the real domains and private-access credentials. It generates a random Relay key and stores only a bcrypt hash of the access password. It refuses to overwrite an existing `.env`. The digest-pinned GHCR web image supplies both the edge Caddy and the hash command. Never send the password or Relay key to chat, Git, shell logs, or web source files.

To review without exposing `.env` values:

```bash
docker compose --env-file .env -f compose.yml config --quiet
docker compose --env-file .env -f compose.yml ps
```

Do not run plain `docker compose config` in shared logs: its rendered environment contains the Relay key.

### Browser acceptance

Open the real app URL, authenticate, and check the final response headers. For an interactive password prompt without shell-history exposure:

```bash
curl --user owner -I "https://APP_DOMAIN/"
```

In the browser console:

```js
window.crossOriginIsolated === true
typeof SharedArrayBuffer !== "undefined"
```

Then verify deck paste-import, a player-controlled Forge game against AI, lands, spells, targets, combat, turn passage, and game end. Complete the card checks in `docs/CARD_POOL.md`. Test a second physical device before claiming cross-device compatibility. A loaded page, lobby, or AI-vs-AI result is not sufficient.

### Data location and cross-device limits

Upstream stores decks and client settings in the current browser or desktop local storage. Decks are not uploaded to this Relay. Export important deck lists. There is no enabled account synchronization in this configuration, so another device does not inherit decks or settings.

Reconnect behavior depends on the room and host. Browser-hosted multiplayer cannot continue after the host closes its tab. The self-hosted node has reconnect/resume handling, but interruption recovery must be tested before it is claimed. Card metadata and images require runtime Scryfall access; the web client is not offline-capable.

### Licenses and source offer

Manabrew remains AGPL-3.0-or-later; Forge remains GPL-3.0-or-later. Keep `LICENSE.md`, the full license texts, and `THIRD-PARTY-NOTICES.md`. The public fork preserves upstream history and makes deployment changes available.

If modified source is offered as a network service, give network users a visible way to obtain the corresponding source and preserve modification notices. Review this obligation before publishing a custom image. The upstream recognition-pack notices also state that redistribution clearance is not recorded; private use is not a reason to remove notices or bundle card-image mirrors.

## Upstream deployment notes

These are operator notes for deploying the manabrew web client and parity
dashboard. They are not required for local development.

## Internal Web Deployment (Twingate + SSO)

For the browser/WASM client, the critical requirement is not public internet exposure, it is preserving cross-origin isolation through every proxy layer. The web game worker uses `SharedArrayBuffer`, so the final browser response must include:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

If your Twingate or SSO layer strips or overrides those headers, browser gameplay will fail even if the app shell loads.

### Internal alpha checklist

- Build and publish with `yarn build:web`
- Serve `dist/` as a static site
- Ensure the final HTML, JS worker, and WASM responses preserve `COOP` and `COEP`
- Verify the app is loaded from a single origin
- Confirm `/wasm/cards-bundle.json` and `/wasm/preset-decks.json` are reachable through the same internal path

### Verify in browser

Open DevTools on the deployed site and check:

```js
window.crossOriginIsolated;
typeof SharedArrayBuffer !== "undefined";
```

Expected result:

- `window.crossOriginIsolated === true`
- `SharedArrayBuffer` is available

The app now also emits a toast and console error when this is misconfigured.

### Verify at the edge

Check the final response headers after Twingate/SSO, not just the origin server:

```bash
curl -I https://<internal-host>/
curl -I https://<internal-host>/assets/game-engine.worker-<hash>.js
curl -I https://<internal-host>/assets/wasm_bg-<hash>.wasm
```

You should see:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

### Nginx example

```nginx
location / {
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  try_files $uri /index.html;
}
```

### Caddy example

```caddy
header {
  Cross-Origin-Opener-Policy same-origin
  Cross-Origin-Embedder-Policy require-corp
}
```

### Current internal-scope caveats

- The browser card bundle currently covers preset-deck cards, not the full Forge card pool
- The generated bundle still reports two missing preset scripts: `Thrum of the Vestige` and `Leonardo, Big Brother`
- The web path is not offline-capable today
- Scryfall metadata/images are fetched by the browser directly from Scryfall or the asset bucket. Never put a proxy in front of image data; see `src/AGENTS.md`.

## Collection scanner recognition pack

Web and native builds bundle the Scryfall-derived recognition pack by default. On supported devices, open **My Collection → Scan cards** and select **Start camera** or **Use photo**. Use **Add cards** for ordinary collection search.

No catalog redistribution clearance is recorded. Before distributing a recognition-enabled build, record approval for its intended audience, the pinned catalog and model revisions, the applicable terms, and the required notices and source offer. The code license alone does not grant rights to Scryfall-derived data or images. Internal access is not a substitute for that review.

If you do not have clearance for your audience, exclude the pack and hide **Scan cards** at build time:

```sh
VITE_COLLECTION_SCANNER_PACK=disabled yarn vite:build
VITE_COLLECTION_SCANNER_PACK=disabled yarn build
docker build -f Dockerfile.web --build-arg VITE_COLLECTION_SCANNER_PACK=disabled .
```

The pack includes ONNX Runtime 1.22.0's MIT license and third-party notices from the official pinned source. Preserve the entire active pack's `notices/` directory. Its presence does not clear catalog or model redistribution.

### Local collection scanner setup

Vite stages the recognition pack before starting the dev server. Run `yarn web` and open the app over HTTPS or on localhost. Set `VITE_COLLECTION_SCANNER_PACK=disabled` before starting Vite if you do not need the scanner.

## Prerequisites

- Docker + Docker Compose (with BuildKit support)
- Git
- SSH access to the server from GitHub Actions (see Auto-Deploy section)

## Initial Server Setup

### 1. Clone the repo

```bash
cd ~
git clone git@github.com:<org>/<repo>.git manabrew
cd manabrew
```

### 2. Create a `.env` file

```bash
cp manabrew-rs/crates/manabrew-server/.env.example .env  # or create manually
```

Add your keys:

```env
ANALYZE=1
ANTHROPIC_API_KEY=sk-ant-...
# Or use local LLM:
# OPENAI_API_BASE=http://localhost:8190/v1
# OPENAI_MODEL=qwen3-14b
# OPENAI_API_KEY=not-needed
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...
GITHUB_TOKEN=ghp_...          # PAT with `repo` scope — used by the GitHub REST API to create parity issues
GITHUB_REPO=<org>/<repo>
```

### 3. Create preset decks directory

```bash
mkdir -p public/preset_decks/
```

### 4. First build & run

```bash
export DOCKER_BUILDKIT=1
docker compose -f manabrew-rs/crates/manabrew-server/compose.yml build parity-dashboard
docker compose -f manabrew-rs/crates/manabrew-server/compose.yml up -d parity-dashboard
```

Dashboard will be at `http://<server-ip>:8080`.

## Auto-Deploy with GitHub Actions

Every release tag (pushed by the **Release** workflow's `cargo xtask release`
on merges to `main`) triggers **Publish**
(`.github/workflows/publish.yml`): it builds the Tauri installers
(`.dmg` / `.exe` / `.msi`), attaches them plus the updater manifests
(`tauri.json`, `manifest.json`) to the GitHub Release, and its deploy jobs
run `cargo xtask deploy` FROM THE RUNNER at the tag checkout: rsync the
tracked config to the box, pull this release's ghcr images, reconcile with
docker compose (health-checked, redeploying the previous tag on failure),
and post a success/failure embed to the community Discord channel. The box
holds no deploy scripts and its git checkout is never consulted, so config
and images always come from the same commit. The full deploy runs last so
the live site never references release assets that don't exist yet. Plain
`main` commits do not deploy.

### 1. Generate an SSH keypair for the deploy

On any local machine:

```bash
ssh-keygen -t ed25519 -C "manabrew-deploy" -f ~/.ssh/manabrew_deploy -N ""
```

On the **server**, append the **public** half to the deploy user's
`authorized_keys`:

```bash
# (run on the server as the user who owns ~/manabrew)
mkdir -p ~/.ssh && chmod 700 ~/.ssh
cat >> ~/.ssh/authorized_keys < ~/.ssh/manabrew_deploy.pub   # paste here, then Ctrl-D
chmod 600 ~/.ssh/authorized_keys
```

### 2. Box prerequisites

The box needs docker + compose, the data dirs under `<DEPLOY_PATH>` (ops/
hub-data, ops/observability/data), and the `.env` with the compose secrets.
It does NOT need a usable git checkout: `xtask deploy` rsyncs the tracked
config files (compose.production.yml, ops/, scripts/ingest-events.py) at the
release tag before every rollout, and never runs git on the box.

### 3. Prep the Discord bot

Use the bot you've already added to the community server.

1. Grab the **bot token**: [Discord Developer Portal](https://discord.com/developers/applications) → your application → **Bot** → **Reset Token** (if you don't have it saved). Treat this like a password.
2. Enable **Developer Mode** in Discord: **User Settings → Advanced → Developer Mode**.
3. Right-click the channel that should receive deploy notifications → **Copy Channel ID**.
4. Make sure the bot's role has **Send Messages** and **Embed Links** on that channel (**Channel → Edit Channel → Permissions**).

### 4. Add the repo secrets

GitHub repo → **Settings → Secrets and variables → Actions → New repository
secret**. Add:

| Secret                      | Value                                                          |
| --------------------------- | -------------------------------------------------------------- |
| `DEPLOY_HOST`               | Server hostname or IP                                          |
| `DEPLOY_USER`               | Login user (the one who owns the deploy clone)                 |
| `DEPLOY_PATH`               | Absolute path to the repo on the server (e.g. `/opt/manabrew`) |
| `DEPLOY_SSH_KEY`            | Contents of the **private** key (`~/.ssh/manabrew_deploy`)     |
| `DISCORD_BOT_TOKEN`         | Bot token from the Developer Portal                            |
| `DISCORD_DEPLOY_CHANNEL_ID` | ID of the channel that should receive deploy embeds            |

### 5. Remove the old GitHub webhook (if any)

GitHub repo → **Settings → Webhooks**. Delete any entry pointing at the old
n8n endpoint (`/webhook/github-deploy`).

### 6. Test it

The pipeline only runs on release tags, so exercise it end to end: merge any
change to `main`, let the **Release** workflow tag it, and watch the resulting
**Publish** run's final `deploy` job.

Verify:

- The workflow's `Deploy production (xtask, from the runner)` step is green.
- The configured Discord channel receives a green "🚀 Wasm deploy successful" embed posted by your bot.
- `docker compose -f compose.production.yml ps` on the server (or the dev
  compose path, if that's what `$COMPOSE_FILE` points to) shows the expected
  containers as `Up`.

## Manual Deploy

From any machine with SSH access to the box (the runner does exactly this).
No Rust toolchain? Every release attaches the tool prebuilt
(`manabrew-xtask-linux-x86_64`, static musl) — an **evergreen** binary: it
fetches the deployed ref's config from GitHub at run time (codeload
tarball, tracked files only), so one download deploys any release and
needs **no checkout and no git** — just ssh, rsync, curl and tar on the
machine. Rollback is `deploy --tag <older>` from the same binary. If a
future release changes the deploy contract, `ops/deploy-tool-version` in
the fetched config makes the old binary refuse with a download hint.
`--ref <sha>` pins the config fetch exactly; `--config-from <dir>` uses a
local checkout instead (airgap):

```bash
# full rollout of a release tag
git checkout vX.Y.Z
cargo xtask deploy --tag vX.Y.Z --host <ssh-host> --path /opt/manabrew

# recreate one bind-mount-configured service (e.g. after a grafana
# provisioning change), no tag checkout required
cargo xtask deploy --tag vX.Y.Z --only grafana --host <ssh-host> --path /opt/manabrew

# the staging slot (what staging-deploy.yml runs)
cargo xtask deploy --staging --branch <branch> --host <ssh-host> --path /opt/manabrew-staging

# build + run THIS checkout on THIS machine (selfhost VM / laptop)
cargo xtask deploy --local
```

The command rsyncs the tracked config at the tag, pulls the tag's images
(waiting out CI if they are still building), reconciles with
`docker compose up -d --wait`, and redeploys the previously running tag if
the rollout comes up unhealthy.

`manabrew-server` (the relay) gets extra protection because restarting it
kills every live game: xtask compares the `manabrew-server` binary inside the
freshly pulled image against the one in the running container and skips the
restart when they are identical. Root `Cargo.lock`/`Cargo.toml` churn
(release bumps, Tauri/UI dependency updates) therefore never bounces the
relay.

## Useful Commands

```bash
# View logs
docker compose -f manabrew-rs/crates/manabrew-server/compose.yml logs -f parity-dashboard

# Restart without rebuild
docker compose -f manabrew-rs/crates/manabrew-server/compose.yml restart parity-dashboard

# Full rebuild (no cache)
docker compose -f manabrew-rs/crates/manabrew-server/compose.yml build --no-cache parity-dashboard

# Check parity database
docker compose -f manabrew-rs/crates/manabrew-server/compose.yml exec parity-dashboard sqlite3 /app/data/parity.db ".tables"
```

### When the relay does restart

Live games survive a relay restart as long as the game hosts stay up. On
`SIGTERM` the relay broadcasts `ServerShuttingDown` and drains for 10s; after
the restart, hosts (self-hosted nodes and web-hosting browsers) re-register
their rooms via `ResumeRoom` using the `resume_token` from `RoomCreated`, and
guests rejoin their seats and resync. The token guards rooms the relay still
holds; a room the restarted relay has forgotten is resurrected on first claim.

## Investigating relay disconnects

`manabrew-server` exposes a healthcheck on port 9444 (`/health`), and every
disconnect emits a single tagged log line of the form
`[disconnect] user='…' id=… reason=<…> connected_for_s=… room=…`. The reason
attributes the drop to one of: `idle_timeout`, `read_error`, `stream_closed`,
`client_close`, `writer_stopped`, `writer_failed`. Combined with the browser
`[relay-disconnect]` console log on the client side, this is what we use to
attribute "relay disconnected" reports to a specific cause.

### Quick status

```bash
# Container health (look for "healthy"; "unhealthy" means /health failed
# 3× in a row → Docker will restart it under restart: unless-stopped).
docker compose -f compose.production.yml ps

# Live resource usage. Sustained RSS near the 1g mem_limit, or CPU pinned
# at 150%, indicates we're hitting the limits we set.
docker stats --no-stream
```

### OOM kills

```bash
# Anything from oom_reaper or the kernel? Hetzner VMs surface OOM in dmesg
# even when Docker's "OOMKilled: true" is missed.
journalctl -u docker -k --since "1h ago" | grep -iE 'oom|killed process'
```

### Disconnect reason tally

```bash
# Histogram of disconnect reasons over the last hour. If `idle_timeout`
# dominates we're losing connections in the network path (Hetzner NAT,
# Caddy, kernel). If `client_close` dominates it's clean exits — not a
# reliability problem.
docker compose -f compose.production.yml logs --since 1h manabrew-server \
  | grep '\[disconnect\]' \
  | sed -n 's/.*reason=\([a-z_]*\).*/\1/p' \
  | sort | uniq -c | sort -rn
```

### Health probe from outside

```bash
# Direct probe against the container's health port (only reachable from
# inside the docker network):
docker compose -f compose.production.yml exec manabrew-server curl -fsS http://localhost:9444/health
```

## iOS distribution (SideStore)

The iOS app ships as an **unsigned IPA** sideloaded via [SideStore](https://sidestore.io), which re-signs on-device with the user's own Apple ID (no paid Apple Developer account required; free accounts get a 7-day refresh cycle).

**How it's published.** `publish.yml`'s `ios-ipa` job builds the IPA on `macos-latest` with `yarn ios:build --no-sign`. The shared mobile wrapper gives Node an 8192 MiB heap for iOS bundling, including hidden source maps. The `deploy-sidestore` job regenerates `apps.json` and publishes the IPA through the existing SideStore path.

Unreferenced `Manabrew-*.ipa` files older than 30 days are removed after a successful upload. Installers referenced by `apps.json` are always retained; cleanup refuses to run if any referenced installer is missing.

**Add the source in SideStore:** Sources → **+** → `https://play.manabrew.app/sidestore/apps.json` → Browse → **Manabrew** → Install.

**Build one locally** (macOS + Xcode required):

```bash
yarn build:wasm
yarn ios:build --no-sign
# → src-tauri/gen/apple/build/arm64/Manabrew.ipa
```

Mobile builds skip the GraalVM/Maven harness (`tauri.{ios,android}.conf.json` override `beforeBuildCommand`) and do **not** bundle the desktop-only 64 MB Forge runtime. Their native game-data resource is `cardset.rkyv`; the frontend includes the scanner pack by default. On Android the cardset archive is embedded in the binary (`card_db.rs`), because the APK `asset://` path can't be mmap'd. See `src-tauri/AGENTS.md`.

### Android APK

`publish.yml`'s `android-apk` job builds an arm64 APK (`node scripts/mobile-dev.mjs android build --apk --target aarch64`) on `ubuntu-latest` and the `release` job attaches it to the GitHub Release alongside the desktop installers. The release APK is **unsigned** — installing it requires signing with a keystore (wire an `ANDROID_KEYSTORE` secret + a signing step to ship an installable build).

## Collection scanner assets

Follow the [recognition pack build instructions](#collection-scanner-recognition-pack) to stage and package an approved pack.

Serve catalog `.bin` files as stored bytes without `Content-Encoding: gzip` so the scanner can verify checksums before decompression.

Packaged Windows uses the embedded `http://tauri.localhost` origin. macOS, Linux, iOS, and Android normally use `http://localhost:9527` for the frontend, worker, and scanner pack. Android release network policy allows cleartext only for exact `localhost`; debug builds keep their development-server policy. Apple camera usage descriptions and Android's camera permission are already declared. The macOS bundle also declares camera access for hardened signing. A fallback to a non-HTTP custom scheme does not support scanner recognition. Check camera permission prompts and photo recognition on each target device before release.

## Frontend error reporting

Reporting defaults on in managed production/staging Compose and official macOS, Windows, iOS, and Android builds. Generic images and local builds stay off. Explicit `false` remains the kill switch. Reports retain bounded error/cause text and code-like runtime function names after targeted best-effort scrubbing. Recognizable email addresses, guest handles, credentials, labeled personal fields, URLs/local paths, IP addresses, UUIDs, and long numeric or opaque tokens are scrubbed. Arbitrary names and sensitive free prose may evade these patterns; do not put personal data or secrets in errors or claim that reports are anonymous. Frame source paths remain restricted to approved app assets or synthetic markers, with browser `VM` labels and `<anonymous>` locations retained. Private source maps resolve app locations. Context is rebuilt from allowlisted error/build/platform/engine/normalized-route/code-location metadata and coarse runtime diagnostics, excluding account, user, device, game, and session IDs, SDK session metadata, persistent diagnostic identity, cookies, request bodies, and arbitrary app stores. See [the diagnostic field schema](OBSERVABILITY.md#client-errors-client-errorsjson). This covers frontend exceptions and forwarded engine failures, not native process crash dumps. Default-on settings do not mark the manual rollout checks below as complete.

Create a `faro.manabrew.app` A record pointing to the existing production ingress, alongside `grafana.manabrew.app`. If the host `.env` sets `FARO_COLLECTOR_URL`, update it to `https://faro.manabrew.app/collect` or remove the override to use the managed default. Caddy exposes only `/collect` for approved origins and forwards to the isolated `manabrew-faro` image. The collector rebuilds exceptions and explicit analytics events with shared client privacy helpers before sending them to Loki. Mixed signal batches are rejected. Alloy continues collecting backend logs and has no public Faro receiver or map cache. Limits are 256 KiB per request, 10 items per batch, 50 root stack frames per exception, and five cause/aggregate descendants sharing 20 additional frames. Exceptions and analytics each have an independent pool of four in-flight exports and 20 POST requests/second with burst 40. CORS is not authentication; metadata and counts remain client claims.

When Grafana is running, both early web-only and full production deployments reconcile observability before reloading ingress or replacing the web client. The deploy tool pulls the tag-pinned collector image and waits for collector health even when the configuration sync reports no changes. Collector failure stops the new web rollout. An intentionally stopped observability stack stays stopped, and older release configurations without a collector do not require its image. This configuration requires deploy tool version 3; older binaries refuse it before changing the server.

Managed web configuration comes from the container environment:

| Variable             | Purpose                                              |
| -------------------- | ---------------------------------------------------- |
| `FARO_ENABLED`       | Managed Compose defaults to `true`; `false` disables |
| `FARO_COLLECTOR_URL` | HTTPS endpoint ending exactly in `/collect`          |
| `FARO_ENVIRONMENT`   | `production`, `staging`, or `development`            |

Production/staging Compose set separate environments, the managed collector URL, and `FARO_ENABLED=true` by default. Recreate the web container through the normal tag-pinned deployment flow after changing settings. Generic images and ordinary local builds remain off. `ops/web-entrypoint.sh` writes safely serialized `window.__MANABREW_RUNTIME__.observability`; explicit runtime disable overrides compiled settings. Reload the frontend after changes because initialization is one-shot.

The same enablement controls explicit client analytics and exception reporting. Analytics uses a second isolated Faro instance and transport queue, without SDK session tracking. An explicit listener counts pre-match clicks and sends cumulative funnel checkpoints; it does not send raw click targets, coordinates, text, or input values. Deploy collector schema updates before the matching client. Screen views retain page origin and pathname, including path IDs, but strip credentials, query strings, and fragments. Auth callback and developer routes stay excluded; exception metadata is unchanged. Review the [analytics event schema and privacy limits](OBSERVABILITY.md#client-analytics-client-analyticsjson) and the published privacy notice before enabling collection; the deployment flag is not consent.

Official macOS, Windows, iOS, and Android jobs set the equivalent `VITE_FARO_*` variables in `publish.yml`, with `VITE_FARO_ENABLED=true`. Packaged settings require a new build to change. Each platform still needs manual verification before release. The approved origins include Tauri origins and `http://localhost:9527`. Keep ingress and collector origin lists in sync with any asset-server change.

### Private source maps

Vite generates hidden maps and removes them from `dist/` before packaging. The identity is `<manifest-app-version>-<40-character-checkout-SHA>-<variant>`; variants distinguish `web`, `staging-web`, `macos-arm64`, `windows-x86-64`, `ios-aarch64`, and `android-aarch64`. Local builds use `local-development`. Keep `__APP_VERSION__` sourced from `ops/manifest.json`. Vite scopes Git's ownership exception to its checkout path for the commit lookup, so root-owned development containers can read a non-root-owned bind mount without changing global Git trust.

`target/faro-sourcemaps/<build-id>/` contains the exact emitted maps, relative asset paths, and a SHA-256 manifest. Main bundles, compiled workers, and nested Card Glint chunks retain their own paths. Worker shared chunks use `assets/worker-*` to prevent main/worker source-map collisions. Raw unminified Forge assets may remain unsymbolicated. `scripts/build-faro-web.mjs` exports runtime and maps from one Buildx Bake graph, so maps cannot come from a second rebuild.

CI encrypts source-map artifacts with AES-256-GCM before upload. `FARO_MAPS_KEY` receives the existing `DEPLOY_SSH_KEY` secret; domain-separated SHA-256 derives the encryption key. Public Actions artifacts contain only `maps.enc`, with seven-day retention, never plaintext maps or Release assets. Consumers authenticate the complete archive before extracting and validating paths, symlinks, checksums, and immutable manifests. Rotating the SSH secret makes old encrypted artifacts unreadable without the old key or a rebuild; already-published maps are unaffected.

Publish finds web-map artifacts by the exact checkout SHA from both tag-triggered and manually dispatched Docker image builds. For release recovery, dispatch at the release tag; supplying an extra image tag while checking out a different commit does not produce that release's maps.

Publication uses deployment SSH, Python 3, and rsync to atomically install immutable directories into `<DEPLOY_PATH>/ops/observability/data/sourcemaps/`. Staging uses the production collector and map store. Its images use `staging-<workflow-run-id>` across all four services, stable across partial retries. Publish maps from that run before deploying its tag. Successful staging deployment saves the tag for manual redeployment and retains current, previous rollback, and container-used images while removing unused older staging refs.

Restore Cargo caches **before** downloading maps under `target/`; partial `rust-cache` restores can delete non-Cargo files there. Public web runtime registry caches use `mode=min`. Cache warming ends at the pre-frontend `builder` stage; exporting frontend build layers with `mode=max` would publish private maps.

The isolated collector mounts maps read-only at `/var/lib/faro/sourcemaps`. Only canonical `app:///assets/...` paths and valid build identities reach lookup; query/fragment aliases are rejected. It verifies manifest checksums and never downloads maps. The LRU holds at most 64 maps and 96 MiB of accounted map memory, expires idle entries after five minutes, and does not retain misses. Before decoding, it rejects maps above 32 MiB or one million mapping segments. Each request permits at most eight map loads, 32 MiB of map reads, and 128 MiB of accounted decode work. Excess locations remain minified. The separate collector has a 384 MiB V8 heap and 512 MiB container limit; accounted cache size is not a measurement of total RSS.

Retain old directories for the supported lifetime of installed clients and rollback, not merely Loki's 30-day event retention. Deployment synchronization preserves the data directory. Do not prune source maps as part of image, installer, or event-log cleanup.

`FARO_DAILY_BYTES` defaults to 10485760, a 10 MiB daily budget for serialized outgoing event bodies. Reservations persist in `faro-data`, including across restarts, and occur before export; failed deliveries consume budget too. Exhaustion returns 429 until the next UTC day or an operator raises the limit. This bounds accepted event bytes, not all Loki index/WAL overhead or backend logs. Monitor actual disk capacity separately. Do not delete the budget volume to recover capacity. `FARO_SIGNATURE_DAILY_BYTES` (default `FARO_DAILY_BYTES / 20`) caps any one error signature's share of that budget, in memory, so it resets on collector restart.

`FARO_ANALYTICS_DAILY_BYTES` independently defaults to 10485760 for analytics records. Reservations persist in `analytics-budget.json` alongside the existing exception `budget.json` in `faro-data`. Failed exports consume their own budget. Exhausting either budget does not reject the other signal class. The separate transport queues, export concurrency pools, and rate limits also keep ordinary analytics traffic from using exception delivery capacity. Both classes still share the collector process, host resources, and Loki; this is not infrastructure-level isolation.

Analytics clients transmit the relay handle in `relay_username`. The collector never stores it. It stores `context_user_id`, the first 16 hex characters of an HMAC-SHA256 over environment and handle, displayed as **Activity user ID**. The collector creates the 32-byte key on first start at `/var/lib/faro/state/analytics-hmac.key` (mode `0600`). Back it up as a secret. Losing or replacing it breaks correlation with stored IDs; that is also the way to unlink all past activity at once. IDs are JSON fields, never Loki labels. The handle is a client claim, not authentication.

To find or erase one player's data, run the bundled CLI inside the collector:

```sh
docker compose exec faro-collector node activity.mjs id production 'player-x@1234'
docker compose exec faro-collector node activity.mjs erase production 'player-x@1234'
```

`erase` deletes the funnel summary and refreshes the Grafana snapshot. Raw Loki events with that ID expire after 30 days.

The first observed match funnel keeps `client-funnel.db` in the collector state volume. The collector is its only connection: WAL with `synchronous=NORMAL`, so a commit does not fsync and does not stall the event loop. Every five minutes the collector deletes summaries whose last checkpoint is older than `FARO_FUNNEL_RETENTION_DAYS` (default 90) and refreshes `grafana/client-funnel.db`, a rollback-journal copy of the player summaries without visit tokens. Grafana reads only that copy, so a slow dashboard query cannot block a write. A refresh that meets a reader lock is skipped and retried on the next tick.

Rebuild and redeploy the collector before the updated client. Recreate Grafana as well: both Compose files mount the collector state read-only at `/var/manabrew/client-funnel` and provision the `client-funnel-sqlite` datasource on the snapshot. Keep the state volume, including the key, across restarts and rollbacks.

### Rollout and rollback

1. For first rollout, hold web clients off with `FARO_ENABLED=false` while deploying the collector and private map mount. Check DNS/TLS, approved-origin preflight, private metrics, and authenticated Grafana access.
2. Publish exact maps, then remove the staging override to restore its default-on setting. Inspect stored events for targeted text redaction, excluded identity metadata, source locations, queue behavior, and resource use.
3. Obtain manual browser/PWA checks and finalize notice, legal basis, and any required consent or opt-out. A deployment flag is not consent.
4. Remove the managed production override after acceptance. Publish each default-on packaged target only after its maps and manual WebView checks are complete.

Disable web reporting by setting `FARO_ENABLED=false`, recreating its container, and reloading the frontend. Packaged settings are compiled; stop their collection by closing the collector route until an updated package ships. Preserve maps and existing backend logging. See [OBSERVABILITY.md](OBSERVABILITY.md) for event fields, query examples, alert thresholds, and local collection.
