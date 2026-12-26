import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useGameUIStore } from "@/stores/useGameUIStore";
import { useIsMobileGame } from "@/hooks/useBreakpoints";
import { Eye, History, PanelRightClose } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { RightActionPanelProps } from "../game.types";
import { TAB_BUTTON_BASE, TAB_ACTIVE, TAB_INACTIVE } from "../game.styles";
import { CheckpointsPanel } from "./CheckpointsPanel";
import { GameChat, GameChatButton } from "./GameChat";
import { MatchmakingStatus } from "@/components/lobby/MatchmakingStatus";
import { useServerStore } from "@/stores/useServerStore";
import { RELAY_FEATURE } from "@/types/server";
import { GameDevPanel } from "@/components/dev/GameDevPanel";
export function RightActionPanel({
  showChat = false,
  onLeaveSpectator,
  collapsed,
  onToggleCollapse: rawToggle,
  resolvePlayerName,
  resolvePlayerColor,
  checkpoints,
  decisionHistory,
  canRequestRestore,
  onRequestRestore,
  onLeftEdgeChange,
}: RightActionPanelProps) {
  const mobile = useIsMobileGame();
  const chatAvailable = useServerStore(
    (s) => !!s.currentRoom && s.hasRelayFeature(RELAY_FEATURE.Chat),
  );
  const chatEnabled = showChat && chatAvailable;
  const storedActiveTab = useGameUIStore((s) => s.rightPanelTab);
  const activeTab =
    (storedActiveTab === "dev" && !import.meta.env.DEV) ||
    (storedActiveTab === "chat" && !chatEnabled)
      ? "journal"
      : storedActiveTab;
  const setActiveTab = useGameUIStore((s) => s.setRightPanelTab);
  const chatButton = chatEnabled ? (
    <GameChatButton
      active={!collapsed && activeTab === "chat"}
      onClick={() => {
        setActiveTab("chat");
        if (collapsed) rawToggle();
      }}
    />
  ) : null;
  const watching = onLeaveSpectator && (
    <div className="flex shrink-0 items-center gap-1 rounded-full border border-border bg-card pl-3 pr-1 text-ui-meta text-foreground">
      <span className="flex items-center gap-1.5" title="Watching · Public board only">
        <Eye className="size-4 text-primary" aria-hidden="true" />
        <span className={cn(collapsed ? "max-sm:sr-only" : "sr-only")}>Watching</span>
        <span className="sr-only">Public board only</span>
      </span>
      <Button variant="ghost" size="sm" className="rounded-full px-2" onClick={onLeaveSpectator}>
        Leave
      </Button>
    </div>
  );
  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !onLeftEdgeChange) return;
    let lastLeft: number | undefined;
    const measure = () => {
      const left = panel.getBoundingClientRect().left;
      if (left === lastLeft) return;
      lastLeft = left;
      onLeftEdgeChange(left);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    if (panel.parentElement) observer.observe(panel.parentElement);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      onLeftEdgeChange(undefined);
    };
  }, [collapsed, onLeftEdgeChange]);

  if (collapsed) {
    return (
      <div className="absolute right-[calc(0.75rem+var(--safe-area-inset-right))] top-[calc(0.75rem+var(--safe-area-inset-top))] z-50 flex max-w-[calc(100%_-_1.5rem_-_var(--safe-area-inset-left)_-_var(--safe-area-inset-right))] flex-wrap items-center justify-end gap-2">
        <MatchmakingStatus />
        {watching}
        {chatButton}
        {!mobile && checkpoints.length > 0 && (
          <button
            type="button"
            className="flex touch:min-h-11 touch:min-w-11 items-center gap-2 rounded-full border border-border/80 bg-card/95 px-3 py-2 font-game text-ui-label font-semibold text-foreground shadow-lg backdrop-blur-sm transition-colors hover:bg-accent"
            aria-label={`Open journal with ${checkpoints.length} entries`}
            onClick={() => {
              setActiveTab("journal");
              rawToggle();
            }}
          >
            <History className="h-4 w-4 text-primary" />
            Journal
            <span className="min-w-5 rounded-full bg-muted px-1.5 py-0.5 text-ui-meta font-semibold tabular-nums lining-nums text-foreground">
              {checkpoints.length}
            </span>
          </button>
        )}
      </div>
    );
  }

  return (
    <aside
      ref={panelRef}
      aria-label={
        activeTab === "chat" ? "Chat" : activeTab === "journal" ? "Journal" : "Developer tools"
      }
      className={cn(
        "absolute right-[calc(0.375rem+var(--safe-area-inset-right))] z-[9001] rounded-lg bg-card transition-[width,background-color,border-color] border border-border shadow-xl",
        activeTab === "chat"
          ? "top-[calc(0.375rem+max(var(--safe-area-inset-top),var(--visual-viewport-top)))] bottom-[calc(0.5rem+max(var(--safe-area-inset-bottom),100%_-_var(--game-prompt-top,100%),100%_-_var(--visual-viewport-top)_-_var(--visual-viewport-height)))] max-h-[32rem] max-w-80 overflow-hidden"
          : "top-[calc(0.375rem+var(--safe-area-inset-top))] bottom-[calc(0.375rem+var(--safe-area-inset-bottom))]",
        mobile
          ? "w-[calc(100vw_-_0.75rem_-_var(--safe-area-inset-left)_-_var(--safe-area-inset-right))]"
          : activeTab === "dev"
            ? "w-[calc(100vw_-_0.75rem_-_var(--safe-area-inset-left)_-_var(--safe-area-inset-right))] sm:w-[38rem]"
            : "w-80",
      )}
    >
      <div
        className={cn(
          "flex h-full min-h-0 flex-col",
          activeTab === "chat" ? "gap-1 p-2" : "gap-3 overflow-y-auto p-3",
        )}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1">
          {watching}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button
              className={cn(TAB_BUTTON_BASE, activeTab === "journal" ? TAB_ACTIVE : TAB_INACTIVE)}
              onClick={() => setActiveTab("journal")}
            >
              {watching && <History aria-hidden="true" className="mx-auto size-4" />}
              <span className={cn(watching && "sr-only")}>Journal ({checkpoints.length})</span>
            </button>
            {import.meta.env.DEV ? (
              <button
                className={cn(TAB_BUTTON_BASE, activeTab === "dev" ? TAB_ACTIVE : TAB_INACTIVE)}
                onClick={() => setActiveTab("dev")}
              >
                Dev
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {chatButton}
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 touch:min-h-11 touch:min-w-11 text-muted-foreground hover:text-foreground"
              onClick={rawToggle}
              title={`Close right panel`}
            >
              <PanelRightClose className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {activeTab === "journal" ? (
          <CheckpointsPanel
            checkpoints={checkpoints}
            decisionHistory={decisionHistory}
            canRequestRestore={canRequestRestore}
            onRequestRestore={onRequestRestore}
            resolvePlayerName={resolvePlayerName}
            resolvePlayerColor={resolvePlayerColor}
          />
        ) : activeTab === "chat" ? (
          <GameChat />
        ) : (
          <GameDevPanel />
        )}
      </div>
    </aside>
  );
}
