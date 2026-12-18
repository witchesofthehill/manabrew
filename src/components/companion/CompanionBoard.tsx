import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useCompanionStore } from "@/stores/useCompanionStore";
import type { CompanionSession } from "@/stores/useCompanionStore.types";
import { FreeSeatControls } from "./FreeSeatControls";
import { FreeTile } from "./FreeTile";
import { PlayerTile } from "./PlayerTile";
import {
  defaultFreeTile,
  fitFreeTile,
  fittedFreeBoardBounds,
  rebaseFreeTile,
  type FreeBoardBounds,
  type FreeTilePosition,
} from "./layouts/freePosition";
import { getCompanionSlots } from "./layouts/slots";

interface CompanionBoardProps {
  session: CompanionSession;
  arrangement?: {
    controlsOpen: boolean;
    closeControls: () => void;
    returnFocus: () => void;
  };
}

export function CompanionBoard({ session, arrangement }: CompanionBoardProps) {
  if (session.layout === "free") {
    return <FreeBoard session={session} arrangement={arrangement} />;
  }
  return <GridBoard session={session} />;
}

const COMPACT_PENTAGON_ALIGNMENT: Partial<Record<string, string>> = {
  ml: "justify-self-start",
  mr: "justify-self-end",
  bl: "justify-self-end",
  br: "justify-self-start",
};

function GridBoard({ session }: { session: CompanionSession }) {
  const { slots, template } = getCompanionSlots(session.layout, session.players.length);
  const compact = session.fitSeats === false;
  const players =
    session.gridSeatOrder?.map((id) => session.players.find((player) => player.id === id)!) ??
    session.players;
  return (
    <div
      className="companion-board-grid grid size-full gap-1 overflow-auto overscroll-contain p-1 sm:gap-2 sm:p-2 md:gap-3 md:p-3"
      style={{ gridTemplate: template }}
    >
      {players.map((player, index) => {
        const slot = slots[index];
        if (!slot) return null;
        return (
          <div
            key={player.id}
            data-companion-seat-id={player.id}
            style={{ gridArea: slot.gridArea }}
            className={cn(
              "min-h-40 min-w-40",
              compact && "size-full max-h-[13.75rem] max-w-[22.5rem] place-self-center",
              compact &&
                session.layout === "five-pentagon" &&
                COMPACT_PENTAGON_ALIGNMENT[slot.gridArea],
            )}
          >
            <PlayerTile
              player={player}
              opponents={session.players.filter((p) => p.id !== player.id)}
              rotation={slot.rotation}
              commanderRules={session.commanderRules}
              isActive={session.activePlayerId === player.id}
            />
          </div>
        );
      })}
    </div>
  );
}

function FreeBoard({ session, arrangement }: CompanionBoardProps) {
  const setFreePosition = useCompanionStore((s) => s.setFreePosition);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boardBounds, setBoardBounds] = useState<FreeBoardBounds>({ w: 0, h: 0 });
  const count = session.players.length;
  const bounds = session.fitSeats ? fittedFreeBoardBounds(boardBounds, count) : boardBounds;

  useEffect(() => {
    const el = containerRef.current!;
    function measure() {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setBoardBounds((previous) => (previous.w === w && previous.h === h ? previous : { w, h }));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  function moveSeat(id: string, position: FreeTilePosition) {
    setFreePosition(id, rebaseFreeTile(position, bounds, boardBounds));
  }

  const seats =
    bounds.w && bounds.h
      ? session.players.map((player, index) => ({
          player,
          position: player.freeLayout
            ? fitFreeTile(
                rebaseFreeTile(
                  { ...player.freeLayout, scale: player.freeLayout.scale ?? 1 },
                  boardBounds,
                  bounds,
                ),
                bounds,
              )
            : defaultFreeTile(index, count, bounds),
        }))
      : [];
  return (
    <div ref={containerRef} className="relative size-full overflow-clip">
      {seats.map(({ player, position }) => (
        <FreeTile
          key={arrangement?.controlsOpen ? `${player.id}:controls` : player.id}
          player={player}
          opponents={session.players.filter((p) => p.id !== player.id)}
          commanderRules={session.commanderRules}
          isActive={session.activePlayerId === player.id}
          position={position}
          bounds={bounds}
          containerRef={containerRef}
          arranging={Boolean(arrangement)}
          onMove={(next) => moveSeat(player.id, next)}
        />
      ))}
      {seats.length > 0 && arrangement?.controlsOpen && (
        <FreeSeatControls
          seats={seats.map(({ player, position }) => ({
            id: player.id,
            name: player.name,
            position,
          }))}
          bounds={bounds}
          onChange={moveSeat}
          onClose={arrangement.closeControls}
          returnFocus={arrangement.returnFocus}
        />
      )}
    </div>
  );
}
