# Local full stack and deployment notes

`./dev start` builds and starts the web app, relay, Hub API, and relay-event ingester through `compose.dev.yaml`. `start`, `stop`, and `logs` accept optional service names such as `./dev stop relay` or `./dev start relay`. A per-service stop pauses the container without removing it. Use `./dev logs` to follow all services.

## Databases

The Hub runs its embedded SQLite migrations before listening and stores the host-visible database at `ops/hub-data/dev/hub.db`. Ingested relay analytics live at `ops/hub-data/dev/events/events.db`.

- `./dev stop` preserves both databases. `./dev clean` deletes them together with development cache volumes.
- Keep the Hub events bind writable because SQLite read-only connections still need WAL sidecars.
- Host tools such as DBeaver must use read-only connections while the stack runs. Stop the stack before host-side writes because Docker Desktop does not safely coordinate SQLite write locks across the bind mount.
- Hub migrations are immutable once any environment has applied them. Extend the schema with the next numbered migration so existing and fresh databases converge through the same sequence.
- For Hub startup or health-check changes, read `docs/agents/HUB.md`: parsing the cached Scryfall index can exceed the deployment health-check budget.

## Web container and WASM artifacts

- The web container runs `yarn vite` straight from the bind mount and serves whatever `src/wasm/` was last built on the host. Run `yarn ensure:wasm` on the host after any Rust change, or the browser keeps the old module.
- Browser Forge games depend on `src/wasm/` too: their Manabot seats run `WasmManabot`, and a stale build leaves the bot seat unanswered so single player hangs at the first mulligan with no console error.
- Browser-hosted Forge games run the Web Image staged in `packages/forge-wasm/`. `yarn build:harness` does not refresh it. Run `yarn build:forge-wasm` after any harness change.
- Docker Desktop's bind mount can update a file's content without its modification time, so Vite's polling watcher misses the edit. When a host edit does not reach the browser, run `docker exec manabrew-web-1 touch <files>`.
- The development web container owns a separate `web-node-modules` volume. Host-side installs do not update it. After changing `package.json` or `yarn.lock`, run `docker compose -f compose.dev.yaml restart web` so startup reruns `yarn install --frozen-lockfile`. A browser reload or `./dev start web` on a running container does not rerun installation.

## Docker and platform traps

- **Multiple checkouts.** Separate checkouts use different Compose project names but the same published ports. Before restarting a stack, check the running web container's `com.docker.compose.project.working_dir` label. If another checkout owns port 1420, leave that stack running.
- **Docker Desktop VM disk.** Docker Desktop can exhaust its VM disk while macOS still has free space, causing `apt-get update` to report invalid signatures. Check `df -h /` inside a container before changing repository keys. Reclaim only explicitly approved unused build-cache volumes or increase Docker's disk limit. Preserve development data and keep APT signature verification enabled.
- **Hub container up, API down.** `watchexec` can stay running after its Hub child exits. If the Hub logs show `Bus error` or a child exit and the container is unhealthy, restart only the Hub with `docker compose -f compose.dev.yaml restart hub`, then check `curl -fsS http://localhost:9500/health`. Do not use `./dev clean` to recover a crashed process; it deletes both databases.
- **Windows bind mount stall.** On Windows, Docker Desktop's bind mount can leave Vite's Node process in disk sleep at `p9_client_rpc` after Vite reports ready. Check HTTP from both the host and inside the container before blaming browser shaders. If recreating `web` does not recover it, stop `web` and run `yarn vite --host 0.0.0.0` natively with `VITE_HUB_API_URL=http://localhost:9500`, `VITE_RELAY_HOST=localhost`, `VITE_RELAY_PORT=9443`, and `VITE_RELAY_PASSWORD=forge`, leaving backend containers and data volumes intact. Stop native Vite before starting the Compose `web` service again because both use port 1420.
- **Ingress Caddyfile reload.** Deployment reloads ingress from the freshly synced host Caddyfile on stdin before rolling upstreams. A file bind mount can retain an old inode after rsync replaces a file, so reloading `/etc/caddy/Caddyfile` inside the long-lived ingress can silently reload stale configuration.
