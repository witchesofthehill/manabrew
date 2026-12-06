# License

This project is licensed under **AGPL-3.0-or-later**, except for the components
listed below. The full legal text is in
[`LICENSE-AGPL-3.0-or-later`](./LICENSE-AGPL-3.0-or-later).

## Engine and project — AGPL-3.0-or-later

The rules engine is a Rust rewrite of [Forge](https://github.com/Card-Forge/forge)
and vendors the Forge codebase in-tree as an oracle and architectural
reference. It is therefore a derivative of GPL-3.0-or-later code.

The project self-hosts network play, and a GPL engine run as a network service
does not trigger GPL's distribution clause — so improvements to a hosted
instance need never be shared back. AGPL-3.0-or-later closes that gap: §13
requires that users interacting with the engine over a network be offered the
corresponding source.

AGPL-3.0-or-later is compatible with GPL-3.0-or-later (GPLv3 §13 permits the
combination), so this is additive. Manabrew's own code is offered under
AGPL-3.0-or-later; the vendored `forge/` tree remains GPL-3.0-or-later under its
upstream terms — we do not, and cannot, relicense upstream's code. Earlier
contributions made under GPL-3.0-or-later combine with the AGPL code under
GPLv3 §13, so the network-source obligation applies to the work as a whole.

Full text: [`LICENSE-AGPL-3.0-or-later`](./LICENSE-AGPL-3.0-or-later).

## Distribution

The Tauri desktop installers, the web bundle, and any other built artifact of
this repository are distributed under AGPL-3.0-or-later, including all required
obligations (source availability, network-use source offer, license-text
inclusion, notice of modifications).

## Collection scanner

The scanner worker adapts [CollectorVision's browser worker at `5b562f4`](https://github.com/HanClinto/CollectorVision/blob/5b562f4ec62fed6938891c4f2209426ff5a07c0a/examples/web_scanner/scanner.worker.mjs) under AGPL-3.0. Modified source is in [`src/workers`](./src/workers), including Manabrew's ranked printing search and collector-footer extraction. The [pack recipe](./scripts/stage-collection-scanner.mjs) pins the source, [Cornelius](https://huggingface.co/HanClinto/cornelius), [Milo](https://huggingface.co/HanClinto/milo), and the [Scryfall-derived catalog](https://github.com/HanClinto/CollectorVisionCatalog).

Web, desktop, iOS, and Android builds include the recognition pack by default. No catalog redistribution clearance is recorded. Worker and model code licenses do not establish rights to redistribute the Scryfall-derived data or images. Review the model cards, catalog terms, and [Scryfall data and image terms](https://scryfall.com/docs/api#use-of-scryfall-data-and-images) for the intended audience. If you lack clearance, build with `VITE_COLLECTION_SCANNER_PACK=disabled` before distributing. See [deployment requirements](./docs/DEPLOY.md#collection-scanner-recognition-pack).

The recipe includes the CollectorVision, catalog, Tesseract.js, Tesseract.js core, and English language-data notices. The ONNX Runtime 1.22.0 JavaScript and WASM ship only in the pack. The recipe includes the [MIT license](https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.22.0/LICENSE) and [third-party notices](https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.22.0/ThirdPartyNotices.txt) from the upstream tag and verifies their SHA-256 hashes. Distributors must preserve the pack's notices and provide the corresponding source required by its licenses.

## Protocol — CC-BY-4.0

The protocol specification — the documentation under
`website/src/content/docs/protocol/` (published at <https://docs.manabrew.app/protocol/>) —
is published under
**Creative Commons Attribution 4.0 International (CC-BY-4.0)** so that third
parties may describe or implement against the same wire format without
depending on this repository. The license is declared in the overview page's
header.

## Deck-code specification — CC-BY-4.0

[`docs/DECK_PLAY_LINKS.md`](./docs/DECK_PLAY_LINKS.md), including its wire-format
specification and examples, is licensed under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
Attribution: Manabrew contributors.

## Standalone deck codec, registry and vectors — MIT

The following files are licensed under the [MIT License](./LICENSE-DECK-CODE-MIT):

- `src/lib/deckCode.ts`
- `src/lib/deckCodeBinary.ts`
- `src/lib/deckCodeSetRegistry.ts`
- `src/lib/deckCodeSets.json`
- `docs/deck-code-vectors.json`

Partners may copy, adapt and redistribute these files under MIT, including in
applications with other licenses. Include the MIT copyright and permission notice.
The codec has no imports from Manabrew's app or generated protocol types.
The app adapter, UI, routing and gameplay integration retain the project's AGPL
license. Combining the MIT codec into Manabrew does not remove its MIT grant.

## Contributing

Contributors are asked to add a `Signed-off-by:` trailer to every commit (the
[Developer Certificate of Origin](https://developercertificate.org/)
convention). All contributions to this repository are offered under
AGPL-3.0-or-later, except changes to the protocol and deck-code specifications
listed above, which are offered under CC-BY-4.0, and changes to the standalone
deck-code files listed above, which are offered under MIT.
