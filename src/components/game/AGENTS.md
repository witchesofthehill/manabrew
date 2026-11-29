# Game UI (board, modals, panels, zones)

Read `/AGENTS.md`, `src/AGENTS.md`, `docs/STYLE_GUIDELINES.md`, and `docs/agents/UI_THEME_RULES.md` first.

Deep subsystem docs split out of this file:

- `docs/agents/GAME_BOARD_CANVAS.md`: Pixi regions, delimiters, HUD, zone tiles, keep-outs, compact/mobile ownership, battlefield lab, ignored cards, and game loading/warm-up.
- `docs/agents/GAME_CARD_PREVIEW.md`: Hover/sticky preview machine, Rules/Printed card faces, and layout rules.
- `docs/agents/GAME_PROMPTS.md`: Pixi prompt routing, modal prompts, combat damage, scry, reorder, dice, and zone viewers.

## Layout

- `GameBoard.tsx`, `views/Game.tsx`: Top-level board composition.
- `panels/`: Player inspection, mana pool, Journal (`gameView.checkpoints`), combo recorder controls (`MiddleBarDock`, `RepeatProgress`), and `GameChat`. No action log (`game:log` raises opponent-action toasts only). Stack renders in Pixi (`@/pixi/stack/StackLayer`).
- `zones/`: Small React overlays (`LibraryZoneTile`, `ManaAbilityTapButton`, `HandCardActions`). Battlefield and hand render in Pixi (`@/pixi/BoardCanvas`).
- `modals/`: Non-engine dialogs built on `Modal`.
- `@/pixi/prompts/`: Native Pixi engine prompts, action cluster, game-over surface, keyboard/drag handling, dice feedback.
- `game.types.ts`, `game.constants.ts`, `game.styles.ts`, `game.utils.ts`: Shared board types, constants, Tailwind strings, and pure helpers. Check these before duplicating.

Auto-arrange places visible same-name card groups next to one another within their battlefield category without altering stacking or Free placement slots.

## Scene roots and post-game

- `GameBoard` mounts exactly one composition root: `DesktopGameScene` or `MobileGameScene`. Mode changes unmount one and mount the other. Never toggle a live scene between desktop and mobile, import `BoardCanvasSurface`/`BoardOverlayCanvasSurface` from feature code, or put desktop/mobile flags back into shared board classes.
- Post-game actions (`Play again`, `Play again with another deck`, `Home`) are owned by `usePostGame` and `postGameStatus`. `useMultiplayerRematch` replaces the runtime only on a new authoritative game ID via `endGame({ preserveRoom: true })`. The game-over entrance key in `PromptLayer` is `"gameOver"`. Solo restoration reads `useGameStore.singlePlayerSetup`.

## Modal pattern and Escape ownership

- All React game modals use the `Modal` compound (`Modal.Header`, `Modal.Instructions`, `Modal.Body`, `Modal.Footer`, `Modal.Close`, `Modal.CloseShortcut`). `Modal` owns nesting, focus trap, Escape handling, backdrop dismissal, exit transitions, and button click sounds (never add per-button click sounds).
- Register global Escape dismissal in `lib/escapeKey.ts` per `docs/STYLE_GUIDELINES.md`; never add independent `window` Escape listeners.
- `GameSettingsModal` owns board/prompt preferences; `SoundSettingsModal` owns mute/volume controls.
- `GameChat` mounts inside `RightActionPanel` only while expanded with chat selected so hidden chat does not clear unread state.
- Card browsers use `DialogCardBrowser` and `DialogCardPickerScene` with shared grid geometry (`cardBrowser.ts`). Keep every card at full opacity; activate legal direct actions without an extra confirmation tray.

## Mana text and card sizing

- React mana text renders through `DynamicTextRender`; Pixi text uses `PixiRichText`. Never hand-parse `{W}` / `{2}{R}` symbols in callers.
- `GAME_CARD_SIZES` in `game.constants.ts` is the single source of truth:
  - `battlefield`: `70 x 98` (battlefield cards and zone tiles, scaled by grid fitting/prefs)
  - `hand`: `130 x 182` (hand cards and non-actionable zone browser cards)
  - `prompt`: `300*sqrt(0.7) x 420*sqrt(0.7)` (70% of preview area; card choices inside prompts)
  - `preview`: `300 x 420` (prompt sources, actionable zone pickers, stack cards, command previews, hover previews)
- Never invent new base card sizes; wrap, overlap, or scroll instead. Landscape cards use the same uniform scale and swap width/height.

## Card rendering ownership

Four renderers draw cards, all consuming shared data from `components/game/cardPresentation.ts` (`HandRulesCardFace.ts` is an adapter, not a fifth renderer):

- `@/pixi/CardSprite` (Pixi): in-game battlefield and hand.
- `components/game/BattlefieldCardFace` (DOM): custom styles, settings preview, `/card-mock`.
- `components/game/CardPreview` (DOM): printed hover preview in-game and in deck/editor views.
- `@/pixi/cardPreview/RulesCardPreviewLayer.ts` (Pixi): all rules cards (hover, embedded hand, prompt, stack).

**Sync rule.** Any card visual change (counters, damage wash, summoning sickness, P/T color, frame tint, keywords, mana pips, foil, badges) must update every renderer that displays it in the same change.

- Shared color math lives in `@/themes/gameTheme.ts` (`frameTint`, `readableTextColor`, `withAlpha`, `darken`, `relativeLuminance`).
- Use `PtBadge` (container units `cqw`/`em` with `@container` on card root) for realistic P/T badges.
- Pixi sibling mask `Graphics` (`edgeGlowMask`, `avatarMask`, `backMask`) must mirror their owner's `visible` flag to avoid stale batch-buffer vertex corruption.
- Preserve `CardSprite` layer order: `printedFaceContainer` -> opaque foil/wear -> `printedChromeContainer`.

## Theme and spectators

- Zero hex/rgba/palette Tailwind literals. Add semantic keys to `GameThemeColors`, wire in `buildGameColors()`, and run `node scripts/generate-theme-css.mjs --write`.
- Gameplay chrome follows app light/dark mode; never force dark scope. `PromptButton.action` selects gameplay tones; `cardRing` means availability/hover, `cardSelection` means persistent selection.
- Live spectators use `useGameStore.isSpectator` and `myPlayerSlot === null`; anchor layout on the first displayed player without treating them as the viewer seat.
