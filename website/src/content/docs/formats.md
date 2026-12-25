---
title: Formats & limitations
description: What the engine supports today, and where the edges are.
---

Manabrew is pre-release software that runs games on the
[Forge](https://github.com/Card-Forge/forge) rules engine. This page lists what
works and what does not.

## Formats

The engine and client recognize: **Commander**, **Standard**, **Pioneer**,
**Modern**, **Legacy**, **Vintage**, **Pauper**, **Brawl**, **Oathbreaker**,
**Draft**, and **Sealed**. The format drives deck
rules, starting life, and the editor's legality badges.

For limited play, **Booster Draft**, **Sealed**, **Winston Draft**, and
**Cube** are available, with boosters generated from real set and edition
data.

## Card coverage

Games use Forge's full library of more than 32,000 card scripts. If Forge does
not have a script for a card, the deck editor marks that card as unsupported.

## Web vs desktop

|              | Web (play.manabrew.app)                                     | Desktop (Tauri)                                         |
| ------------ | ----------------------------------------------------------- | ------------------------------------------------------- |
| Rules engine | Forge compiled to WASM, or a hosted room if WASM cannot run | Forge as a native library                               |
| Hosted rooms | Join rooms on a self-hosted node                            | Same                                                    |
| Offline play | No                                                          | Forge runs locally, but card images still need internet |
| Install      | None                                                        | `.dmg` / `.exe` from releases                           |

The web client additionally requires a cross-origin-isolated host (see
[hosting the web client](/self-hosting/#hosting-the-web-client)) - this
is handled for you on play.manabrew.app.

## Reporting a gap

If a card behaves differently than it does in paper, please report it. See the [FAQ](/faq/#a-card-did-the-wrong-thing)
for what to include.
