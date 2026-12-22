import { Button } from "@/components/ui/button";
import { XmageSideboardPanel } from "@/components/xmage/XmageSideboardPanel";
import type { SideboardOffer } from "@/game/xmage/xmageConnectModel";

interface XmagePlaySideboardCardProps {
  sideboard: SideboardOffer;
  busy: boolean;
  onMoveCard: (instanceId: string, from: "main" | "side") => void;
  onSubmit: () => void;
}

export function XmagePlaySideboardCard({
  sideboard,
  busy,
  onMoveCard,
  onSubmit,
}: XmagePlaySideboardCardProps) {
  return (
    <div className="flex flex-col gap-3 rounded-md border p-4 text-ui-body">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">
          Sideboard — {sideboard.deckName} ({sideboard.timeLeft}s)
        </h2>
        <Button variant="selected" size="sm" disabled={busy} onClick={onSubmit}>
          Submit deck
        </Button>
      </div>
      <XmageSideboardPanel sideboard={sideboard} onMoveCard={onMoveCard} listClassName="max-h-56" />
    </div>
  );
}
