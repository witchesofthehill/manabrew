# Deck play links: integration draft

This branch implements a web entry point for a deck supplied by another tool.
It is a draft for review with ArcaneMetriX, not a published shared MTG standard.
The encoding decisions in [RFC #124](https://github.com/witchesofthehill/manabrew/issues/124)
remain open. The prefix `mbx1.` keeps this experiment separate from both the
RFC's `2.` sketch and a future agreed `mtg` format. Neither of those prefixes
is accepted by this implementation.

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
separate from the encoding.

Every integer is an unsigned LEB128 varint, with a maximum of five bytes and a
maximum value of 2^32−1. Strings are a byte-length varint followed by UTF-8 bytes.
Text length limits count bytes, not characters. No compression is applied.

The payload order is:

1. Version `1`, then flags `0`. Unknown versions or nonzero flags are rejected.
2. Deck name (up to 256 bytes), then format (up to 32 bytes).
3. Set dictionary count and its strings. Set codes are lowercase ASCII letters
   and digits, 2–12 characters long, sorted lexically by the encoder.
4. Nonempty zone count. Each zone contains its ID and copy-count group count.
5. Each group contains its copy count and set-run count. Groups sort by copy count.
6. Each run contains its dictionary index, printing count, and collector numbers.
   Runs sort by dictionary index. Numeric collector numbers sort numerically
   before literal collectors; literal collectors sort by UTF-16 code units.
7. Two checksum bytes, most significant byte first.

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
Append it, base64url-encode without padding, and prepend `mbx1.`. The checksum
detects accidental corruption; it does not authenticate the sender.

The decoder bounds the complete binary payload at 12,000 bytes and the expanded
card count across all zones at 1,000. It rejects trailing bytes, invalid UTF-8,
nonminimal varints, duplicate zones or same-zone printings, invalid dictionary
references, zero copy counts, unknown zones and invalid base64url. There is no
automatic shortening service. These limits do not guarantee that a link fits
Discord or another application's message limit.

Maybeboard, token-art selections, foil/language/cosmetics, editor annotations,
display order, account identity and collection metadata are omitted. Tokens are
derived during normal play. The code identifies printings and includes name and
format; it must not replace the existing deck fingerprint or serve as an
Oracle-level identity. Optional/required extensions need a separate agreement
and an explicit version change.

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
