/** Wait before exposing a Manabot decision in a watch-only AI Lab game. */
export function paceAiLabDecision(pauseControl?: SharedArrayBuffer): void {
  if (!pauseControl) return;

  const control = new Int32Array(pauseControl);
  let activeElapsedMs = 0;

  for (;;) {
    // Paused time is excluded from the playback delay. A speed change may
    // wake this wait too; re-read the pause flag before doing anything else.
    while (Atomics.load(control, 0) === 1) {
      Atomics.wait(control, 0, 1);
    }

    const delayMs = Math.max(0, Atomics.load(control, 1));
    const remainingMs = delayMs - activeElapsedMs;
    if (remainingMs <= 0) return;

    const startedAt = performance.now();
    const result = Atomics.wait(control, 0, 0, remainingMs);
    activeElapsedMs += Math.max(0, performance.now() - startedAt);

    // Timeout ends the delay only if neither pause nor speed changed during
    // the wait. Otherwise loop and apply the current control values.
    if (
      result === "timed-out" &&
      Atomics.load(control, 0) === 0 &&
      Atomics.load(control, 1) === delayMs &&
      activeElapsedMs >= delayMs
    ) {
      return;
    }
  }
}
