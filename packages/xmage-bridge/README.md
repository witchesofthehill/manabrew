# XMage bridge

Lists the open tables of an [XMage](https://github.com/magefree/mage) server in the Manabrew lobby, so a Manabrew
player can sit down and play the person waiting there. The Manabrew client talks only to the relay.

```
Manabrew client <-> relay <-> this bridge <-> Mage.Proxy <-> XMage server
```

- The bridge only opens outbound connections: one to `Mage.Proxy` to watch the lobby, one to the relay for each
  listed table, and one to `Mage.Proxy` for each player in a game.
- `Mage.Proxy` is part of [xmage-nexus](https://github.com/Adamychen/xmage-nexus) and must run next to the bridge. It
  speaks XMage's protocol, which needs a build of the same release as the server.
- The relay must support the `external_seats` feature.

## Running it

Node 24 or later runs the TypeScript directly. The protocol types come from `src/protocol`, so run `yarn gen:types` in
the repository root once and after each protocol change.

```sh
RELAY_URL=ws://127.0.0.1:9443 RELAY_PASSWORD=forge npm start
```

| Variable         | Default               | Meaning                                        |
| ---------------- | --------------------- | ---------------------------------------------- |
| `RELAY_URL`      | required              | Manabrew relay                                 |
| `RELAY_PASSWORD` | empty                 | Relay password                                 |
| `PROXY_URL`      | `ws://127.0.0.1:8787` | `Mage.Proxy`                                   |
| `XMAGE_HOST`     | `beta.xmage.today`    | XMage server, also shown as the table's origin |
| `XMAGE_PORT`     | `17171`               | XMage server port                              |
| `MAX_ROOMS`      | `20`                  | Tables listed at once, 20 at most              |
| `MAX_PLAYERS`    | `100`                 | Manabrew players seated in XMage at once       |

## What a player sees

1. The table appears with everyone who sits at it in XMage, and follows them as they come and go.
2. The player sits, picks a deck and presses Start game. The relay then hands over the deck and the bridge takes the
   seat in XMage under an anonymous name such as `Ana_mb`.
3. The game begins when the owner starts it in XMage. If that takes more than five minutes (twenty for a pod), the table
   closes or XMage refuses the deck, the player is told why.

Several Manabrew players can sit at the same pod. Each takes their own XMage seat. Once a player has pressed Start game,
the table is listed again while it has free seats, so a friend can still join. They play the same XMage game from two
Manabrew rooms: they see each other under their XMage names and do not share a chat.

Each seated player needs a `Mage.Proxy` session, and the bridge needs one more to watch the lobby. Keep `MAX_PLAYERS`
below the session limit of the proxy, with room for its other users. When all seats are taken, the bridge lists no new
tables and tells a player who presses Start game to try again later.

Cards XMage shows to the player appear in the opponent's hand, on top of the library or in a reveal window. Convoke,
improvise and delve are paid by clicking the creature, artifact or graveyard card. Any other special action or payment
is behind the "Special action" card in the command zone, which lists what XMage offers.

## Limits

- XMage accepts no more mana from lands once convoke, improvise or delve has been used for a spell. The payment prompt
  says so, and Auto taps mana sources first.
- Tables without a password: two-player Standard, Pioneer, Modern, Legacy, Vintage, Pauper and Premodern, and Commander,
  Duel Commander, Freeform Commander and Brawl for two to eight players. A Freeform table has "Freeform:" in its name,
  because its decks need not be legal in Commander.
- XMage does not say when a pod only allows attacks to the left or right. The first attack it would redirect is taken
  back, and the player is asked again with only the opponent it allows. The bridge remembers that side for the game.
- XMage lacks some printings, mostly promos. Such a card is played with another printing. If XMage does not have the card
  at all, the player is told its name and does not sit down.
- In a best-of-three match the same deck is used in every game: there is no sideboarding.
- Rollback requests from the opponent are declined.
- No drafts, tournaments, spectators or registered XMage accounts.
- A game survives a lost connection to the relay for about a minute, and to `Mage.Proxy` for about two. Restarting the
  bridge, the relay or `Mage.Proxy` ends the games in progress.

## Tests

```sh
npm test
npm run typecheck
```
