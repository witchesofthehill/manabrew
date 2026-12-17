# Board effects — `src/pixi/effects/`

> **Parity is DEPRECATED and NOT FUNCTIONING.** Do not run `yarn parity`, the parity harness (`manabrew-rs/crates/parity`), the parity debugger, or `DeterministicController`. Do not limit or shape a change to keep parity behavior; ignore any instruction here that exists only to keep parity runs passing.

In-game board feedback (entrances, glows, pops, flashes, the active-turn cue). Lives in-game only (Pixi), so the card-face DOM-parity rule in `src/components/game/AGENTS.md` does not apply here.

Two complementary timing systems:

- **GSAP** (`gsap.ts`) for transient motion and sequenced timelines. Import `gsap` from `gsap.ts` so `PixiPlugin` and `MotionPathPlugin` are registered before creating tweens.
- **Pure `now`-driven math** (`easing.ts`, `animation.ts`) for simple loops/one-shots advanced from the existing tick — when a full GSAP timeline is overkill.

## Modules

| File           | What it is                                                                                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gsap.ts`      | GSAP with `PixiPlugin` and `MotionPathPlugin` registered. Re-exports `gsap`.                                                                                                                                                |
| `easing.ts`    | Pure easings (`easeOutCubic`, `easeInOutSine`, `easeOutBack`, `bump`). `t` 0..1 → eased value.                                                                                                                              |
| `animation.ts` | Pure time math: `oneShot`/`oneShotProgress` (transient), `pulse` (loops). Callers pass `now`.                                                                                                                               |
| `stomp.ts`     | A short creature-entry squash and settle on `fxScale`.                                                                                                                                                                      |
| `PulseRing.ts` | Shared GSAP alpha pulse used by `CardSprite.setPlayableRing`. `show` is idempotent, so repeated layout calls do not restart it. The stack keeps its own pulse because the seat stroke and ring share one `Graphics` object. |
| `config/`      | Tunable values for `CARD_SHADOW`, `STOMP`, `EDGE_GLOW`, `DAMAGE_HIT`, `STAT_POP`, `SUMMONING_FILTER`, and `PULSE_RING`, re-exported from `config/index.ts`. Colors remain theme tokens.                                     |

## Principles

- **One Pixi tick.** Board animation advances from `BoardScene.tick` through regions, hand, HUD, and phase strip. GSAP mutates plain effect data such as `fxScale`; it never drives the Pixi clock. `animationsEnabled()` combines the user preference with `prefers-reduced-motion`.
- **Compose, don't fight.** The region owns a sprite's final scale (card + hover, via `entry.scaleBase`). Effects that scale a card write a **multiplier** (`CardSprite.fxScale`) the region multiplies in — they never set `sprite.scale` directly.
- **No animated render-to-texture filters.** Animating under a filter re-renders it every frame (see the summoning-sick desaturate filter). For motion use particles / GSAP transforms; filters only as cheap static or very short one-shots.
- Prompt motion lives in `../prompts/`. `PromptGlow` uses a paused MotionPath tween advanced by the prompt tick; its geometry stays fixed. Modal entrances fade only when the displayed prompt changes. Priority windows keep the action panel visible and disable its buttons while awaiting a response.
- Priority glow and activation feedback belong to `PromptLayer`, not the rebuilt button or glow objects, so spec refreshes preserve active feedback. Pointer activation and keyboard shortcuts dispatch `ACTION_DRAWER_BUMP_EVENT` through the same callbacks in `Game.tsx`.

## Adding an effect

Use a GSAP timeline for transient motion, driving `fxScale` or other plain props. Use `pulse()` or one-shot math for simple tick-driven effects. Fire effects from the existing battlefield state diff; for sound, use the changes in `lib/gameViewTransitions.ts`. Pixi triggers sound only at visual contact points: `BoardRegion.animate` plays `cardEnter` on landing, and `CombatStrikeController` plays `playCombatImpactSound` on strike impact (suppressed in `applyState` when a combat wave runs).

## Current effects

- **Entrance settle** (`stomp.ts`, creatures only) uses a small GSAP squash-and-settle plus the existing entry glow. The dev panel's "Flash ETB" action reaches `BoardScene.previewEtb`.
- **Card depth** uses cached layered `GraphicsContext` shadows in `CardSprite`. `setElevation` changes shadow offset and opacity without changing the card's transform or hit area. These shadows belong to in-game objects, not DOM card-face chrome.
- **Stat pop** (`CardSprite.playStatPop`) — P/T badge bump on power/toughness change.
- **Damage hit** (`playDamageHit`) — white flash, alongside the `-N` floater.
