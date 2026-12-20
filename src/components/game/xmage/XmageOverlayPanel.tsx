import { Button } from "@/components/ui/button";
import { XmageOverlayActionsTab } from "@/components/game/xmage/XmageOverlayActionsTab";
import { XmageOverlayChatTab } from "@/components/game/xmage/XmageOverlayChatTab";
import type { ChatEntry } from "@/game/xmage/xmageConnectModel";
import { plainText } from "@/game/xmage/xmagePrompts";
import type { PlayerDto } from "@/protocol/game";

export type OverlayPanelTab = "chat" | "log" | "actions";

interface XmageOverlayPanelProps {
  tab: OverlayPanelTab;
  onSelectTab: (tab: OverlayPanelTab) => void;
  onClose: () => void;
  talkMessages: ChatEntry[];
  logMessages: ChatEntry[];
  chatId: string | null;
  draft: string;
  onDraftChange: (value: string) => void;
  onSendChat: () => void;
  spectating: boolean;
  currentTurn: number;
  busy: boolean;
  players: PlayerDto[];
  allowHandRequests: boolean;
  onToggleHandRequests: (next: boolean) => void;
  onRunAction: (fn: () => Promise<void>, okMessage: string) => void;
}

export function XmageOverlayPanel({
  tab,
  onSelectTab,
  onClose,
  talkMessages,
  logMessages,
  chatId,
  draft,
  onDraftChange,
  onSendChat,
  spectating,
  currentTurn,
  busy,
  players,
  allowHandRequests,
  onToggleHandRequests,
  onRunAction,
}: XmageOverlayPanelProps) {
  return (
    <aside className="fixed left-3 top-12 z-40 flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-2 rounded-md border border-border bg-card p-3 text-ui-body text-foreground shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1">
          <Button
            variant={tab === "chat" ? "selected" : "outline"}
            size="sm"
            onClick={() => onSelectTab("chat")}
          >
            Chat
          </Button>
          <Button
            variant={tab === "log" ? "selected" : "outline"}
            size="sm"
            onClick={() => onSelectTab("log")}
          >
            Log
          </Button>
          <Button
            variant={tab === "actions" ? "selected" : "outline"}
            size="sm"
            onClick={() => onSelectTab("actions")}
          >
            Actions
          </Button>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>

      {tab === "chat" && (
        <XmageOverlayChatTab
          messages={talkMessages}
          chatId={chatId}
          draft={draft}
          onDraftChange={onDraftChange}
          onSend={onSendChat}
        />
      )}

      {tab === "log" && (
        <div className="max-h-64 min-h-24 overflow-y-auto rounded border border-border bg-background p-2 text-ui-meta">
          {logMessages.length === 0 && (
            <p className="text-muted-foreground">No game log messages yet.</p>
          )}
          {logMessages.map((entry, idx) => (
            <div key={`gm-log-${idx}`} className="break-words py-0.5">
              {plainText(entry.message)}
            </div>
          ))}
        </div>
      )}

      {tab === "actions" && (
        <XmageOverlayActionsTab
          spectating={spectating}
          currentTurn={currentTurn}
          busy={busy}
          players={players}
          allowHandRequests={allowHandRequests}
          onToggleHandRequests={onToggleHandRequests}
          onRunAction={onRunAction}
        />
      )}
    </aside>
  );
}
