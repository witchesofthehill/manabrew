---
title: FAQ & troubleshooting
description: Common questions and what to do when something breaks.
---

## The page loads but games won't start (web)

The web engine needs `SharedArrayBuffer`, which requires cross-origin
isolation. The app shows a toast and a console error when the host is
misconfigured. On [manabrew.app](https://play.manabrew.app) this should never
happen - report it on [Discord](https://discord.gg/NqrKpbhtcd). If you're
hosting the client yourself, see
[hosting the web client](/self-hosting/#hosting-the-web-client).

## Card images don't load

Images aren't shipped with the client - they come from
[Scryfall](https://scryfall.com) at runtime. If images are missing, check
your connection or whether Scryfall is reachable from your network. Game
rules keep working without images.

## A card did the wrong thing

If you encounter a bug or you believe the engine didn't behave as it should have,
please take some time to tell us about it.
These reports are the project's lifeblood. Post on [Discord](https://discord.gg/NqrKpbhtcd) or open a
[GitHub issue](https://github.com/witchesofthehill/manabrew/issues) with:

- where the game ran (browser, desktop, or a hosted room)
- the platform you were playing on (web, macos, windows..)
- the card name(s) involved,
- what happened vs. what should have happened,
- your deck list (export it from the editor),
- roughly when in the game it occurred.

## Why is a card marked "unsupported"?

Forge does not have a script for that card, or the name in your list does not
match a card. The deck still saves, but the card will not work in a game. See
[Formats & limitations](/formats/).

## Can I play offline?

On desktop, Forge runs locally but card images still need internet. The
web client is not offline-capable. See the
[web vs desktop comparison](/formats/#web-vs-desktop).

## I closed my tab mid-game - is the game lost?

Reopen the app within the room's reconnection window (30–90 seconds, set by
the host) and you'll be put back in your seat. If the host disconnects, the
game ends and the room returns to the lobby. See
[multiplayer](/playing/#multiplayer).

## Where are my decks stored?

Locally, in your browser's (or the desktop app's) storage. Nothing is
uploaded. That also means clearing site data deletes them - export decks you
care about.

## Is Manabrew deprecated?

No. The client, the relay, and the Forge builds are in active development. Only
our Rust port of the Forge engine is deprecated. Games run on Forge itself.

## Is this free? Is it official?

Free and open source, AGPL-3.0-or-later. It is unofficial fan software - not
affiliated with, endorsed by, or sponsored by Wizards of the Coast LLC or the
Forge project.
