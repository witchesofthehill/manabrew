const DEFAULT_QUIET_MS = 280;
const FALLBACK_IDLE_MS = 32;

let quietUntil = 0;

export function noteUserInteraction(quietMs = DEFAULT_QUIET_MS): void {
  const next = performance.now() + quietMs;
  if (next > quietUntil) quietUntil = next;
}

export function isInteractionActive(): boolean {
  return performance.now() < quietUntil;
}

function nextIdleTurn(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(() => resolve());
    } else {
      setTimeout(resolve, FALLBACK_IDLE_MS);
    }
  });
}

export async function waitForInteractionQuiet(): Promise<void> {
  while (true) {
    const remaining = quietUntil - performance.now();
    if (remaining > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(remaining)));
      continue;
    }
    await nextIdleTurn();
    if (performance.now() >= quietUntil) return;
  }
}
