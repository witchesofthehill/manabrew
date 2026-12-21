# UI (React + TypeScript)

Read `/AGENTS.md`, `docs/STYLE_GUIDELINES.md`, and `docs/agents/UI_THEME_RULES.md` first. Do not expose Manabrew Engine as a play option or fallback.

React + TypeScript frontend using Tailwind CSS 4, Shadcn/UI, Zustand, React Router, and PixiJS (for the game board and Limited workspaces). TanStack Query is intentionally absent; use Zustand stores.

Deep subsystem docs split out of this file:

- `docs/agents/UI_CARD_DATA.md`: Scryfall store, generated card rendering, Card Glint cache and tiers.
- `docs/agents/UI_LIMITED.md`: Draft, Sealed, Winston, and Gauntlet workspaces.
- `docs/agents/UI_MULTIPLAYER_AND_AUTH.md`: Accounts, deck ownership, player assets, offline/telemetry reporting, identity tokens, matchmaking, and reconnection.

## Folder map

- `components/ui/`: Shadcn primitives. No domain logic.
- `components/game/`: Game board UI and `Modal` dialogs (`src/components/game/AGENTS.md`).
- `components/editor/`: Deck builder.
- `components/deck/`: Deck card displays (`DeckCardSurface`, `DeckSelectionCard`), label badges, discovery controls.
- `components/lobby/`: Room list, table setup (`TableSetup*`), table room, deck picker, chat (`ChatPanel`, `useChatStore`), invites, reports.
- `components/play/`: Play home, `PlayDeckShelf`, `CollapsibleDeckShelf`, `DECK_SHELF_CARD_CLASS`, `DeckCardPlayButton`, `OfflinePlayShell`.
- `components/companion/`: Paper-play life tracker (`src/components/companion/AGENTS.md`).
- `components/layout/`: App shell, `TopBarNav`, `NavSheet`, `navDestinations.ts`, `AccountMenu`, logo.
- `components/dev/`: Developer diagnostics and reference routes. Heavy tooling stays `import.meta.env.DEV`-gated.
- `components/icons/`: Stateless hand-rolled SVG brand icons.
- `views/`: Page-level views routed by `router.tsx`. Trace `router.tsx` to verify the mounted view before editing.
- `stores/`: Zustand stores (one per concern, `*.types.ts` and `*.constants.ts` siblings).
- `hooks/`: App-wide hooks. Co-locate component-specific hooks.
- `themes/`: Light/dark theme, overrides, `GameThemeColors` (`docs/agents/UI_THEME_RULES.md`).
- `types/`: Shared TS interfaces (`manabrew.ts` is the engine/UI DTO contract).
- `game/`: Frontend game runtime (room host, relay, runtime registry, multiplayer draft host/peer).
- `pixi/`: PixiJS scene. Reads `getTheme().gameTheme.*`; never literal hex.
- `platform/`: Web vs Tauri detection and IPC. Never access `window.__TAURI__` directly.
- `lib/`: Pure utilities (no React).
- `api/`: External I/O (Scryfall, Hub `hub.ts`, auth `auth.ts`, Tauri IPC).
- `workers/`: WASM engine workers and Card Glint composition worker (`cardRender.worker.ts`).
- `wasm/`: `wasm-bindgen` output; never hand-edit.

## Core conventions

- **Colors and theme.** No hex, rgb, rgba, hsl, `0xRRGGBB`, or semantic palette Tailwind classes (`ring-red-500`). Read `docs/agents/UI_THEME_RULES.md`.
- **Classes and imports.** Always use `cn()` for conditional classes (never template literals). Always use `import type` for type-only imports. Use `@/` path aliases (no `../../` escaping the directory; `ManaBrewLogo` `/images/brand/logos/` imports are the one exception).
- **No Tailwind animation plugin.** Neither `tailwindcss-animate` nor `tw-animate-css` is installed. Use custom `--animate-*` keyframes in `index.css`.
- **Typography and controls.** Two self-hosted font families (`themes/typography.ts`): Source Sans 3 (body/labels) and Alegreya Sans Bold 700 (brand/display). `main.tsx` waits for font load before mounting. Use semantic text roles (`text-ui-body`, `text-ui-label`, `text-ui-meta`, `text-ui-caption`, `text-ui-input`). Size controls with `getUiControlHeight()` (`getUiControlFloor()` is a touch minimum only). Use `AppSelect` / `AppSelectOption` for select controls. Preserve the `selected` variant on settings choice buttons.
- **English-only UI copy.** Do not wrap UI strings with Lingui `Trans`/`msg`. Lingui is restricted to rules-preview chrome in `src/pixi/cardPreview/`. After moving `msg` calls there, run `yarn i18n:extract` and include updated `src/i18n/locales/*/messages.po` files.
- **Layout, viewport, and safe areas.** `body` never scrolls (`overflow:hidden`); `AppShell` (`h-[100dvh]`) owns scrolling via `<main overflow-auto>`. Immersive routes (`isImmersiveRoute`) get `!p-0 !overflow-hidden`. Use `100dvh`, not `100vh`/`h-screen`. Always use `var(--safe-area-inset-*)`, never `env(safe-area-inset-*)` directly (Android WebView bridge overrides the vars). Insets are applied at layout roots (`AppShell`, `TopBar`, `Game.tsx`, `LimitedTableSurface`, `Companion.tsx`), not per view. Keyboard-visible dialogs consume `--visual-viewport-*` from `useVisualViewport`. Page horizontal padding is `px-4 sm:px-6 lg:px-8`. Keep the logo first in `TopBar` with no top-bar Back button; use `useTopBarOverride` for contextual route titles and blockers.
- **Responsive and touch.** Use `lib/responsive.ts` and `hooks/useBreakpoints.ts` (never inline `matchMedia`). `useIsMobileGame` selects smartphone UI and mobile Pixi scene (coarse pointer, shorter edge <= 640px). `useIsShortTouchScreen` gates compact non-game layouts. Long-press preview lives in `lib/longPress.ts` (`useLongPressPreview` for DOM, `LongPressGesture` for Pixi). Portaled controls must not trigger ancestor drag surfaces (`useMarquee` checks real DOM containment).
- **Files and state.** One exported component per file; split past ~200 lines. Never give a component and helper the same case-folded stem (`Foo.tsx` / `foo.ts` breaks macOS Vite resolution; use `.utils.ts`). Keep state close to usage; hoist to Zustand only when persisted or read outside React.
- **Worker chunks.** Keep the `assets/worker-*` prefix in Vite worker output so main and worker source maps never overwrite each other.
- **Error reporting and analytics.** Route frontend errors through `lib/errorReporting.ts` and `errorReportingDiagnostics.ts`, and analytics through `trackClientEvent` in `lib/clientAnalytics.ts` / `clientAnalyticsPrivacy.ts`. Read `docs/OBSERVABILITY.md` before changing redaction, privacy, or event fields.
- **Approved logos.** `ManaBrewLogo` renders static, transparent variant/mode groups from `images/brand/logos/interactive/manabrew-logo.svg` and `assets/brandLogoGeometry.json`. Do not animate or alter artwork.
- **Tests.** Run via `yarn test` (vitest); co-locate `*.test.ts`. `stores/gameStore.constants.test.ts` replays every `AgentPromptInner` variant from Rust `emit_prompt_fixtures`. If Node's experimental `localStorage` shadows jsdom, run with `NODE_OPTIONS=--no-experimental-webstorage`.

  If a focused deck text import test fails before running with `Cannot access 'visitId' before initialization`, isolate `lib/clientAnalytics.ts` in the test harness. The Vitest HMR path in `clientAnalyticsFunnel.ts` can call `renewClientVisitId` before that module finishes initializing.

  After merging protocol changes, run `yarn gen:types` before bare `yarn tsc -b`. Stale generated bindings can report missing prompt fields even when the Rust protocol already defines them.

## Feature flags and Community

- All compile-time flags live in `src/featureFlags.ts`, checked via `isFeatureEnabled("<flag>")` and optionally enabled at runtime via `window.__MANABREW_RUNTIME__.featureFlags` (`ops/web-entrypoint.sh`). Flags gate routes, navigation, dialogs, background requests, and auth headers. Keep `DECK_HUB` aligned across web, Relay, and Hub.
- Internal API name is `DeckHub`; user-facing copy is **Community**. Rankings use exact published-version fingerprints from managed-relay and reported offline games (`Highest Win Rate` excludes AI-hosted games). Presets never rank merely for being presets.
- Deck analysis (combos, Game Changers, bracket estimate) lives in `stores/useDeckAnalysisStore.ts` (`api/commanderSpellbook.ts`, `api/edhrec.ts`, `lib/brackets.ts`), exempt from the Scryfall-store-only rule. Keep EDHREC proxies aligned across Vite, Caddyfiles, and desktop HTTP capability. The Commander Bracket report (`api/commanderBracket.ts`) goes through the hub, which holds the partner key; fetch it only when `HubCapabilities.commanderBracket` is true.

## Dev reference routes

- `/card-mock` (`views/CardMockGallery.tsx`): Dev-only board, theme, and card-rendering lab (`?tab=rendering&fixture=<id>`). Draft colors use `setThemePreview`; leaving restores saved state.
- `/design-system` (`views/DesignSystem.tsx`): Component and theme-token gallery gated on `DESIGN_SYSTEM_ENABLED`. Export PDF uses `designSystem.print.css` with named A4 page on both gallery and ancestor chain.

## Engine to UI protocol

- Four outbound message families: `state` (`StateUpdate`, sole carrier of `gameView`), `prompt` (`Prompt`, no `gameView`), `engineDirective` (`EngineDirective`), and `error` (`ProtocolError`). Routed by `useGameEventListeners` into `applyState`, `applyPrompt`, `applyEngineDirective`, and `applyProtocolError` (`stores/gameStore.constants.ts`).
- Per-recipient `forPlayer` filtering is client routing only; relay hosts must address envelopes with `BroadcastState.target_player`. Prompt modals read `ctx.gameView` from the store.
- Inbound channel is `ClientToServerMessage`: `Response { action }` (strictly prompt-paired) or `Directive { directive }` (`concede`, `requestRestore`, `restoreVote`, `startRecording`, `stopRecording`, `requestRepeat`, `repeatVote`). Hosts and relay must verify inner `fromPlayer` against the authenticated username.
- `PlayerDto.isHuman` means "viewer" in Forge; resolve the local seat by `myPlayerSlot` and bot seats via `isBotSeat`.
- `normalizeGameView` and `applyPrompt` merge inbound cards over `GAME_CARD_DEFAULTS` because Rust omits empty collections (`grantedKeywords`, `attachmentIds`, `mergedCardIds`).
- Transitions and sounds derive from `gameView` diffs (`lib/gameViewTransitions.ts`) via `useFlashQueue` and `applySnapshot`, routed through `lib/soundRuntime.ts` (`playSound` / `playCombatImpactSound`). Card-play flashes, battlefield landings, and combat strike impacts trigger from animations; all other gameplay sounds fire in `applySnapshot`. Disable Pixi Sound pause-on-blur so notifications work unfocused.

## Collection scanner

For the recognition pack, local camera requirements, and distribution opt-out, see [collection scanner deployment](../docs/DEPLOY.md#collection-scanner-recognition-pack).

## Deck editor

Shared play links write experimental `mbx4.` codes and still read `mbx1.`–`mbx3.` in `lib/deckCode.ts`; issue #124 remains unsettled. The MIT codec has its own data shape and relative imports for reuse outside Manabrew; `lib/deckCodeAdapter.ts` checks app support before lookup. Unknown format/zone IDs round-trip in the codec and must never be silently discarded or relabeled by the app. Set IDs (`lib/deckCodeSets.json`, index + 1), format IDs and zone IDs are append-only. Keep version changes explicit and never use share-code bytes as a gameplay deck fingerprint. The spec, license scope and vectors are in `docs/DECK_PLAY_LINKS.md`.

The deck list, tokens, and analysis share one scroll viewport. Keep the editor mounted when opening Browse cards on compact screens so selection and scroll position survive. The route owns the shared preview rail; put Browse cards before it so the rail stays at the right edge. View modes, Group, and Sort are direct controls beside Filter deck. The three-dot menu owns deck-wide commands. Deck checks and analysis can scroll to their targets without changing views.

Grid and Stacks card faces open their actions on right-click, stationary touch hold, or Shift+F10. Touch dragging requires movement beyond the long-press slop after the short hold; a stationary hold must never activate dnd-kit or consume an inspection tap before the menu opens. List rows retain inline actions and token thumbnails retain long-press preview.

On wide screens, animate the dock slots' widths so the pane border and deck layout share one moving edge. Keep the pane contents laid out at full width inside the clipped slot. Size the deck title and cover against the workspace. Dock Browse cards only when the layout can reserve 56 rem for the deck's wide header and 18 rem for Browse cards after Preview takes its width. Otherwise, Browse cards replaces the deck rather than squeezing it. Cap List columns at the narrower layout during motion; do not measure or update React state on animation frames.

Edit as text in the three-dot menu replaces the command zone, main deck, sideboard, and maybeboard as one undoable edit. Empty sections are intentional. The editable export includes them; ordinary exports do not. Resolve every new entry before changing the deck. Reuse exact printing and finish matches in their old zone before taking copies from another zone so unchanged occurrences keep their IDs and appearance. Leave supplementary zones out of the replacement.

Import, Add from list, and Edit as text share `DeckTextWorkspace`. Only Edit as text renders inline and uses the workspace Preview panel. `parseDeckListTextReview` owns syntax spans and line diagnostics. CodeMirror uses the same entry parser for caret previews. Syntax diagnostics can block replacement but do not resolve card names or printings.

The deck list accepts native paste in the loading textarea and in CodeMirror. Keep the Paste button's full-list replacement separate from keyboard paste. Suspend the background deck's paste shortcut during text entry.
