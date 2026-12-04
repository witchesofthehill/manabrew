# Deck play links: integration draft

This branch implements a web entry point for a deck supplied by another tool.
It is a draft for review with ArcaneMetriX, not a published shared MTG standard.
The encoding decisions in [RFC #124](https://github.com/witchesofthehill/manabrew/issues/124)
remain open. New links use `mbx2.` with a shared set registry. The decoder also
accepts the earlier `mbx1.` codes. These experimental formats remain separate
from the RFC's `2.` sketch and a future agreed `mtg` format; neither of those
prefixes is accepted.

## Web contract

```text
https://play.manabrew.app/play/shared?d=<code>&utm_source=arcanemetrix
https://play.manabrew.app/play/shared?d=<code>&room=<room-uuid>&utm_source=arcanemetrix
```

`d` is required. `room` is optional and identifies a table on the user's configured
relay. Public partner links target the normal managed relay; this does not encode
relay credentials or switch servers. Root `/?d=...` and `/play?d=...` also open
the review flow. Use `URLSearchParams` to construct links.

The client resolves every printing before offering play. A missing printing,
bad checksum, unsupported version, or malformed payload blocks the import.
There is no partial deck and no substitute printing.

The recipient can:

- Continue to multiplayer, then join the linked table or choose/create a table.
  The shared deck fills an empty player selection at a compatible constructed
  table. An existing deck requires pressing **Use shared deck** to replace it.
- Open singleplayer setup with the shared deck selected.
- Choose **Save and edit** to create a deck using the existing My Decks flow.

Opening a link does not save a deck, publish it, or start a game. Accounts remain
optional. Table passwords are entered in the lobby and are never included in the
link. An expired/full table or wrong password shows the existing relay error.
An existing table must be left through the normal controls before joining another.
Limited tables cannot take an externally supplied constructed deck.

The deck editor's **Copy play link** action uses the current web origin. Desktop
copies target `https://play.manabrew.app`. There is no native URL-scheme handler or
installed-app detection in this draft.

## Reference implementation

`src/lib/deckCode.ts` exports `encodeDeckCode(deck)` and `decodeDeckCode(code)`.
The codec has no runtime app dependencies; its protocol imports are type-only.
`deckCodeBinary.ts` contains the integer, UTF-8, checksum and base64url operations.
`deckShareLink(deck, roomId?)` builds the link. App routing and card lookup are
separate from the encoding. `encodeDeckCode(deck, { literalSets: true })` writes
a self-contained v2 code without numeric registry references, for recipients
with an older registry. This preserves printings but usually makes a larger code.

Every integer is an unsigned LEB128 varint, with a maximum of five bytes and a
maximum value of 2^32−1. Strings are a byte-length varint followed by UTF-8 bytes.
Text length limits count bytes, not characters. No compression is applied.

The v2 payload order is:

1. Version `2`, then flags `0`. The outer prefix and inner version must agree.
   Unknown versions or nonzero flags are rejected.
2. Deck name (up to 256 bytes), then format (up to 32 bytes).
3. Nonempty zone count. Each zone contains its ID and copy-count group count.
4. Each group contains its copy count and set-run count. Groups sort by copy count.
5. Each run contains its set reference, printing count, and collector numbers.
   A positive set reference is a shared registry ID. Zero is followed by a literal
   set-code string. Runs sort lexically by the resolved set code, regardless of
   registry ID. Numeric collectors sort numerically before literal collectors;
   literal collectors sort by UTF-16 code units.
6. Two checksum bytes, most significant byte first.

There is no per-deck set dictionary in v2. Both registered and literal set codes
are lowercase ASCII letters and digits, 2–12 characters long.

### Shared set registry

[`src/lib/deckCodeSets.json`](../src/lib/deckCodeSets.json) is the authoritative
partner artifact. It is an array of set codes: **ID = array index + 1**. Zero is
reserved for a literal code. For example, ID 1 is `plst`, 2 is `mh2`, and 3 is `sld`.
Partners must copy this exact mapping; do not generate IDs from their own set list.

The initial registry contains 271 codes from all 68 repository presets at commit
`ce7cf67d4`. Initial IDs are ordered by the number of presets containing each set,
then ASCII lexical order for ties. This gives frequently used sets one-byte IDs.
It is a starting inventory, not a complete list of Magic sets. The initial JSON
file's SHA-256 is `58e435bb3966bfa3bff97eedc55cc424c87fbbc8c77f18eaa81caaae1bb11f0f`.

Registry rules:

- Append new codes only. Never reorder, delete, rename, or reuse an existing ID.
  The initial ordering procedure must never be rerun on an established registry.
- An encoder writes zero plus the literal code for a set absent from its registry.
  This needs no registry update and works in every v2 decoder.
- A decoder must reject an unknown positive ID and ask for an updated registry
  or a literal-set link. It must not guess, skip cards, or substitute printings.
- Pin the artifact to a reviewed commit when integrating. No runtime registry
  fetch is required. A partner can force all-literal sets when registry versions
  are uncertain.

### Earlier experimental codes

`mbx1.` remains readable. Its payload has version `1`, flags `0`, name and format,
then a per-deck set dictionary (count followed by string codes). Each set run
uses a zero-based index into that dictionary instead of a v2 set reference.
Everything after the set reference, including collector encoding and checksum,
is unchanged. New encodes use v2; a v1-only decoder cannot read v2 codes.

### Collector numbers and zones (both versions)

Canonical unsigned decimal collector numbers from 0 to 2^31−1 use a delta from
the previous numeric collector in that run, multiplied by two. The initial
previous value is zero. Tag `1` introduces a full literal collector-number string
(up to 64 UTF-8 bytes); a literal does not change the previous numeric value.
Other odd tags are invalid. This preserves `107★`, `M19-185`, `2a`, leading zeros,
and other nonnumeric identifiers without assuming a suffix grammar.

| Zone ID | Deck field                     |
| ------- | ------------------------------ |
| 0       | `cards`                        |
| 1       | `commanders`                   |
| 2       | `sideboard`                    |
| 3       | `companion` (at most one card) |
| 4       | `attractions`                  |
| 5       | `contraptions`                 |
| 6       | `schemes`                      |
| 7       | `planes`                       |

Formats are the current protocol's `DeckFormat` strings: `standard`, `pioneer`,
`modern`, `legacy`, `vintage`, `pauper`, `premodern`, `commander`,
`paupercommander`, `brawl`, `oathbreaker`, `draft`, `sealed`. A missing or unknown
format is rejected. A deck format is not a complete table/game configuration.

The checksum is CRC-16/CCITT-FALSE: polynomial 0x1021, initial value 0xffff,
no reflection, no final XOR. It covers the whole payload before the checksum.
Append it, base64url-encode without padding, and prepend `mbx2.`. The checksum
detects accidental corruption; it does not authenticate the sender.

The decoder bounds the complete binary payload at 12,000 bytes and the expanded
card count across all zones at 1,000. It rejects trailing bytes, invalid UTF-8,
nonminimal varints, duplicate zones or same-zone printings, invalid set
references, zero copy counts, unknown zones and invalid base64url. There is no
automatic shortening service. These limits do not guarantee that a link fits
Discord or another application's message limit.

Maybeboard, token-art selections, foil/language/cosmetics, editor annotations,
display order, account identity and collection metadata are omitted. Tokens are
derived during normal play. The code identifies printings and includes name and
format; it must not replace the existing deck fingerprint or serve as an
Oracle-level identity. Optional/required extensions need a separate agreement
and an explicit version change.

## Measured example

Elven Empire — Ironsmith Edition has 100 cards including its commander and
printings from 22 sets. The registry changes its code from **479 to 360 characters**
(355 to 266 binary bytes), a 24.8% character reduction without compression.
The name, format, exact printings, quantities, zones and checksum are retained.

```text
mbx2.AgAiRWx2ZW4gRW1waXJlIOKAlCBJcm9uc21pdGggRWRpdGlvbgljb21tYW5kZXICAAMBFVABrANlAbwCIAPwARYoLQHSAh0DsgMc0AegAQO4ARQKQgKiCywGBqIChAUsqgJiZl0PFAYEQgIEBAQIDAwEEBweMQbUAQ62Am5uDl4BnAMOAcQDDAG-BLIBAQEEMjE5cwEGAQdDMTUtMTEzAQdHUk4tMjQ4AQZLSEMtOTABB0tITS0xNzgBB0xHTi0xNDQBB01NQS0xNTSLAQIEHEAB9gJhAfgCAwqIDAQMEs4d9gEKCPRCigEpBJQEKhooIwGEBA0BCwHIBBABCwHQBAEBAQEDAfIpm4w
```

Forcing literal sets produces 488 characters for this same deck. Unlike v1's
per-deck dictionary, v2 literal codes repeat when a set appears in multiple runs.

Across all 68 preset definitions, with `historicBrawl` normalized to `brawl` as
in the app, total encoded length falls from 26,250 to 17,784 characters (32.3%).
Individual savings range from 50 to 319 characters. Every preset round-tripped
through v1, v2 and all-literal v2. The registry was seeded from these same presets,
so these figures describe this corpus, not independent evidence of typical
partner-deck savings.

Additional codec checks cover all eight zones, unknown literal sets, nonnumeric
and Unicode collector numbers, deterministic ordering, unknown numeric registry
IDs, mismatched versions, truncation and checksum corruption. These do not replace
browser/gameplay acceptance.

## Referral attribution

Use `utm_source=arcanemetrix`. ArcaneMetriX's domain also maps to that acquisition
category when the browser supplies a referrer. The existing analytics opt-out and
Global Privacy Control apply. Analytics receives the allowlisted category and
sanitized route, never the deck code, table UUID, password or raw query string.
The collector imports the same schema; deploy its update before the new client.

## Acceptance before release

- Agree the public wire format with partners. Measure a range of mixed-set decks.
- Open a copied link as a fresh guest, choose singleplayer, and confirm the deck.
- Open a link with a table UUID, join, and confirm deck selection through the relay.
- Verify an existing selection is not replaced until requested.
- Verify wrong passwords, closed/full tables, incompatible formats and Limited tables.
- Change links while loading and navigate away; stale results must not save or select decks.
- Refresh a shared link; it must resolve again without adding duplicate saved decks.
- Check all eight zones, literal collectors, malformed codes and unavailable printings.
- Verify mobile layout and analytics opt-out in the maintained browser environment.

Static checks do not establish gameplay or device acceptance.
