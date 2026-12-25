import { useEffect, useRef, useState, type PointerEvent } from "react";
import { GripVertical, Maximize2, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCompanionStore } from "@/stores/useCompanionStore";
import type { CompanionPlayer } from "@/stores/useCompanionStore.types";
import { PlayerTile } from "./PlayerTile";
import { applySeatHandle, FreeSeatGesture, type SeatGestureMode } from "./layouts/freeSeatGesture";
import {
  freeTileSize,
  toRadians,
  type FreeBoardBounds,
  type FreeTilePosition,
} from "./layouts/freePosition";

const TAP_MAX_DURATION_MS = 220;
const TAP_MAX_MOTION_PX = 4;
const HOLD_DELAY_MS = 320;
const HOLD_INTERVAL_MS = 110;

interface FreeTileProps {
  player: CompanionPlayer;
  opponents: CompanionPlayer[];
  commanderRules: boolean;
  isActive: boolean;
  position: FreeTilePosition;
  bounds: FreeBoardBounds;
  containerRef: React.RefObject<HTMLDivElement | null>;
  arranging: boolean;
  onMove: (position: FreeTilePosition) => void;
}

type SeatProps = Omit<FreeTileProps, "arranging">;

interface LifePress {
  id: number;
  x: number;
  y: number;
  delta: -1 | 1;
  startedAt: number;
  holding: boolean;
  timeout: ReturnType<typeof setTimeout>;
  interval?: ReturnType<typeof setInterval>;
}

export function FreeTile({ arranging, ...props }: FreeTileProps) {
  return arranging ? (
    <ArrangeFreeTile key={`${props.bounds.w}:${props.bounds.h}`} {...props} />
  ) : (
    <PlayFreeTile {...props} />
  );
}

function PlayFreeTile({
  player,
  opponents,
  commanderRules,
  isActive,
  position,
  bounds,
}: SeatProps) {
  const adjustLife = useCompanionStore((s) => s.adjustLife);
  const [decTick, setDecTick] = useState(0);
  const [incTick, setIncTick] = useState(0);
  const contacts = useRef(new Set<number>());
  const press = useRef<LifePress | null>(null);

  useEffect(() => () => clearLifePress(press), []);

  function bumpLife(delta: number) {
    adjustLife(player.id, delta);
    if (delta < 0) setDecTick((tick) => tick + 1);
    else setIncTick((tick) => tick + 1);
  }

  function startLifePress(event: PointerEvent<HTMLDivElement>) {
    const { currentTarget, target, pointerId, clientX, clientY } = event;
    if (event.button !== 0 || !(target instanceof Element) || !currentTarget.contains(target)) {
      return;
    }
    const hit = target.closest("[data-companion-life-surface], [data-companion-life-readout]");
    if (!hit) return;

    currentTarget.setPointerCapture(pointerId);
    contacts.current.add(pointerId);
    if (contacts.current.size > 1 || !hit.hasAttribute("data-companion-life-surface")) {
      clearLifePress(press);
      return;
    }

    const rect = currentTarget.getBoundingClientRect();
    const angle = toRadians(position.rotation);
    const x = clientX - rect.left - rect.width / 2;
    const y = clientY - rect.top - rect.height / 2;
    const delta = x * Math.cos(angle) + y * Math.sin(angle) < 0 ? -1 : 1;
    const active: LifePress = {
      id: pointerId,
      x: clientX,
      y: clientY,
      delta,
      startedAt: Date.now(),
      holding: false,
      timeout: setTimeout(() => {
        active.holding = true;
        bumpLife(delta);
        active.interval = setInterval(() => bumpLife(delta), HOLD_INTERVAL_MS);
      }, HOLD_DELAY_MS),
    };
    press.current = active;
  }

  function endLifePress(event: PointerEvent<HTMLDivElement>) {
    contacts.current.delete(event.pointerId);
    const active = press.current;
    if (!active || active.id !== event.pointerId) return;
    clearLifePress(press);
    if (
      event.type !== "pointerup" ||
      active.holding ||
      Date.now() - active.startedAt >= TAP_MAX_DURATION_MS ||
      Math.hypot(event.clientX - active.x, event.clientY - active.y) >= TAP_MAX_MOTION_PX
    ) {
      return;
    }
    bumpLife(active.delta);
  }

  return (
    <div
      className="pointer-events-none absolute select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{
        left: position.x,
        top: position.y,
        ...freeTileSize(bounds, position.scale, position.rotation),
      }}
      data-companion-seat-id={player.id}
      role="group"
      aria-label={`${player.name} tile. Use arrow keys or plus and minus to adjust life.`}
      tabIndex={0}
      onPointerDown={startLifePress}
      onPointerMove={(event) => {
        const active = press.current;
        if (
          active?.id === event.pointerId &&
          Math.hypot(event.clientX - active.x, event.clientY - active.y) >= TAP_MAX_MOTION_PX
        ) {
          clearLifePress(press);
        }
      }}
      onPointerUp={endLifePress}
      onPointerCancel={endLifePress}
      onLostPointerCapture={endLifePress}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        let delta = 0;
        if (event.key === "ArrowLeft" || event.key === "-") delta = -1;
        else if (event.key === "ArrowRight" || event.key === "+" || event.key === "=") delta = 1;
        else if (event.key === "ArrowDown") delta = -5;
        else if (event.key === "ArrowUp") delta = 5;
        else return;
        event.preventDefault();
        bumpLife(delta);
      }}
    >
      <PlayerTile
        player={player}
        opponents={opponents}
        rotation={position.rotation}
        commanderRules={commanderRules}
        isActive={isActive}
        externalLifeInput
        externalDecTick={decTick}
        externalIncTick={incTick}
      />
    </div>
  );
}

function clearLifePress(press: React.RefObject<LifePress | null>) {
  const active = press.current;
  if (!active) return;
  clearTimeout(active.timeout);
  clearInterval(active.interval);
  press.current = null;
}

function ArrangeFreeTile({
  player,
  opponents,
  commanderRules,
  isActive,
  position,
  bounds,
  containerRef,
  onMove,
}: SeatProps) {
  const [draft, setDraft] = useState<FreeTilePosition | null>(null);
  const gesture = useRef<FreeSeatGesture | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const frame = useRef<number | null>(null);
  const preview = useRef<FreeTilePosition | undefined>(undefined);
  const current = draft ?? position;

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  function point(event: PointerEvent<HTMLDivElement>) {
    return { x: event.clientX - origin.current.x, y: event.clientY - origin.current.y };
  }

  function show(next: FreeTilePosition | undefined) {
    if (!next) return;
    preview.current = next;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (preview.current) setDraft(preview.current);
    });
  }

  function stop() {
    gesture.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    preview.current = undefined;
    setDraft(null);
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const touch = event.pointerType === "touch";
    const id = event.pointerId;
    const mode = (event.target as Element).closest<HTMLElement>("[data-seat-gesture]")?.dataset
      .seatGesture as SeatGestureMode | undefined;
    if (gesture.current) {
      if (mode || !gesture.current.addPointer(id, point(event), touch)) return;
    } else {
      const rect = containerRef.current!.getBoundingClientRect();
      origin.current = { x: rect.left, y: rect.top };
      gesture.current = new FreeSeatGesture(
        position,
        bounds,
        mode ?? "move",
        id,
        point(event),
        touch,
      );
    }
    event.currentTarget.setPointerCapture(id);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active?.hasPointer(event.pointerId)) return;
    if (event.type !== "pointerup") {
      stop();
      for (const id of active.pointerIds) {
        if (event.currentTarget.hasPointerCapture(id))
          event.currentTarget.releasePointerCapture(id);
      }
      return;
    }
    const result = active.release(event.pointerId, point(event));
    if (!result.done) {
      show(result.position);
      return;
    }
    stop();
    if (result.position) onMove(result.position);
  }

  return (
    <div
      className={cn("pointer-events-none absolute select-none", draft && "z-10")}
      style={{
        left: current.x,
        top: current.y,
        ...freeTileSize(bounds, current.scale, current.rotation),
      }}
      data-companion-seat-id={player.id}
    >
      <div className="size-full" inert>
        <PlayerTile
          player={player}
          opponents={opponents}
          rotation={current.rotation}
          commanderRules={commanderRules}
          isActive={isActive}
          externalLifeInput
        />
      </div>
      <div
        role="group"
        aria-label={`Arrange ${player.name}`}
        className="pointer-events-auto absolute inset-0 cursor-grab touch-none rounded-lg border border-dashed border-selection-border active:cursor-grabbing"
        style={{ transform: `rotate(${current.rotation}deg)` }}
        onPointerDown={start}
        onPointerMove={(event) => show(gesture.current?.move(event.pointerId, point(event)))}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      >
        <div className="absolute inset-x-0 bottom-1 hidden justify-center gap-1 any-pointer-fine:flex">
          <Button
            variant="outline"
            size="icon-sm"
            className="cursor-grab touch-none"
            aria-label={`Rotate ${player.name} by 90 degrees`}
            title="Drag to rotate or click for a quarter turn"
            data-seat-gesture="rotate"
            onClick={(event) => {
              if (event.detail === 0 && !gesture.current)
                onMove(applySeatHandle(position, bounds, "rotate"));
            }}
          >
            <RotateCw />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            className="cursor-grab touch-none"
            aria-label={`Reset ${player.name}'s seat size`}
            title="Drag to resize or click to reset size"
            data-seat-gesture="scale"
            onClick={(event) => {
              if (event.detail === 0 && !gesture.current)
                onMove(applySeatHandle(position, bounds, "scale"));
            }}
          >
            <Maximize2 />
          </Button>
          <span
            aria-hidden
            className="grid size-7 place-items-center rounded-md border border-input bg-background"
          >
            <GripVertical className="size-4" />
          </span>
        </div>
      </div>
    </div>
  );
}
