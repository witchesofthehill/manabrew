# XMage runtime

Opt-in game runtime (`GameRuntimeKind` `"xmage"`) opened from Settings -> XMage server -> Open (`/play/xmage`). XMage is the rules engine. Manabrew renders the board, lobby, and prompts. Code lives in `src/game/xmage/` and `src/views/XmagePlay.tsx`.

The runtime talks JSON over a WebSocket to `Mage.Proxy` (github.com/Adamychen/xmage-nexus), which holds the XMage session. Frame shapes: `Mage.Proxy/README.md` and `web/schema/contract.schema.json` in that repo.

## Invariants

- Nothing XMage-specific outside `src/game/xmage/`, the registry entry, the feature flag, the preference, and `src/views/XmagePlay.tsx`.
- The runtime holds no game state beyond what XMage resends. The prompt id counter, pending script steps, multi-amount staging, and session lobby subscriptions are the only state.
- A response for a prompt that is no longer current is dropped, not sent.
- A callback with no mapping becomes a visible `unsupported prompt` naming the callback. It never hangs.
- Username is at most 14 characters (XMage `maxUserNameLength`).
- Connection keeps `streamId` and last `seq` for resumable attach, ignores duplicate `seq`, and sends `leaving` on `pagehide`.

## Contract differences that shape the mapping

- **Declarative versus incremental.** Manabrew `chooseAttackers` and `chooseBlockers` return the whole set of assignments in one output. XMage asks by clicks: each `sendPlayerUUID` toggles one creature, the server answers with a fresh `GAME_SELECT`, and `sendPlayerBoolean false` finishes the declaration. Attacker declarations include an optional `GAME_TARGET` step for multi-opponent defender picks (`isDefenderPick`). Blocker declarations send blocker UUID, then attacker UUID on `GAME_TARGET`, then `sendPlayerBoolean false`.
- **Multi-amount.** XMage `GAME_GET_MULTI_AMOUNT` expects a space-separated string (`sendPlayerString`). Because Manabrew has no generic multi-amount prompt, the translator chains sequential `chooseNumber` prompts via `onPrompt` and sends the joined string on the last step.
- **Zones versus per-player maps.** `GameViewDto` carries `zones: ZoneDto[]` with `CardView` per card. XMage carries per-player maps (`hand`, `battlefield`, `graveyard`, `exile`, `commandList`) plus `stack`, `combat`, and `canPlayObjects`. The projection flattens `AbilityView.sourceCard` for stack objects and card prompts.
- **Identity.** `CardDto.identity` is `{name, setCode, cardNumber, isToken}`. Hidden or face-down opponent cards project as `{visibility: "hidden", id}`.
- **Fields XMage does not send.** Neutral defaults fill `checkpoints: []`, `restoreVote: null`, `snapshotRecording: false`, and zero counters.

## Prompt mapping

| XMage callback | Manabrew prompt | Response mapping |
|---|---|---|
| `GAME_ASK` (mulligan) | `mulligan` | `keep: true` -> `sendPlayerBoolean false`; `keep: false` -> `true` |
| `GAME_ASK` (other) | `chooseBoolean` (honors `UI.left.btn.text` / `UI.right.btn.text`) | `sendPlayerBoolean` |
| `GAME_SELECT` (priority) | `chooseAction` (casts + additional `other` abilities) | `act` -> `sendPlayerUUID`; `pass` -> `sendPlayerBoolean false` |
| `GAME_SELECT` (`options.possibleAttackers`) | `chooseAttackers` | `sendPlayerUUID` per attacker, optional defender `GAME_TARGET`, then `sendPlayerBoolean false` |
| `GAME_SELECT` (`options.possibleBlockers`) | `chooseBlockers` | `sendPlayerUUID` blocker, `GAME_TARGET` attacker, then `sendPlayerBoolean false` |
| `GAME_TARGET` | `chooseBoardTargets` (`min`/`max`, `chosenTargets`, `canCancel`) | `sendPlayerUUID` per target; cancel -> `sendPlayerBoolean false` |
| `GAME_TARGET_PLAYER`, `GAME_SELECT_PLAYER` | `chooseBoardTargets` (`kind: "player"`) | `sendPlayerUUID` |
| `GAME_PLAY_MANA` | `payManaCost` | `act` -> `sendPlayerUUID <source>`; cancel -> `sendPlayerBoolean false` |
| `GAME_PLAY_XMANA` | `chooseBoolean` | `sendPlayerBoolean` |
| `GAME_GET_AMOUNT`, `GAME_SELECT_AMOUNT`, `GAME_CHOOSE_NUMBER`, `GAME_TARGET_AMOUNT` | `chooseNumber` | `sendPlayerInteger` |
| `GAME_GET_MULTI_AMOUNT` | chained `chooseNumber` steps | `sendPlayerString` joined with spaces |
| `GAME_CHOOSE_ABILITY`, `GAME_CHOOSE_MODE` | `chooseFromSelection` (splits `<br>` source suffix) | `sendPlayerUUID` |
| `GAME_CHOOSE_ONE`, `GAME_CHOOSE_STRING`, `GAME_CHOOSE_BETWEEN` | `chooseFromSelection` | `sendPlayerString` |
| `GAME_CHOOSE_COLOR` | `chooseColor` | `sendPlayerString` |
| `GAME_CHOOSE_CHOICE` | `chooseColor` for colors, else `chooseFromSelection` (honors `sortData`) | `sendPlayerString` (optional decline -> `sendPlayerBoolean false`) |
| `GAME_CHOOSE_PILE` | `chooseFromSelection` with pile summaries | pile 1 -> `sendPlayerBoolean true`; pile 2 -> `false` |
| `GAME_SELECT_CARDS`, `GAME_SELECT_TARGETS`, `GAME_CHOOSE_CARDS` | `chooseCards` when `cardsView1` exists, else `chooseFromSelection` | `sendPlayerUUID` per card |
| `GAME_CHOOSE_CARDS_ORDER` | `reorder` | `sendPlayerUUID` in order |
| `GAME_OVER`, `END_GAME_INFO` | `gameOver` when match ends; stores match summary otherwise | none |
| every other `GAME_*` prompt | `unsupported prompt` | `sendPlayerBoolean false` |

## Lobby, tables, chat, and match lifecycle

`XmageSessionApi` wraps `XmageConnection` and `XmageGameApi` for the full client flow inside `XmagePlay.tsx`:

- **Login.** Proxy URL (`wss://` on HTTPS), XMage host/port, username (max 14 chars), optional password for registered accounts.
- **Catalog & live lobby.** Loads `getGameTypes`, `getDeckTypes`, `getPlayerTypes`, `getRoomUsers`, and `getRoomChatId`. Subscribes to live `lobby` frames.
- **Deck check.** Runs `validateDeck` and `validateDeckFormat` against the selected game/deck type before sitting.
- **Create table.** Full form (`name`, `gameType`, `deckType`, `winsNeeded`, `timeLimit`, `skillLevel`, `password`, `spectatorsAllowed`, `rollbackTurnsAllowed`, `rated`, dynamic seats for `HUMAN` / `COMPUTER_*`, and collapsible advanced rules: free mulligans, bot skill, custom starting life/hand size).
- **Waiting room.** Shows live seats, owner controls (`swapSeats`, `startMatch`, `removeTable`), guest control (`leaveTable`), and table chat (`getTableChatId`). Detects owner table removal from live `lobby` updates with `TABLE_REMOVED`.
- **Join & spectate.** Joins waiting tables (with password support) and watches running tables (`watchTable` + `watchGame`, read-only state, `stopWatching` on exit).
- **Sideboarding & Bo3.** Captures `SIDEBOARD` and `END_GAME_INFO` events, caches them on `XmageSessionApi`, and exposes card swap + `submitDeck` in `XmagePlay.tsx`.
- **In-game overlay (`src/components/game/XmageGameOverlay.tsx`).** Mounted inside `src/views/Game.tsx` only when `xmage` runtime is active (opaque theme chrome). Provides game chat (`TALK`), XMage rules log (`GAME`), quick rollback buttons (`ROLLBACK_TURNS`), hand-visibility permissions (`REQUEST_PERMISSION_TO_SEE_HAND_CARDS`, `PERMISSION_REQUESTS_ALLOWED_ON/OFF`, `REVOKE_PERMISSIONS_TO_SEE_HAND_CARDS`), Bo3 match score banner, in-game `SIDEBOARD` modal, and spectator/link indicators.
- **Rollback & server requests.** `XmageGameApi` records one `CheckpointDto` per turn and maps `requestRestore` to `ROLLBACK_TURNS` (turn delta). Incoming rollback `USER_REQUEST_DIALOG` events populate `gameView.restoreVote` for Manabrew's native `RestoreVoteModal` (`ADD_PERMISSION_TO_ROLLBACK_TURN` / `DENY_PERMISSION_TO_ROLLBACK_TURN`), cleared automatically on rollback chat announcements/denials. Other `USER_REQUEST_DIALOG` events translate to `chooseBoolean` / `chooseFromSelection` and restore the prior pending prompt after answering.
- **Off-board targets.** `GAME_TARGET` with `cardsView1` or off-board `targetZone` (`LIBRARY`, `GRAVEYARD`, `EXILED`, `HAND`) opens `chooseCards` (with `min: 0` when `flag === false`). Starting-player prompts open `chooseFromSelection`.

## Open points

- Multi-opponent `isDefenderPick` still needs a 3+ player live check.
- `pay` with `auto: true` clicks the first mana source only; `undoMana` has no recorded XMage counterpart.
- Draft and tournament creation are not wired yet.
