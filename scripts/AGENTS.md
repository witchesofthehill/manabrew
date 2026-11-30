# Build and tooling scripts

Parity scripts are deprecated; do not run or maintain them unless explicitly asked. Read `/AGENTS.md` first.

Run only one `yarn gen:types` process at a time. `yarn typecheck` and `yarn test` both invoke it through pre-scripts; concurrent runs can produce duplicate or truncated TypeScript bindings. Generate once, then run `tsc` and `vitest` directly when checking in parallel.

## Scripts

- **`/xtask`** (`yarn release:plan` / `yarn gen:manifest`): Rust release and manifest tooling driven by git-cliff (see `CONTRIBUTING.md`). `cargo xtask plan` previews per-crate bumps; `cargo xtask manifest [--check]` updates `ops/manifest.json`; `cargo xtask release` / `publish` run in CI only. Versions bump automatically on merge.
- **`harness.mjs`** (`yarn build:harness` / `node scripts/harness.mjs test`): Runs `gen-protocol` and `gen-harness-prompts.mjs`, builds `forge-harness-jar-with-dependencies.jar`, and stages the Tauri Forge runtime under `src-tauri/resources/forge-runtime/` (including `cardsfolder/cardsfolder.zip`). `test` mode builds and runs harness regressions without staging assets. Prints CI cache keys `checksum` and `native-checksum`.
- **`gen-harness-prompts.mjs`** (via `yarn build:harness`): Generates typed Java prompt classes into `forge-harness/src/main/java/forge/harness/protocol/` (gitignored, under `src/main/java` for JDTLS) from generated protocol TS bindings so protocol drift breaks Java compilation.
- **`check-docs-drift.mjs`** (`yarn check:docs-drift`): Fails when protocol docs contradict crate versions or `PROTOCOL_VERSION` (which is the relay crate's major, not `manabrew-protocol`'s major, #777). Runs in `protocol-docs.yml`.
- **`clippy.mjs`** (`yarn lint:rust`): Runs workspace Clippy with a no-Forge Tauri config overlay so linting does not require GraalVM native-library resources.
- **`engine-bench/*`** (`yarn bench:stress`, `yarn bench:pool`): Headless Forge WASM, JVM, and Manabot benchmarking (`forge-wasm-game.mjs`, `manabot-game.mjs`, `manabot-pop.mjs`, `forge-jvm-game.py`, `summarise.py`, `stress.mjs`, `pool.py`, `fetch-engine.mjs`). Do not A/B single whole games; use `stress.mjs` + `pool.py` populations. Read `engine-bench/README.md` and `docs/agents/LATENCY_ANALYSIS.md` first.
- **`latency/*`** (`python3 scripts/latency/decision_latency.py '<captures>/*/*.zst'`): Per-decision hosted latency from relay captures (`decision_latency.py`, `board_size_and_floor.py`, `state_delta.py`). Read `docs/agents/LATENCY_ANALYSIS.md` first.
- **`build-wasm.mjs` / `ensure-wasm.mjs`** (`yarn ensure:wasm`): Builds `wasm` into `src/wasm/` and `public/wasm/cardset.<sha>.rkyv` + `cardset.manifest.json`. `ensure-wasm.mjs` skips rebuilds when input hashes match `src/wasm/.build-stamp.json`.
- **`build-forge-wasm.sh`** (`yarn build:forge-wasm`): Builds the GraalVM Web Image Forge engine and stages `packages/forge-wasm/forgeharness.js{,.wasm}` with `target/forge-assets-framed.txt` embedded (`FORGE_ASSETS` is mandatory). Requires `WEBIMAGE_GRAALVM_HOME` (Oracle GraalVM with Web Image), `wasm-as`, and Rust.
- **`build-forge-wasm-package.mjs` / `verify-forge-wasm-package.mjs`** (`yarn build:forge-wasm-package`, `yarn verify:forge-wasm-package`): Packs and verifies `@manabrew/forge-wasm` under `target/npm/forge-wasm` using a temporary Vite consumer and local `@manabrew/protocol`. Supports `--skip-engine` and `--stub-engine` (unpublishable, for PR checks). Stamps package version, commit, and `@manabrew/protocol` range. The client imports `seat.js` via the `@forge-wasm` alias so the SAB protocol exists once.
- **`build-token-archive.mjs`** (`node scripts/build-token-archive.mjs`): One-off refresh for `public/token_archive.json` joining Scryfall printings with Forge `TokenScript$` and edition data. Keep its identifying `User-Agent` header for Scryfall.
- **`generate-theme-css.mjs`** (`node scripts/generate-theme-css.mjs --write`): Regenerates `@theme` in `src/index.css` from `GameThemeColors`. Run with `--write` after adding a theme key.
- **`mobile-dev.mjs`** (`yarn android` / `yarn ios`): Derives `ANDROID_HOME` / `NDK_HOME`, boots an iOS simulator when needed, and execs `tauri android|ios`.
- **`gen-sidestore-source.mjs`** (CI `publish.yml`): Generates SideStore `apps.json` from `tauri.conf.json` and IPA size for `play.manabrew.app/sidestore/`.
- **`import-deck.ts`** (`yarn import-deck ...`): Imports decks from Archidekt/Moxfield into `public/preset_decks/` and refreshes `index.json`.
- **`ingest-events.py` / `test_ingest_events.py`**: Materializes `relay_events` and sanitized Hub snapshots into SQLite `events.db` (idempotent; runs in `events-ingester` with `--watch 300`). Normalizes `engine_error` and `engine_fatal` to `games.game_over = 0`.
- **`generate-brand-logo.py`** (`python3 scripts/generate-brand-logo.py /path/to/manabrew-brand`): Rebuilds `images/brand/logos/interactive/manabrew-logo.svg` and `src/assets/brandLogoGeometry.json` from brand exports. Keep only runtime outputs in the repo.
- **`scripts/forge-tests/`**: Forge rewind regression scripts; commands live in `docs/DECISION_REPLAY.md`.
- **`setup-windows-runner.ps1`, `setup-linux-runner.sh`**: One-time CI runner provisioning.

## Protocol codegen invariants

- **Runtime client prompt check.** `src/stores/gameStore.constants.test.ts` (`yarn test`) runs Rust `emit_prompt_fixtures` on demand and replays every `AgentPromptInner` variant through `applyPrompt`.
- **Java harness check.** `yarn build:harness` runs `gen-harness-prompts.mjs`, compiles the harness, and executes regression `main` tests under `forge-harness/src/test/java`. Docker builds invoking `mvn -pl forge-harness` directly must run `gen-protocol` and `gen-harness-prompts.mjs` first because `forge.harness.protocol.*` is gitignored.
- **No `///` doc comments on protocol DTO fields.** `gen-harness-prompts.mjs` parses generated TS with a single-line regex (`^export type X = ...;$`). A `///` comment makes ts-rs emit multi-line JSDoc that Prettier wraps, causing the parser to silently drop the type. Use `//` comments only.
- **Transparent newtypes.** `#[serde(transparent)]` exports as a primitive alias. Keep `isPrimitiveAlias` updated so the generator uses the primitive instead of an empty class that serializes as `{}`.
- **Float and integer field overrides.** TS `number` cannot distinguish int vs float. Keep `JAVA_FIELD_TYPES` updated (`wearSeed` -> `Long`, `wearAmount` and rain/artwork scalars -> `Double`, coordinate tuples -> `List<Double>`) or Gson silently truncates fractions. Harness checksums include `forge-foundation` because cosmetic wire types live there.
- **No concurrent protocol codegen.** Generators wipe their output dirs; never run `yarn gen:types`, `yarn gen:protocol-docs`, or `yarn build:harness` concurrently. Format Rust before `yarn gen:protocol-docs` because its JSON embeds Rust source verbatim.
- **Direct Java prompt gen.** Run `node scripts/gen-harness-prompts.mjs forge-harness/src/main/java`; omitting the output path writes under `target/generated-sources`, which Maven does not compile.

## Lint and format

Pre-commit runs `lint-staged` only; never use `--no-verify`.

- `yarn lint:all`: ESLint, Prettier check, `tsc`, `cargo fmt --check`, `cargo clippy -D warnings`.
- `yarn fix:all`: `eslint --fix`, `prettier --write src`, `cargo fmt`, `tsc`.
- `yarn format:all`: `prettier --write src`, `cargo fmt --all`.
- Narrower checks: `yarn lint`, `yarn lint:rust`, `yarn format`, `yarn format:check`.

## Conventions

- **`harness.mjs` stages an allow-list of Forge `res/` dirs.** `stagedResDirs` excludes ~290 MB of unused GUI assets. Add newly needed subdirs to `stagedResDirs`; never copy all of `res/`.
- **Card Glint.** Installed from its official prebuilt release tarball. Do not add download, patch, or renderer-build scripts. Restart the dev `web` container after dependency updates.
- **New scripts.** Expose via `package.json` `scripts`, resolve paths from repo root, write status to stderr and machine-readable output to stdout.
- **JDK 17 to 21 for harness work.** Newer JDKs such as 26 fail to compile Forge. After a `forge` submodule bump, run `mvn -pl forge-harness -am clean package -DskipTests` once. `cargo run` never rebuilds the harness.
- **Native checksum.** Any new input to `build-native.{sh,ps1}` must be added to `computeNativeChecksum()`, or CI serves a stale cached `libforgeharness`.
- **Private Faro maps.** `faro-sourcemaps.mjs` and `build-faro-web.mjs` keep maps outside shipped assets. Publish maps before default-on clients activate; `publish.yml` clears `target/faro-sourcemaps/` before each Tauri build. See `docs/DEPLOY.md#private-source-maps`.
- **Collection scanner catalog assets use `.bin` paths.** Keep `encoding: "gzip"` in the pack manifest, not in the HTTP response for the stored bytes. Vite labels `.gz` responses as HTTP gzip, so Fetch decompresses them before the scanner can verify their pinned sizes and hashes.
