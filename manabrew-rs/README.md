# Rust workspace

The Rust crates for Manabrew: the relay, the Hub, the headless game node, ManaBot,
Limited drafts, the shared protocol, and the browser bindings. Regular games run
on Forge, not on a Rust engine.

`manabrew-engine`, `parity`, and `parity-debugger` are deprecated. See
[Deprecated Rust engine](../README.md#deprecated-rust-engine).

## Workspace map

All crates live under `manabrew-rs/crates/`.

| Crate                                       | Purpose                                                                     |
| ------------------------------------------- | --------------------------------------------------------------------------- |
| `manabrew-server`                           | Relay: lobby, rooms, and message passing.                                   |
| `manabrew-hub`                              | Deck Hub, stats, and accounts API.                                          |
| `self-hosted-node`                          | Headless node that hosts Forge rooms.                                       |
| `manabrew-protocol`                         | Published game types: decks, state, prompts, and actions.                   |
| `manabrew-relay-protocol`                   | Relay wire protocol, and the TypeScript generator for both protocol crates. |
| `manabrew-agent-interface`                  | Prompt and action layer between an engine and its players.                  |
| `manabrew-game-runtime`                     | Hosts multiplayer sessions over a transport that the caller supplies.       |
| `manabrew-lan-discovery`                    | LAN discovery for local tables.                                             |
| `manabrew-art-cache`                        | Card art cache.                                                             |
| `manabot`                                   | Bot that plays from a player's view of the game.                            |
| `wasm`                                      | `wasm-bindgen` exports for the web client.                                  |
| `forge-limited`                             | Booster Draft, Winston, Sealed, and Gauntlet.                               |
| `forge-foundation`                          | Shared types: colors, mana, card types, zones, and phases.                  |
| `forge-card-script`                         | Forge card-script IR.                                                       |
| `forge-card-script-lsp`                     | Language server for Forge card scripts.                                     |
| `forge-cardset-archive`                     | Precompiled card archive for faster startup.                                |
| `forge-carddb`                              | Loads Forge card scripts into card definitions.                             |
| `networking-tests`                          | Regression suite with a real relay and node.                                |
| `loadgen`                                   | Plays real games against a relay under load.                                |
| `manabrew-engine`, `manabrew-engine-macros` | Deprecated Rust port of the Forge rules engine.                             |
| `parity`, `parity-debugger`                 | Deprecated tools that compared the port with Java Forge.                    |

Dependency direction is intentionally narrow:

```text
foundation, card-script, cardset-archive -> carddb -> engine -> everything else
manabrew-protocol -> manabrew-relay-protocol
```

Some active crates still link `manabrew-engine`, so it stays in the workspace.

Do not introduce dependency cycles. Shared concepts should move downward only
when they are truly engine-independent.

## Common commands

Run commands from the repository root.

```bash
yarn build:harness            # Java Forge host
cargo check -p <crate>        # one crate
yarn test:networking          # relay and node regression suite
yarn lint:all                 # full format, type, and lint check
```

Notes for coding agents are in [AGENTS.md](./AGENTS.md).
