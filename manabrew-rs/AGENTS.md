# Rust workspace

Read `/AGENTS.md` first. `manabrew-engine` and `parity` are deprecated; work on them only when explicitly asked. Active crates include the relay, Hub, shared protocols, ManaBot, self-hosted node, WASM bindings, and Limited deck-building.

## DSL specs (for explicitly requested engine work)

Before changing abilities, triggers, replacements, static abilities, costs, stack, SVars, selectors, or layers, read `docs/forge-dsl-semantics.md` and `docs/forge-dsl-grammar.md`.

## Crate map

All crates live under `manabrew-rs/crates/`. Read the matching `docs/agents/` doc before touching `manabrew-server`, `manabrew-hub`, or `self-hosted-node`.

- `forge-foundation`: Pure types (colors, mana, card types, zones, phases, `CardCosmetics`). No I/O. Mirrors `forge/forge-core/`.
- `forge-card-script`: Card script IR shared by parser and engine.
- `forge-cardset-archive`: rkyv archive format plus `build-cardset-archive` and `emit-forge-assets` (also builds the framed bundle embedded in Web Image).
- `forge-carddb`: Parses Forge's 32K+ `.txt` card scripts into `CardRules` with an rkyv fast-path. WASM-safe (no `std::fs`).
- `manabrew-engine-macros`: Build-time proc macros.
- `forge-limited`: Booster Draft, Winston, Sealed, and Gauntlet state, AI deck building, and versioned checkpoints. Mirrors `forge/forge-gui/.../gamemodes/limited/`.
- `manabrew-engine`: Deprecated Rust rules engine. Mirrors `forge/forge-game/src/main/java/forge/game/`.
- `manabrew-agent-interface`: Engine-to-agent DTO and prompt protocol layer.
- `manabrew-protocol`: Engine-free published DTOs (decks, domain types, prompts, agent transport envelopes). Never depends on the relay crate.
- `manabrew-relay-protocol`: Relay wire protocol (`ClientMessage`, `ServerMessage`, auth/lobby, `PROTOCOL_VERSION`). `PROTOCOL_VERSION` is this crate's major version. Owns `gen-protocol` (emits TS for both protocol crates).
- `manabrew-game-runtime`: Hosts N-player sessions over caller-supplied transport (`host_runtime::run_hosted_multiplayer_game`).
- `networking-tests`: Real relay + node + websocket + Manabot regression suite (`yarn test:networking`). Custom `libtest-mimic` harness (`harness = false`): register every `async fn` test in `main()`; bare `#[test]` / `#[tokio::test]` compiles without running.
- `loadgen`: Drives real games against a relay under load (`ROOM` joins a named room).
- `parity`: Deprecated differential test harness.
- `manabrew-server`: Standalone relay (`docs/agents/RELAY.md`).
- `manabrew-hub`: Deck Hub, stats, and auth API (`docs/agents/HUB.md`).
- `wasm`: `wasm-bindgen` exports for browser builds.
- `manabot`: Bot AI over player views (`agent/simple_ai.rs`). `card_roles.tsv` is generated, not hand-edited.
- `self-hosted-node`: Headless engine node (`docs/agents/SELF_HOSTED_NODE.md`).

Dependency direction: `foundation`, `card-script`, `cardset-archive` <- `carddb` <- `engine` <- everything else, and `manabrew-protocol` <- `manabrew-relay-protocol`. No cycles.

## Shared protocol and model invariants

- Keep `display::DisplayEvent` exported explicitly in TS generation even while the reference runtime does not emit it.
- **Card cosmetics.** Per-copy `CardCosmetics` and closed wire types live in `forge-foundation/src/sealed_product/card_cosmetics.rs` and are re-exported by `manabrew-protocol`. `Arc<CardPrintingSelection>` shares immutable appearance across snapshots; clone the handle. Preserve explicit per-face defaults and `PaperCard` `Eq`/`Hash` grouping. Bind physical entries before shuffle; token overrides match original owner plus exact token script. `wearAmount` in `[0, 1]` takes precedence over legacy presets (explicit zero clears wear and seed). Closed material types (`CardCoating`, `CardPrintDots`, `CardFinishCoverage`) normalize zero coating/dots and default dot profile away while preserving explicit finish coverage (including 0 and 1) and `artwork: Some(false)`. Keep Rust, Java codec, and frontend normalization aligned, rebuild browser engine artifacts, and treat new material fields or closed enum extensions as breaking protocol changes (`xtask/src/workspace.rs` includes foundation cosmetics in both protocol owners' release inputs).
- **Visibility filtering.** Filter hidden hands, libraries, and faces before DTO construction so identity, rules text, and appearance never enter another seat's payload. Owning a library does not reveal its cosmetics.
- **Mechanic state.** Store Room unlocked doors, Case solved state, Suspend, Adventure, and Prototype on the card model (never display-only SVars). `has_suspend()` is keyword-only; `is_suspended()` also requires exile and Time counters. Counter-removal checks `CantHappen` replacements and `ValidCounterType`; `CounterType$ Any` chooses type and amount. Adding a validity property requires both compiled `CardStateSelector` and legacy paths. `MayPlayDontGrantZonePermissions` follows Java presence semantics. Continuous statics with `AffectedDefined` resolve that set before applying `Affected` (never fall back to `Creature.YouControl`). Warp's exile permission must agree between action enumeration and cast-zone guard.

## Limited session checkpoints

- `forge-limited` owns serializable Limited engines, physical occurrence IDs, and own-seat decision history, exposed via `src-tauri/src/limited_commands.rs` and `crates/wasm/src/limited_api.rs`. Serialize borrowed state instead of cloning or building an intermediate JSON tree. Complete native drafts need durable pool-registration handoff before marking the host complete.
- `PaperCard` equality and hashing include name, set, collector number, foil, and normalized cosmetics; pending occurrence ID takes priority for identical copies.
- CubeCobra imports use `/cube/api/cubeJSON/<id>` (`cards.mainboard` only, preserving name, set, collector number into `DeckCardIdentity.card_number`). Keep CubeCobra proxy routes aligned across `ops/web.Caddyfile`, `ops/staging.Caddyfile`, and `ops/standalone.Caddyfile`. Keep `playable_card_count` independent of Scryfall image lookup.

## Build, checks, and toolchain

Run Cargo commands from the repository root.

```bash
cargo build --workspace
cargo test --workspace
cargo check -p manabrew-engine
```

- Protocol changes require three regens: `yarn gen:types` (gitignored), `yarn build:harness` (gitignored), and `yarn gen:protocol-docs` (`website/src/generated/protocol-types.json`, committed). Keep `yarn gen:types` idempotent (recreates `src/protocol/` and removes `src/api/hubTypes.ts` before export).
- Pin the Rust toolchain in both `rust-toolchain.toml` and every `dtolnay/rust-toolchain@<version>` under `.github/workflows/` in one PR. CI runs `node scripts/clippy.mjs` (`cargo clippy --workspace --lib --bins -- -D warnings`).
- Keep `rfd` at `0.15.4` or newer so Linux `ashpd` passes Rust 1.100+ type inference; macOS checks do not compile `ashpd`.

## Cardset archive and Web Image assets

- Tauri, node, and engine binaries mmap `src-tauri/resources/cardset.rkyv` (override with `CARDSET_ARCHIVE`). Web builds use content-addressed `public/wasm/cardset.<sha8>.rkyv` via `yarn build:wasm`.
- `src-tauri/build.rs::needs_rebuild` checks mtimes and runs `forge_cardset_archive::load_checked()` so schema changes force a rebuild.
- Non-Tauri workflows building single binaries must explicitly build `cardset.rkyv` first (`cargo run -p forge-cardset-archive --features build --release --bin build-cardset-archive`).
- `Dockerfile.web` must `COPY` all five archive inputs (`cardsfolder`, `tokenscripts`, `editions`, `blockdata`, `lists/TypeLists.txt`); missing `editions` or `blockdata` silently builds an archive with zero sets.
- Every entrypoint must call `TypeRegistry::load(archive.type_lists.as_str())` when loading the archive. Never reintroduce `include_str!` of `TypeLists.txt`.
- `CardDatabase::get_by_card_name` retries front-face lookup after splitting on `" // "`. Flavor-name lookups scan both edition `${"flavorName": ...}` entries and script `FlavorName:` / `Variant:<name>:FlavorName:` lines eagerly.
- Web Image embeds uncompressed `target/forge-assets-framed.txt` via `-H:IncludeResources` (`FORGE_ASSETS` is mandatory). Keep it uncompressed because Web Image links no zip library.

## Deprecated `manabrew-engine` reference

For explicitly requested work only. Read `docs/agents/PARITY_PHILOSOPHY.md`.

- Modules under `manabrew-rs/crates/manabrew-engine/src/` mirror `forge/forge-game/src/main/java/forge/game/`: `game.rs`/`core.rs`/`action.rs`, `game_loop/`, `phase/`, `ability/` (`ability/effects/` has its own `AGENTS.md`), `spellability/`, `staticability/`, `replacement/`, `trigger/`, `cost/`, `combat/`, `mana/`, `card/`, `player/`, `zone/`, `keyword/`, `agent/`, `parsing/`, `svar/`, `mulligan/`, `lki.rs`/`game_snapshot.rs`/`game_log*`.
- One Forge concept per file; `&mut Game` owns all state; crate-wide `#![allow(...)]`s in `lib.rs` are intentional.
- Resolve SVars lazily at the call site per `docs/forge-dsl-semantics.md` §5.2; parse once and reuse, never eagerly walk SVars or pre-expand sub-abilities at construction time.
