# forge-harness

The interactive Forge host is active. `forge.harness.parity` and `DeterministicController` are deprecated; ignore them unless explicitly asked.

For deep subsystem specs (payability probes, convoke/waterbend/delve, restore votes, action recording/repeat, priority fast-forward, remembered hands), read `docs/agents/FORGE_HARNESS_SUBSYSTEMS.md`.

## Package boundaries

```text
forge.harness            Main            CLI launcher / dispatcher (one-shot, --server, --interactive-server)
forge.harness.common     shared plumbing (RNG, snapshots, ActionSpace, ChoiceSpace, AutoPay, EngineHandler)
forge.harness.host       interactive engine surface (adapter, session, controller, protocol adapter)
forge.harness.parity     deprecated parity runner
```

Dependency rule: `host -> common`, `parity -> common`, `Main -> {common, host, parity}`. `common` never imports `host` or `parity`; `host` and `parity` never import each other.

- `common` keeps types package-private unless `host` needs them. `HarnessCostPlumbing`, `HarnessPlayPlumbing`, and `AutoPay` expose only the constructors and methods called across the boundary.
- `EngineHandler` is the single entrypoint for Forge prompt legality: it returns legal choices per prompt and post-validates whole-answer constraints (`CombatUtil.validateBlocks`).

## Core host invariants

- **Typed prompt emission.** Never hand-build prompt JSON with raw `JsonObject`. `manabrew-protocol` (Rust) is the source of truth; `scripts/gen-harness-prompts.mjs` generates `forge.harness.protocol.*` under `forge-harness/src/main/java/forge/harness/protocol/` (gitignored, kept under `src/main/java` for JDTLS). `ManaBrewInteractiveSession` builds typed objects and `publishAgentPrompt` serializes them with Gson so protocol drift is a compile error. Never hand-edit generated files.
- **Prompt source fallback.** `publishAgentPrompt` resolves omitted sources from the resolving stack item and emits `sourceAbilityText` from that stack ability (or `castingAbility` at cast time) only when the host matches an explicit source. Keep this centralized for Forge callbacks (`arrangeForScry`, `arrangeForSurveil`, `reveal`) that lack a `SpellAbility`.
- **Per-viewer snapshots and redaction.** RPCs read immutable seat views published on the game thread before prompts, revisions, and game over; never traverse live Forge zones from RPC threads. `InteractiveSnapshotExtractor` gates live-card disclosure on Forge's `CardView.canBeShownTo(viewer)` and `canFaceDownBeShownTo`. Unknown hand/library cards elide to `count`; hidden exile cards remain `{visibility:"hidden", id}`. `redact()` runs on both snapshot zones and prompt cards so prompts never leak hidden board data.
- **Command-zone effects and ownership.** Snapshot `command` zones send only `GamePieceType.EFFECT` cards carrying an ability (e.g. Channel), using their source's identity. Derive battlefield `ownerId` from `card.getOwner()`, not the controller whose battlefield is traversed.
- **Card cosmetics and commanders.** `host/CardCosmeticBindings` binds per-copy foil/cosmetics during initial zone insertion by immutable game card ID and clears pending queues at initial shuffle so later tokens never consume deck bindings. Never mutate shared `PaperCard` objects or match appearance by name. `ManaBrewEngineAdapter.buildDeck` matches commanders by submitted `DeckEntry.identity` name and Forge's resolved `PaperCard` name, comparing front-face names for DFCs (#1058). `host/CardCosmeticsCodec` validates closed material objects before Gson conversion; fractional values require float overrides in `scripts/gen-harness-prompts.mjs`. Hidden redaction clears foil and cosmetics. Rebuild both harness and browser Web Image after wire changes.
- **Mechanic projections.** Use Forge predicates and selected ability state (`unlockedDoors`, `isSolved`, `hasSuspend`, `isOnAdventure`, Prototype selection, `faceIndex`). Emit action `faceIndex` only when `mode` does not identify the face. Visible stack entries carry exact `sourceCard`; outer identity is fallback-only. Preserve action-space labels and IDs for journal replay. Forge's LKI copier drops unlocked Room doors and Prototype timestamps; omit unknown state instead of reporting false, and keep `PaperCard` name when both Room doors are locked. `CardDto.keywords` keeps raw identifiers; visible cards add `keywordLabels` via `KeywordInterface.getTitle()` (cleared on redaction).
- **Station projection.** Read the selected `CardState`'s intrinsic statics. Forge's packed view can omit rows for alternate faces and LKI. Project the authorized face without changing the live state; clear `stationLevels` on redaction.
- **Name-a-card prompts.** `chooseCardName` / `chooseSingleCardFace` deliberately offer only cards in the current game (all zones + sideboards), filtered by static `cpp`, validating the chosen name once via `Card.fromPaperCard` + `isValid`. Never call `fromPaperCard` per catalog entry (exhausts game card IDs).
- **Attack requirements.** `publishAttackersPrompt` sends `suggestedTargetId` from `AttackConstraints.getLegalAttackers()`. Do not narrow `validTargetIds` using `MustAttack` alone; requirements, taxes, and limits need Forge's whole-combat solution.
- **Rejected attacks.** `CombatExplainer.explainInvalidAttack` reprompts only for declarations the current player can fix. Remove only that player's rejected assignments before publishing. `PhaseHandler` still validates combined declarations on shared turns and handles attack taxes.
- **Concede directive.** Never call `checkGameOverCondition()` inside an await: nested prompts clobber `latestPromptJson` and deadlock. Concede arrives as a directive (`{"kind":"concede","player":N}`), executed on the game thread inside `ManaBrewInteractiveSession.takeAction`. Never bypass `takeAction()` with raw `actions.take()`; `takeAction` polls with a 1s deadline so closed/finished sessions unwind cleanly.
- **Forge performance mode stays off.** Never set `FPref.PERFORMANCE_MODE`. It skips replacement scans and breaks casting face-down cards from opponent exile (Thief of Sanity, Gonti, Praetor's Grasp) with no measurable speedup. For prod-only harness bugs, compare real start-path prefs with test fixtures first.
- **Decision replay.** `GameCheckpoint` reconstructs pending decisions from a journal; `DecisionHistory` retains interactive rewind history (see `docs/DECISION_REPLAY.md`). During replay, defer UI views and checkpoint rows until the verified destination while keeping verification and remembered-hand updates. `MyRandom.getRandom()` wraps the installed RNG; keep the original session RNG for `ReplayRandom`. Journal mode requires an isolated process, native card IDs, RNG seeding on construction and execution threads, and `Game-*` thread names. Never expose full journals or witnesses to players.

## External references (keep in sync)

- `forge.harness.Main` is the jar `mainClass` invoked by self-hosted-node and `scripts/engine-bench/forge-jvm-game.py`. Keep `Main` in the root package.
- `forge.harness.host.ManaBrewEngineAdapter` is called by `Main`, `native/forge/harness/ffi/ForgeNative.java`, and `native/wasm-src/forge/harness/wasm/WasmMain.java`. Keep all three aligned. A new polled node method also needs a `Main` command, a `host/EngineCommands` case, and a `JavaBridge` method in `manabrew-rs/crates/self-hosted-node/src/engine_backend/java_backend.rs`.

## Build, logging, and crash reporting

- Build jar: `node scripts/harness.mjs ensure` or `mvn -pl forge-harness -am package -DskipTests`. Fast compile check against an existing fat jar: `javac -d /tmp/out -cp target/forge-harness-jar-with-dependencies.jar $(find src/main/java -name '*.java')`.
- After a `forge` submodule bump, run a clean rebuild: `mvn -pl forge-harness -am clean package -DskipTests`. Incremental builds reuse `.class` files compiled against the old Forge. Build with JDK 17 to 21; newer JDKs such as 26 fail to compile Forge. Keep `forge` pinned with `git submodule update --init forge`; only `--remote` advances it.
- Direct `build-wasm.sh` needs `forge/forge-gui/res/languages` on the classpath in addition to `FORGE_ASSETS`.
- **Logging under Web Image.** Web Image cannot walk the stack, so tinylog's caller lookup throws `NullPointerException`. `WasmMain.main` installs a caller-free config before loading Forge classes. Never use `{class-name}`, `{method}`, `{line}`, or `level@` in browser log formats.
- **Crash reporting.** `ManaBrewEngineAdapter.getGameOver` must propagate recorded engine errors before returning a terminal flag. Capture `printStackTrace(PrintWriter)` (capped at 8192 chars plus truncation marker) instead of `getStackTrace()` because Web Image retains the WASM backtrace only in `printStackTrace`. Keep `-H:+DebugNames` in the WASM build.
- **Warm journal followers** reuse `readDecisionJournal`, `acknowledgeDecisionJournal`, `replayIdentity` and `replayBoundary` through both `Main` and `EngineCommands`. `replayBoundary` is a game-thread verification witness, not a GameState export or import. Identity currently requires the packaged JVM jar, so native warm replication stays disabled until it has an equivalent artifact identity.
