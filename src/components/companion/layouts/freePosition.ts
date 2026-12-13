export interface FreeTilePosition {
  x: number;
  y: number;
  rotation: number;
  scale: number;
}

export interface FreeBoardBounds {
  w: number;
  h: number;
}

interface Point {
  x: number;
  y: number;
}

export const FREE_SEAT_MIN_SCALE = 0.55;
export const FREE_SEAT_MAX_SCALE = 2;

export function freeTileSize(bounds: FreeBoardBounds, scale: number) {
  return {
    width: Math.min(360, bounds.w * 0.45) * scale,
    height: Math.min(220, bounds.h * 0.45) * scale,
  };
}

export function freeTileCenter(position: FreeTilePosition, bounds: FreeBoardBounds): Point {
  const { width, height } = freeTileSize(bounds, position.scale);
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
  const { width, height } = freeTileSize(bounds, scale);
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

export function defaultFreeTile(index: number, count: number, bounds: FreeBoardBounds) {
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const row = Math.floor(index / columns);
  return fitFreeTile(
    {
      x: ((index % columns) * bounds.w) / columns + 10,
      y: (row * bounds.h) / rows + 10,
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
