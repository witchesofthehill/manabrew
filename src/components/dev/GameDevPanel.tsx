import { useState } from "react";
import {
  CreditCard,
  FlaskConical,
  Gauge,
  LayoutGrid,
  Search,
  MessageSquareText,
  RotateCcw,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useGameDevStore } from "@/stores/useGameDevStore";
import { BattlefieldKeywordDevControls } from "./BattlefieldKeywordDevControls";
import { BattlefieldStyleDevControls } from "./BattlefieldStyleDevControls";
import { DevCardLayoutControls } from "./DevCardLayoutControls";
import { BoardDevControls } from "./BoardDevControls";
import { CardBadgeDevControls } from "./CardBadgeDevControls";
import { CardRailDevControls } from "./CardRailDevControls";
import { DevSizingControls } from "./DevSizingControls";
import { DevStressPresets } from "./DevStressPresets";
import { PlayerBadgeDevControls } from "./PlayerBadgeDevControls";
import { PromptDevControls } from "./PromptDevControls";
import { DevPanelSearchProvider } from "./DevPanelSearch";

type DevWorkspace = "card" | "player" | "board" | "prompt" | "stress";
interface WorkspaceTab {
  id: DevWorkspace;
  label: string;
  icon: LucideIcon;
}
const WORKSPACES: WorkspaceTab[] = [
  {
    id: "card",
    label: `Card`,
    icon: CreditCard,
  },
  {
    id: "player",
    label: `Player`,
    icon: UserRound,
  },
  {
    id: "board",
    label: `Board`,
    icon: LayoutGrid,
  },
  {
    id: "prompt",
    label: `Prompt`,
    icon: MessageSquareText,
  },
  {
    id: "stress",
    label: `Stress`,
    icon: Gauge,
  },
];

const EMPTY_SEARCH_QUERIES: Record<DevWorkspace, string> = {
  card: "",
  player: "",
  board: "",
  prompt: "",
  stress: "",
};

function activeValueCount(values: object): number {
  let count = 0;
  for (const key in values) {
    const value = (values as Record<string, unknown>)[key];
    if (
      value === true ||
      typeof value === "number" ||
      (typeof value === "string" && value !== "none")
    )
      count += 1;
  }
  return count;
}
export function GameDevPanel() {
  const [workspace, setWorkspace] = useState<DevWorkspace>("card");
  const [searchQueries, setSearchQueries] =
    useState<Record<DevWorkspace, string>>(EMPTY_SEARCH_QUERIES);
  const cardOverrides = useGameDevStore((s) => s.cardOverrides);
  const playerOverrides = useGameDevStore((s) => s.playerOverrides);
  const gameStateOverrides = useGameDevStore((s) => s.gameStateOverrides);
  const keywordCount = useGameDevStore((s) => s.debugBattlefieldKeywords.length);
  const choiceCount = useGameDevStore((s) => s.debugCardChoices.length);
  const debugCardEnabled = useGameDevStore((s) => s.debugCardEnabled);
  const debugCardRailEnabled = useGameDevStore((s) => s.debugCardRailEnabled);
  const promptActionOverride = useGameDevStore((s) => s.promptActionOverride);
  const debugViewportPreset = useGameDevStore((s) => s.debugViewportPreset);
  const showHoverAreas = useGameDevStore((s) => s.showHoverAreas);
  const showPlayerPanelBounds = useGameDevStore((s) => s.showPlayerPanelBounds);
  const showGridSkeleton = useGameDevStore((s) => s.showGridSkeleton);
  const showAttackRows = useGameDevStore((s) => s.showAttackRows);
  const squareAvatars = useGameDevStore((s) => s.squareAvatars);
  const devToolsEnabled = useGameDevStore((s) => s.devToolsEnabled);
  const resetDevSettings = useGameDevStore((s) => s.resetDevSettings);
  const counts: Record<DevWorkspace, number> = {
    card:
      activeValueCount(cardOverrides) +
      keywordCount +
      choiceCount +
      Number(debugCardEnabled) +
      Number(debugCardRailEnabled),
    player: activeValueCount(playerOverrides),
    board:
      activeValueCount(gameStateOverrides) +
      Number(showHoverAreas) +
      Number(showPlayerPanelBounds) +
      Number(showGridSkeleton) +
      Number(showAttackRows) +
      Number(squareAvatars) +
      Number(devToolsEnabled) +
      Number(debugViewportPreset !== "native"),
    prompt: promptActionOverride == null ? 0 : 1,
    stress: 0,
  };
  const activeCount = counts.card + counts.player + counts.board + counts.prompt + counts.stress;

  const searchQuery = searchQueries[workspace];
  const workspaceLabel = WORKSPACES.find(({ id }) => id === workspace)?.label ?? "dev";
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1">
      <div className="border-b border-border pb-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <FlaskConical className="h-4 w-4 text-primary" />
            <h2 className="text-ui-label font-semibold">Battlefield lab</h2>
            {activeCount > 0 ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-ui-meta font-semibold text-primary">
                {activeCount} active
              </span>
            ) : null}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            onClick={resetDevSettings}
          >
            <RotateCcw />
            Reset lab
          </Button>
        </div>

        <p className="text-ui-meta text-muted-foreground">
          Preview visuals without affecting gameplay.
        </p>
        <div className="mt-2 flex gap-1 overflow-x-auto" role="tablist" aria-label="Dev workspace">
          {WORKSPACES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={workspace === id}
              title={label}
              className={cn(
                "flex min-h-8 touch:min-h-11 touch:min-w-11 flex-1 items-center justify-center gap-1 rounded-md px-1 py-1 text-ui-label font-medium focus-visible:-outline-offset-2 focus-visible:outline-ring",
                workspace === id
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
              onClick={() => setWorkspace(id)}
            >
              <Icon className="size-4 shrink-0 @md:hidden @lg:block" />
              <span className="sr-only @md:not-sr-only">{label}</span>
              {counts[id] > 0 ? (
                <span className="min-w-4 rounded-full bg-primary/10 px-1 font-mono text-ui-meta text-primary">
                  {counts[id]}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <div className="relative mt-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={searchQuery}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !searchQuery || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              setSearchQueries((current) => ({ ...current, [workspace]: "" }));
            }}
            onChange={(event) =>
              setSearchQueries((current) => ({ ...current, [workspace]: event.target.value }))
            }
            placeholder={`Search ${workspaceLabel.toLocaleLowerCase()} controls`}
            aria-label={`Search ${workspaceLabel} controls`}
            className="pl-9"
          />
        </div>
      </div>

      <DevPanelSearchProvider query={searchQuery}>
        <div role="tabpanel" aria-label={workspaceLabel} className="divide-y divide-border">
          {workspace === "card" ? (
            <>
              <BattlefieldStyleDevControls />
              <BattlefieldKeywordDevControls />
              <DevCardLayoutControls />
              <CardBadgeDevControls />
              {import.meta.env.DEV ? <CardRailDevControls /> : null}
            </>
          ) : null}
          {workspace === "player" ? <PlayerBadgeDevControls /> : null}
          {workspace === "board" ? (
            <>
              <DevSizingControls />
              <BoardDevControls />
            </>
          ) : null}
          {workspace === "prompt" ? <PromptDevControls /> : null}
          {workspace === "stress" ? <DevStressPresets /> : null}
        </div>
      </DevPanelSearchProvider>
    </div>
  );
}
