# Manabrew Agent Guide

> **Manabrew Engine and parity are deprecated.** Work on `manabrew-rs/crates/manabrew-engine` or parity tools only when explicitly requested. A gameplay bug report is never a request to fix or compare the Rust engine. Investigate the active Forge runtime instead. The parity harness, debugger, and `DeterministicController` are unsupported.

Manabrew is a Tauri desktop and web client for Magic: The Gathering. Forge powers regular gameplay.

- **UI.** React + TypeScript under `src/`, Tauri shell under `src-tauri/`.
- **Forge.** `forge/` is the read-only upstream source; `forge-harness/` is the interactive host for browser, desktop, and hosted games.
- **Rust workspace.** `manabrew-rs/crates/` holds the active relay, Hub, shared protocols, ManaBot, and Limited deck-building code.

## Operating rules

- **Replies.** Use ASD-STE100 Simplified Technical English: short declarative sentences, active voice, present tense, zero filler or meta-commentary. Keep bug analyses to 2 to 4 lines for cause, `file:line` refs, then the fix or decision needed. Yes/no answers end with a direct commitment.
- **Scope and questions.** When asked a question or assessment, answer and stop without editing code. When direction is clear, execute without asking permission. Implement the stated scope exactly. Settle rules and codebase facts from sources first; ask only for genuine ambiguity or preference calls. Ask for CI log excerpts before guessing at CI failures.
- **Git.** Never run state-changing git commands (`commit`, `push`, branch create/delete, PR creation, or `stash`, because `cargo` rewrites `Cargo.lock` and blocks stash pop). Read-only git (`status`, `log`, `diff`, `show`) is allowed. Leave changes in the working tree and give the user the commands to run. Always integrate branches with merge, never rebase.
- **Commands and hygiene.** Never install software without explicit permission. Ask with the exact command before running heavy builds, test suites, or background jobs. Never leave scratch files in the repo, including `tmp/`; use system `/tmp` and delete when done.
- **Verification.** Gameplay testing runs in the browser via `./dev start` with Forge Web Image (`packages/forge-wasm`) vs AI. Never run headless browsers or screenshots to verify UI. Write no unit tests unless asked. For repro decks, give plain decklist text for paste-import, never a committed preset deck.
- **Code quality.** Extend existing files before creating new ones. Avoid premature abstraction: three similar lines beat a clever generic. Fix root causes only; never propose restart timers, respawn backstops, or watchdogs. Never rewrite a reference implementation when asked to "make X like Y". Keep diffs minimal.
- **Zero slop comments.** Default to zero comments in new code. Never add doc-comments for self-explanatory members or narrate edits. Add a comment only when intent is unrecoverable from code: a hidden invariant, sync constraint, or upstream workaround.

## Core architecture invariants

- **`manabrew-protocol` is the single wire contract.** Derive `TS` and regenerate bindings (`yarn gen:types`, `yarn build:harness`, `yarn gen:protocol-docs`). Never hand-mirror wire shapes in `src/`. Protocol changes must reach every hop: Rust, Java harness, relay, and UI.
- **UI renders protocol and holds no game state.** The client renders offered actions and echoes their `id`s back. It never tracks payment/game state or synthesizes action ids.
- **Game board is Pixi, not DOM.** Cards, players, zones, stack, and arrows render in Pixi. Resolve coordinates through Pixi APIs, not DOM queries.
- **Game chrome is opaque.** Never dim, fade, or pulse gameplay chrome with alpha; brighten or shift color instead. Read `docs/STYLE_GUIDELINES.md` and `docs/agents/UI_THEME_RULES.md` before UI or color work.
- **Local stack.** `./dev start` runs web, relay, Hub, and events ingester. Run `yarn ensure:wasm` after Rust changes and `yarn build:forge-wasm` after harness changes. Read `docs/agents/LOCAL_DEV.md` for Docker, SQLite, bind-mount, and deploy details.

## Navigation map

Sub-`AGENTS.md` files do not auto-load. Read every file whose scope your task touches.

- [`src/AGENTS.md`](src/AGENTS.md): any change under `src/`
- [`src/components/game/AGENTS.md`](src/components/game/AGENTS.md): game board, modals, panels, zones
- [`src/components/companion/AGENTS.md`](src/components/companion/AGENTS.md): paper-play life tracker
- [`src-tauri/AGENTS.md`](src-tauri/AGENTS.md): Tauri shell and native builds
- [`manabrew-rs/AGENTS.md`](manabrew-rs/AGENTS.md): Rust workspace
- [`manabrew-rs/crates/manabrew-engine/src/ability/effects/AGENTS.md`](manabrew-rs/crates/manabrew-engine/src/ability/effects/AGENTS.md): explicitly requested Rust effect changes
- [`manabrew-rs/crates/parity/AGENTS.md`](manabrew-rs/crates/parity/AGENTS.md): explicitly requested legacy parity work
- [`forge-harness/src/main/java/forge/harness/AGENTS.md`](forge-harness/src/main/java/forge/harness/AGENTS.md): `forge-harness/` host and package boundaries
- [`packages/forge-wasm/AGENTS.md`](packages/forge-wasm/AGENTS.md): Forge WASM package runtime and SAB transport
- [`scripts/AGENTS.md`](scripts/AGENTS.md): build, codegen, and tooling scripts
- [`website/AGENTS.md`](website/AGENTS.md): `manabrew.app` landing and docs site

Topic docs under `docs/`:

- [`docs/agents/LOCAL_DEV.md`](docs/agents/LOCAL_DEV.md): Docker `./dev` stack, SQLite, bind mounts, Windows Vite, Caddyfile reload
- [`docs/agents/XMAGE_RUNTIME.md`](docs/agents/XMAGE_RUNTIME.md): `xmage` game runtime, Mage.Proxy protocol mapping, prompt translation, hosting the proxy
- [`docs/agents/FORGE_HARNESS_SUBSYSTEMS.md`](docs/agents/FORGE_HARNESS_SUBSYSTEMS.md): payability probes, convoke/waterbend/delve, restore votes, action repeat, remembered hands
- [`docs/agents/UI_CARD_DATA.md`](docs/agents/UI_CARD_DATA.md): Scryfall store, generated card rendering, Card Glint cache
- [`docs/agents/UI_LIMITED.md`](docs/agents/UI_LIMITED.md): Limited draft/sealed/Winston/gauntlet workspaces
- [`docs/agents/UI_MULTIPLAYER_AND_AUTH.md`](docs/agents/UI_MULTIPLAYER_AND_AUTH.md): auth, player assets, offline telemetry, matchmaking, reconnection
- [`docs/agents/GAME_BOARD_CANVAS.md`](docs/agents/GAME_BOARD_CANVAS.md): desktop/mobile Pixi scenes, HUD, zones, keep-outs, game loading
- [`docs/agents/GAME_CARD_PREVIEW.md`](docs/agents/GAME_CARD_PREVIEW.md): hover/sticky card preview machine and rules faces
- [`docs/agents/GAME_PROMPTS.md`](docs/agents/GAME_PROMPTS.md): Pixi prompt routing, modals, scry, reorder, zone viewers
- [`docs/agents/UI_THEME_RULES.md`](docs/agents/UI_THEME_RULES.md): theme tokens and color rules
- [`docs/agents/RELAY.md`](docs/agents/RELAY.md): relay (`manabrew-server`) trust boundary, reconnect, identity
- [`docs/agents/HUB.md`](docs/agents/HUB.md): Hub (`manabrew-hub`) auth, migrations, Deck Hub
- [`docs/agents/SELF_HOSTED_NODE.md`](docs/agents/SELF_HOSTED_NODE.md): self-hosted node, reconnect, JVM sizing, updater
- [`docs/DECISION_REPLAY.md`](docs/DECISION_REPLAY.md): Forge decision journaling and replay contracts
- [`docs/agents/LATENCY_ANALYSIS.md`](docs/agents/LATENCY_ANALYSIS.md): measuring hosted latency from relay captures
- [`docs/OBSERVABILITY.md`](docs/OBSERVABILITY.md): client errors, Grafana queries, privacy
- [`docs/agents/PARITY_PHILOSOPHY.md`](docs/agents/PARITY_PHILOSOPHY.md): explicitly requested Rust engine work
- [`docs/forge-dsl-semantics.md`](docs/forge-dsl-semantics.md): Forge DSL runtime model
- [`docs/forge-dsl-grammar.md`](docs/forge-dsl-grammar.md): Forge DSL parser and IR grammar

`forge/` is read-only upstream Java source.

## Explicitly requested Manabrew Engine fixes

Fix the underlying rule, not the individual card. Do not change active Forge gameplay to match the Rust port.

1. Read the corresponding Java file in `forge/forge-game/`.
2. Identify the missing rule, not the symptom.
3. Mirror Forge's file names, symbol names, and control flow.
4. Verify with a focused reproduction, not the deprecated parity harness.

## Checks, docs, and commits

- **Lint and typecheck.** Pre-commit runs `npx lint-staged`. Type-check with `yarn tsc -b` or `yarn typecheck`; plain `yarn tsc --noEmit` is a no-op because root `tsconfig.json` has `"files": []`. Fix hook failures with `yarn fix:all` or `yarn format:all`; never use `--no-verify`.
- **Keep `AGENTS.md` current without bloat.** Update an `AGENTS.md` only when a rule, path, command, or non-obvious invariant changes. Never append PR summaries or narrate readable code. Keep tables short or use bullet lists so Prettier never pads multi-sentence cells. Move deep subsystem notes to `docs/agents/<topic>.md` and link them above.
- **Commit and PR format.** Conventional Commits (`<type>(<scope>)?: <subject>`, lowercase, no trailing period, <=72 chars). PR body follows `.github/pull_request_template.md`: `Summary`, `Why`, `Test plan` (plus `Demo` for UI).
- **Releases.** Every merge to `main` releases via `cargo xtask release`, and the `v*` tag runs `publish.yml` (`cargo xtask deploy`). Relay-compatible releases deploy web in parallel with installers; breaking protocol/relay/hub bumps deploy everything only after all release assets exist.
