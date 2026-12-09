// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AiLabPlaybackControls } from "./AiLabPlaybackControls";

it("keeps the same playback buttons while the board and playback state update", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onTogglePause = vi.fn();
  const onSpeedChange = vi.fn();

  function Board({ turn, paused, speed }: { turn: number; paused: boolean; speed: 0.5 | 1 | 2 }) {
    return createElement(
      "main",
      null,
      createElement("div", { key: turn }, `Turn ${turn}`),
      createElement(AiLabPlaybackControls, { paused, speed, onTogglePause, onSpeedChange }),
    );
  }

  function render(turn: number, paused: boolean, speed: 0.5 | 1 | 2) {
    act(() => root.render(createElement(Board, { turn, paused, speed })));
  }

  try {
    render(1, false, 1);
    const [pause, slow, normal, fast] = Array.from(host.querySelectorAll("button"));
    pause!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    render(2, false, 1);
    expect(host.querySelector("button")).toBe(pause);
    pause!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    pause!.click();
    expect(onTogglePause).toHaveBeenCalledOnce();

    render(3, true, 2);
    expect(Array.from(host.querySelectorAll("button"))).toEqual([pause, slow, normal, fast]);
    expect(pause!.textContent).toContain("Resume");
    expect(fast!.getAttribute("aria-pressed")).toBe("true");
    slow!.click();
    expect(onSpeedChange).toHaveBeenCalledWith(0.5);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
