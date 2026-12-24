<h1 align="center">Manabrew</h1>

<p align="center">
  <strong>An open-source Magic: The Gathering client powered by <a href="https://github.com/Card-Forge/forge">Forge</a>.</strong>
</p>

<p align="center">
  <a href="https://play.manabrew.app"><img alt="Open app" src="https://img.shields.io/badge/Open%20app-play.manabrew.app-7c3aed?style=for-the-badge&logo=tauri&logoColor=white"></a>
  &nbsp;
  <a href="https://docs.manabrew.app"><img alt="Docs" src="https://img.shields.io/badge/Docs-docs.manabrew.app-b97e24?style=for-the-badge&logo=astro&logoColor=white"></a>
  &nbsp;
  <a href="https://discord.gg/NqrKpbhtcd"><img alt="Discord" src="https://img.shields.io/badge/Discord-Join-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  &nbsp;
  <a href="./CONTRIBUTING.md"><img alt="Contributing" src="https://img.shields.io/badge/Contributing-Guide-24292f?style=for-the-badge&logo=github&logoColor=white"></a>
  &nbsp;
  <a href="./LICENSE.md"><img alt="License: AGPL 3.0+" src="https://img.shields.io/badge/License-AGPL%203.0%2B-2ea44f?style=for-the-badge&logo=gnu&logoColor=white"></a>
</p>

<table align="center">
  <tr>
    <td align="center" width="25%">
      <a href="./images/screenshots/my-decks.webp"><img src="./images/screenshots/my-decks.webp" alt="Deck library" width="100%"/></a>
    </td>
    <td align="center" width="25%">
      <a href="./images/screenshots/deck-editor-grid.webp"><img src="./images/screenshots/deck-editor-grid.webp" alt="Deck editor" width="100%"/></a>
    </td>
    <td align="center" width="25%">
      <a href="./images/screenshots/format-select.webp"><img src="./images/screenshots/format-select.webp" alt="Format selection" width="100%"/></a>
    </td>
    <td align="center" width="25%">
      <a href="./images/screenshots/lobby.webp"><img src="./images/screenshots/lobby.webp" alt="Multiplayer lobby" width="100%"/></a>
    </td>
  </tr>
</table>

> [!NOTE]
> This is unofficial fan software. It is not affiliated with, endorsed by, or
> sponsored by Wizards of the Coast LLC or by the Forge project. Magic: The
> Gathering, card names, rules text, and related marks are property of Wizards
> of the Coast LLC. Forge is developed by the Forge contributors. Card images
> are not shipped by this project.

---

## Community

- **App** — play the current build at <https://play.manabrew.app>.
- **Website & docs** — <https://manabrew.app> and <https://docs.manabrew.app>.
- **Discord** — ask questions, share decks, report rough edges, and follow
  development at <https://discord.gg/NqrKpbhtcd>.

## Contents

- [What This Is](#what-this-is)
- [Current Status](#current-status)
- [Use Forge WASM in your own project](#use-forge-wasm-in-your-own-project)
- [Getting Started](#getting-started)
- [Common Commands](#common-commands)
- [Architecture](#architecture)
- [Deprecated Rust engine](#deprecated-rust-engine)
- [Background](#background)
- [Contributing](#contributing)
- [License](#license)

---

## What This Is

Manabrew is a React/Tauri client for playing Magic online, on the web and on the
desktop. The project is in active development. The repository also has the deck
tools, the multiplayer relay, and the code that runs Forge on each platform.

All regular games run on [Forge](https://github.com/Card-Forge/forge):

| Where        | How Forge runs                                                                            |
| ------------ | ----------------------------------------------------------------------------------------- |
| Browser      | Compiled to WebAssembly ([`@manabrew/forge-wasm`](./packages/forge-wasm))                 |
| Desktop app  | Compiled to a native library with GraalVM                                                 |
| Hosted rooms | The same native library, in a [self-hosted node](https://docs.manabrew.app/self-hosting/) |

Only our older Rust port of the Forge engine is deprecated. See
[Deprecated Rust engine](#deprecated-rust-engine).

## Start playing online now - for free

To get started visit our [landing page](https://manabrew.app)

## Current Status

`Manabrew` is pre-release software.

- Forge is the default for offline and multiplayer play. Ironsmith is a separate
  opt-in for multiplayer.
- Multiplayer Draft and Sealed pool creation is paused. Offline Limited and
  multiplayer matches with saved Draft and Sealed decks are still available.
- Packaging, contributor onboarding, and release-readiness work are ongoing.
- The deck editor's **Customize card** action adjusts finish, frame, border and
  wear for selected physical copies. Art and printing selection use the existing
  deck-editor actions. Customization is saved with the deck and carried into
  multiplayer; gameplay rules stay unchanged.

---

## Use Forge WASM in your own project

[`@manabrew/forge-wasm`](https://www.npmjs.com/package/@manabrew/forge-wasm) is
Forge as an npm package. It runs in a browser or on Node, with no JVM. You can
put a person, your own bot, or Forge's AI in each seat, and you can run
multiplayer games headless with only AI players.

- [Package README](./packages/forge-wasm/README.md): setup, API, and a headless
  AI example.
- [Engine bench](./scripts/engine-bench/README.md): scripts that play batches of
  headless games and measure them.
- [Protocol reference](https://docs.manabrew.app/protocol/): the state, prompt,
  and action messages.

For status and questions, use [Discord](https://discord.gg/NqrKpbhtcd) or
[GitHub issues](https://github.com/witchesofthehill/manabrew/issues).

---

## Getting Started

### Prerequisites

- Node.js 24.x
- Yarn v1
- Rust stable managed by rustup, plus native compiler/linker tools
- JDK 18–21 and Maven for the Java Forge host. Newer JDKs
  (e.g. 26) currently fail to compile Forge; if `/usr/libexec/java_home`
  resolves to one, pin an older one: `JAVA_HOME="$(/usr/libexec/java_home -v 21)"`.
- Platform prerequisites for [Tauri](https://tauri.app/start/prerequisites/)

### Clone with submodules

The Forge engine and all card scripts live in the `forge` submodule, so
clone with `--recurse-submodules`:

```bash
git clone --recurse-submodules https://github.com/witchesofthehill/manabrew.git
```

If you already cloned without it, initialize the submodule before building:

```bash
git submodule update --init --recursive
```

### Keep the `forge` submodule in sync

The `forge` submodule is **pinned**: every branch records the exact Forge commit
it expects (the gitlink). Git does **not** move the submodule for you when you
switch branches or pull, so after either of those — or whenever `git status`
shows `M forge` you didn't intend — sync your working copy back to the pinned
commit:

```bash
git submodule update --init forge   # checks out the *recorded* commit (the pin)
```

Note this is **not** `--remote`: `--init` restores the pin, `--remote` advances
to the latest upstream (see "Bump the Forge submodule" below). Check the state
with:

```bash
git submodule status forge
#  <sha> forge   → in sync with the pin
# +<sha> forge   → your forge is AHEAD of the pin; run the sync command above
# -<sha> forge   → not initialized; run the sync command above
```

An out-of-sync submodule means the Java engine, card scripts, and the harness
jar disagree on which Forge version they target. Symptoms: cards silently
stripped from decks, `No enum constant forge.card.CardSplitType.X` at deck load,
or a `NoClassDefFoundError` at runtime. When in doubt, re-sync and rebuild.

### Install

```bash
yarn install
```

Card rendering uses the official [Card Glint](https://github.com/vishvananda/card-glint)
0.7.13 release tarball pinned in `package.json` and `yarn.lock`. It includes
prebuilt JavaScript, declarations and WASM; no separate renderer build, private
registry or access token is needed. Vite ships the matching renderer WASM beside
its versioned JavaScript chunk and includes the package license notices.

Customize exposes saved printing calibration policies and the compatible M21/Eighth
profiles, including per-face overrides and SDK coverage reports. New calibration
settings require a relay advertising `card_cosmetics_v3`. See the
[0.7.3 integration report and manual checklist](docs/CARD_GLINT_0_7_3_INTEGRATION.md).

### Optional: per-checkout environment with direnv

If you use [direnv](https://direnv.net/), the committed `.envrc` loads a
gitignored `.envrc.local` from the repo root. Put machine-specific settings
there, such as the JDK and GraalVM the harness builds should use:

```bash
# .envrc.local
export JAVA_HOME=/path/to/jdk-21             # on macOS: "$(/usr/libexec/java_home -v 21)"
export GRAALVM_HOME=/path/to/graalvm-jdk-21  # the dir containing bin/native-image
```

Run `direnv allow` once in the repo root. Without direnv, export the same
variables in your shell; nothing in the build requires direnv.

### Bump the Forge submodule

Do this only when you intentionally want **newer** Forge — not to fix an
out-of-sync checkout (for that, use the sync command above). The `forge`
submodule is the whole Forge tree — the engine plus card scripts,
editions, and token data. Advance it to the latest commit (it tracks the
`manabrew` branch — see `.gitmodules`) with:

```bash
git submodule update --remote forge
```

Then **clean-rebuild** so the new Forge is actually picked up — the Java harness,
the WASM engine, and the bundled card archives all build from `forge/`:

```bash
# Clean rebuild — a plain build reuses stale .class files compiled against the
# old Forge and silently ships a broken jar. Pin a JDK Forge can compile with.
JAVA_HOME="$(/usr/libexec/java_home -v 21)" \
  mvn -pl forge-harness -am clean package -DskipTests
yarn ensure:harness   # restages the Tauri card bundle + updates the build checksum
yarn web              # rebuilds the WASM engine and card archive (yarn dev does too)
```

Two gotchas this avoids:

- `yarn build:harness` / `yarn ensure:harness` run an **incremental** Maven build.
  After a Forge bump they may reuse stale classes, so do the `mvn … clean package`
  above at least once; the symptoms are deck cards stripped, `No enum constant …`,
  or a `NoClassDefFoundError` at runtime.
- `cargo run -p self-hosted-node` does **not** rebuild the harness; it loads the
  prebuilt jar from `forge-harness/target/`. Rebuild the harness yourself after
  any Forge change.

A Forge bump can change Forge's Java API, which may require fixing compile errors
in `forge-harness/` before it builds — do that in the same change. Then commit
the submodule pointer bump (`git status` shows `M forge`) and open a PR like any
other.

### Native Forge engine (GraalVM)

`self-hosted-node` can run the Forge engine **in-process** instead of spawning a
JVM subprocess: Forge is compiled ahead-of-time with GraalVM `native-image` into
a shared library that the node links via FFI (feature `graal-forge`). Build
prerequisites and steps are in
[`forge-harness/native/README.md`](forge-harness/native/README.md).

### Run the desktop app

```bash
yarn dev
```

### Run the web build

```bash
yarn web
```

### Build

```bash
yarn build
```

### Check formatting, types, and lints

```bash
yarn lint:all
```

## Common Commands

| Command                | What it does                                           |
| ---------------------- | ------------------------------------------------------ |
| `yarn dev`             | Start the Tauri desktop app in development mode        |
| `yarn web`             | Build the WASM engine and start the web client         |
| `yarn build`           | Build the desktop app                                  |
| `yarn build:web`       | Build the web app                                      |
| `yarn build:harness`   | Build the Java Forge host                              |
| `yarn lint:all`        | Run frontend lint/typecheck and Rust fmt/clippy checks |
| `yarn import-deck ...` | Import a deck from Archidekt or Moxfield               |

---

## Architecture

```text
React UI                     src/
Tauri desktop shell          src-tauri/
Forge source (submodule)     forge/
Forge host                   forge-harness/
Forge WASM package           packages/forge-wasm/
Headless game node           manabrew-rs/crates/self-hosted-node/
Relay / lobby server         manabrew-rs/crates/manabrew-server/
Deck Hub and accounts        manabrew-rs/crates/manabrew-hub/
Game protocol                manabrew-rs/crates/manabrew-protocol/
ManaBot                      manabrew-rs/crates/manabot/
Rust WASM bindings           manabrew-rs/crates/wasm/
Card database                manabrew-rs/crates/forge-carddb/
```

See the [Rust workspace map](./manabrew-rs/README.md).

## Deprecated Rust engine

Before Forge ran in a browser, we ported its rules engine to Rust, one to one,
and compared the two with a parity harness. The port never reached Forge's card
coverage. Now that Forge itself compiles to WebAssembly, we have stopped work on
the port.

The code is still in the repository, but the app does not play games on it and
the parity harness does not work:

- `manabrew-rs/crates/manabrew-engine/`
- `manabrew-rs/crates/parity/` and `manabrew-rs/crates/parity-debugger/`

You can read and reuse it under its license. Do not build a new project on it,
and do not open PRs against it unless a maintainer asks. The other Rust crates
are active. For the history, see [Forge Parity and IR](./docs/PARITY_AND_IR.md).

---

## Background

<details>
<summary><strong>Why This Exists</strong></summary>

The project started because a small group of friends wanted a modern, open way
to play Magic online together. Existing tools solve different parts of that
problem well, and Forge in particular provides the rules knowledge this project
depends on. `Manabrew` explores a different client, runtime, and deployment
shape while preserving Forge compatibility.

</details>

<details>
<summary><strong>Why Rust?</strong></summary>

Forge provides the rules engine. Rust is what we use around it: the Tauri desktop
app, the relay, the Hub, the headless game node, ManaBot, Limited drafts, and the
shared protocol types.

</details>

<details>
<summary><strong>Relationship With Forge</strong></summary>

Forge is the foundation of this project.

- Regular games run on the Forge engine, built from the source under `forge/`.
- `forge-harness/` connects Forge to the Manabrew protocol.
- Forge and its card data are GPL-3.0-or-later, and so is the vendored `forge/`
  tree. This project's own code is AGPL-3.0-or-later, a GPL-compatible license
  that also covers network use. The deprecated Rust engine is derived from Forge.

This is an independent fan project. Forge maintainers are not expected to review
or support this work.

See [Third-Party Notices](./THIRD-PARTY-NOTICES.md).

</details>

---

## Contributing

The most useful contributions are focused fixes to active features,
documentation improvements, and reproducible issue reports.

Before opening a PR, read [CONTRIBUTING.md](./CONTRIBUTING.md). In short:

- work from an issue or open one first for larger changes;
- use Conventional Commit messages;
- sign commits with a DCO `Signed-off-by:` trailer;
- for gameplay fixes, identify the active runtime and reproduce the issue there;
- run `yarn lint:all` before asking for review;
- do not bundle card images or secrets.

### On-demand CI commands

Maintainers (and anyone with write access) can drive CI from a pull-request
comment. Post one of these as a comment on the PR:

| Comment                              | Effect                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `/build mac` _(or `/build macos`)_   | Build the macOS `.dmg` from the PR branch                                                              |
| `/build windows` _(or `/build win`)_ | Build the Windows `.exe` / `.msi` from the PR branch                                                   |
| `/build all` _(or `/build both`)_    | Build both installers                                                                                  |
| `/rerun <workflow>`                  | Re-run the latest run of a workflow on the PR branch — e.g. `/rerun regression`, `/rerun build-checks` |

Put the command on the **first line** of the comment, on its own. The bot reacts
👀 when it picks the command up and replies with a link to the run. Commands are
ignored for anyone without write access and for PRs opened from forks. Built
installers are uploaded to the Actions run (30-day retention).

### AI-Assisted Development

AI-assisted contributions must meet the same review and verification standards
as other contributions.

Do not push code you don't understand.

See [AI Usage](./docs/AI_USAGE.md).

## License

The project is licensed under **AGPL-3.0-or-later**, to close GPL's network
loophole for the hosted instance. AGPL is GPL-compatible, so this is additive;
the vendored `forge/` tree stays GPL-3.0-or-later under its upstream terms. The
[protocol specification](https://docs.manabrew.app/protocol/) (the docs under
`website/src/content/docs/protocol/`) remains CC-BY-4.0.

See [LICENSE.md](./LICENSE.md),
[LICENSE-AGPL-3.0-or-later](./LICENSE-AGPL-3.0-or-later),
[LICENSE-GPL-3.0-or-later](./LICENSE-GPL-3.0-or-later),
and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).

---

<div align="center">
  <sub>Built by the Manabrew contributors · AGPL-3.0-or-later</sub>
</div>
