import {
  Activity,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Eye, History } from "lucide-react";
import { GameDevPanel } from "@/components/dev/GameDevPanel";
import { MatchmakingStatus } from "@/components/lobby/MatchmakingStatus";
import { Button } from "@/components/ui/button";
import { useIsMobileGame } from "@/hooks/useBreakpoints";
import { cn } from "@/lib/utils";
import { registerEscapeHandler } from "@/lib/escapeKey";
import { animationsEnabled, subscribeAnimationsEnabled } from "@/pixi/effects/enabled";
import { useChatStore } from "@/stores/useChatStore";
import { useGameUIStore } from "@/stores/useGameUIStore";
import { useServerStore } from "@/stores/useServerStore";
import { RELAY_FEATURE, type ChatScope } from "@/types/server";
import type { RightActionPanelProps } from "../game.types";
import { RightActionPanelHeader } from "./RightActionPanelHeader";
import { CheckpointsPanel } from "./CheckpointsPanel";
import { GameChat, GameChatButton } from "./GameChat";

const MIN_PANEL_BODY_HEIGHT = 168;

function RetainedTab({ active, children }: { active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active);
  if (!visited && active) setVisited(true);
  if (!visited) return null;
  return <Activity mode={active ? "visible" : "hidden"}>{children}</Activity>;
}

export function RightActionPanel({
  showChat = false,
  onLeaveSpectator,
  collapsed,
  onToggleCollapse,
  onLeftEdgeChange,
  ...journal
}: RightActionPanelProps) {
  const mobile = useIsMobileGame();
  const chatEnabled = useServerStore(
    (s) => showChat && !!s.currentRoom && s.hasRelayFeature(RELAY_FEATURE.Chat),
  );
  const unread = useChatStore((s) => s.unread.Room + s.unread.Lobby);
  const selected = useGameUIStore((s) => s.rightPanelTab);
  const setTab = useGameUIStore((s) => s.setRightPanelTab);
  const expanded = useGameUIStore((s) => s.actionPanelExpanded);
  const animate = useSyncExternalStore(subscribeAnimationsEnabled, animationsEnabled);
  const activeTab =
    (selected === "dev" && !import.meta.env.DEV) || (selected === "chat" && !chatEnabled)
      ? "journal"
      : selected;
  const count = journal.checkpoints.length;
  const panelRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const chatPositions = useRef<Partial<Record<ChatScope, number>>>({});
  const [fits, setFits] = useState<boolean | null>(null);

  const close = useCallback(() => {
    const panel = panelRef.current;
    if (!panel || panel.inert) return;
    if (!animationsEnabled()) return onToggleCollapse();
    panel.inert = true;
    panel.animate([{ translate: "0" }, { translate: "calc(100% + 1rem)" }], {
      duration: 120,
      easing: "ease-in",
      fill: "forwards",
    }).onfinish = () => {
      if (panel.isConnected) onToggleCollapse();
    };
  }, [onToggleCollapse]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const body = bodyRef.current;
    if (!panel || !body) return;
    let lastLeft: number | undefined;
    const measure = () => {
      if (panel.clientHeight < body.offsetTop) {
        useGameUIStore.getState().setActionPanelCollapsed(true);
        return;
      }
      const fitsBody = body.clientHeight >= MIN_PANEL_BODY_HEIGHT;
      if (fitsBody || !body.contains(document.activeElement)) setFits(fitsBody);
      const left = panel.getBoundingClientRect().left;
      if (left === lastLeft) return;
      lastLeft = left;
      onLeftEdgeChange?.(left);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    observer.observe(panel);
    observer.observe(panel.parentElement!);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      onLeftEdgeChange?.(undefined);
      setFits(null);
    };
  }, [collapsed, onLeftEdgeChange]);

  useLayoutEffect(() => {
    if (collapsed) return;
    return registerEscapeHandler({
      priority: "shortcut",
      scope: () => panelRef.current,
      handle: (event) => {
        if (event.target !== document.body && !panelRef.current?.contains(event.target as Node))
          return false;
        close();
        return true;
      },
    });
  }, [collapsed, close]);

  const watching = onLeaveSpectator && (
    <div className="pointer-events-auto flex shrink-0 items-center gap-1 rounded-full border border-border bg-card pl-3 pr-1 text-ui-meta text-foreground">
      <span className="flex items-center gap-1.5" title="Watching · Public board only">
        <Eye className="size-4 text-primary" aria-hidden="true" />
        <span className="max-sm:sr-only">Watching</span>
        <span className="sr-only">Public board only</span>
      </span>
      <Button variant="ghost" size="sm" className="rounded-full px-2" onClick={onLeaveSpectator}>
        Leave
      </Button>
    </div>
  );

  if (collapsed) {
    return (
      <div className="absolute right-[calc(0.75rem+var(--safe-area-inset-right))] top-[calc(0.75rem+var(--safe-area-inset-top))] z-50 flex max-w-[calc(100%_-_1.5rem_-_var(--safe-area-inset-left)_-_var(--safe-area-inset-right))] flex-wrap items-center justify-end gap-2">
        <MatchmakingStatus />
        {watching}
        {chatEnabled && (
          <GameChatButton
            unread={unread}
            onClick={() => {
              setTab("chat");
              onToggleCollapse();
            }}
          />
        )}
        {!mobile && count > 0 && (
          <Button
            variant="outline"
            className="rounded-full bg-card shadow-lg"
            aria-label={`Open journal with ${count} entries`}
            onClick={() => {
              setTab("journal");
              onToggleCollapse();
            }}
          >
            <History className="size-4" /> Journal
            <span className="text-ui-meta tabular-nums">{count}</span>
          </Button>
        )}
      </div>
    );
  }

  const visible = fits || expanded;
  return (
    <div
      className={cn(
        "pointer-events-none absolute z-[9001] flex flex-col items-end gap-2 left-[calc(0.375rem+max(var(--safe-area-inset-left),var(--visual-viewport-left)))] right-[calc(0.375rem+max(var(--safe-area-inset-right),100%_-_var(--visual-viewport-left)_-_var(--visual-viewport-width)))] top-[calc(0.375rem+max(var(--safe-area-inset-top),var(--visual-viewport-top)))]",
        expanded
          ? "bottom-[calc(0.375rem+max(var(--safe-area-inset-bottom),100%_-_var(--visual-viewport-top)_-_var(--visual-viewport-height)))]"
          : "bottom-[calc(0.5rem+max(var(--safe-area-inset-bottom),100%_-_var(--game-prompt-top,100%),100%_-_var(--visual-viewport-top)_-_var(--visual-viewport-height)))]",
      )}
    >
      {watching}
      <aside
        ref={panelRef}
        aria-label="Game tools"
        className={cn(
          "@container relative pointer-events-auto flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl",
          expanded ? "max-h-dvh max-w-[37.5rem]" : "max-h-[32.5rem] max-w-[22.5rem]",
          animate &&
            "motion-safe:transition-[max-width,max-height,translate] duration-150 ease-out starting:motion-safe:-translate-y-2",
        )}
      >
        <RightActionPanelHeader
          activeTab={activeTab}
          chatEnabled={chatEnabled}
          unread={unread}
          count={count}
          expanded={expanded}
          onClose={close}
        />
        <div
          ref={bodyRef}
          id="right-panel-body"
          role="tabpanel"
          aria-labelledby={`right-panel-${activeTab}`}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-2"
        >
          {!visible && fits === false && (
            <p className="px-2 text-ui-meta text-muted-foreground">
              Expand the panel for more space.
            </p>
          )}
          {visible && activeTab === "chat" && <GameChat scrollPositions={chatPositions} />}
          <RetainedTab active={visible && activeTab === "journal"}>
            <CheckpointsPanel {...journal} />
          </RetainedTab>
          {import.meta.env.DEV && (
            <RetainedTab active={visible && activeTab === "dev"}>
              <GameDevPanel />
            </RetainedTab>
          )}
        </div>
      </aside>
    </div>
  );
}
