import { Button } from "@/components/ui/button";
import { xmageApi } from "@/game/runtimeRegistry";
import type { PlayerDto } from "@/protocol/game";

interface XmageOverlayActionsTabProps {
  spectating: boolean;
  currentTurn: number;
  busy: boolean;
  players: PlayerDto[];
  allowHandRequests: boolean;
  onToggleHandRequests: (next: boolean) => void;
  onRunAction: (fn: () => Promise<void>, okMessage: string) => void;
}

export function XmageOverlayActionsTab({
  spectating,
  currentTurn,
  busy,
  players,
  allowHandRequests,
  onToggleHandRequests,
  onRunAction,
}: XmageOverlayActionsTabProps) {
  return (
    <div className="flex flex-col gap-3">
      {!spectating && (
        <div className="flex flex-col gap-1.5">
          <span className="font-medium">Rollback (Turn {currentTurn})</span>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy || currentTurn < 1}
              onClick={() =>
                onRunAction(
                  () => xmageApi.requestRollback(0),
                  "Rollback requested for start of current turn.",
                )
              }
            >
              Start of turn
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || currentTurn < 2}
              onClick={() =>
                onRunAction(
                  () => xmageApi.requestRollback(1),
                  "Rollback requested for previous turn.",
                )
              }
            >
              Previous turn
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="font-medium">Hand visibility</span>
        {players.map((player) => (
          <Button
            key={player.id}
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              onRunAction(
                () => xmageApi.requestHandPermission(player.id),
                `Asked to see ${player.name}'s hand.`,
              )
            }
          >
            Ask to see {player.name}&apos;s hand
          </Button>
        ))}
        {!spectating && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={allowHandRequests ? "selected" : "outline"}
              size="sm"
              disabled={busy}
              onClick={() => {
                const next = !allowHandRequests;
                onToggleHandRequests(next);
                onRunAction(
                  () => xmageApi.setHandPermissionAllowed(next),
                  next ? "Hand view requests enabled." : "Hand view requests blocked.",
                );
              }}
            >
              Allow requests: {allowHandRequests ? "On" : "Off"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                onRunAction(
                  () => xmageApi.revokeHandPermissions(),
                  "Revoked hand view permissions.",
                )
              }
            >
              Revoke all
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
