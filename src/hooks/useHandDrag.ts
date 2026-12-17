import { useEffect, useRef, useState } from "react";
import type { CardDto } from "@/protocol/game";
import { LONG_PRESS_CANCEL_DIST_SQ } from "@/lib/responsive";
import { LongPressTimer } from "@/lib/longPress";
import { haptic } from "@/lib/haptics";

export interface HandDragStart {
  clientX: number;
  clientY: number;
  pointerId: number;
  pointerType: string;
}

interface UseHandDragOptions {
  battlefieldContainerRef: React.RefObject<HTMLDivElement | null>;
  handDropExclusionPx?: number;
  getHandBounds?: () => { y: number; height: number } | null;
  onClickCard: (card: CardDto, position: { clientX: number; clientY: number }) => void;
  onCastSpell: (cardId: string) => void;
  onBattlefieldDrop?: (card: CardDto, position: { clientX: number; clientY: number }) => void;
  dismissHover: () => void;
  onLongPress?: (card: CardDto, pos: { x: number; y: number }) => void;
}

interface HandDragIntent {
  canCast: boolean;
}

export function useHandDrag({
  battlefieldContainerRef,
  handDropExclusionPx = 0,
  getHandBounds,
  onClickCard,
  onCastSpell,
  onBattlefieldDrop,
  dismissHover,
  onLongPress,
}: UseHandDragOptions) {
  const [draggingHandCard, setDraggingHandCard] = useState<CardDto | null>(null);
  const ghostPosRef = useRef({ x: 0, y: 0 });
  const ghostCardRef = useRef<HTMLDivElement | null>(null);
  const dragFeedbackRef = useRef<HTMLDivElement | null>(null);
  const [isOverBattlefield, setIsOverBattlefield] = useState(false);
  const [isOverHand, setIsOverHand] = useState(false);
  const [dragFeedback, setDragFeedback] = useState<string | null>(null);
  const [rejectionFeedback, setRejectionFeedback] = useState<{
    x: number;
    y: number;
    message: string;
  } | null>(null);
  const teardownRef = useRef<(() => void) | null>(null);
  const rejectionTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      teardownRef.current?.();
      if (rejectionTimer.current !== null) window.clearTimeout(rejectionTimer.current);
    },
    [],
  );

  function startHandCardDrag(card: CardDto, start: HandDragStart, intent: HandDragIntent) {
    dismissHover();
    setRejectionFeedback(null);
    if (rejectionTimer.current !== null) {
      window.clearTimeout(rejectionTimer.current);
      rejectionTimer.current = null;
    }
    teardownRef.current?.();

    const isTouch = start.pointerType === "touch";
    const deadZoneSq = isTouch ? LONG_PRESS_CANCEL_DIST_SQ : 25;
    let moved = false;
    const longPress = new LongPressTimer();

    const reset = () => {
      setDraggingHandCard(null);
      setIsOverBattlefield(false);
      setIsOverHand(false);
      setDragFeedback(null);
    };

    const teardown = () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.removeEventListener("pointercancel", handlePointerCancel);
      document.removeEventListener("pointerdown", handleSecondPointerDown);
      longPress.cancel();
      teardownRef.current = null;
    };
    const syncGhostDom = (x: number, y: number) => {
      ghostPosRef.current.x = x;
      ghostPosRef.current.y = y;
      const ghostEl = ghostCardRef.current;
      if (ghostEl) {
        ghostEl.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
      }
      const feedbackEl = dragFeedbackRef.current;
      if (feedbackEl) {
        feedbackEl.style.transform = `translate3d(${x}px, ${y}px, 0) translateX(-50%)`;
      }
    };
    const cachedRect = battlefieldContainerRef.current?.getBoundingClientRect() ?? null;
    const classifyPosition = (clientX: number, clientY: number) => {
      const rect = cachedRect ?? battlefieldContainerRef.current?.getBoundingClientRect();
      const inside =
        rect != null &&
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom;
      const handBounds = getHandBounds?.();
      const overHand =
        inside &&
        (handBounds
          ? clientY >= rect.top + handBounds.y &&
            clientY <= rect.top + handBounds.y + handBounds.height
          : handDropExclusionPx > 0 && clientY >= rect.bottom - handDropExclusionPx);
      return {
        overHand,
        overBattlefield: inside && !overHand && intent.canCast,
      };
    };

    const handleSecondPointerDown = (event: PointerEvent) => {
      if (event.pointerId === start.pointerId) return;
      teardown();
      reset();
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerId !== start.pointerId) return;
      longPress.move(event.clientX, event.clientY);
      if (!moved) {
        const dx = event.clientX - start.clientX;
        const dy = event.clientY - start.clientY;
        if (dx * dx + dy * dy < deadZoneSq) return;
        moved = true;
        longPress.cancel();
        ghostPosRef.current.x = event.clientX;
        ghostPosRef.current.y = event.clientY;
        setDraggingHandCard(card);
        haptic("select");
      }

      dismissHover();
      const { overHand, overBattlefield } = classifyPosition(event.clientX, event.clientY);
      syncGhostDom(event.clientX, overHand ? start.clientY : event.clientY);
      setIsOverBattlefield(overBattlefield);
      setIsOverHand(overHand);
      setDragFeedback(
        intent.canCast && !overBattlefield && !overHand ? "Drop on your battlefield to cast" : null,
      );
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (event.pointerId !== start.pointerId) return;
      teardown();
      if (!moved) {
        onClickCard(card, { clientX: event.clientX, clientY: event.clientY });
      } else {
        const { overBattlefield, overHand } = classifyPosition(event.clientX, event.clientY);
        if (overBattlefield) {
          haptic("confirm");
          onBattlefieldDrop?.(card, { clientX: event.clientX, clientY: event.clientY });
          onCastSpell(card.id);
        } else if (overHand) {
          haptic("confirm");
        } else if (intent.canCast) {
          haptic("warn");
          setRejectionFeedback({
            x: event.clientX,
            y: event.clientY,
            message: "Drop on your battlefield to cast this card",
          });
          if (rejectionTimer.current !== null) window.clearTimeout(rejectionTimer.current);
          rejectionTimer.current = window.setTimeout(() => {
            rejectionTimer.current = null;
            setRejectionFeedback(null);
          }, 1200);
        }
      }
      reset();
    };

    const handlePointerCancel = (event: PointerEvent) => {
      if (event.pointerId !== start.pointerId) return;
      teardown();
      reset();
    };

    if (isTouch && onLongPress) {
      longPress.start(start.clientX, start.clientY, () => {
        teardown();
        reset();
        onLongPress(card, { x: start.clientX, y: start.clientY });
      });
    }

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
    document.addEventListener("pointercancel", handlePointerCancel);
    document.addEventListener("pointerdown", handleSecondPointerDown);
    teardownRef.current = () => {
      teardown();
      reset();
    };
  }

  return {
    draggingHandCard,
    ghostPosRef,
    ghostCardRef,
    dragFeedbackRef,
    isOverBattlefield,
    isOverHand,
    dragFeedback,
    rejectionFeedback,
    startHandCardDrag,
  };
}
