import { Loader2, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TopBarStatus } from "@/components/layout/TopBarStatus";
import { MatchFoundDialog } from "@/components/lobby/MatchFoundDialog";
import { MatchmakingSearchDetails } from "@/components/lobby/MatchmakingSearchDetails";
import { localGameActive } from "@/lib/localGamePresence";
import { formatElapsed } from "@/lib/elapsed";
import { useGameStore } from "@/stores/useGameStore";
import { useMatchmakingStore } from "@/stores/useMatchmakingStore";
import type { MatchProposalPayload, TableCallPayload } from "@/types/server";

async function joinMatch(
  invitation: MatchProposalPayload | TableCallPayload | null,
  deckIndex: number,
) {
  const { proposal, tableCall, proposalExpiresAt, tableCallExpiresAt } =
    useMatchmakingStore.getState();
  if (!invitation || invitation !== (proposal ?? tableCall)) return;
  const expiresAt = proposal ? proposalExpiresAt : tableCallExpiresAt;
  if (!expiresAt || Date.now() >= expiresAt) return;
  if (localGameActive()) await useGameStore.getState().endGame();
  const current = useMatchmakingStore.getState();
  if (proposal && current.proposal === proposal) await current.acceptMatch(deckIndex);
  else if (tableCall && current.tableCall === tableCall)
    await current.answerTableCall(true, deckIndex);
}

export function MatchmakingStatus() {
  const state = useMatchmakingStore();
  const gameActive = useGameStore((s) => s.isGameActive);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const handleOpenChange = useCallback((next: boolean) => {
    const { offer, dismissOffer } = useMatchmakingStore.getState();
    if (next && offer) dismissOffer();
    setOpen(next);
  }, []);
  const { phase, proposal, tableCall, queuedAt, proposalExpiresAt, tableCallExpiresAt } = state;
  const active = phase !== "idle" && phase !== "matched";
  const invitation = proposal ?? tableCall;
  const expiresAt = proposal ? proposalExpiresAt : tableCallExpiresAt;

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);

  if (!active) return null;

  const hasOptions = !!state.offer || state.botFillOffer !== null;
  const elapsed = formatElapsed(queuedAt, now);
  const searching = !invitation && phase !== "preparing" && phase !== "joining";
  const label =
    phase === "preparing"
      ? "Checking decks"
      : phase === "joining"
        ? "Joining"
        : invitation
          ? "Match found"
          : `Searching · ${elapsed}`;
  const title =
    phase === "preparing"
      ? "Checking your deck brackets"
      : phase === "joining"
        ? "Joining your table"
        : "Searching for a Commander game";

  function run(action: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    void action()
      .catch((error: unknown) =>
        toast.error(
          error instanceof Error ? error.message : "Could not update your search. Try again.",
        ),
      )
      .finally(() => setPending(false));
  }

  return (
    <>
      <TopBarStatus
        id="matchmaking-status"
        title={title}
        label={label}
        shortLabel={searching ? elapsed : undefined}
        icon={
          invitation ? <Users /> : <Loader2 className="animate-spin motion-reduce:animate-none" />
        }
        highlighted={!!invitation}
        badge={hasOptions}
        open={open && !invitation}
        onOpenChange={handleOpenChange}
      >
        <p className="flex items-center gap-2 text-ui-body font-semibold">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />
          {title}
        </p>
        {phase === "queued" && <MatchmakingSearchDetails run={run} pending={pending} />}
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(state.leave)}>
            Cancel search
          </Button>
        </div>
      </TopBarStatus>
      {invitation && expiresAt && (
        <MatchFoundDialog
          invitation={invitation}
          expiresAt={expiresAt}
          now={now}
          inSolo={gameActive && localGameActive()}
          pending={pending}
          onAccept={(deckIndex) => run(() => joinMatch(invitation, deckIndex))}
          onDecline={() =>
            run(() => (proposal ? state.declineMatch() : state.answerTableCall(false)))
          }
        />
      )}
    </>
  );
}
