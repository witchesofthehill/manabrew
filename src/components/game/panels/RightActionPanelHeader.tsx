import type { KeyboardEvent } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useGameUIStore } from "@/stores/useGameUIStore";
import { TAB_ACTIVE, TAB_BUTTON_BASE, TAB_INACTIVE } from "../game.styles";

type Tab = ReturnType<typeof useGameUIStore.getState>["rightPanelTab"];

interface HeaderProps {
  activeTab: Tab;
  chatEnabled: boolean;
  unread: number;
  count: number;
  expanded: boolean;
  onClose: () => void;
}

function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
  const tabs = event.currentTarget.children;
  const index = Array.prototype.indexOf.call(tabs, event.target);
  let next: number;
  switch (event.key) {
    case "ArrowRight":
      next = (index + 1) % tabs.length;
      break;
    case "ArrowLeft":
      next = (index + tabs.length - 1) % tabs.length;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = tabs.length - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  const target = tabs[next] as HTMLButtonElement;
  target.focus();
  target.click();
}

export function RightActionPanelHeader({
  activeTab,
  chatEnabled,
  unread,
  count,
  expanded,
  onClose,
}: HeaderProps) {
  const setTab = useGameUIStore((s) => s.setRightPanelTab);
  const toggleSize = useGameUIStore((s) => s.toggleActionPanelSize);
  const sizeLabel = expanded ? "Use compact panel" : "Expand panel";

  function tab(id: Tab, label: string) {
    const active = activeTab === id;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        aria-controls="right-panel-body"
        id={`right-panel-${id}`}
        className={cn(
          TAB_BUTTON_BASE,
          "mb-0 flex shrink-0 items-center justify-center gap-1 px-1.5 @xs:px-2 focus-visible:-outline-offset-2 focus-visible:outline-ring transition-none",
          active ? TAB_ACTIVE : TAB_INACTIVE,
        )}
        onClick={() => setTab(id)}
      >
        {label}
        {id === "chat" && unread > 0 && (
          <span
            className="rounded-full bg-primary px-1.5 text-ui-meta tabular-nums text-primary-foreground"
            aria-label={`${unread} unread messages`}
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
        {id === "journal" && count > 0 && (
          <span className="hidden text-ui-meta tabular-nums @xs:block">{count}</span>
        )}
      </button>
    );
  }

  return (
    <div className="flex shrink-0 items-center border-b border-border px-1 @xs:px-2">
      <div
        className="flex min-w-0 flex-1 self-stretch overflow-x-auto"
        role="tablist"
        aria-label="Game tools"
        onKeyDown={navigateTabs}
      >
        {chatEnabled && tab("chat", "Chat")}
        {tab("journal", "Journal")}
        {import.meta.env.DEV && tab("dev", "Dev")}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label={sizeLabel}
        title={sizeLabel}
        onClick={toggleSize}
      >
        {expanded ? <Minimize2 /> : <Maximize2 />}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label="Close panel"
        title="Close panel"
        onClick={onClose}
      >
        <X />
      </Button>
    </div>
  );
}
