---
title: Privacy & data
description: What Manabrew stores, what it sends, and what it never collects.
---

The short version: **no ads, no third-party tracking, and accounts are
optional.** Games played on the public relay are recorded, offline use of an
exact Community publication is reported for aggregate rankings, and you can
explicitly save or publish decks. The app also sends limited usage events and
first-game funnel checkpoints unless you turn them off.

## What stays on your machine

Decks you keep local, your preferences, theme choice, and the marker that lets
you reconnect to an in-progress game live in local storage on your device.
The app does not upload local deck contents. When you start an offline game
with an exact published Community deck, it queues the publication reference, a
deck fingerprint, the format, and an opaque report ID locally, then sends them
for aggregate Top Deck rankings when the Hub is reachable. The server records
when it receives the report. It does not include a username or card list.
Clearing site/app data deletes local-only decks and queued play reports, so
export the decks you care about.

## What the relay sees

Multiplayer goes through a relay server (the public one, or
[your own](/hosting-relay/)). While you play, the relay handles your chosen
username, the room name, and the game messages it forwards between players. It
keeps the current game state in memory so disconnected players can rejoin.

The public relay also records games. For each game it stores when it started
and ended, the format, the usernames at the table, each seat's deck (deck
name, commander, and card list), the winner, and how the game ended. It also
keeps the stream of game messages, which lets us replay engine crashes and
desyncs. We use this to fix bugs, and to build the aggregate stats behind the
top-decks board. Game records are not tied to an account; the username at the
table is whatever you typed when joining. Like any server, the relay also
keeps operational logs and metrics; logs can contain usernames and connection
addresses.

When the app connects to the public relay, it also says roughly where the
visit came from: one word from a fixed list (`direct`, `landing`, `reddit`,
`discord`, `search`, `ai`, `youtube`, `social`, `github`, `other`). The app
works it out in your browser from the referring site and any `utm_source` in
the link. The referring address itself is never sent. The landing page passes
the same word on to the app when you click through. We use it to count which
communities send new players.

A self-hosted relay records none of this. Game recording is off unless the
operator turns it on.

A relay also gives a room directory to anyone who asks, without signing in. For
a Manabrew table that has no password, the directory shows the room name, the
format, the seat counts and whether the game has started. It never shows a
player's address.

The Forge desktop and mobile apps can list their own games in the same
directory. When a Forge host chooses to do that, the relay keeps the host's
player name, the address and port they entered, the format, the seat counts,
the Forge version and the description, and gives them to anyone who asks for
the list. It also keeps the address the listing was sent from, to limit how
many listings one address can hold. These listings stay in memory only and are
removed when the host stops hosting, or five minutes after the last update.
Manabrew does not show Forge games.

## Accounts

Accounts are optional. You never need one to play, build local decks, or join
multiplayer games. An account lets you save selected decks across devices,
keeps immutable version history when you save changes, owns your Community
publications, and stores your Community favorites.

You can sign in with GitHub, Discord, or an email code. We store your handle,
the provider you signed in with and its user id, and your email address when
the provider shares it or you signed in by email. There are no passwords.
Sign-in codes are delivered through
[Resend](https://resend.com/legal/privacy-policy), which processes your email
address for that purpose.

## Exporting and deleting your account

Settings → Account has both, and neither needs a support request.

**Export** downloads a JSON file with everything the account holds: your
profile, the sign-in methods linked to it, your active sessions, every account
deck with its full version history and card lists, your publications, and your
favorites. It does not include the individual play reports behind your
publications, because those records belong to the people who played the games;
you get the play and win totals instead.

**Delete** erases the account, its sign-in methods and sessions, its saved
decks, and the version snapshots behind them. Decks you published to Community
are the exception: the publication stays up, and the deck behind it is
reassigned to an anonymous owner, so it shows as "Deleted user" and no longer
points at you. Version snapshots that were never published are erased with the
rest, along with the IP address recorded when you published. Publications you
had already removed from Community go too, unless a Top Deck snapshot still
ranks them. Deletion is immediate and cannot be undone.

Relay game records are separate: they are not tied to an account, so deleting
your account does not remove them. Ask on Discord to have a username scrubbed
from them.

## Community

Publishing to Community is opt-in and needs an account so each public entry
stays yours. A publication points to one immutable version of an account deck;
the same deck or version can be published more than once. We publicly show the
publishing account's handle, publication title and summary, card list, tags,
cover card, and aggregate favorite count. Favorites store the relationship
between your account and an entry, but we do not publish who favorited it. You
can remove each public entry from any device you are signed in on. Removing a
deck from My Decks also hides its public entries, because a removed deck is
kept but excluded from every public listing. Deleting your account is the one
exception - see below.

Top Deck collections are dated ranking snapshots of public Community entries,
so they show the same publication and account-handle information as the entry
itself. Rankings combine human deck use on the managed public relay with the
limited offline reports described above. Reports are accepted only when the
fingerprint still matches the exact published version.

## What leaves your machine

The client talks to two third-party services:

- **[Scryfall](https://scryfall.com/)**: card data, fetched anonymously at
  runtime ([their privacy policy](https://scryfall.com/docs/privacy)). Card
  lookups and searches go from your device to `api.scryfall.com`. In the
  browser, card images and mana symbols go through our server, which forwards
  them to Scryfall. The desktop app fetches images and mana symbols directly
  from Scryfall. Requests sent directly from your device expose your IP address
  to Scryfall; proxied requests expose it to our server instead.
- **[Commander Spellbook](https://commanderspellbook.com/)**: when you use
  combo analysis in the deck editor, the card names in your deck are sent to
  their API to find combos.

While the app is open it also fetches `play.manabrew.app/status.json` once a
minute, to show outage and maintenance notices. That request carries no
account information, but like any web request it reaches our server with your
IP address.

## Frontend error diagnostics

Frontend error reporting is on by default in the managed web app and official
macOS, Windows, iOS, and Android builds. Generic self-hosted images and local
development builds keep it off unless their operator enables it.

The app sends failure reports to a self-hosted collector, not Grafana Cloud.
Reports retain bounded error and related cause text, filtered stack traces,
the app version and build, platform and engine categories, and a normalized
route. Code-like function names are retained after best-effort scrubbing.
App code locations are restricted to approved app assets and can be resolved
using private source maps. Other recognized locations use generic categories
such as console, eval, WebAssembly, or external code, without their URLs or
local paths. Browser-generated `VM` numbers and `<anonymous>` locations may
remain as code-location labels, not user identity.
Report metadata excludes account, user, device, game, and session IDs, SDK
session metadata, and persistent diagnostic identity. We do not use these
reports to link a failure to operational game records or count affected people
or sessions.

At the time of an error, reports may include the browser family and major
version, operating-system family, browser connectivity state and connection
category, page visibility, viewport-width bucket and orientation, page-age
bucket, cross-origin isolation and secure-context state, and whether a
service worker controls the page. We do not send the raw user-agent string,
exact display dimensions, hardware identifiers, or an absolute page-start
timestamp. Omitting identifiers does not guarantee that combinations of
diagnostic fields are anonymous.

The app and collector apply bounded, best-effort scrubbing to recognizable
email addresses, guest handles, credentials, labeled personal fields, URLs
and local paths, IP addresses, UUIDs, and long numeric or opaque tokens in
error text. Arbitrary personal names and sensitive free prose may evade
these patterns. Do not put personal data or secrets in errors; scrubbing
cannot guarantee removal of all sensitive information or anonymity.

The reporter rebuilds context from an allowlist rather than collecting account
details, cookies, chat or other messages, deck contents, card choices, decision
journals, request bodies, arbitrary app stores, or console/network recordings.
It does not record your screen. The collector necessarily receives your IP
address at transport to accept a request, but does not add it to diagnostic
events or retain collector access logs.

Reports are restricted to maintainers and expire after 30 days. Summary alerts
can reach the existing operations notification channel, without exception
text, game IDs, or session IDs. These reports cover frontend exceptions and
failures forwarded to the frontend, not native process crash dumps.

## Client usage

The managed app and official builds send a small set of usage events to our
self-hosted collector. They do not go to Grafana Cloud or an advertising
service. You can turn them off in Settings under **Usage Analytics**. If your
browser sends Global Privacy Control, the app sends none.

Events say which screens you open, whether a deck import worked, how long you
waited in a room, deck exports, and playtest starts. Durations use broad
buckets. Events also carry the app version, environment, and platform (web,
PWA, desktop, or mobile). Page addresses are reduced to the route, so
`/draft/abc123` is stored as `/draft/:id`. We strip query strings and
fragments, and we skip sign-in and developer pages. Each event also carries a
random visit token, made fresh on every page load and not kept on your device,
so that events from one visit can be grouped.

The app sends your relay username with each event so that events from one
player can be grouped. The collector does not store the username. It stores a
short keyed hash of it instead, the Activity ID. The same username gives a
different ID on staging and on production. Maintainers who know a username
can compute its ID, so this data is pseudonymous, not anonymous. To measure
whether new players come back, we match IDs to relay game counts in memory
and keep only the totals. Changing your name or signing in starts a new ID.

The first-game funnel counts primary clicks and taps on menus and setup
screens until your first real match against AI or other players. It does not
count keyboard input, scrolling, or clicks during a game, and it never sends
what you clicked, where, or any text. When you start a match it records how you
started it, as one of a fixed list (for example "starter deck", "Community
deck", or "joined a table"). It also records how you reached the app, as one
of a fixed list of sources taken from a `utm_source` tag or the site that
linked you (for example "Reddit", "search", or "direct"). After your first
match the app stores your username on this device and stops sending funnel
data.

Raw usage events are visible only to maintainers and expire after 30 days.
The funnel summary for an Activity ID (click total, three timestamps, and the
two sources above) is deleted 90 days after its last update. Contact us to
have it removed sooner. We keep daily totals per source with no IDs in them
indefinitely.

The collector sees your IP address to answer the request. It does not store
it in usage records and keeps no access logs.

## Who is responsible, and how to reach us

Manabrew is run by the maintainers of the
[witchesofthehill/manabrew](https://github.com/witchesofthehill/manabrew)
project, who are the data controller for everything described on this page.
There is no company behind it and no dedicated privacy mailbox: reach us by
opening an issue on that repository, or on
[Discord](https://discord.gg/NqrKpbhtcd). If a request would expose something
in public, say so and we will arrange somewhere private.

## Why we are allowed to process this

| What                                                                          | Why we may do it                                                          |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Running your account, syncing your decks, serving your publications           | Performing the service you asked us for                                   |
| Sending a sign-in code by email                                               | Performing the service you asked us for                                   |
| Recording relay games, keeping message captures, operational logs and metrics | Our legitimate interest in keeping the service working and debuggable     |
| Aggregate Top Deck rankings                                                   | Our legitimate interest in making the app useful                          |
| Offline play reports from published decks                                     | Our legitimate interest in ranking decks; the report carries no username  |
| Frontend diagnostics, client usage, and first-game funnels                    | Our legitimate interest in finding failures and understanding feature use |

You can object to anything resting on legitimate interests - see below. We do
not sell data or advertise.

## How long we keep things

Some of these are enforced by code today; the rest are honest descriptions of
current behaviour rather than promises we have automated.

| Data                                              | Kept for                                                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Account, decks, versions, publications, favorites | Until you delete the account                                                                                                              |
| Sign-in sessions                                  | 90 days, extended when you keep using the app                                                                                             |
| Email sign-in codes                               | 15 minutes, then unusable                                                                                                                 |
| OAuth handshake state                             | 10 minutes                                                                                                                                |
| Relay game records and analytics                  | No automatic expiry yet                                                                                                                   |
| Per-game message captures                         | A rolling 20 GB budget on the server; the oldest are dropped first, so how long a capture survives depends on how busy the relay has been |
| Server logs and metrics                           | No automatic expiry yet                                                                                                                   |
| Frontend error diagnostics                        | 30 days                                                                                                                                   |
| Raw client usage events                           | 30 days                                                                                                                                   |
| First-game summaries and pending visit counts     | 90 days after the last update; pending visit details are deleted when the first observed match starts                                     |
| Daily first-game totals (no IDs)                  | Indefinitely                                                                                                                              |

Where a row says "no automatic expiry yet", that is a gap we intend to close;
ask us and we will remove your records by hand in the meantime.

## Game captures

When a game runs on the public relay, the relay can store the stream of engine
messages for that game, compressed. That stream is the game itself: who was at
the table under their relay username, the decks and cards involved, and every
action taken. We keep it so we can replay engine crashes and desyncs against
the real sequence that caused them, which is the only reliable way to fix
rules bugs. It is not used for anything else, it is not published, and a
self-hosted relay stores nothing unless its operator turns capture on.

## Your rights

You can ask us to give you a copy of your data, correct it, delete it, limit
what we do with it, hand it to another service in a portable format, or stop
processing that rests on legitimate interests.

Two of these are self-serve and immediate, in **Settings → Account**: _Export
my data_ downloads everything the account holds as JSON, and _Delete account_
erases it. For anything else, contact us as above. We will answer within one
month.

Relay game records are the awkward case: they key on the relay username you
typed when joining, which is not connected to any account, so deleting your
account cannot reach them. Tell us the username and we will scrub it.

If you think we have handled your data badly, you can complain to your
national data protection authority - in the UK, the
[ICO](https://ico.org.uk/make-a-complaint/).

## Who else touches your data

| Who                                                                                             | What they get                                                                  | Where         |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------- |
| [Hetzner](https://www.hetzner.com/legal/privacy-policy/)                                        | Hosts our servers, so everything on this page sits on their machines           | Germany       |
| [Resend](https://resend.com/legal/privacy-policy)                                               | Your email address, to deliver a sign-in code                                  | United States |
| [GitHub](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement) | Sees that you signed in to Manabrew, if you use GitHub sign-in                 | United States |
| [Discord](https://discord.com/privacy)                                                          | Sees that you signed in to Manabrew, if you use Discord sign-in                | United States |
| [Scryfall](https://scryfall.com/docs/privacy)                                                   | Card lookups, searches and mana symbol requests from your device, with your IP | United States |
| [Commander Spellbook](https://commanderspellbook.com/)                                          | The card names in a deck, when you run combo analysis                          | United States |

The providers outside the EU/UK receive data under the standard contractual
clauses and equivalent safeguards in their own terms. GitHub and Discord are
involved only if you choose that sign-in method, and Scryfall and Commander
Spellbook receive card queries rather than anything about you as a person.

## Questions

This page describes what the code does as of when it was written, and we put
effort into keeping it up to date. If you have more doubts, or are curious
about the details, have a look at the code! It's
[all open](https://github.com/witchesofthehill/manabrew) under
AGPL-3.0-or-later, which also covers the code running the public relay and
Hub, and questions are welcome on [Discord](https://discord.gg/NqrKpbhtcd).
