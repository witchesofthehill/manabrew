import { Modal } from "@/components/game/modals/Modal";
import { Button } from "@/components/ui/button";
import { XmageSideboardPanel } from "@/components/xmage/XmageSideboardPanel";
import type { SideboardOffer } from "@/game/xmage/xmageConnectModel";

interface XmageSideboardModalProps {
  sideboard: SideboardOffer;
  busy: boolean;
  onMoveCard: (instanceId: string, from: "main" | "side") => void;
  onSubmit: () => void;
}

export function XmageSideboardModal({
  sideboard,
  busy,
  onMoveCard,
  onSubmit,
}: XmageSideboardModalProps) {
  return (
    <Modal ariaLabel={`Sideboard — ${sideboard.deckName}`}>
      <Modal.Header>
        <h2 className="font-semibold">
          Sideboard — {sideboard.deckName} ({sideboard.timeLeft}s)
        </h2>
      </Modal.Header>
      <Modal.Body className="flex flex-col">
        <XmageSideboardPanel sideboard={sideboard} onMoveCard={onMoveCard} />
      </Modal.Body>
      <Modal.Footer>
        <Button variant="selected" size="sm" disabled={busy} onClick={onSubmit}>
          Submit deck
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
