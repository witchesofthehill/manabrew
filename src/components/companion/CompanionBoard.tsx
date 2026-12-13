import { useEffect, useRef, useState } from "react";
import { useCompanionStore } from "@/stores/useCompanionStore";
import type { CompanionSession } from "@/stores/useCompanionStore.types";
import { FreeSeatControls } from "./FreeSeatControls";
import { FreeTile } from "./FreeTile";
import { PlayerTile } from "./PlayerTile";
import { defaultFreeTile, fitFreeTile, type FreeBoardBounds } from "./layouts/freePosition";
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

function GridBoard({ session }: { session: CompanionSession }) {
  const { slots, template } = getCompanionSlots(session.layout, session.players.length);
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
            className="min-h-40 min-w-40"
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
  const [bounds, setBounds] = useState<FreeBoardBounds | null>(null);

  useEffect(() => {
    const el = containerRef.current!;
    function measure() {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setBounds((previous) => (previous?.w === w && previous.h === h ? previous : { w, h }));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  const seats =
    bounds?.w && bounds.h
      ? session.players.map((player, index) => ({
          player,
          position: player.freeLayout
            ? fitFreeTile({ ...player.freeLayout, scale: player.freeLayout.scale ?? 1 }, bounds)
            : defaultFreeTile(index, session.players.length, bounds),
        }))
      : [];
  return (
    <div ref={containerRef} className="relative size-full overflow-clip">
      {bounds &&
        seats.map(({ player, position }) => (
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
            onMove={(next) => setFreePosition(player.id, next)}
          />
        ))}
      {bounds && seats.length > 0 && arrangement?.controlsOpen && (
        <FreeSeatControls
          seats={seats.map(({ player, position }) => ({
            id: player.id,
            name: player.name,
            position,
          }))}
          bounds={bounds}
          onChange={setFreePosition}
          onClose={arrangement.closeControls}
          returnFocus={arrangement.returnFocus}
        />
      )}
    </div>
  );
}
