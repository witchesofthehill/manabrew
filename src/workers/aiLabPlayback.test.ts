import { afterEach, describe, expect, it, vi } from "vitest";
import { paceAiLabDecision } from "./aiLabPlayback";

describe("paceAiLabDecision", () => {
  afterEach(() => vi.restoreAllMocks());

  it("does not delay ordinary bot decisions without a spectator buffer", () => {
    const wait = vi.spyOn(Atomics, "wait");
    paceAiLabDecision();
    expect(wait).not.toHaveBeenCalled();
  });

  it("re-reads a changed speed and uses a monotonic active-time budget", () => {
    const sab = new SharedArrayBuffer(8);
    const control = new Int32Array(sab);
    Atomics.store(control, 1, 120);
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const timeouts: number[] = [];
    vi.spyOn(Atomics, "wait").mockImplementation((_array, _index, _value, timeout) => {
      const remaining = timeout ?? 0;
      timeouts.push(remaining);
      if (timeouts.length === 1) {
        now += 30;
        Atomics.store(control, 1, 60);
        return "ok";
      }
      now += remaining;
      return "timed-out";
    });

    paceAiLabDecision(sab);

    expect(timeouts).toEqual([120, 30]);
    expect(now).toBe(60);
  });

  it("does not count paused time against the decision delay", () => {
    const sab = new SharedArrayBuffer(8);
    const control = new Int32Array(sab);
    Atomics.store(control, 1, 100);
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const waits: Array<number | undefined> = [];
    vi.spyOn(Atomics, "wait").mockImplementation((_array, _index, _value, timeout) => {
      waits.push(timeout);
      if (timeout === 100) {
        now += 25;
        Atomics.store(control, 0, 1);
        return "ok";
      }
      if (timeout === undefined) {
        // Simulate a long pause; that time must not consume playback delay.
        now += 500;
        Atomics.store(control, 0, 0);
        return "ok";
      }
      now += timeout;
      return "timed-out";
    });

    paceAiLabDecision(sab);

    expect(waits).toEqual([100, undefined, 75]);
    expect(now).toBe(600);
  });
});
