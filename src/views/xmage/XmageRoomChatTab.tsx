import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ChatEntry } from "@/game/xmage/xmageConnectModel";

interface XmageRoomChatTabProps {
  entries: ChatEntry[];
  roomUsers: string[];
  roomChatId: string | null;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
}

export function XmageRoomChatTab({
  entries,
  roomUsers,
  roomChatId,
  draft,
  onDraftChange,
  onSend,
}: XmageRoomChatTabProps) {
  return (
    <div className="grid gap-3 text-ui-body md:grid-cols-3">
      <div className="flex flex-col gap-2 md:col-span-2">
        <div className="max-h-64 overflow-y-auto rounded-md border p-2">
          {entries.length === 0 && <p className="text-muted-foreground">No messages yet.</p>}
          {entries.map((entry, idx) => (
            <div key={`rc-${idx}`}>
              <span className="font-medium">{entry.username || "Server"}: </span>
              <span>{entry.message}</span>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            value={draft}
            disabled={!roomChatId}
            placeholder="Message room..."
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSend();
            }}
          />
          <Button variant="outline" size="sm" disabled={!roomChatId} onClick={onSend}>
            Send
          </Button>
        </div>
      </div>
      <div className="rounded-md border p-2">
        <h3 className="mb-1 font-medium">Users ({roomUsers.length})</h3>
        <ul className="max-h-64 overflow-y-auto">
          {roomUsers.map((user) => (
            <li key={user} className="truncate py-0.5">
              {user}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
