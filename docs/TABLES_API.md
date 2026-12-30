# Tables API

Create a Manabrew table over HTTP and share its link. The caller needs no engine and no
WebSocket connection. The first person who opens the link on a device that can run the
engine becomes the host. Everyone else joins them.

The base URL is `https://relay.manabrew.app`. On a self-hosted relay it is the health port.

## Create

```sh
curl -X POST https://relay.manabrew.app/api/v1/tables \
  -H 'Content-Type: application/json' \
  -d '{"name":"Friday Commander","format":"Commander","seats":4}'
```

```json
{
  "id": "<uuid>",
  "token": "<secret>",
  "invitePath": "/play/shared?room=<uuid>",
  "expiresInS": 3600
}
```

- `name`: 1 to 120 characters.
- `format`: `Standard`, `Pioneer`, `Modern`, `Legacy`, `Vintage`, `Pauper`, `Premodern`,
  `Commander`, `DuelCommander`, `PauperCommander`, `Centurion`, `Brawl` or `Oathbreaker`.
- `seats`: 2 to 4.
- `password`: optional. It is not in the link, so send it to the players yourself.

The link is `https://play.manabrew.app` plus `invitePath`. Add `d=<code>` to include a deck
and `utm_source` for attribution, as in [Deck play links](./DECK_PLAY_LINKS.md).

Keep `token` secret. It is shown once and it controls the table.

## Read

`GET /api/v1/tables?id=<uuid>` needs no token.

```json
{
  "id": "<uuid>",
  "name": "Friday Commander",
  "format": "Commander",
  "seats": 4,
  "players": 1,
  "passwordProtected": false,
  "status": "open"
}
```

| `status`  | Meaning                                      |
| --------- | -------------------------------------------- |
| `waiting` | Nobody hosts it yet                          |
| `open`    | Hosted, with a free seat                     |
| `full`    | Hosted, every seat taken                     |
| `started` | The game has started                         |
| `closed`  | The game started and the table has shut down |

## Change and close

Both need `Authorization: Bearer <token>` and work until the game starts.

- `PATCH /api/v1/tables?id=<uuid>` with any of `name`, `format` and `seats`. It returns the
  table. `seats` never drops below the players already seated. A new format makes seated
  players ready up again.
- `DELETE /api/v1/tables?id=<uuid>` closes the table and returns `204`. Seated players are
  told and go back to the lobby.

## Limits

- A table nobody hosts expires after an hour. Each `PATCH` restarts the hour.
- One address can hold 20 tables, and the relay 500. Past either, `POST` returns `429`.
- Tables are held in memory. A relay restart drops the ones nobody hosts.
- The game runs on the host's device, so it ends if the host leaves.
- iPhones and iPads cannot host. A player there waits until someone else has opened the link.

| Code  | Meaning                                          |
| ----- | ------------------------------------------------ |
| `400` | A field is out of range                          |
| `401` | No bearer token                                  |
| `404` | No such table, it expired, or the token is wrong |
| `409` | The game has started                             |
| `422` | The body does not match the schema               |
| `429` | Too many tables                                  |
