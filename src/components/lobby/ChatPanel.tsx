import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ChatMessageRow } from "@/components/lobby/ChatMessageRow";
import { ReportPlayerDialog, type ReportTarget } from "@/components/lobby/ReportPlayerDialog";
import { useChatStore, type ChatEntry } from "@/stores/useChatStore";
import { useServerStore } from "@/stores/useServerStore";
import { useAuthStore } from "@/stores/useAuthStore";
import { useSignInDialog } from "@/stores/useSignInDialogStore";
import { useHubAvailable } from "@/hooks/useHubAvailable";
import { CHAT_MESSAGE_MAX_CHARS, type ChatScope, type RoomInfo } from "@/types/server";
import { cn } from "@/lib/utils";
interface ChatPanelProps {
  currentRoom: RoomInfo | null;
  currentUsername: string | null;
  disabled?: boolean;
  className?: string;
  scrollPositions?: RefObject<Partial<Record<ChatScope, number>>>;
}
const SCOPE_LABEL: Record<ChatScope, string> = {
  Room: `Table`,
  Lobby: `General`,
};
export function ChatPanel({
  currentRoom,
  currentUsername,
  disabled = false,
  className,
  scrollPositions,
}: ChatPanelProps) {
  const lobby = useChatStore((s) => s.lobby);
  const room = useChatStore((s) => s.room);
  const unread = useChatStore((s) => s.unread);
  const send = useChatStore((s) => s.send);
  const markRead = useChatStore((s) => s.markRead);
  const setActiveScope = useChatStore((s) => s.setActiveScope);
  const players = useServerStore((s) => s.players);
  const signedIn = useAuthStore((s) => s.status === "signedIn");
  const showSignIn = useSignInDialog((s) => s.show);
  const hubAvailable = useHubAvailable();
  const inRoom = currentRoom != null;
  const scope = useChatStore((s) => (inRoom ? s.selectedScope : "Lobby"));
  const setScope = useChatStore((s) => s.setSelectedScope);
  const { text: input, sending } = useChatStore((s) => s.drafts[scope]);
  const setDraft = useChatStore((s) => s.setDraft);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const entries: ChatEntry[] = scope === "Room" ? room : lobby;
  const locked = scope === "Lobby" && !signedIn;
  useEffect(() => {
    setActiveScope(scope);
    return () => setActiveScope(null);
  }, [scope, setActiveScope]);

  useEffect(() => {
    markRead(scope);
  }, [scope, entries, markRead]);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !scrollPositions) return;
    const positions = scrollPositions.current;
    if (positions[scope] != null) viewport.scrollTop = positions[scope];
    const remember = () => {
      const remaining = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
      positions[scope] = remaining <= 2 ? undefined : viewport.scrollTop;
    };
    const observer = new ResizeObserver(() => {
      if (positions[scope] == null) viewport.scrollTop = viewport.scrollHeight;
    });
    observer.observe(viewport);
    viewport.addEventListener("scroll", remember);
    return () => {
      viewport.removeEventListener("scroll", remember);
      observer.disconnect();
    };
  }, [scope, scrollPositions]);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport && scrollPositions?.current[scope] == null)
      viewport.scrollTop = viewport.scrollHeight;
  }, [entries, scope, scrollPositions]);
  function renderTab(tab: ChatScope) {
    const count = unread[tab];
    return (
      <button
        key={tab}
        type="button"
        onClick={() => setScope(tab)}
        className={cn(
          "flex items-center gap-1.5 rounded-md px-2 py-1 text-ui-label font-semibold uppercase tracking-wide touch:min-h-11 touch:min-w-11 whitespace-normal",
          scope === tab
            ? "bg-muted text-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        {SCOPE_LABEL[tab]}
        {count > 0 && tab !== scope && (
          <span className="rounded-full bg-primary px-1.5 text-ui-meta text-primary-foreground">
            {count}
          </span>
        )}
      </button>
    );
  }
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex min-h-10 flex-wrap touch:min-h-11 shrink-0 items-center gap-1 border-b px-2">
        {inRoom ? (
          <>
            {renderTab("Room")}
            {renderTab("Lobby")}
          </>
        ) : (
          <span className="px-2 text-ui-meta font-semibold uppercase tracking-wide text-muted-foreground">
            General
          </span>
        )}
      </div>
      <ScrollArea viewportRef={viewportRef} className="min-h-0 flex-1 px-3 py-2">
        <div className="space-y-2">
          {entries.length === 0 && (
            <p className="py-4 text-center text-ui-body italic text-muted-foreground">
              {scope === "Room" ? `Say hello to your table.` : `No messages yet.`}
            </p>
          )}
          {entries.map((entry, index) => {
            const previous = entries[index - 1];
            return (
              <ChatMessageRow
                key={entry.id}
                entry={entry}
                mine={entry.from === currentUsername}
                player={players.find((p) => p.username === entry.from)}
                onReport={
                  hubAvailable ? (target) => setReportTarget({ username: target.from }) : undefined
                }
                continued={
                  previous != null &&
                  !previous.system &&
                  !entry.system &&
                  previous.from === entry.from
                }
              />
            );
          })}
        </div>
      </ScrollArea>
      <form
        className="flex shrink-0 gap-1.5 px-2 pb-2 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && !locked) void send(scope);
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Input
            className="min-h-9 text-ui-input touch:min-h-11"
            placeholder={
              locked ? "" : scope === "Room" ? `Message your table…` : `Message everyone…`
            }
            value={input}
            maxLength={CHAT_MESSAGE_MAX_CHARS}
            disabled={disabled || locked}
            onChange={(event) => setDraft(scope, event.target.value)}
          />
          {locked && (
            <span className="pointer-events-none absolute inset-0 flex flex-wrap items-center gap-x-1 px-3 text-ui-label text-muted-foreground">
              <button
                type="button"
                onClick={() => showSignIn()}
                className="pointer-events-auto font-medium text-primary hover:underline touch:min-h-11 touch:min-w-11 text-ui-label whitespace-normal"
              >
                Sign in
              </button>
              <span className="ml-1">to chat in General</span>
            </span>
          )}
        </div>
        <Button
          variant="primary"
          type="submit"
          size="icon"
          className="min-h-9 w-9 shrink-0 touch:min-h-11 touch:min-w-11"
          disabled={disabled || locked || sending || !input.trim()}
          aria-label={`Send message`}
        >
          <Send className="h-4 w-4" />
        </Button>
      </form>
      <ReportPlayerDialog player={reportTarget} onClose={() => setReportTarget(null)} />
    </div>
  );
}
