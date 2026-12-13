import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
} from "react";
import { ChevronLeft, ChevronRight, GripVertical, Image as ImageIcon } from "lucide-react";

import { HoverCardPreview } from "@/components/game/HoverCardPreview";
import {
  CARD_GAP,
  GAME_CARD_SIZES,
  IN_GAME_CARD_PREVIEW_SCALES,
} from "@/components/game/game.constants";
import type { CardPreviewController } from "@/hooks/useCardPreview";
import type { PreviewCard } from "@/lib/cardPreview";
import { cn } from "@/lib/utils";
import { usePreferencesStore } from "@/stores/usePreferencesStore";

const RAIL_CHROME_PX = 25;
const COMBO_SCROLL_SPACE_PX = 20;
const DEFAULT_MIN_WIDTH = GAME_CARD_SIZES.preview.width + RAIL_CHROME_PX;
const DEFAULT_MAX_WIDTH = 600;
const DEFAULT_WIDTH = Math.max(DEFAULT_MIN_WIDTH + 80, 360);

export interface CardPreviewRailProps {
  preview: CardPreviewController;
  stacked?: boolean;
  collapsed?: boolean;
  defaultCollapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  onSlotChange?: (slot: HTMLDivElement | null) => void;
  renderDetails?: (card: PreviewCard) => ReactNode;
  content?: { columns: number; render: (cardWidth: number) => ReactNode };
  title?: string;
  emptyMessage?: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  className?: string;
  expandedRef?: Ref<HTMLElement>;
  expandedInert?: boolean;
}

export function CardPreviewRail({
  preview,
  stacked = false,
  collapsed,
  defaultCollapsed = false,
  onCollapsedChange,
  onSlotChange,
  renderDetails,
  content,
  title = "Preview",
  emptyMessage = "Hover a card to preview",
  defaultWidth = DEFAULT_WIDTH,
  minWidth = DEFAULT_MIN_WIDTH,
  maxWidth = DEFAULT_MAX_WIDTH,
  className,
  expandedRef,
  expandedInert,
}: CardPreviewRailProps) {
  const snapshot = useSyncExternalStore(preview.subscribe, preview.getSnapshot);
  const previewSize = usePreferencesStore((state) => state.inGameCardPreviewSize);
  const currentPreview = {
    ...preview,
    hoveredCard: snapshot.card,
    phase: snapshot.phase,
    mousePos: snapshot.mousePos,
    anchorRect: snapshot.anchorRect,
    placement: snapshot.placement,
    showBackFace: snapshot.showBackFace,
    isSticky: snapshot.sticky,
  };
  const [internalCollapsed, setInternalCollapsed] = useState(defaultCollapsed);
  const [width, setWidth] = useState(() => clampWidth(defaultWidth, minWidth, maxWidth));
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    cursor: string;
    userSelect: string;
  } | null>(null);
  const isCollapsed = !stacked && (collapsed ?? internalCollapsed);

  useEffect(
    () => () => {
      const drag = dragRef.current;
      if (!drag) return;
      document.body.style.cursor = drag.cursor;
      document.body.style.userSelect = drag.userSelect;
    },
    [],
  );

  const setSlotRef = useCallback(
    (element: HTMLDivElement | null) => {
      setSlot(element);
      onSlotChange?.(element);
    },
    [onSlotChange],
  );

  function setCollapsed(next: boolean) {
    if (collapsed === undefined) setInternalCollapsed(next);
    onCollapsedChange?.(next);
  }

  function finishResize(element: HTMLElement, pointerId: number) {
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    const drag = dragRef.current;
    dragRef.current = null;
    document.body.style.cursor = drag?.cursor ?? "";
    document.body.style.userSelect = drag?.userSelect ?? "";
  }

  if (isCollapsed) {
    return (
      <button
        type="button"
        className={cn(
          "flex h-full w-[var(--deck-editor-preview-tab-width,2rem)] touch:min-w-[var(--deck-editor-preview-tab-width,2.75rem)] shrink-0 flex-col items-center border-l bg-muted/30 pt-2 text-muted-foreground transition-colors hover:bg-muted/50",
          className,
        )}
        onClick={() => setCollapsed(false)}
        title={`Show ${title.toLowerCase()}`}
        aria-label={`Show ${title.toLowerCase()}`}
      >
        <ChevronLeft className="h-4 w-4" />
        <span className="mt-2 rotate-180 text-ui-label tracking-wider [writing-mode:vertical-rl]">
          {title.toUpperCase()}
        </span>
      </button>
    );
  }

  const previewScale = IN_GAME_CARD_PREVIEW_SCALES[previewSize];
  const cardWidth = Math.min(GAME_CARD_SIZES.preview.width * previewScale, width - RAIL_CHROME_PX);
  const cardHeight = (cardWidth * GAME_CARD_SIZES.preview.height) / GAME_CARD_SIZES.preview.width;
  const railWidth = content
    ? Math.max(
        width,
        content.columns * cardWidth +
          Math.max(0, content.columns - 1) * CARD_GAP +
          RAIL_CHROME_PX +
          COMBO_SCROLL_SPACE_PX,
      )
    : width;

  return (
    <aside
      ref={expandedRef}
      inert={expandedInert}
      className={cn(
        "relative flex shrink-0 bg-muted/20",
        stacked ? "w-full border-b" : "h-full border-l",
        className,
      )}
      style={stacked ? undefined : { width: railWidth }}
      aria-label={title}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${title.toLowerCase()}`}
        className={cn(
          "group/handle absolute left-0 top-0 z-20 h-full w-1.5 cursor-col-resize transition-colors hover:bg-selection/30 active:bg-selection/40",
          (stacked || content) && "hidden",
        )}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startWidth: width,
            cursor: document.body.style.cursor,
            userSelect: document.body.style.userSelect,
          };
          document.body.style.cursor = "col-resize";
          document.body.style.userSelect = "none";
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          setWidth(clampWidth(drag.startWidth + drag.startX - event.clientX, minWidth, maxWidth));
        }}
        onPointerUp={(event) => finishResize(event.currentTarget, event.pointerId)}
        onPointerCancel={(event) => finishResize(event.currentTarget, event.pointerId)}
      >
        <div className="absolute left-full top-1/2 -translate-x-1/2 -translate-y-1/2 rounded border bg-card p-0.5 text-muted-foreground opacity-0 shadow group-hover/handle:opacity-100">
          <GripVertical className="h-3 w-3" />
        </div>
      </div>

      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col p-3",
          content == null && "overflow-y-auto overscroll-contain",
        )}
      >
        <div className="mb-2 flex shrink-0 items-center justify-between">
          <span className="text-ui-meta font-semibold uppercase tracking-wide text-muted-foreground">
            {title}
          </span>
          <button
            type="button"
            className={cn(
              "flex min-h-8 min-w-8 touch:min-h-11 touch:min-w-11 items-center justify-center rounded p-0.5 text-muted-foreground hover:bg-muted/50",
              stacked && "hidden",
            )}
            onClick={() => setCollapsed(true)}
            title={`Hide ${title.toLowerCase()}`}
            aria-label={`Hide ${title.toLowerCase()}`}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
        {content ? (
          content.render(cardWidth)
        ) : (
          <>
            <div
              ref={setSlotRef}
              className="relative flex shrink-0 items-start justify-center overflow-hidden [&:has([data-card-preview])_[data-preview-skeleton]]:opacity-0"
              style={{ height: stacked ? `min(${cardHeight + 8}px, 40dvh)` : cardHeight + 8 }}
            >
              <div
                data-preview-skeleton
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-start gap-2 pt-2 opacity-100 transition-opacity"
              >
                <div
                  className={cn(
                    "flex items-center justify-center rounded-xl border-2 border-dashed border-border/60 bg-background/30",
                    stacked && "aspect-[5/7] min-h-0 max-w-full",
                  )}
                  style={{ width: stacked ? undefined : cardWidth, height: cardHeight }}
                >
                  <ImageIcon className="h-10 w-10 text-muted-foreground/40" />
                </div>
                <span className="text-ui-meta text-muted-foreground/70">{emptyMessage}</span>
              </div>
            </div>
            {currentPreview.hoveredCard && renderDetails?.(currentPreview.hoveredCard)}
          </>
        )}
      </div>

      {content == null && (
        <HoverCardPreview preview={currentPreview} slot={slot} pinned imageSize="normal" />
      )}
    </aside>
  );
}

function clampWidth(width: number, minWidth: number, maxWidth: number): number {
  return Math.min(maxWidth, Math.max(minWidth, width));
}
