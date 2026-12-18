# Validation record

Date: 2026-12-13. This record uses the owner-approved reduced Mac scope: run the pinned official images, validate real player-controlled gameplay, and leave full Forge Web Image source rebuilding unverified.

## Versions and repository

- Personal fork: `https://github.com/xuchengvcc/my_MTG`.
- Upstream: `https://github.com/witchesofthehill/manabrew`.
- Release: `v3.102.1`.
- Manabrew commit: `eae43ad3586eb9a965ed32b04fcca36d5e109b3f`.
- Forge submodule commit: `9e2a4032f7bbdaf2d5fa50b4d323534d1da45bec`.
- Local branch: `deploy/v3.102.1`.
- Exact runnable amd64 image digests and index digests: `deploy/VERSIONS.lock`.

The release was chosen because it is a published, non-prerelease tag with matching official images. Its pinned Forge checkout contains SPM, MSH, MSC, and MAR. No code or card resources were copied from the previous Marvel/Forge project, and no different Forge versions were mixed.

## Environment actually checked

| Item | Observed value |
| --- | --- |
| Mac | arm64, macOS 27.0.1 |
| Existing host Node | v26.11.1; not used for a source build |
| Yarn, Rust, Maven, host JDK | Not installed/found; none were installed |
| Docker Desktop | CLI/server 29.8.2, linux/aarch64 daemon |
| Xcode command-line tools | Present |
| Server | Debian 12 (bookworm), x86_64 |
| Server resources | 2 CPUs, 3,562 MiB RAM, no swap, 45 GB free on `/` |
| Server Docker/Compose | Initially absent; installed later as recorded below |
| Server listeners | SSH and local DNS-related listeners only; nothing on 80/443 |

The Manabrew images are linux/amd64 only. The server matches them natively. Docker on the arm64 Mac ran them through its platform support.

## Commands actually executed

No production deployment command was run. The following local commands were run from `/Users/xucheng/MTG_projects/MTG_Games`:

```bash
git clone --filter=blob:none https://github.com/xuchengvcc/my_MTG.git my_MTG
git -C my_MTG remote add upstream https://github.com/witchesofthehill/manabrew.git
git -C my_MTG fetch --depth=1 upstream tag v3.102.1
git -C my_MTG switch -c deploy/v3.102.1 v3.102.1
git -C my_MTG submodule update --init --recursive --depth 1 --recommend-shallow

docker compose \
  --env-file tmp/manabrew-local.env \
  -f my_MTG/deploy/compose.local.yml \
  pull

docker compose \
  --env-file tmp/manabrew-local.env \
  -f my_MTG/deploy/compose.local.yml \
  up -d

python3 my_MTG/scripts/check-card-pool.py \
  > tmp/manabrew-card-pool-static.json

python3 my_MTG/scripts/check-card-pool.py \
  --mtgjson-dir tmp/mtgjson \
  > tmp/manabrew-card-pool-mtgjson.json
```

The four per-set MTGJSON files were fetched from `https://mtgjson.com/api/v5/{CODE}.json` into the workspace temporary directory. They were not added to Git. No card-image mirror was downloaded.

The pinned Caddy image was also pulled, and this configuration was checked inside it:

```bash
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

Observed result: `Valid configuration`. This validates syntax, not public HTTPS, DNS, certificates, Basic Auth behavior, or cross-device access.

Image metadata was inspected without pulling using commands of this form:

```bash
docker buildx imagetools inspect \
  ghcr.io/witchesofthehill/manabrew-web:3.102.1
```

The same check was run for `manabrew-server`, `manabrew-node`, and `caddy:2.10-alpine`.

## Runtime evidence

### Web, isolation, and Relay

- `http://127.0.0.1:18080/` returned `200 OK` with COOP `same-origin`, COEP `require-corp`, and CORP `same-origin`.
- In the actual browser, `window.crossOriginIsolated === true` and `SharedArrayBuffer` was available.
- Runtime config exposed Forge Web Image and hosted-AI availability, disabled account/deck-hub flags, and disabled Faro collection.
- The Settings → Server page showed Host `localhost`, Port `19443`, and `Connected as player-…`.
- Relay health returned `status: ok`; the Forge node authenticated and created one `hosted` room.
- The two offline manual games ran Forge Web Image in the browser. They did not run on the self-hosted Forge node.

### Player-controlled games

| Game | Player deck | AI deck | Actual result |
| --- | --- | --- | --- |
| 1 | Marvel Forge Smoke, 60 cards, Legacy | Dimir Tempo | Player conceded; final UI showed player 16 life (eliminated), AI 20. |
| 2 | MSH Forge Smoke, 60 cards, Legacy | Tron | Player conceded through the gear menu and confirmation dialog; final UI showed player 20 life (eliminated), AI 26. |

Game 1 produced real journal entries for playing Island, casting and resolving Bruce Banner, AI casting Fatal Push on it, casting/resolving The Soul Stone, casting Peter Parker and creating a Spider token, target selection with Swords to Plowshares, turn progression, `You assigned Peter Parker … to attack Brewy bot`, and AI assigning Murktide Regent to block it.

Game 2 produced journal entries for casting The Mind Stone and Captain Marvel. The Mind Stone was tapped for white mana during Captain's payment. Captain resolved as a player-controlled 5/4 and later moved from battlefield to exile. It was not marked as an attack test.

The games exercised manual DOM actions and real canvas mouse input. Canvas screenshots were used only to locate controls; outcomes were checked through DOM state and Forge journal entries. The user's phone photograph also showed the Candelabra AI warning and its rendered card image.

## Card pool and images

See `docs/CARD_POOL.md` for counts, MTGJSON reconciliation, focused runtime evidence, and remaining ability checks.

Static matching found candidate Forge scripts for every unique base-sheet name in the four requested sets. This does not prove full rules or AI coverage. MTGJSON `5.3.0+20261212` was used only for reconciliation. The five combined double-faced names in each of SPM and MSH are expected naming differences, not missing scripts.

Candelabra of Tawnos and Captain Marvel card scans rendered during runtime. This verifies selected Scryfall images, not every card image or every device/network path.

## Persistence and account limits

- Two 60-card decks were imported and saved in the current browser.
- `Marvel Forge Smoke` survived a hard refresh and remained Legacy/60 cards.
- Upstream states that decks and settings are stored in current browser/desktop local storage.
- No Hub/account service was deployed. There is no enabled cross-device account synchronization in this configuration.
- The UI still displays account/community prompts; Community showed `Failed to fetch` without a Hub. This is a known UX limitation, not a user system implemented by this deployment.
- Another physical device, mobile browser gameplay, settings synchronization, and active-game interruption recovery were not tested. Taking a photograph with a phone is not mobile-browser acceptance.

## Resource observations

After the first game, with no active Forge-node game:

| Container | Observed memory |
| --- | ---: |
| Web | 78.8 MiB |
| Relay | 9.492 MiB |
| Forge node | 38.53 MiB |

These are idle/local observations, not proof of production active-game headroom. The current node creates an independent engine worker/card database per active game; rewind can temporarily increase one game's footprint. Production memory and CPU acceptance remain pending.

## Security and server evidence

The local Relay key was generated into a workspace temporary `.env` with mode `600`. Secret values were not printed or committed. The production Compose check used `--quiet` to avoid rendering the Relay key into logs.

An earlier post-local check (before the authorized installation) found Debian 12 x86_64, Docker absent, and no listeners on 80/443. The only server modification at that point was the authorized ED25519 public key for root SSH login.

The previous Marvel/Forge project and its JDK 17 environment were not modified. No global Node, Yarn, Rust, Maven, JDK, or GitHub CLI installation was performed.

## Local private-access rehearsal

A separate loopback-only HTTP test used the same GHCR edge image and Caddy directives. It verified unauthenticated `/` and `/config.js` responses of `401`, authenticated `/` with `200`, preserved COOP/COEP headers, and a Relay WebSocket upgrade of `101` through Caddy. The temporary test container was automatically removed. This is not a public HTTPS, certificate, or real-domain test.

## Predeployment server audit

While the domain purchase was pending, a further read-only audit found:

- Kernel `6.1.0-33-amd64`, KVM virtualization, and CPU flags including AVX2, BMI1/BMI2, FMA, F16C, and MOVBE.
- NTP synchronized, timezone `Asia/Shanghai`.
- `download.docker.com`, GHCR, and Scryfall reachable. GHCR GET `/v2/` returned the expected anonymous `401`; Scryfall root URLs returned reachable `400`/`404` responses.
- Docker Hub `registry-1.docker.io` timed out. The production template was changed so the independent edge Caddy reuses the pinned GHCR `manabrew-web` image. Its embedded Caddy is v2.11.9. All production runtime images now come from GHCR.
- Git is not installed. APT currently has no package candidates for Git/Docker because package indexes are not populated. A later authorized installation must refresh APT metadata and install Git along with Docker/Compose.

No package installation, APT update, firewall change, DNS change, or server file overwrite was performed during this audit.

## Approved server Docker/Git installation

After explicit approval, APT metadata was refreshed and Git/curl/CA certificates were installed or upgraded. The first Docker key download failed with a connection reset before creating any key/source file. The same official HTTPS key was fetched on the Mac, transferred over the verified SSH connection, and matched SHA-256 `1500c1f56fa9e26b9b8f42452a553675796ade0807cdce11975eb98170b3a570` on both sides. The signed Docker APT source was then added and installation completed.

Observed versions: Docker Engine `29.10.2`, Compose `v5.8.1`, containerd `2.4.3`, Git `2.39.5`, and overlayfs storage. Docker and containerd are active, Docker is enabled, no containers exist, and no new public listener was created. Root filesystem availability is 44 GB after installation. No full-system upgrade, Manabrew image pull, Manabrew container, DNS change, security-group change, or UFW change was performed.

The installation script now uses bounded retries with a five-second delay for transient key-download failures. It refuses to replace an existing Docker installation, key, or APT source.

## Server image pre-pull

The three pinned GHCR images were pre-pulled without starting containers. Web and Relay completed on the first pass. The node pull stalled without further disk progress; only that client was cancelled, cached layers were preserved, and one delayed, time-bounded retry completed. Final `RepoDigests` and image IDs exactly match all three locked amd64 digests.

The server has three images totaling 1.748 GB, zero active pulls, zero containers, and approximately 42 GB free on `/`. No new port listener was created.

## Not verified / blockers

- No domain or DNS delegation is available. Production HTTPS cannot be issued or validated.
- Production containers have not been started; all three GHCR images have already been pulled and digest-verified.
- No production deployment address, public certificate, or production deployment command exists.
- Full source rebuilding of Forge Web Image 0.3.0 was not done. The matching npm package is not published; the official build path uses Linux x64 GraalVM Web Image.
- Hosted Forge-node gameplay was not exercised.
- Deploy and rollback scripts were syntax/config checked but not executed on the server.
- Basic Auth and private-access behavior were not tested through a real HTTPS domain.
- Cross-device access, mobile performance, active-game recovery, and production resource usage are unverified.
- Natural game completion by life total was not tested; both completed games ended by explicit concession.
- Full SPM/MSH/MSC/MAR rules and AI coverage is not established by the focused examples.

## Minimum next step

Provide a real domain and DNS management details. Then approve the exact server Docker installation and isolated test deployment. Deploy the same pinned images to a test pair of subdomains, validate HTTPS/public access/email sign-in/isolation/Relay, run a hosted-node manual game, and only then perform two-device acceptance and production promotion.
