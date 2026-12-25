export interface FreeTilePosition {
  x: number;
  y: number;
  rotation: number;
  scale: number;
}

export interface FreeBoardBounds {
  w: number;
  h: number;
  fittedSeatSize?: { width: number; height: number };
}

interface Point {
  x: number;
  y: number;
}

export const FREE_SEAT_MIN_SCALE = 0.55;
export const FREE_SEAT_MAX_SCALE = 2;
const FREE_SEAT_INSET = 10;

function freeBoardColumns(count: number) {
  return Math.ceil(Math.sqrt(count));
}

export function fittedFreeBoardBounds(bounds: FreeBoardBounds, count: number): FreeBoardBounds {
  const columns = freeBoardColumns(count);
  const rows = Math.ceil(count / columns);
  return {
    ...bounds,
    fittedSeatSize: {
      width: Math.max(1, bounds.w / columns - 2 * FREE_SEAT_INSET),
      height: Math.max(1, bounds.h / rows - 2 * FREE_SEAT_INSET),
    },
  };
}

export function freeTileSize(bounds: FreeBoardBounds, scale: number, rotation: number) {
  const size = bounds.fittedSeatSize;
  if (!size) {
    return {
      width: Math.min(360, bounds.w * 0.45) * scale,
      height: Math.min(220, bounds.h * 0.45) * scale,
    };
  }
  const angle = toRadians(rotation);
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const fittedScale = Math.min(
    scale,
    bounds.w / (size.width * cos + size.height * sin),
    bounds.h / (size.width * sin + size.height * cos),
  );
  return { width: size.width * fittedScale, height: size.height * fittedScale };
}

export function freeTileCenter(position: FreeTilePosition, bounds: FreeBoardBounds): Point {
  const { width, height } = freeTileSize(bounds, position.scale, position.rotation);
  return { x: position.x + width / 2, y: position.y + height / 2 };
}

export function placeFreeTile(
  center: Point,
  bounds: FreeBoardBounds,
  scale: number,
  rotation: number,
): FreeTilePosition {
  scale = clampFreeTileScale(scale);
  rotation = normalizeRotation(rotation);
  const { width, height } = freeTileSize(bounds, scale, rotation);
  const angle = toRadians(rotation);
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const insetX = Math.min(bounds.w, width * cos + height * sin) / 2;
  const insetY = Math.min(bounds.h, width * sin + height * cos) / 2;
  return {
    x: Math.min(bounds.w - insetX, Math.max(insetX, center.x)) - width / 2,
    y: Math.min(bounds.h - insetY, Math.max(insetY, center.y)) - height / 2,
    scale,
    rotation,
  };
}

export function fitFreeTile(position: FreeTilePosition, bounds: FreeBoardBounds): FreeTilePosition {
  return placeFreeTile(freeTileCenter(position, bounds), bounds, position.scale, position.rotation);
}

export function rebaseFreeTile(
  position: FreeTilePosition,
  from: FreeBoardBounds,
  to: FreeBoardBounds,
): FreeTilePosition {
  if (from === to) return position;
  const center = freeTileCenter(position, from);
  const { width, height } = freeTileSize(to, position.scale, position.rotation);
  return { ...position, x: center.x - width / 2, y: center.y - height / 2 };
}

export function defaultFreeTile(index: number, count: number, bounds: FreeBoardBounds) {
  const columns = freeBoardColumns(count);
  const rows = Math.ceil(count / columns);
  const row = Math.floor(index / columns);
  return fitFreeTile(
    {
      x: ((index % columns) * bounds.w) / columns + FREE_SEAT_INSET,
      y: (row * bounds.h) / rows + FREE_SEAT_INSET,
      rotation: row === 0 && rows > 1 ? 180 : 0,
      scale: 1,
    },
    bounds,
  );
}

export function clampFreeTileScale(scale: number) {
  return Math.max(FREE_SEAT_MIN_SCALE, Math.min(FREE_SEAT_MAX_SCALE, scale));
}

export function nextQuarterTurn(rotation: number) {
  return normalizeRotation(Math.round(rotation / 90) * 90 + 90);
}

export function normalizeRotation(degrees: number) {
  const turns = degrees % 360;
  if (turns > 180) return turns - 360;
  if (turns <= -180) return turns + 360;
  return turns;
}

export function toRadians(degrees: number) {
  return (degrees * Math.PI) / 180;
}
