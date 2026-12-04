# Deck play links: integration draft

This branch implements a web entry point for a deck supplied by another tool.
It is a draft for review with ArcaneMetriX, not a published shared MTG standard.
The encoding decisions in [RFC #124](https://github.com/witchesofthehill/manabrew/issues/124)
remain open. New links use `mbx3.` with a shared set registry and compact fields.
The decoder also accepts the earlier `mbx1.` and `mbx2.` codes. These experimental formats remain separate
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
a self-contained v3 code without numeric set references, including inside collector
numbers, for recipients with an older registry. This preserves printings but usually
makes a larger code. The recipient still needs a decoder that supports v3.

Integers are unsigned LEB128 varints, with a maximum of five bytes and a maximum
value of 2^32−1, except the zone bitmap, which is exactly one raw byte. Strings
are a byte-length varint followed by UTF-8 bytes unless specified below.
Text length limits count bytes, not characters. No compression is applied.

The v3 payload order is:

1. Version `3`, then flags `0`. The outer prefix and inner version must agree.
   Unknown versions or nonzero flags are rejected.
2. Deck name (up to 256 bytes), then format ID (see the table below).
3. One zone bitmap byte. Bit `i` means zone ID `i` is present. Present zones follow
   in ascending ID order, without separate zone IDs or a zone count.
4. Each zone starts with its copy-count group count. Groups sort by copy count.
5. Each group starts with `2 * setRunCount + hasExplicitCount`. A low bit of zero
   means one copy of each printing. A low bit of one is followed by the copy count.
6. Each run contains its set reference, printing count, and collector numbers.
   A positive set reference is a shared registry ID. Zero is followed by a literal
   set-code string. Runs sort lexically by the resolved set code, regardless of
   registry ID. Numeric collectors sort numerically before literal collectors;
   literal collectors sort by UTF-16 code units.
7. Two checksum bytes, most significant byte first.

There is no per-deck set dictionary in v3. Both registered and literal set codes
are lowercase ASCII letters and digits, 2–12 characters long.

### Collector numbers in v3

Canonical unsigned decimal collector numbers from 0 to 2^31−1 use the delta from
the previous numeric collector in that run, **plus one**. The initial previous
value is zero. This uses all positive varint values for numbers and reserves zero
for a literal. For example, numeric collectors `0`, `63`, `64` encode as `1`, `64`, `2`.

After a zero, read a literal tag:

- `0`: read a set reference, then an unsigned number from 0 to 2^31−1. Reconstruct
  `UPPERCASE_SET-NUMBER`, without leading zeros. The set reference uses the same
  registry/literal syntax as a run reference.
- `1`: read an unsigned number from 0 to 2^31−1, then a suffix string. The suffix
  must be nonempty and start with a character outside `0`–`9`. Concatenate the decimal number
  without leading zeros and the suffix.
- `2` through `66`: read exactly `tag - 2` UTF-8 bytes as the full collector number.
  There is no additional string-length field.

A literal never changes the previous numeric value. The reconstructed collector
must be nonempty, contain no control characters, and fit in 64 UTF-8 bytes.

The encoder considers tag 0 for uppercase set-prefixed numbers when the prefix is
registered and `literalSets` is false; otherwise it considers tag 1 for a canonical
numeric prefix followed by a suffix. It uses that representation only when shorter
than the full literal, and uses the full literal on ties. Identifiers that do not
fit these rules use the full-literal fallback, preserving mixed case, leading zeros
and Unicode exactly. Forcing literal sets disables numeric references inside
collectors too; it does not change their meaning.

For example, printing `plst` with collector number `KHM-178` remains **that PLST
printing**. The nested `khm` reference only compresses the collector string; it does
not change the printing's set to KHM.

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
  This needs no registry update and works in every v2 or v3 decoder.
- A decoder must reject an unknown positive ID and ask for an updated registry
  or a literal-set link. It must not guess, skip cards, or substitute printings.
- Pin the artifact to a reviewed commit when integrating. No runtime registry
  fetch is required. A partner can force all-literal sets when registry versions
  are uncertain.

### Earlier experimental codes

`mbx1.` and `mbx2.` remain readable with their original layouts:

- Version `1` or `2`, flags `0`, name and a format **string** (up to 32 bytes).
- V1 then has a per-deck set dictionary: count followed by string codes. Each set
  run uses a zero-based index into that dictionary. V2 has no dictionary and uses
  registry IDs/literal set references as in v3.
- A zone count, then each zone's ID and copy-count group count. Each group stores
  its explicit copy count and set-run count, then its runs.
- Each run has its set reference, printing count and collector numbers. Numeric
  collector deltas are multiplied by two. Tag `1` introduces a full length-prefixed
  collector string (up to 64 UTF-8 bytes). Other odd tags are invalid. Literals do
  not change the previous numeric value.
- The same checksum and base64url envelope, with the matching version prefix.

New encodes use v3. A decoder supporting only v1/v2 cannot read v3 codes.

### Zones and formats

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

V3 format IDs are fixed, zero-based indices. Append new formats only; never reorder,
remove or reuse existing IDs. Unknown IDs are rejected. V1/v2 use the corresponding
strings. A missing or unknown format is rejected. A deck format is not a complete
table/game configuration.

| Format ID | Format string     |
| --------- | ----------------- |
| 0         | `standard`        |
| 1         | `pioneer`         |
| 2         | `modern`          |
| 3         | `legacy`          |
| 4         | `vintage`         |
| 5         | `pauper`          |
| 6         | `premodern`       |
| 7         | `commander`       |
| 8         | `paupercommander` |
| 9         | `brawl`           |
| 10        | `oathbreaker`     |
| 11        | `draft`           |
| 12        | `sealed`          |

The checksum is CRC-16/CCITT-FALSE: polynomial 0x1021, initial value 0xffff,
no reflection, no final XOR. It covers the whole payload before the checksum.
Append it, base64url-encode without padding, and prepend `mbx3.`. The checksum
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
printings from 22 sets. Its name, format, exact printings, quantities, zones and
two-byte checksum are retained.

| Encoding                    | Binary bytes | Code characters |
| --------------------------- | -----------: | --------------: |
| V1, per-deck set dictionary |          355 |             479 |
| V2, shared set IDs          |          266 |             360 |
| V3, compact fields          |          233 |         **316** |
| V3, forced literal sets     |          344 |             464 |

V3 saves another **44 characters (12.2%)** over v2, or **163 characters (34.0%)**
over v1, without compression. Literal-set links repeat codes across runs, so that
compatibility option can be larger than v1 on other decks.

```text
mbx3.AwAiRWx2ZW4gRW1waXJlIOKAlCBJcm9uc21pdGggRWRpdGlvbgcDAypQAdcBZQGfASADeQwVLQGqAR0D2gEP6QOgAQNdCwZCAtIFFwYGkgHDAheWATI0XQ8LBAMiAgMDAwUHBwMJDxAxBmsInAE4OAheAc8BDgHjAQwBoAKyAQEABjIxOXMBBgAJQzE1LTExMwAAFfgBAABdWgAAMbIBAAlMR04tMTQ0AACtAZoBiwECAw9AAbwBYQG9AQMKhQYDBwroDnwGBbshRikEiwIWDhUjAYMCAw0LAaUCAxALAakCAQIDAfoUIaQ
```

Across all 68 preset definitions, with `historicBrawl` normalized to `brawl` and
commanders/signature spells separated as in the app, total encoded lengths are
26,254 (v1), 17,788 (v2), and **15,555 (v3)** characters. V3 saves 12.6% over v2.
Every preset round-tripped through v1, v2, v3 and all-literal v3.
The registry was seeded from these same presets, so these figures describe
this corpus, not independent evidence of typical partner-deck savings.

Additional codec checks cover all eight zones and all format IDs, unknown literal
sets, nonnumeric/Unicode collector numbers, leading zeros, deterministic ordering,
maximum counts and string lengths, unknown numeric registry IDs, invalid literal
tags and reconstructed collectors, malformed UTF-8, numeric overflow, duplicate
printings, mismatched versions, truncation and checksum corruption. All-literal
codes are checked for numeric set references in both runs and collector strings.
These checks do not replace browser/gameplay acceptance.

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
