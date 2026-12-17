import { hexToNum, mixNum } from "@/pixi/colorUtils";
import { DISPLAY_FONT_FAMILY } from "@/themes/typography";
import { Container, Graphics, GraphicsContext, Text, TextStyle } from "pixi.js";

export interface RollTokenVisual {
  root: Container;
  face: Graphics;
  faceContext: GraphicsContext;
  mutedFaceContext: GraphicsContext;
  burstRing: Graphics;
  flashOverlay: Graphics;
  pips: Graphics;
  pipFaces: GraphicsContext[];
  value: Text;
  sides: number;
}

export interface RollTokenOptions {
  sides: number;
  size: number;
  fill: string;
  border: string;
  mutedBorder: string;
  foreground: string;
  shadow: string;
}

const contexts = new Map<string, GraphicsContext>();
const ringContexts = new Map<string, GraphicsContext>();
const flashContexts = new Map<string, GraphicsContext>();
const pipContexts = new Map<string, GraphicsContext>();

const COS30 = Math.sqrt(3) / 2;

function regularPolygon(count: number, radius: number, startAngle = -Math.PI / 2): number[] {
  const points: number[] = [];
  for (let i = 0; i < count; i++) {
    const angle = startAngle + (i * Math.PI * 2) / count;
    points.push(Math.cos(angle) * radius, Math.sin(angle) * radius);
  }
  return points;
}

function outerPolygonForSides(sides: number, half: number): number[] | null {
  switch (sides) {
    case 4:
      return [0, -half, half * 0.94, half * 0.72, -half * 0.94, half * 0.72];
    case 8:
      return [0, -half, half * 0.86, 0, 0, half, -half * 0.86, 0];
    case 10:
      return [
        0,
        -half,
        half * 0.84,
        -half * 0.16,
        half * 0.54,
        half * 0.76,
        0,
        half,
        -half * 0.54,
        half * 0.76,
        -half * 0.84,
        -half * 0.16,
      ];
    case 12:
      return regularPolygon(10, half);
    case 20:
      return regularPolygon(6, half);
    default:
      return null;
  }
}

function drawOuterShape(context: GraphicsContext, sides: number, size: number): void {
  const half = size / 2;
  if (sides === 6) {
    context.roundRect(-half, -half, size, size, size * 0.2);
    return;
  }
  const polygon = outerPolygonForSides(sides, half);
  if (polygon) context.poly(polygon);
  else context.circle(0, 0, half);
}

function drawD20Facets(
  context: GraphicsContext,
  half: number,
  topFill: number,
  bottomFill: number,
  centerFill: number,
  ridgeColor: number,
): void {
  const v0x = 0;
  const v0y = -half;
  const v1x = half * COS30;
  const v1y = -half * 0.5;
  const v2x = half * COS30;
  const v2y = half * 0.5;
  const v3x = 0;
  const v3y = half;
  const v4x = -half * COS30;
  const v4y = half * 0.5;
  const v5x = -half * COS30;
  const v5y = -half * 0.5;

  const ir = half * 0.56;
  const t0x = 0;
  const t0y = -ir;
  const t1x = ir * COS30;
  const t1y = ir * 0.5;
  const t2x = -ir * COS30;
  const t2y = ir * 0.5;

  context.poly([v5x, v5y, v0x, v0y, v1x, v1y, t0x, t0y]).fill(topFill);
  context.poly([v4x, v4y, t2x, t2y, t1x, t1y, v2x, v2y, v3x, v3y]).fill(bottomFill);
  context.poly([t0x, t0y, t1x, t1y, t2x, t2y]).fill(centerFill);

  const ridges: Array<[number, number, number, number]> = [
    [t0x, t0y, v0x, v0y],
    [t0x, t0y, v1x, v1y],
    [t0x, t0y, v5x, v5y],
    [t1x, t1y, v1x, v1y],
    [t1x, t1y, v2x, v2y],
    [t1x, t1y, v3x, v3y],
    [t2x, t2y, v3x, v3y],
    [t2x, t2y, v4x, v4y],
    [t2x, t2y, v5x, v5y],
  ];
  for (const [x1, y1, x2, y2] of ridges) {
    context.moveTo(x1, y1).lineTo(x2, y2);
  }
  context.stroke({ color: ridgeColor, width: 1 });
  context.poly([t0x, t0y, t1x, t1y, t2x, t2y]).stroke({ color: ridgeColor, width: 1.25 });
}

function drawD12Facets(
  context: GraphicsContext,
  half: number,
  centerFill: number,
  ridgeColor: number,
): void {
  const outer = regularPolygon(10, half);
  const inner = regularPolygon(5, half * 0.58);
  context.poly(inner).fill(centerFill);
  for (let i = 0; i < 5; i++) {
    const ix = inner[i * 2]!;
    const iy = inner[i * 2 + 1]!;
    const ox = outer[i * 4]!;
    const oy = outer[i * 4 + 1]!;
    context.moveTo(ix, iy).lineTo(ox, oy);
  }
  context.stroke({ color: ridgeColor, width: 1 });
  context.poly(inner).stroke({ color: ridgeColor, width: 1.2 });
}

function faceContext(
  sides: number,
  size: number,
  fill: string,
  border: string,
  foreground: string,
  shadow: string,
  accentTintStrength: number,
): GraphicsContext {
  const key = [sides, size, fill, border, foreground, shadow, accentTintStrength].join(":");
  const cached = contexts.get(key);
  if (cached) return cached;
  const context = new GraphicsContext();
  const half = size / 2;
  const fillNum = hexToNum(fill);
  const borderNum = hexToNum(border);
  const fgNum = hexToNum(foreground);
  const shadowNum = hexToNum(shadow);
  const surfaceFill = mixNum(fillNum, borderNum, accentTintStrength);
  const topFill = mixNum(surfaceFill, fgNum, 0.055);
  const centerFill = mixNum(surfaceFill, fgNum, 0.085);
  const bottomFill = mixNum(surfaceFill, shadowNum, 0.12);
  const ridgeColor = mixNum(surfaceFill, borderNum, 0.34);

  drawOuterShape(context, sides, size);
  context.fill(surfaceFill);

  if (sides === 20) {
    drawD20Facets(context, half, topFill, bottomFill, centerFill, ridgeColor);
  } else if (sides === 12) {
    drawD12Facets(context, half, centerFill, ridgeColor);
  } else if (sides === 6) {
    const inset = size * 0.085;
    context
      .roundRect(-half + inset, -half + inset, size - inset * 2, size - inset * 2, size * 0.13)
      .fill(centerFill)
      .stroke({ color: ridgeColor, width: 1 });
  } else if (sides === 8) {
    context.poly([0, -half, half * 0.86, 0, -half * 0.86, 0]).fill(topFill);
    context.poly([0, half, half * 0.86, 0, -half * 0.86, 0]).fill(bottomFill);
    context
      .moveTo(-half * 0.86, 0)
      .lineTo(half * 0.86, 0)
      .stroke({ color: ridgeColor, width: 1 });
    context
      .poly([0, -half * 0.62, half * 0.52, 0, 0, half * 0.62, -half * 0.52, 0])
      .fill(centerFill)
      .stroke({ color: ridgeColor, width: 1.1 });
  } else if (sides === 4) {
    context
      .poly([0, -half * 0.62, half * 0.56, half * 0.45, -half * 0.56, half * 0.45])
      .fill(centerFill)
      .stroke({ color: ridgeColor, width: 1.1 });
  } else if (sides === 10) {
    context
      .poly([0, -half, half * 0.42, 0, 0, half * 0.64, -half * 0.42, 0])
      .fill(centerFill)
      .stroke({ color: ridgeColor, width: 1.1 });
    context
      .moveTo(half * 0.42, 0)
      .lineTo(half * 0.84, -half * 0.16)
      .moveTo(-half * 0.42, 0)
      .lineTo(-half * 0.84, -half * 0.16)
      .moveTo(0, half * 0.64)
      .lineTo(0, half)
      .stroke({ color: ridgeColor, width: 1 });
  } else {
    context.circle(0, 0, half * 0.78).stroke({ color: ridgeColor, width: 1 });
  }

  drawOuterShape(context, sides, size);
  context.stroke({ color: borderNum, width: 2 });

  contexts.set(key, context);
  return context;
}

function burstRingContext(sides: number, size: number, border: string): GraphicsContext {
  const key = [sides, size, border].join(":");
  const cached = ringContexts.get(key);
  if (cached) return cached;
  const context = new GraphicsContext();
  drawOuterShape(context, sides, size + 4);
  context.stroke({ color: hexToNum(border), width: 2.5 });
  ringContexts.set(key, context);
  return context;
}

function flashContext(
  sides: number,
  size: number,
  border: string,
  foreground: string,
): GraphicsContext {
  const key = [sides, size, border, foreground].join(":");
  const cached = flashContexts.get(key);
  if (cached) return cached;
  const context = new GraphicsContext();
  drawOuterShape(context, sides, size);
  context.fill(mixNum(hexToNum(foreground), hexToNum(border), 0.2));
  flashContexts.set(key, context);
  return context;
}

function pipPositions(value: number): Array<[number, number]> {
  const left = -0.24;
  const right = 0.24;
  const top = -0.24;
  const bottom = 0.24;
  const center: [number, number] = [0, 0];
  const positions: Record<number, Array<[number, number]>> = {
    1: [center],
    2: [
      [left, top],
      [right, bottom],
    ],
    3: [[left, top], center, [right, bottom]],
    4: [
      [left, top],
      [right, top],
      [left, bottom],
      [right, bottom],
    ],
    5: [[left, top], [right, top], center, [left, bottom], [right, bottom]],
    6: [
      [left, top],
      [right, top],
      [left, 0],
      [right, 0],
      [left, bottom],
      [right, bottom],
    ],
  };
  return positions[value] ?? [];
}

function pipContext(size: number, foreground: string, value: number): GraphicsContext {
  const key = [size, foreground, value].join(":");
  const cached = pipContexts.get(key);
  if (cached) return cached;
  const context = new GraphicsContext();
  const radius = value === 1 ? size * 0.088 : size * 0.068;
  for (const [x, y] of pipPositions(value)) {
    context.circle(x * size, y * size, radius).fill(hexToNum(foreground));
  }
  pipContexts.set(key, context);
  return context;
}

export function createRollToken(options: RollTokenOptions): RollTokenVisual {
  const root = new Container();
  const primaryFace = faceContext(
    options.sides,
    options.size,
    options.fill,
    options.border,
    options.foreground,
    options.shadow,
    0.09,
  );
  const mutedFace = faceContext(
    options.sides,
    options.size,
    options.fill,
    options.mutedBorder,
    options.foreground,
    options.shadow,
    0.02,
  );
  const burstRing = new Graphics(burstRingContext(options.sides, options.size, options.border));
  burstRing.alpha = 0;
  burstRing.scale.set(1);
  const face = new Graphics(primaryFace);
  const flashOverlay = new Graphics(
    flashContext(options.sides, options.size, options.border, options.foreground),
  );
  flashOverlay.alpha = 0;
  const fontSize =
    options.sides === 20
      ? options.size * 0.32
      : options.sides === 4
        ? options.size * 0.34
        : options.size * 0.38;
  const value = new Text({
    text: "",
    style: new TextStyle({
      fontFamily: DISPLAY_FONT_FAMILY,
      fontSize,
      fontWeight: "800",
      fill: hexToNum(options.foreground),
      align: "center",
    }),
  });
  value.anchor.set(0.5);
  value.y =
    options.sides === 4 ? options.size * 0.08 : options.sides === 20 ? options.size * 0.02 : 0;
  const pipFaces = Array.from({ length: 6 }, (_, index) =>
    pipContext(options.size, options.foreground, index + 1),
  );
  const pips = new Graphics(pipFaces[0]);
  pips.visible = false;
  root.addChild(burstRing, face, pips, value, flashOverlay);
  return {
    root,
    face,
    faceContext: primaryFace,
    mutedFaceContext: mutedFace,
    burstRing,
    flashOverlay,
    pips,
    pipFaces,
    value,
    sides: options.sides,
  };
}

export function setRollTokenValue(visual: RollTokenVisual, value: number | string): void {
  visual.pips.visible = false;
  if (visual.sides === 6 && typeof value === "number") {
    const face = visual.pipFaces[value - 1];
    if (face) {
      visual.pips.context = face;
      visual.pips.visible = true;
      visual.value.visible = false;
      return;
    }
  }
  visual.value.visible = true;
  visual.value.text = String(value);
}
