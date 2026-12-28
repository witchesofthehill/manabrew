import { Eye, Grid3X3, Layers3, MousePointer2, PanelTop, Play, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type DevAnimationKind, useGameDevStore } from "@/stores/useGameDevStore";
import { DEV_SECTION, DEV_SECTION_HEADING } from "./devPanel.styles";
import { DevSearchable } from "./DevPanelSearch";
import { matchesDevPanelSearch, useDevPanelSearch } from "./devPanelSearchContext";

const ANIMATION_TRIGGERS: Array<{ kind: DevAnimationKind; label: string }> = [
  { kind: "drawSelf", label: "Redraw last hand card" },
  { kind: "drawSelfMulti", label: "Redraw last 3 hand cards" },
  { kind: "stackToBattlefield", label: "Stack to battlefield" },
  { kind: "combatUnblocked", label: "Combat hit (unblocked)" },
  { kind: "combatClash", label: "Combat clash (blocked)" },
];

export function BoardDevControls() {
  const stats = useGameDevStore((s) => s.pixiPerfStats);
  const devToolsEnabled = useGameDevStore((s) => s.devToolsEnabled);
  const showHoverAreas = useGameDevStore((s) => s.showHoverAreas);
  const showPlayerPanelBounds = useGameDevStore((s) => s.showPlayerPanelBounds);
  const showGridSkeleton = useGameDevStore((s) => s.showGridSkeleton);
  const squareAvatars = useGameDevStore((s) => s.squareAvatars);
  const setSquareAvatars = useGameDevStore((s) => s.setSquareAvatars);
  const showAttackRows = useGameDevStore((s) => s.showAttackRows);
  const debugStackCardEnabled = useGameDevStore((s) => s.debugStackCardEnabled);
  const setDevToolsEnabled = useGameDevStore((s) => s.setDevToolsEnabled);
  const setShowHoverAreas = useGameDevStore((s) => s.setShowHoverAreas);
  const setShowPlayerPanelBounds = useGameDevStore((s) => s.setShowPlayerPanelBounds);
  const setShowGridSkeleton = useGameDevStore((s) => s.setShowGridSkeleton);
  const setShowAttackRows = useGameDevStore((s) => s.setShowAttackRows);
  const setDebugStackCardEnabled = useGameDevStore((s) => s.setDebugStackCardEnabled);
  const triggerEtbGlow = useGameDevStore((s) => s.triggerEtbGlow);
  const triggerDevAnimation = useGameDevStore((s) => s.triggerDevAnimation);
  const gameStateOverrides = useGameDevStore((s) => s.gameStateOverrides);
  const setGameStateOverride = useGameDevStore((s) => s.setGameStateOverride);
  const query = useDevPanelSearch();
  const showRenderer = matchesDevPanelSearch(
    query,
    "Renderer",
    "Pixi performance",
    "FPS",
    "Frame",
    "Observed range",
    "Session average",
    "Jank",
    "Thermal",
  );
  const showBoardGuides = matchesDevPanelSearch(
    query,
    "Board guides",
    "Hover targets",
    "Hand battlefield preview hit areas",
    "Player panel bounds",
    "Layout skeleton",
    "Rows card slots",
    "Attack rows",
    "Combat drop areas",
  );
  const showGameState = matchesDevPanelSearch(
    query,
    "Game state",
    "Log activity",
    "Unread action log",
    "Combat summary",
    "Attacker blocker incoming damage",
  );
  const showGlobalMechanics = matchesDevPanelSearch(
    query,
    "Global mechanics",
    "Live day night",
    "Dungeon current room",
    "Plane",
    "Scheme",
    "Team",
  );
  const showAnimations = matchesDevPanelSearch(
    query,
    "Animations",
    ...ANIMATION_TRIGGERS.map((item) => item.label),
  );
  const showTools = matchesDevPanelSearch(
    query,
    "Tools",
    "Replay ETB glow",
    "Debug stack card",
    "Add the staged card to the live stack",
    "Zustand DevTools",
    "state inspector",
  );

  const fps = stats?.fps.toFixed(1) ?? "—";
  const frameMs = stats?.deltaMs.toFixed(1) ?? "—";
  const range = stats ? `${stats.minFps.toFixed(0)}–${stats.maxFps.toFixed(0)}` : "—";
  const sessionFps = stats?.sessionFps.toFixed(1) ?? "—";
  const jank = stats ? `${stats.jankPercent.toFixed(1)}%` : "—";
  const sessionMinutes = stats?.sessionMinutes.toFixed(1) ?? "—";
  const fpsColor =
    stats == null
      ? "text-muted-foreground"
      : stats.fps >= 55
        ? "text-success"
        : stats.fps >= 40
          ? "text-warning"
          : "text-destructive";
  return (
    <>
      {showRenderer ? (
        <section className={DEV_SECTION}>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className={DEV_SECTION_HEADING}>Renderer</p>
              <p className="mt-1 text-ui-body text-muted-foreground">
                Live Pixi performance for the current battlefield.
              </p>
            </div>
            <div className="text-right">
              <p className={cn("font-mono text-2xl font-semibold tabular-nums", fpsColor)}>{fps}</p>
              <p className="font-mono text-ui-meta text-muted-foreground">FPS</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Metric label="Frame" value={`${frameMs} ms`} />
            <Metric label="Observed range" value={range} />
            <Metric label="Session average" value={`${sessionFps} FPS`} />
            <Metric label={`Jank · ${sessionMinutes} min`} value={jank} />
          </div>
        </section>
      ) : null}

      {showBoardGuides ? (
        <section className={DEV_SECTION}>
          <p className={DEV_SECTION_HEADING}>Board guides</p>
          <div className="mt-3 grid gap-2 @md:grid-cols-2">
            <GuideToggle
              icon={MousePointer2}
              label={`Hover targets`}
              description={`Hand, battlefield, and preview hit areas`}
              searchTerms={["Board guides"]}
              checked={showHoverAreas}
              onChange={setShowHoverAreas}
            />
            <GuideToggle
              icon={PanelTop}
              label={`Player panel bounds`}
              description={`Layout bounds for every player HUD`}
              searchTerms={["Board guides"]}
              checked={showPlayerPanelBounds}
              onChange={setShowPlayerPanelBounds}
            />
            <GuideToggle
              icon={PanelTop}
              label={`Square avatars`}
              description={`Square player avatars instead of circles`}
              searchTerms={["Board guides"]}
              checked={squareAvatars}
              onChange={setSquareAvatars}
            />
            <GuideToggle
              icon={Grid3X3}
              label={`Layout skeleton`}
              description={`Rows and card slots for every player`}
              searchTerms={["Board guides"]}
              checked={showGridSkeleton}
              onChange={setShowGridSkeleton}
            />
            <GuideToggle
              icon={Eye}
              label={`Attack rows`}
              description={`Combat drop areas for every player`}
              searchTerms={["Board guides"]}
              checked={showAttackRows}
              onChange={setShowAttackRows}
            />
          </div>
        </section>
      ) : null}

      {showGameState ? (
        <section className={DEV_SECTION}>
          <p className={DEV_SECTION_HEADING}>Game state</p>
          <div className="mt-3 grid gap-2 @md:grid-cols-2">
            <GuideToggle
              label={`Combat summary`}
              description={`Attacker, blocker, and incoming-damage totals`}
              searchTerms={["Game state"]}
              checked={gameStateOverrides.forceCombatSummary}
              onChange={(checked) => setGameStateOverride("forceCombatSummary", checked)}
            />
          </div>
        </section>
      ) : null}

      {showGlobalMechanics ? (
        <section className={DEV_SECTION}>
          <p className={DEV_SECTION_HEADING}>Global mechanics</p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {(["none", "day", "night"] as const)
              .filter((value) =>
                matchesDevPanelSearch(query, "Global mechanics", value === "none" ? "Live" : value),
              )
              .map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={gameStateOverrides.dayNight === value ? "selected" : "outline"}
                  onClick={() => setGameStateOverride("dayNight", value)}
                >
                  {value === "none" ? `Live` : value}
                </Button>
              ))}
          </div>
          <div className="mt-2 grid gap-2 @md:grid-cols-2">
            <GuideToggle
              label={`Dungeon`}
              description={`Current dungeon room`}
              searchTerms={["Global mechanics"]}
              checked={gameStateOverrides.forceDungeon}
              onChange={(checked) => setGameStateOverride("forceDungeon", checked)}
            />
            <GuideToggle
              label={`Plane`}
              description={`Current plane`}
              searchTerms={["Global mechanics"]}
              checked={gameStateOverrides.forcePlane}
              onChange={(checked) => setGameStateOverride("forcePlane", checked)}
            />
            <GuideToggle
              label={`Scheme`}
              description={`Active scheme`}
              searchTerms={["Global mechanics"]}
              checked={gameStateOverrides.forceScheme}
              onChange={(checked) => setGameStateOverride("forceScheme", checked)}
            />
            <GuideToggle
              label={`Team`}
              description={`Shared-team designation`}
              searchTerms={["Global mechanics"]}
              checked={gameStateOverrides.forceTeam}
              onChange={(checked) => setGameStateOverride("forceTeam", checked)}
            />
          </div>
        </section>
      ) : null}

      {showAnimations ? (
        <section className={DEV_SECTION}>
          <p className={DEV_SECTION_HEADING}>Animations</p>
          <div className="mt-3 grid gap-2 @md:grid-cols-2">
            {ANIMATION_TRIGGERS.map(({ kind, label }) => (
              <DevSearchable key={kind} terms={[label, "Animations"]}>
                <Button
                  type="button"
                  variant="outline"
                  className="justify-start"
                  onClick={() => triggerDevAnimation(kind)}
                >
                  <Play />
                  {label}
                </Button>
              </DevSearchable>
            ))}
          </div>
        </section>
      ) : null}

      {showTools ? (
        <section className={DEV_SECTION}>
          <p className={DEV_SECTION_HEADING}>Tools</p>
          <div className="mt-3 grid gap-2 @md:grid-cols-2">
            <DevSearchable terms={["Replay ETB glow", "Tools"]}>
              <Button
                type="button"
                variant="outline"
                className="justify-start"
                onClick={triggerEtbGlow}
              >
                <Sparkles />
                Replay ETB glow
              </Button>
            </DevSearchable>
            <GuideToggle
              icon={Layers3}
              label={`Debug stack card`}
              description={`Add the staged card to the live stack`}
              searchTerms={["Tools"]}
              checked={debugStackCardEnabled}
              onChange={setDebugStackCardEnabled}
            />
            <GuideToggle
              label={`Zustand DevTools`}
              description={`Mount the state inspector`}
              searchTerms={["Tools"]}
              checked={devToolsEnabled}
              onChange={setDevToolsEnabled}
            />
          </div>
        </section>
      ) : null}
    </>
  );
}
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border/60 bg-background/50 px-3 py-2">
      <p className="text-ui-meta uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-mono text-ui-label font-medium tabular-nums">{value}</p>
    </div>
  );
}
function GuideToggle({
  icon: Icon,
  label,
  description,
  searchTerms = [],
  checked,
  onChange,
}: {
  icon?: typeof Eye;
  label: string;
  description: string;
  searchTerms?: string[];
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const query = useDevPanelSearch();
  if (!matchesDevPanelSearch(query, label, description, ...searchTerms)) return null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={cn(
        "flex min-h-14 items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        checked
          ? "border-selection-border bg-selection"
          : "border-border/70 bg-background/40 hover:bg-muted/40",
      )}
      onClick={() => onChange(!checked)}
    >
      {Icon ? (
        <Icon className={cn("h-4 w-4 shrink-0", checked && "text-selection-border")} />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block text-ui-label font-medium">{label}</span>
        <span className="mt-0.5 block text-ui-meta leading-snug text-muted-foreground">
          {description}
        </span>
      </span>
      <span
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
          checked ? "border-selection-border bg-selection" : "border-border bg-muted",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 block h-3.5 w-3.5 rounded-full bg-background shadow-sm transition-transform",
            checked ? "translate-x-[1.05rem]" : "translate-x-0.5",
          )}
        />
      </span>
    </button>
  );
}
