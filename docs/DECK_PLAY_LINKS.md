<!-- SPDX-License-Identifier: CC-BY-4.0 -->

# Deck play links: integration draft

This branch implements a web entry point for a deck supplied by another tool.
It is a draft for review with ArcaneMetriX, not a published shared MTG standard.
The encoding decisions in [RFC #124](https://github.com/witchesofthehill/manabrew/issues/124)
remain open. New links use `mbx4.` with a shared set registry and an extensible zone bitmap.
The decoder also accepts `mbx1.`, `mbx2.` and `mbx3.`. These experimental formats remain separate
from the RFC's `2.` sketch and a future agreed `mtg` format; neither of those
prefixes is accepted.

## License and reuse

This specification and its examples are licensed under
[CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/); attribution: Manabrew contributors.
The standalone codec, set registry and [conformance vectors](./deck-code-vectors.json)
are licensed under [MIT](../LICENSE-DECK-CODE-MIT). Copy the three TypeScript files
`deckCode.ts`, `deckCodeBinary.ts`, `deckCodeSetRegistry.ts`, and `deckCodeSets.json`
from `src/lib/`, together with the MIT notice. Their imports are relative and they
have no dependency on Manabrew's app or generated protocol types. They use standard
JavaScript UTF-8 and base64 APIs; no compression library is required.

The full file-level scope is in [LICENSE.md](../LICENSE.md). Manabrew's adapter,
UI and gameplay integration retain the project's AGPL license.

## Web contract

```text
https://play.manabrew.app/play/shared?d=<code>&utm_source=arcanemetrix
https://play.manabrew.app/play/shared?d=<code>&room=<room-uuid>&utm_source=arcanemetrix
https://play.manabrew.app/play/shared?room=<room-uuid>&utm_source=arcanemetrix
```

A link needs `d`, `room`, or both. `room` identifies a table on the user's configured
relay. Without `d`, the link opens the lobby and the recipient picks a deck after joining.
The table room's **Copy invite link** makes this form with `utm_source=invite`.
Public partner links target the normal managed relay; this does not encode relay
credentials or switch servers. Root `/?d=...` and `/play?d=...` also open
the review flow. Use `URLSearchParams` to construct links.

The client resolves every printing before offering play. A missing printing,
bad checksum, unsupported version, or malformed payload blocks the import.
There is no partial deck and no substitute printing. The standalone codec can
preserve formats and zones the app does not support. The app checks support before
card lookup: unsupported formats or future zones produce an explicit import error,
not a conversion to Casual or a partial import. Maybeboard and token printing
references are imported and shown separately from the playable cards. Token
references are metadata, not instructions to spawn tokens when a game starts.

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
Both use a standalone data shape, independent of Manabrew's `Deck`:

```ts
const code = encodeDeckCode({
  name: "My deck",
  format: "casual",
  entries: [
    { zone: "cards", setCode: "mh2", collectorNumber: "1", count: 4 },
    { zone: "maybeboard", setCode: "mh2", collectorNumber: "2", count: 1 },
  ],
});
```

Known formats and zones use the strings in the tables below. Unknown format IDs
and zone IDs use numbers; decoding and re-encoding preserves these values and
all their entries. A numeric ID that is known to the codec decodes to its string.
Numeric IDs are references to the shared registry, not private IDs for partners
to allocate independently. Additions need a shared assignment.

`deckCodeBinary.ts` contains the integer, UTF-8, checksum and base64url operations.
`deckCodeAdapter.ts` converts Manabrew decks through `deckToDeckCode(deck)` and
checks app capabilities through `deckCodeToManabrew(decoded, version)`.
`deckShareLink(deck, roomId?)` builds the link. App routing and card lookup are
separate from the encoding. `encodeDeckCode(deck, { literalSets: true })` writes
a self-contained v4 code without numeric set references, including inside collector
numbers, for recipients with an older set registry. This preserves printings but
usually makes a larger code. The recipient still needs a v4 decoder.

Integers are unsigned LEB128 varints, with a maximum of five bytes and a maximum
value of 2^32−1, including the zone bitmap. Strings are a byte-length varint
followed by UTF-8 bytes unless specified below. The final checksum is two raw bytes.
Text length limits count bytes, not characters. No compression is applied.

The v4 payload order is:

1. Version `4`, then flags `0`. The outer prefix and inner version must agree.
   Unknown versions or nonzero flags are rejected.
2. Deck name (up to 256 bytes), then format ID (see the table below).
3. A varint zone bitmap. Bit `i` means zone ID `i` is present (IDs 0–31). Present
   zones follow in ascending ID order, without separate zone IDs or a zone count.
4. Each zone starts with its copy-count group count. Groups sort by copy count.
5. Each group starts with `2 * setRunCount + hasExplicitCount`. A low bit of zero
   means one copy of each printing. A low bit of one is followed by the copy count.
6. Each run contains its set reference, printing count, and collector numbers.
   A positive set reference is a shared registry ID. Zero is followed by a literal
   set-code string. Runs sort lexically by the resolved set code, regardless of
   registry ID. Numeric collectors sort numerically before literal collectors;
   literal collectors sort by UTF-16 code units.
7. Two checksum bytes, most significant byte first.

There is no per-deck set dictionary in v4. Both registered and literal set codes
are lowercase ASCII letters and digits, 2–12 characters long.

### Collector numbers in v3/v4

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
  This needs no registry update and uses the same set-reference syntax in v2, v3 and v4.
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
  registry IDs/literal set references as in v4.
- A zone count, then each zone's ID and copy-count group count. Each group stores
  its explicit copy count and set-run count, then its runs.
- Each run has its set reference, printing count and collector numbers. Numeric
  collector deltas are multiplied by two. Tag `1` introduces a full length-prefixed
  collector string (up to 64 UTF-8 bytes). Other odd tags are invalid. Literals do
  not change the previous numeric value.
- The same checksum and base64url envelope, with the matching version prefix.

`mbx3.` also remains readable. It uses v4's packed groups and collector encoding,
but its zone bitmap is exactly one raw byte and its format IDs are limited to 0–12.
It cannot represent maybeboard or tokens. V4 is explicit because interpreting an
old v3 bitmap containing planes as a varint would consume the following byte.

New encodes use v4. A decoder supporting only v1/v2/v3 cannot read v4 codes.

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
| 8       | `maybeboard`                   |
| 9       | `tokens`                       |

Zone IDs are append-only. A bitmap containing only IDs 0–6 still takes one byte.
Planes (ID 7), maybeboard (8), and tokens (9) require a second byte; IDs 10–13 fit
in that same byte. No existing zone moves to another ID. The 32-bit bound leaves
IDs 10–31 for future definitions. An unknown zone has the same group/run structure
and must be retained, not skipped. Nonempty zones, groups and runs are required.
Consumers that cannot preserve a zone must reject the import explicitly.

Maybeboard means candidate cards outside the playable deck. Tokens means optional
printed token references, not generated token scripts or battlefield state. Both
use the same printing/count representation and count toward the 1,000-copy limit.

Format IDs are fixed, zero-based indices. Append new formats only; never reorder,
remove or reuse existing IDs. V4 preserves unknown IDs as numbers. Older versions
only accept the original 13 formats. A format ID is a label, not a declaration of
legality or a complete table/game configuration. Casual is an explicit unspecified
format, never the default for an unrecognized one.

| Format ID | Format string        |
| --------- | -------------------- |
| 0         | `standard`           |
| 1         | `pioneer`            |
| 2         | `modern`             |
| 3         | `legacy`             |
| 4         | `vintage`            |
| 5         | `pauper`             |
| 6         | `premodern`          |
| 7         | `commander`          |
| 8         | `paupercommander`    |
| 9         | `brawl`              |
| 10        | `oathbreaker`        |
| 11        | `draft`              |
| 12        | `sealed`             |
| 13        | `casual`             |
| 14        | `standardbrawl`      |
| 15        | `predh`              |
| 16        | `tinyleaders`        |
| 17        | `historic`           |
| 18        | `timeless`           |
| 19        | `alchemy`            |
| 20        | `explorer`           |
| 21        | `canadianhighlander` |
| 22        | `pennydreadful`      |
| 23        | `oldschool`          |
| 24        | `limited`            |
| 25        | `centurion`          |

The registry covers all [25 ArcaneMetriX formats](https://github.com/witchesofthehill/manabrew/pull/1321#issuecomment-7420602350).
ID 9 (`brawl`) means Historic Brawl; ID 14 (`standardbrawl`) means the separate
60-card Standard Brawl format. ID 24 (`limited`) is the generic Limited label,
distinct from Draft and Sealed. ID 25 (`centurion`) is Manabrew's Centurion
Commander format. Existing IDs and the v4 wire layout stay unchanged.

Manabrew's internal `brawl` format uses 60-card Standard Brawl rules. The app
adapter exports it as `standardbrawl` and maps that label back on import. V4
Historic Brawl, generic Limited and other unsupported formats produce an explicit
error; they are not converted into another format. Legacy v1–v3 Brawl links retain
their original Manabrew interpretation. The codec itself preserves every listed
format regardless of the app's gameplay capabilities.

The checksum is CRC-16/CCITT-FALSE: polynomial 0x1021, initial value 0xffff,
no reflection, no final XOR. It covers the whole payload before the checksum.
Append it, base64url-encode without padding, and prepend `mbx4.`. The checksum
detects accidental corruption; it does not authenticate the sender.

The decoder bounds the complete binary payload at 12,000 bytes and the expanded
card count across all zones at 1,000. It rejects trailing bytes, invalid UTF-8,
nonminimal varints, duplicate zones or same-zone printings, invalid set
references, zero copy counts, out-of-range zone masks and invalid base64url. There is no
automatic shortening service. These limits do not guarantee that a link fits
Discord or another application's message limit.

Foil/language/cosmetics, generated token scripts, editor annotations, display order,
account identity and collection metadata are omitted. Token creation still follows
normal gameplay; a token printing reference only identifies a printed card. The code identifies printings and includes name and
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
| V3, compact fields          |          233 |             316 |
| V4, extensible bitmap       |          233 |         **316** |
| V4, forced literal sets     |          344 |             464 |

V4 keeps the v3 size for this deck: **44 characters (12.2%)** below v2, or
**163 characters (34.0%)** below v1, without compression. Literal-set links repeat
codes across runs, so that compatibility option can be larger than v1 on other decks.

```text
mbx4.BAAiRWx2ZW4gRW1waXJlIOKAlCBJcm9uc21pdGggRWRpdGlvbgcDAypQAdcBZQGfASADeQwVLQGqAR0D2gEP6QOgAQNdCwZCAtIFFwYGkgHDAheWATI0XQ8LBAMiAgMDAwUHBwMJDxAxBmsInAE4OAheAc8BDgHjAQwBoAKyAQEABjIxOXMBBgAJQzE1LTExMwAAFfgBAABdWgAAMbIBAAlMR04tMTQ0AACtAZoBiwECAw9AAbwBYQG9AQMKhQYDBwroDnwGBbshRikEiwIWDhUjAYMCAw0LAaUCAxALAakCAQIDAfoUpXI
```

Across all 68 preset definitions, with `historicBrawl` normalized to `brawl` and
commanders/signature spells separated as in the app, total encoded lengths are
26,254 (v1), 17,788 (v2), and **15,555 (both v3 and v4)** characters. V4 saves
12.6% over v2. Every preset round-tripped through v1, v2, v3, v4 and all-literal v4.
These codec-only measurements retain the presets’ original `brawl` label; app
export maps its internal Standard Brawl label to `standardbrawl`, at the same size.
The registry was seeded from these same presets, so these figures describe
this corpus, not independent evidence of typical partner-deck savings.

Additional codec checks cover all 32 zone positions and all defined format IDs,
unknown format/zone preservation, explicit app rejection of unsupported data, unknown literal
sets, nonnumeric/Unicode collector numbers, leading zeros, deterministic ordering,
maximum counts and string lengths, unknown numeric registry IDs, invalid literal
tags and reconstructed collectors, malformed UTF-8, numeric overflow, duplicate
printings, mismatched versions, truncation and checksum corruption. All-literal
codes are checked for numeric set references in both runs and collector strings.
These checks do not replace browser/gameplay acceptance.

## Conformance vectors

[`deck-code-vectors.json`](./deck-code-vectors.json) contains MIT-licensed valid
and invalid examples. Each valid vector provides decoded data and an exact code.
V4 vectors must decode to that data and re-encode identically using their supplied
options (or defaults). Legacy vectors only require decoding; new output uses v4.
Invalid vectors must be rejected; error-message wording is not part of the standard.

The vectors cover Limited, both Brawl labels, the varint boundary at planes, maybeboard/tokens, Casual,
structured/literal collectors, future format IDs, zone 31, and the old raw-byte
v3 bitmap. They also cover invalid checksums, truncation, nonminimal/overflowing
bitmaps, empty structures, malformed UTF-8 and duplicate printings.

The reference codec passes all 13 valid and 17 invalid vectors. These vectors
can run independently of the app using the standalone codec files.

## Referral attribution

Use `utm_source=arcanemetrix`. ArcaneMetriX's domain also maps to that acquisition
category when the browser supplies a referrer. The existing analytics opt-out and
Global Privacy Control apply. Analytics receives the allowlisted category and
sanitized route, never the deck code, table UUID, password or raw query string.
The collector imports the same schema; deploy its update before the new client.

## Acceptance before release

- Agree the public wire format with partners. Measure mixed-set decks.
- Open a copied link as a fresh guest, choose singleplayer, and confirm the deck.
- Open a link with a table UUID, join, and confirm deck selection through the relay.
- Verify an existing selection is not replaced until requested.
- Verify wrong passwords, closed/full tables, incompatible formats and Limited tables.
- Change links while loading and navigate away; stale results must not save or select decks.
- Refresh a shared link; it must resolve again without adding duplicate saved decks.
- Check all ten named zones, future IDs, literal collectors, malformed codes and unavailable printings.
- Verify mobile layout and analytics opt-out in the maintained browser environment.

Static checks do not establish gameplay or device acceptance.
