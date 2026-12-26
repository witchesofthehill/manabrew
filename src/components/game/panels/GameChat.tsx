import { MessageSquare } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useGameUIStore } from "@/stores/useGameUIStore";
import { Button } from "@/components/ui/button";
import { ChatPanel } from "@/components/lobby/ChatPanel";
import { useChatStore } from "@/stores/useChatStore";
import { useServerStore } from "@/stores/useServerStore";

export function GameChatButton({
  active = false,
  onClick,
}: {
  active?: boolean;
  onClick: () => void;
}) {
  const unread = useChatStore((s) => s.unread.Room + s.unread.Lobby);

  return (
    <Button
      variant={active ? "selected" : "outline"}
      size="icon"
      className="relative h-10 w-10 shrink-0 touch:min-h-11 touch:min-w-11 rounded-full shadow-lg backdrop-blur-sm"
      aria-label={unread > 0 ? `Open chat, ${unread} unread messages` : "Open chat"}
      aria-pressed={active}
      title="Open chat"
      onClick={onClick}
    >
      <MessageSquare className="h-4 w-4" />
      {unread > 0 && (
        <span
          aria-hidden="true"
          className="absolute -right-1 -top-1 min-w-5 rounded-full bg-primary px-1.5 text-ui-meta text-primary-foreground"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Button>
  );
}

const MIN_CHAT_BODY_HEIGHT = 144;

export function GameChat() {
  const currentRoom = useServerStore((s) => s.currentRoom);
  const username = useServerStore((s) => s.username);
  const connected = useServerStore((s) => s.connected);
  const collapse = useGameUIStore((s) => s.setActionPanelCollapsed);
  const body = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);

  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height < MIN_CHAT_BODY_HEIGHT) collapse(true);
      else setFits(true);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [collapse]);

  if (!currentRoom) return null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <p className="shrink-0 px-2 text-ui-meta text-muted-foreground">
        Chat is monitored. Keep it respectful.
      </p>
      <div ref={body} className="min-h-0 flex-1">
        {fits && (
          <ChatPanel
            key={currentRoom.room_id}
            currentRoom={currentRoom}
            currentUsername={username}
            disabled={!connected}
            className="h-full"
          />
        )}
      </div>
    </div>
  );
}
