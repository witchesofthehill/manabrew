import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ChatEntry, LobbyTableRow } from "@/game/xmage/xmageConnectModel";
import type { SeatedTableState } from "@/views/xmage/xmagePlay.types";

interface XmageSeatedTableCardProps {
  seated: SeatedTableState;
  seatedRow: LobbyTableRow | null;
  busy: boolean;
  swapSelection: number | null;
  tableChatId: string | null;
  tableChatEntries: ChatEntry[];
  tableChatDraft: string;
  onStartMatch: () => void;
  onLeaveOrRemove: (remove: boolean) => void;
  onSeatSwap: (seatNum: number) => void;
  onTableChatDraftChange: (value: string) => void;
  onSendTableChat: () => void;
}

export function XmageSeatedTableCard({
  seated,
  seatedRow,
  busy,
  swapSelection,
  tableChatId,
  tableChatEntries,
  tableChatDraft,
  onStartMatch,
  onLeaveOrRemove,
  onSeatSwap,
  onTableChatDraftChange,
  onSendTableChat,
}: XmageSeatedTableCardProps) {
  return (
    <div className="flex flex-col gap-3 rounded-md border p-4 text-ui-body">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">{seated.name}</h2>
          <p className="text-muted-foreground">
            {seated.gameType} · {seated.deckType}
          </p>
        </div>
        <div className="flex gap-2">
          {seated.owner && (
            <Button variant="selected" size="sm" disabled={busy} onClick={onStartMatch}>
              Start match
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onLeaveOrRemove(seated.owner)}
          >
            {seated.owner ? "Remove table" : "Leave table"}
          </Button>
        </div>
      </div>
      {seatedRow && (
        <ul className="flex flex-col gap-1">
          {seatedRow.seatsDetail.map((seat) => (
            <li
              key={seat.seatNum}
              className="flex items-center justify-between rounded-md border px-3 py-2"
            >
              <span>
                Seat {seat.seatNum + 1}: {seat.playerName || "(open)"} · {seat.playerType}
              </span>
              {seated.owner && (
                <Button
                  variant={swapSelection === seat.seatNum ? "selected" : "outline"}
                  size="sm"
                  disabled={busy}
                  onClick={() => onSeatSwap(seat.seatNum)}
                >
                  {swapSelection === seat.seatNum ? "Pick seat" : "Swap"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {tableChatId && (
        <div className="flex flex-col gap-2">
          <div className="max-h-36 overflow-y-auto rounded-md border p-2">
            {tableChatEntries.length === 0 && (
              <p className="text-muted-foreground">No messages in this table yet.</p>
            )}
            {tableChatEntries.map((entry, idx) => (
              <div key={`tc-${idx}`}>
                <span className="font-medium">{entry.username || "Server"}: </span>
                <span>{entry.message}</span>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Input
              value={tableChatDraft}
              placeholder="Message table..."
              onChange={(e) => onTableChatDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onSendTableChat();
              }}
            />
            <Button variant="outline" size="sm" onClick={onSendTableChat}>
              Send
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
