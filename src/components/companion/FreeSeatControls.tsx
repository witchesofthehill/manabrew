import { useState } from "react";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  defaultFreeTile,
  FREE_SEAT_MAX_SCALE,
  FREE_SEAT_MIN_SCALE,
  freeTileCenter,
  placeFreeTile,
  type FreeBoardBounds,
  type FreeTilePosition,
} from "./layouts/freePosition";

interface FreeSeatControlsProps {
  seats: { id: string; name: string; position: FreeTilePosition }[];
  bounds: FreeBoardBounds;
  onChange: (id: string, position: FreeTilePosition) => void;
  onClose: () => void;
  returnFocus: () => void;
}

const percent = (part: number, whole: number) => Number(((part / whole) * 100).toFixed(2));

export function FreeSeatControls({
  seats,
  bounds,
  onChange,
  onClose,
  returnFocus,
}: FreeSeatControlsProps) {
  const [selectedId, setSelectedId] = useState(seats[0].id);
  const index = Math.max(
    0,
    seats.findIndex((seat) => seat.id === selectedId),
  );
  const { id, position } = seats[index];
  const center = freeTileCenter(position, bounds);

  function apply(next: FreeTilePosition) {
    onChange(id, next);
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Seat controls</DialogTitle>
          <DialogDescription>
            Choose any player to position their seat without dragging.
          </DialogDescription>
        </DialogHeader>
        <AppSelect aria-label="Player" value={id} onValueChange={setSelectedId}>
          {seats.map((seat) => (
            <AppSelectOption key={seat.id} value={seat.id}>
              {seat.name}
            </AppSelectOption>
          ))}
        </AppSelect>
        <form
          key={id}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            apply(
              placeFreeTile(
                {
                  x: (Number(data.get("x")) / 100) * bounds.w,
                  y: (Number(data.get("y")) / 100) * bounds.h,
                },
                bounds,
                Number(data.get("size")) / 100,
                Number(data.get("rotation")),
              ),
            );
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <SeatNumber
              label="Center from left (%)"
              name="x"
              value={percent(center.x, bounds.w)}
              max={100}
            />
            <SeatNumber
              label="Center from top (%)"
              name="y"
              value={percent(center.y, bounds.h)}
              max={100}
            />
            <SeatNumber
              label="Size (%)"
              name="size"
              value={percent(position.scale, 1)}
              min={Math.round(FREE_SEAT_MIN_SCALE * 100)}
              max={FREE_SEAT_MAX_SCALE * 100}
            />
            <SeatNumber
              label="Rotation (°)"
              name="rotation"
              value={Number(((position.rotation + 360) % 360).toFixed(2))}
              max={360}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => apply(defaultFreeTile(index, seats.length, bounds))}
            >
              Reset seat
            </Button>
            <Button type="submit" variant="primary">
              Apply position
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SeatNumber({
  label,
  name,
  value,
  min = 0,
  max,
}: {
  label: string;
  name: string;
  value: number;
  min?: number;
  max: number;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-ui-label">
      {label}
      <Input
        type="number"
        inputMode="decimal"
        name={name}
        defaultValue={value}
        min={min}
        max={max}
        step="any"
        required
      />
    </label>
  );
}
