export const ROLL_IMPACT_MS = 85;
export const ROLL_SETTLE_MS = 185;

const ROLL_MIN_DISTANCE = 36;
const ROLL_MAX_DISTANCE = 58;
const ROLL_MIN_FLIGHT_MS = 2900;
const ROLL_MAX_FLIGHT_MS = 3550;
const ROLL_STEPS_PER_FLIGHT = 22;

export interface RollTrajectory {
  startX: number;
  startY: number;
  controlX: number;
  controlY: number;
  spinDirection: number;
  turns: number;
  flightMs: number;
}

export function rollSeed(
  promptId: number | string | undefined,
  round: number,
  index: number,
): number {
  const promptSeed =
    typeof promptId === "string"
      ? [...promptId].reduce(
          (value, character) => Math.imul(value ^ character.charCodeAt(0), 16777619),
          2166136261,
        )
      : (promptId ?? 0);
  let value = promptSeed ^ Math.imul(round + 1, 0x45d9f3b) ^ Math.imul(index + 1, 0x27d4eb2d);
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  return value >>> 0;
}

export function rollRandom(seed: number, salt: number): number {
  let value = seed ^ Math.imul(salt + 1, 0x9e3779b1);
  value ^= value >>> 16;
  value = Math.imul(value, 0x21f0aaad);
  value ^= value >>> 15;
  return (value >>> 0) / 0x1_0000_0000;
}

export function rollingDieValue(
  sides: number,
  elapsedMs: number,
  seed: number,
  flightMs = ROLL_MAX_FLIGHT_MS,
  finalValue?: number | string,
): number {
  const count = Math.max(1, sides);
  const progress = Math.max(0, Math.min(0.999, elapsedMs / Math.max(1, flightMs)));
  const eased = 1 - Math.pow(1 - progress, 2.7);
  const frame = Math.min(ROLL_STEPS_PER_FLIGHT - 1, Math.floor(eased * ROLL_STEPS_PER_FLIGHT));
  let value = 1 + Math.floor(rollRandom(seed, frame) * count);
  if (count > 1 && frame > 0) {
    const prev = 1 + Math.floor(rollRandom(seed, frame - 1) * count);
    if (value === prev) value = (value % count) + 1;
  }
  if (
    count > 2 &&
    frame === ROLL_STEPS_PER_FLIGHT - 1 &&
    typeof finalValue === "number" &&
    value === finalValue
  ) {
    value = (value % count) + 1;
  }
  return value;
}

export function rollTrajectory(
  seed: number,
  contestSlot?: { index: number; total: number; promptSeed?: number },
): RollTrajectory {
  const distanceProgress = rollRandom(seed, 2);
  if (contestSlot && contestSlot.total >= 2) {
    const center = (contestSlot.total - 1) / 2;
    const dir =
      contestSlot.index === center
        ? rollRandom(seed, 5) > 0.5
          ? 1
          : -1
        : contestSlot.index < center
          ? -1
          : 1;
    const dx = dir * (34 + distanceProgress * 18);
    const dy = 22 + rollRandom(seed, 4) * 14;
    const orderFlip = rollRandom(contestSlot.promptSeed ?? seed, 11) > 0.5 ? 1 : 0;
    const slotOrder = (contestSlot.index + orderFlip) % contestSlot.total;
    const staggerShare = contestSlot.total > 1 ? slotOrder / (contestSlot.total - 1) : 0;
    const flightMs = Math.round(
      ROLL_MIN_FLIGHT_MS +
        staggerShare * (ROLL_MAX_FLIGHT_MS - ROLL_MIN_FLIGHT_MS - 180) +
        rollRandom(seed, 7) * 180,
    );
    return {
      startX: dx,
      startY: dy,
      controlX: -dir * (6 + rollRandom(seed, 3) * 8),
      controlY: -(16 + rollRandom(seed, 6) * 12),
      spinDirection: -dir,
      turns: 4 + Math.floor(distanceProgress * 2.5),
      flightMs,
    };
  }
  const angle = rollRandom(seed, 1) * Math.PI * 2;
  const distance = ROLL_MIN_DISTANCE + (ROLL_MAX_DISTANCE - ROLL_MIN_DISTANCE) * distanceProgress;
  const bendDirection = rollRandom(seed, 3) > 0.5 ? 1 : -1;
  const bend = bendDirection * (8 + rollRandom(seed, 4) * 12);
  return {
    startX: Math.cos(angle) * distance,
    startY: Math.sin(angle) * distance * 0.55,
    controlX: -Math.sin(angle) * bend,
    controlY: Math.cos(angle) * bend - 12,
    spinDirection: rollRandom(seed, 5) > 0.5 ? 1 : -1,
    turns: 4 + Math.floor(distanceProgress * 2.5 + rollRandom(seed, 6)),
    flightMs: Math.round(
      ROLL_MIN_FLIGHT_MS + (ROLL_MAX_FLIGHT_MS - ROLL_MIN_FLIGHT_MS) * distanceProgress,
    ),
  };
}
