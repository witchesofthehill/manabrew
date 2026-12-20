import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ChatEntry } from "@/game/xmage/xmageConnectModel";
import { plainText } from "@/game/xmage/xmagePrompts";

interface XmageOverlayChatTabProps {
  messages: ChatEntry[];
  chatId: string | null;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
}

export function XmageOverlayChatTab({
  messages,
  chatId,
  draft,
  onDraftChange,
  onSend,
}: XmageOverlayChatTabProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="max-h-56 min-h-24 overflow-y-auto rounded border border-border bg-background p-2">
        {messages.length === 0 && <p className="text-muted-foreground">No chat messages yet.</p>}
        {messages.map((entry, idx) => (
          <div key={`gm-chat-${idx}`} className="break-words py-0.5">
            <span className="font-medium">{entry.username || "Player"}: </span>
            <span>{plainText(entry.message)}</span>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Input
          value={draft}
          disabled={!chatId}
          placeholder={chatId ? "Message game..." : "Chat unavailable"}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSend();
          }}
        />
        <Button variant="outline" size="sm" disabled={!chatId} onClick={onSend}>
          Send
        </Button>
      </div>
    </div>
  );
}
