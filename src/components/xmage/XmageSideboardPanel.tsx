import type { SideboardOffer } from "@/game/xmage/xmageConnectModel";
import { plainText } from "@/game/xmage/xmagePrompts";
import { cn } from "@/lib/utils";

interface XmageSideboardPanelProps {
  sideboard: SideboardOffer;
  onMoveCard: (instanceId: string, from: "main" | "side") => void;
  listClassName?: string;
}

export function XmageSideboardPanel({
  sideboard,
  onMoveCard,
  listClassName,
}: XmageSideboardPanelProps) {
  return (
    <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-2">
      <div className="flex min-h-0 flex-col">
        <h3 className="mb-1 font-medium">Maindeck ({sideboard.maindeck.length})</h3>
        <ul
          className={cn(
            "max-h-80 overflow-y-auto rounded-md border border-border bg-background p-2",
            listClassName,
          )}
        >
          {sideboard.maindeck.map((card) => (
            <li key={card.instanceId}>
              <button
                type="button"
                className="w-full rounded px-2 py-1 text-left hover:bg-muted"
                onClick={() => onMoveCard(card.instanceId, "main")}
              >
                {plainText(card.name)}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex min-h-0 flex-col">
        <h3 className="mb-1 font-medium">Sideboard ({sideboard.sideboard.length})</h3>
        <ul
          className={cn(
            "max-h-80 overflow-y-auto rounded-md border border-border bg-background p-2",
            listClassName,
          )}
        >
          {sideboard.sideboard.map((card) => (
            <li key={card.instanceId}>
              <button
                type="button"
                className="w-full rounded px-2 py-1 text-left hover:bg-muted"
                onClick={() => onMoveCard(card.instanceId, "side")}
              >
                {plainText(card.name)}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
