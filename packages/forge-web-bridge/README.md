# Forge Web bridge

Lists the open table of a [Forge Web](https://github.com/Card-Forge/forge/tree/master/forge-gui-web) server in the Manabrew lobby, so a Manabrew player can sit down and play the person hosting it. The Manabrew client talks only to the relay.

```
Manabrew client <-> relay <-> this bridge <-> Forge Web server (/ws, browser protocol)
```

- The bridge opens one browser session on the Forge Web server to watch for a table, and one more for each Manabrew player in a game. It uploads the player's deck as a device deck and takes the seat.
- The room is listed with engine kind `ForgeWeb`, so the relay must support it and the `external_seats` feature. The player presses Start. The relay client and its message types come from `packages/xmage-bridge/src/relay/`.
- Forge Web must be a build from 2 January 2027 or later. The bridge logs the protocol id the server sends and was last tested with `v1-58bb47bd7563202d`.

## Running it

Node 24 or later runs the TypeScript directly.

```sh
RELAY_URL=ws://127.0.0.1:9443 RELAY_PASSWORD=forge FORGE_WEB_LINK='http://host:36743/?token=...' npm start
```

`FORGE_WEB_LINK` is the invite link the Forge Web console shows. A headless server runs with `-Djava.awt.headless=true -Dforge.web.noConsole=true -Dforge.web.noBrowser=true -Dforge.web.keepOpen=true`.

## Limits

- One table per Forge Web server, two players, one game. The table is listed as Vintage, because the bridge cannot see the table's format without taking a seat.
- Prompt kinds the browser protocol does not name (attack, block, card selection) are recognised from the board, the buttons and the prompt text. Possible attackers and blockers are worked out from the board, so an illegal choice is refused by Forge, not by the client.
- Damage division, text answers and sideboarding are answered with Forge's default and reported in chat.
- Restarting the bridge, or losing its connection to the relay or to Forge Web, ends the game in progress.
