import {
  clampFreeTileScale,
  freeTileCenter,
  nextQuarterTurn,
  normalizeRotation,
  placeFreeTile,
  toRadians,
  type FreeBoardBounds,
  type FreeTilePosition,
} from "./freePosition";

export type SeatGestureMode = "move" | "rotate" | "scale";

interface Point {
  x: number;
  y: number;
}

interface Contact {
  id: number;
  point: Point;
}

const DRAG_SLOP = 4;
const MIN_SPAN_PX = 8;
const ROTATION_SLOP_DEGREES = 2;
const SNAP_DEGREES = 5;

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function distance(a: Point, b: Point) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function angle(a: Point, b: Point) {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

export class FreeSeatGesture {
  #first: Contact;
  #second: Contact | undefined;
  #position: FreeTilePosition;
  #baseline: { position: FreeTilePosition; anchor: Point; distance: number; angle: number };
  #moved = false;
  #rotated = false;
  #bounds: FreeBoardBounds;
  #mode: SeatGestureMode;
  #touch: boolean;

  constructor(
    position: FreeTilePosition,
    bounds: FreeBoardBounds,
    mode: SeatGestureMode,
    id: number,
    point: Point,
    touch: boolean,
  ) {
    this.#first = { id, point };
    this.#position = position;
    this.#bounds = bounds;
    this.#mode = mode;
    this.#touch = touch;
    const center = freeTileCenter(position, bounds);
    this.#baseline = {
      position,
      anchor: point,
      distance: Math.max(MIN_SPAN_PX, distance(center, point)),
      angle: angle(center, point),
    };
  }

  get pointerIds() {
    return this.#second ? [this.#first.id, this.#second.id] : [this.#first.id];
  }

  hasPointer(id: number) {
    return this.#first.id === id || this.#second?.id === id;
  }

  addPointer(id: number, point: Point, touch: boolean) {
    if (this.#mode !== "move" || !this.#touch || !touch || this.#second || this.hasPointer(id)) {
      return false;
    }
    this.#second = { id, point };
    this.#baseline = {
      position: this.#position,
      anchor: midpoint(this.#first.point, point),
      distance: Math.max(MIN_SPAN_PX, distance(this.#first.point, point)),
      angle: angle(this.#first.point, point),
    };
    return true;
  }

  move(id: number, point: Point): FreeTilePosition | undefined {
    const contact = this.#first.id === id ? this.#first : this.#second;
    if (contact?.id !== id) return;
    contact.point = point;

    const base = this.#baseline;
    const center = freeTileCenter(base.position, this.#bounds);
    let anchor = this.#first.point;
    let scale = base.position.scale;
    let delta = 0;
    let motion = distance(anchor, base.anchor);

    if (this.#second) {
      const other = this.#second.point;
      const span = Math.max(MIN_SPAN_PX, distance(anchor, other));
      delta = normalizeRotation(angle(anchor, other) - base.angle);
      anchor = midpoint(anchor, other);
      scale = clampFreeTileScale(scale * (span / base.distance));
      motion = Math.max(
        distance(anchor, base.anchor),
        Math.abs(span - base.distance),
        Math.abs(toRadians(delta)) * base.distance,
      );
    } else if (this.#mode === "scale") {
      const span = Math.max(MIN_SPAN_PX, distance(center, anchor));
      scale = clampFreeTileScale(scale * (span / base.distance));
    } else if (this.#mode === "rotate") {
      delta = normalizeRotation(angle(center, anchor) - base.angle);
    }
    if (!this.#moved && motion < DRAG_SLOP) return;
    this.#moved = true;
    this.#rotated ||= Math.abs(delta) >= ROTATION_SLOP_DEGREES;

    if (this.#second) {
      const ratio = scale / base.position.scale;
      const radians = toRadians(delta);
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const x = (center.x - base.anchor.x) * ratio;
      const y = (center.y - base.anchor.y) * ratio;
      center.x = anchor.x + x * cos - y * sin;
      center.y = anchor.y + x * sin + y * cos;
    } else if (this.#mode === "move") {
      center.x += anchor.x - base.anchor.x;
      center.y += anchor.y - base.anchor.y;
    }
    this.#position = placeFreeTile(center, this.#bounds, scale, base.position.rotation + delta);
    return this.#position;
  }

  release(id: number, point: Point) {
    this.move(id, point);
    if (this.#second) {
      if (this.#first.id === id) this.#first = this.#second;
      this.#second = undefined;
      this.#baseline = {
        position: this.#position,
        anchor: this.#first.point,
        distance: 0,
        angle: 0,
      };
      return { done: false, position: this.#moved ? this.#position : undefined } as const;
    }

    let position: FreeTilePosition | undefined;
    if (this.#moved) {
      position = this.#position;
      const quarterTurn = Math.round(position.rotation / 90) * 90;
      if (this.#rotated && Math.abs(position.rotation - quarterTurn) <= SNAP_DEGREES) {
        position = placeFreeTile(
          freeTileCenter(position, this.#bounds),
          this.#bounds,
          position.scale,
          quarterTurn,
        );
      }
    } else if (this.#mode !== "move") {
      position = applySeatHandle(this.#position, this.#bounds, this.#mode);
    }
    return { done: true, position } as const;
  }
}

export function applySeatHandle(
  position: FreeTilePosition,
  bounds: FreeBoardBounds,
  mode: "scale" | "rotate",
) {
  return placeFreeTile(
    freeTileCenter(position, bounds),
    bounds,
    mode === "scale" ? 1 : position.scale,
    mode === "rotate" ? nextQuarterTurn(position.rotation) : position.rotation,
  );
}
