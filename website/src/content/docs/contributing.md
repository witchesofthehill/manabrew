---
title: Contributing
description: How the Manabrew project is organized and where to start helping.
---

Manabrew is AGPL-3.0-or-later and developed in the open at
[github.com/witchesofthehill/manabrew](https://github.com/witchesofthehill/manabrew).
Read the repository's
[CONTRIBUTING guide](https://github.com/witchesofthehill/manabrew/blob/main/CONTRIBUTING.md)
before opening a pull request.

## How the repository is organized

| Area               | Path                   | Stack                        |
| ------------------ | ---------------------- | ---------------------------- |
| Client UI          | `src/`                 | React + TypeScript           |
| Desktop shell      | `src-tauri/`           | Tauri (Rust)                 |
| Rules engine       | `forge/` (submodule)   | Forge, Java, read-only       |
| Forge host         | `forge-harness/`       | Java                         |
| Forge WASM package | `packages/forge-wasm/` | JavaScript + WebAssembly     |
| Services and tools | `manabrew-rs/crates/`  | Rust: relay, Hub, node, bots |
| This website       | `website/`             | Astro + Starlight            |

## The rules engine

Games run on [Forge](https://github.com/Card-Forge/forge). When you report or fix
a gameplay bug, reproduce it in the runtime where you saw it: browser, desktop, or
hosted room.

Manabrew also has a Rust port of Forge and a parity harness that compared the
two. Both are deprecated. We stopped the port when Forge itself could run in the
browser. Do not open pull requests against them unless a maintainer asks.

## Use Forge in your own project

[`@manabrew/forge-wasm`](https://www.npmjs.com/package/@manabrew/forge-wasm) is
the engine from our web client, as an npm package. It runs in a browser or on
Node. It can also run multiplayer games headless, with an AI in every seat, for
simulators and bot work. The
[package README](https://github.com/witchesofthehill/manabrew/blob/main/packages/forge-wasm/README.md)
has the setup and examples. Ask about status and plans on
[Discord](https://discord.gg/NqrKpbhtcd).

## AI-assisted development

Manabrew is developed with substantial AI assistance, openly. AI is never treated
as a rules authority. If you use AI in a contribution, review the generated diff
yourself, test it on the affected runtime, and check every gameplay claim against
the Magic rules and Forge. See
[AI_USAGE.md](https://github.com/witchesofthehill/manabrew/blob/main/docs/AI_USAGE.md).

## Building your own client or engine

The wire protocol between frontends and engine backends is specified in
[PROTOCOL.md](https://github.com/witchesofthehill/manabrew/blob/main/docs/PROTOCOL.md)

- message shapes, game-state snapshots, prompts, and actions. Unlike the
  AGPL-licensed implementation, the spec itself is CC-BY-4.0, so independent
  clients and engines can implement it without license entanglement.

## Where to start

- Join the [Discord](https://discord.gg/NqrKpbhtcd) and say hi.
- Browse [open issues](https://github.com/witchesofthehill/manabrew/issues).
- Play a game at [manabrew.app](https://play.manabrew.app) and report anything that
  behaves differently from paper Magic.

## Community standards

All project spaces follow the
[Code of Conduct](https://github.com/witchesofthehill/manabrew/blob/main/CODE_OF_CONDUCT.md).
Security vulnerabilities go through
[private reporting](https://github.com/witchesofthehill/manabrew/blob/main/SECURITY.md),
never public issues.
