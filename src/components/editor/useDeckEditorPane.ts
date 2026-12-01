import { useLayoutEffect, useRef, useState } from "react";

const DOCKED_PANE = { translate: "0%", clipPath: "inset(0)" };
const OFFSCREEN_PANE = { translate: "100%", clipPath: "inset(0 100% 0 0)" };

export function useDeckEditorPane(
  open: boolean,
  reducedMotion: boolean,
  docked?: boolean,
  collapsedWidth = "0px",
  resizeKey?: number,
) {
  const ref = useRef<HTMLElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const animationRef = useRef<{ target: HTMLElement; animation: Animation } | null>(null);
  const lastOpen = useRef(false);
  const lastWidth = useRef<string | null>(null);
  const lastResizeKey = useRef(resizeKey);
  const [retained, setRetained] = useState(open);
  if (open && !retained) setRetained(true);
  if (!open && reducedMotion && retained) setRetained(false);
  const visible = open || retained;
  const trackWidth = resizeKey !== undefined && docked && visible && !reducedMotion;

  useLayoutEffect(() => {
    const pane = ref.current;
    if (!trackWidth || !pane) return;
    // The layout effect sees the new width, so record the settled width before it changes.
    const observer = new ResizeObserver(() => {
      lastWidth.current = getComputedStyle(pane).inlineSize;
    });
    observer.observe(pane, { box: "border-box" });
    return () => observer.disconnect();
  }, [trackWidth]);

  useLayoutEffect(() => {
    const wasOpen = lastOpen.current;
    lastOpen.current = open;
    const resize = lastResizeKey.current !== resizeKey;
    lastResizeKey.current = resizeKey;
    const previous = animationRef.current;
    animationRef.current = null;
    const pane = ref.current;
    const dock = dockRef.current;
    const animateWidth = docked ?? (dock && getComputedStyle(dock).gridColumnStart === "2");
    const target = animateWidth ? dock : pane;
    if (!visible || reducedMotion || !pane || !target?.animate || !target.getClientRects().length) {
      previous?.animation.cancel();
      if (!open && visible) {
        let canceled = false;
        queueMicrotask(() => {
          if (!canceled) setRetained(false);
        });
        return () => {
          canceled = true;
        };
      }
      return;
    }
    const current = previous?.target === target ? getComputedStyle(target) : null;
    const expandedWidth = animateWidth ? getComputedStyle(pane).inlineSize : "";
    const previousWidth = lastWidth.current;
    if (trackWidth) lastWidth.current = expandedWidth;
    if (
      open &&
      wasOpen &&
      !current &&
      !(animateWidth && resize && previousWidth !== expandedWidth)
    ) {
      return;
    }

    const frames = animateWidth
      ? [
          {
            inlineSize:
              current?.inlineSize ??
              (wasOpen && trackWidth
                ? (previousWidth ?? expandedWidth)
                : open
                  ? collapsedWidth
                  : expandedWidth),
          },
          { inlineSize: open ? expandedWidth : collapsedWidth },
        ]
      : [
          current
            ? { translate: current.translate, clipPath: current.clipPath }
            : open
              ? OFFSCREEN_PANE
              : DOCKED_PANE,
          open ? DOCKED_PANE : OFFSCREEN_PANE,
        ];
    previous?.animation.cancel();
    const animation = target.animate(frames, {
      duration: open ? 240 : 160,
      easing: open ? "cubic-bezier(0.22, 1, 0.36, 1)" : "ease-in",
      fill: "both",
    });
    animationRef.current = { target, animation };
    const finish = () => {
      if (animationRef.current?.animation !== animation) return;
      if (open) {
        animationRef.current = null;
        animation.cancel();
      } else {
        setRetained(false);
      }
    };
    void animation.finished.then(finish, finish);
  }, [collapsedWidth, docked, open, reducedMotion, resizeKey, trackWidth, visible]);

  useLayoutEffect(
    () => () => {
      const pending = animationRef.current;
      animationRef.current = null;
      lastOpen.current = false;
      lastWidth.current = null;
      pending?.animation.cancel();
    },
    [],
  );

  return { ref, dockRef, visible, closing: visible && !open };
}
