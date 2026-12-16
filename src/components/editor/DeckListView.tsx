import {
  forwardRef,
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useMemo,
  useEffect,
} from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useDeckSectionExpansionEffect, useDeckSectionOpen } from "./deckSectionExpansion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { ManaSymbols } from "@/components/game/ManaSymbols";
import {
  X,
  Minus,
  Plus,
  Tag,
  GripVertical,
  ArrowUpToLine,
  ArrowDownToLine,
  ArrowRightLeft,
  HelpCircle,
  Info,
  Sparkles,
  Gem,
  Trash2,
  Bookmark,
  Check,
  AlertTriangle,
  Ellipsis,
  Palette,
  ChevronDown,
} from "lucide-react";
import { GameIcon } from "@/components/game/GameIcon";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { cn } from "@/lib/utils";
import { formatRequiresCommander } from "@/lib/formats";
import type { DeckCard } from "@/protocol/deck";
import type { ScryfallLanguage } from "@/i18n/locales";
import { localizedCardDetailsKey, type LocalizedCardDetails } from "@/lib/localizedCardDetails";
import type { CardGroup, ViewMode, SectionDefinition } from "./deckBuilder.utils";
import { CARD_WIDTH_MAP, DEFAULT_CARD_SIZE, getTaggedGroups } from "./deckBuilder.utils";
import { CARD_RING } from "@/components/game/game.styles";
import { DROP_ZONE } from "@/lib/constants";
import { useMarquee } from "@/hooks/useMarqueeSelection";
import { LongPressTimer } from "@/lib/longPress";
import {
  CardThumbnail,
  CardHoverOverlay,
  CardAnalysisBadges,
  SectionHeader,
  EmptyDropZone,
} from "./deckEditor.primitives";
import {
  buildCardActions,
  commanderSlotFor,
  handleCardClick,
  handleCardContextClick,
  DEFAULT_COMMANDER_SLOT,
  type CommanderSlot,
} from "./deckEditor.utils";
import { useIsUnsupported } from "@/stores/useCardSupportStore";
import { useIsComboCard, useIsGameChangerCard } from "@/stores/useDeckAnalysisStore";
import { useCardCollectionOwnership, useDeckCardOwnership } from "./useCardCollectionOwnership";
import { CollectionOwnershipTooltip } from "./CollectionOwnershipTooltip";
import { PaperDeckContext } from "./usePaperDeck";
function ownershipHighlight(ownership: "exact" | "other" | "none", surface: "stack" | "grid") {
  return cn(
    ownership === "exact" && "outline outline-2 outline-legality-legal/60",
    ownership === "other" && "outline-dashed outline outline-1 outline-primary/60",
    surface === "stack" ? "rounded-[4%]" : "rounded-lg",
  );
}
export type CardLocation = "main" | "side" | "maybe";
const LocalizedCardDetailsContext = createContext<{
  locale: ScryfallLanguage;
  details: ReadonlyMap<string, LocalizedCardDetails | null>;
}>({ locale: "en", details: new Map() });

function useLocalizedCardDetails(card: DeckCard): LocalizedCardDetails | null {
  const { locale, details } = useContext(LocalizedCardDetailsContext);
  return (
    details.get(localizedCardDetailsKey(locale, card.identity.setCode, card.identity.cardNumber)) ??
    null
  );
}

function LocalizedCardName({ card }: { card: DeckCard }) {
  const details = useLocalizedCardDetails(card);
  return <>{details?.name ?? card.identity.name}</>;
}
function dispatchCardContextMenu(target: HTMLElement | null, clientX: number, clientY: number) {
  target?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX, clientY }));
}
function openCardContextMenu(event: React.MouseEvent<HTMLButtonElement>) {
  event.preventDefault();
  event.stopPropagation();
  const bounds = event.currentTarget.getBoundingClientRect();
  const clientX = event.clientX || bounds.left + bounds.width / 2;
  const clientY = event.clientY || bounds.top + bounds.height / 2;
  dispatchCardContextMenu(event.currentTarget.parentElement, clientX, clientY);
}
export function CardMenuButton({
  className,
  alwaysVisible = false,
}: {
  className?: string;
  alwaysVisible?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        "touch:min-w-11 touch:min-h-11 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-colors hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100 touch:opacity-100",
        alwaysVisible && "opacity-100",
        className,
      )}
      title={`Card actions`}
      aria-label={`Card actions`}
      aria-haspopup="menu"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={openCardContextMenu}
    >
      <Ellipsis className="h-4 w-4" />
    </button>
  );
}
function CardQuantityControls({
  name,
  count,
  onAddOne,
  onRemoveOne,
}: {
  name: string;
  count: number;
  onAddOne?: () => void;
  onRemoveOne?: () => void;
}) {
  return (
    <div
      className="flex shrink-0 items-center gap-0.5"
      onKeyDown={(event) => event.stopPropagation()}
    >
      {onRemoveOne && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 max-sm:hidden touch:min-h-11 touch:min-w-11"
          aria-label={`Remove one ${name}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onRemoveOne();
          }}
        >
          <Minus className="h-3.5 w-3.5" />
        </Button>
      )}
      <span className="min-w-5 text-center text-ui-meta tabular-nums text-muted-foreground">
        {count}
      </span>
      {onAddOne && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 max-sm:hidden touch:min-h-11 touch:min-w-11"
          aria-label={`Add one ${name}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onAddOne();
          }}
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}
function CardCustomizeButton({
  onCustomize,
  inMenu,
}: {
  onCustomize: () => void;
  inMenu: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        "touch:min-w-11 touch:min-h-11 absolute right-1 top-1 z-40 rounded-full bg-overlay/70 p-0.5 text-muted-foreground opacity-0 shadow transition-colors hover:text-foreground group-hover:opacity-100 touch:opacity-100",
        inMenu && "touch:hidden",
      )}
      title={`Customize card`}
      aria-label={`Customize card`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onCustomize();
      }}
    >
      <Palette className="h-3.5 w-3.5" />
    </button>
  );
}
function CardSelectionButton({
  name,
  selected,
  onSelect,
  inMenu,
}: {
  name: string;
  selected?: boolean;
  onSelect?: (cardName: string, addToSelection: boolean) => void;
  inMenu: boolean;
}) {
  if (!onSelect) return null;
  return (
    <button
      type="button"
      className={cn(
        "absolute bottom-1 left-1 z-40 flex h-7 w-7 items-center justify-center rounded-full border bg-background/90 opacity-0 shadow transition-opacity group-hover:opacity-100 touch:min-h-11 touch:min-w-11 touch:opacity-100",
        selected && "border-selection-border bg-selection text-selection-foreground opacity-100",
        inMenu && "touch:hidden",
      )}
      aria-label={selected ? `Deselect ${name}` : `Select ${name}`}
      aria-pressed={selected}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(name, false);
      }}
    >
      <Check className="h-4 w-4" />
    </button>
  );
}
function CardCornerActions({
  card,
  count,
  hasActionMenu,
  isCommander,
  commanderSlot = DEFAULT_COMMANDER_SLOT,
  onSetCommander,
  onRemoveCommander,
  isCover,
  onSetCover,
  isCoverBack,
  onSetCoverBack,
}: {
  card: DeckCard;
  count: number;
  hasActionMenu: boolean;
  isCommander?: boolean;
  commanderSlot?: CommanderSlot;
  onSetCommander?: () => void;
  onRemoveCommander?: () => void;
  isCover?: boolean;
  onSetCover?: () => void;
  isCoverBack?: boolean;
  onSetCoverBack?: () => void;
}) {
  const commanderHandler = isCommander ? onRemoveCommander : onSetCommander;
  return (
    <div className="absolute left-1 top-1 z-40 flex max-w-[calc(100%-0.5rem)] flex-wrap items-center gap-0.5">
      {count > 1 && (
        <span className="flex min-h-5 min-w-5 px-1 items-center justify-center rounded-full border border-white/20 bg-overlay/80 text-ui-meta font-bold text-white shadow">
          {count}
        </span>
      )}
      <CollectionOwnershipTooltip card={card} surface="visual" className="static" />
      {commanderHandler && (
        <button
          type="button"
          className={cn(
            "touch:min-w-11 touch:min-h-11 rounded-full p-0.5 shadow transition-colors",
            hasActionMenu && "touch:hidden",
            isCommander
              ? "bg-commander/90 text-white"
              : "bg-overlay/70 text-muted-foreground opacity-0 group-hover:opacity-100 touch:opacity-100",
          )}
          title={isCommander ? `Remove ${commanderSlot.noun}` : `Set as ${commanderSlot.noun}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            commanderHandler();
          }}
        >
          <GameIcon name={commanderSlot.icon} className="h-3.5 w-3.5" />
        </button>
      )}
      {onSetCover && (
        <button
          type="button"
          className={cn(
            "touch:min-w-11 touch:min-h-11 rounded-full p-0.5 shadow transition-colors",
            hasActionMenu && "touch:hidden",
            isCover
              ? "bg-selection/90 text-selection-foreground"
              : "bg-overlay/70 text-muted-foreground opacity-0 group-hover:opacity-100 touch:opacity-100",
          )}
          title={isCover ? `Remove as deck art cover` : `Set as deck art cover`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onSetCover();
          }}
        >
          <GameIcon name="book-cover" className="h-3.5 w-3.5" />
        </button>
      )}
      {onSetCoverBack && (
        <button
          type="button"
          className={cn(
            "touch:min-w-11 touch:min-h-11 rounded-full p-0.5 shadow transition-colors",
            hasActionMenu && "touch:hidden",
            isCoverBack
              ? "bg-selection/90 text-selection-foreground"
              : "bg-overlay/70 text-muted-foreground opacity-0 group-hover:opacity-100 touch:opacity-100",
          )}
          title={
            isCoverBack ? `Remove back face as deck art cover` : `Set back face as deck art cover`
          }
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onSetCoverBack();
          }}
        >
          <GameIcon name="book-cover" className="h-3.5 w-3.5" style={{ transform: "scaleX(-1)" }} />
        </button>
      )}
    </div>
  );
}
// Persisted in deck stackPositions — values must stay stable.
const STACK_SECTION_SIDEBOARD = "__sideboard__";
const STACK_SECTION_MAYBEBOARD = "__maybeboard__";
const STACK_SECTION_TAG_PREFIX = "__tag__";
const STACK_SECTION_SPECIAL_PREFIX = "__special__";
export interface CardContextActions {
  canCustomize?: boolean;
  onAddOne?: () => void;
  onRemoveOne?: () => void;
  onRemoveAll?: () => void;
  onReplaceCard?: () => void;
  onMoveOneToMain?: () => void;
  onMoveAllToMain?: () => void;
  onMoveOneToSide?: () => void;
  onMoveAllToSide?: () => void;
  onMoveOneToMaybe?: () => void;
  onMoveAllToMaybe?: () => void;
  onShowInfo?: () => void;
  onCustomize?: () => void;
  isCommander?: boolean;
  commanderSlot?: CommanderSlot;
  onSetCommander?: () => void;
  onRemoveCommander?: () => void;
  isCover?: boolean;
  onSetCover?: () => void;
  isCoverBack?: boolean;
  onSetCoverBack?: () => void;
  customTags?: string[];
  appliedTags?: string[];
  onApplyTag?: (tag: string) => void;
  onRemoveCustomTag?: (tag: string) => void;
  onCreateTag?: (tag: string) => void;
}
interface CardContextMenuProps extends CardContextActions {
  card: DeckCard;
  children: React.ReactNode;
  count: number;
  location: CardLocation;
  selected?: boolean;
  onToggleSelection?: () => void;
}
function MoveDestination({
  label,
  icon: Icon,
  count,
  onMoveOne,
  onMoveAll,
}: {
  label: string;
  icon: React.ComponentType<{
    className?: string;
  }>;
  count: number;
  onMoveOne?: () => void;
  onMoveAll?: () => void;
}) {
  if (!onMoveOne && !onMoveAll) return null;
  if (count <= 1 || !onMoveAll) {
    const handler = onMoveOne ?? onMoveAll!;
    return (
      <ContextMenuItem onSelect={handler}>
        <Icon className="mr-2 h-3.5 w-3.5" /> {label}
      </ContextMenuItem>
    );
  }
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <Icon className="mr-2 h-3.5 w-3.5" /> {label}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-36">
        {onMoveOne && <ContextMenuItem onSelect={onMoveOne}>Move 1</ContextMenuItem>}
        <ContextMenuItem onSelect={onMoveAll}>Move all ({count})</ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
function TagsSubmenu({
  customTags,
  appliedTags,
  onApplyTag,
  onRemoveCustomTag,
  onCreateTag,
}: {
  customTags?: string[];
  appliedTags?: string[];
  onApplyTag: (tag: string) => void;
  onRemoveCustomTag?: (tag: string) => void;
  onCreateTag?: (tag: string) => void;
}) {
  const [newTagInput, setNewTagInput] = useState("");
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <Bookmark className="mr-2 h-3.5 w-3.5" /> Tags
        {appliedTags && appliedTags.length > 0 && (
          <span className="ml-auto text-ui-meta text-muted-foreground">{appliedTags.length}</span>
        )}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-56">
        {customTags && customTags.length > 0 ? (
          customTags.map((tag) => {
            const applied = appliedTags?.includes(tag) ?? false;
            return (
              <ContextMenuItem
                key={tag}
                onSelect={() => onApplyTag(tag)}
                className="justify-between"
              >
                <span className="flex items-center gap-2 truncate">
                  <Bookmark className="h-3.5 w-3.5 shrink-0 text-primary/60" />
                  <span className="truncate">{tag}</span>
                  {applied && <Check className="h-3 w-3 shrink-0 text-primary/70" />}
                </span>
                {onRemoveCustomTag && (
                  <button
                    type="button"
                    className="touch:min-w-11 touch:min-h-11 ml-2 rounded p-0.5 text-destructive hover:bg-muted shrink-0"
                    title={`Remove "${tag}" from deck`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveCustomTag(tag);
                    }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </ContextMenuItem>
            );
          })
        ) : (
          <div className="px-2 py-1.5 text-ui-meta text-muted-foreground">No tags yet</div>
        )}
        {onCreateTag && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              asChild
              onSelect={(e: Event) => e.preventDefault()}
              onPointerMove={(e: ReactPointerEvent) => e.preventDefault()}
              onPointerLeave={(e: ReactPointerEvent) => e.preventDefault()}
              className="focus:bg-transparent p-1 cursor-text"
            >
              <div>
                <Input
                  className="touch:min-h-11 min-h-7 text-ui-input"
                  placeholder={`New tag\u2026`}
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter" && newTagInput.trim()) {
                      onCreateTag(newTagInput.trim());
                      setNewTagInput("");
                    }
                  }}
                  onKeyDownCapture={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                />
              </div>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
export function CardContextMenu({
  card,
  children,
  count,
  location,
  canCustomize = false,
  onAddOne,
  onRemoveOne,
  onRemoveAll,
  onReplaceCard,
  onMoveOneToMain,
  onMoveAllToMain,
  onMoveOneToSide,
  onMoveAllToSide,
  onMoveOneToMaybe,
  onMoveAllToMaybe,
  onShowInfo,
  onCustomize,
  isCommander,
  commanderSlot = DEFAULT_COMMANDER_SLOT,
  onSetCommander,
  onRemoveCommander,
  isCover,
  onSetCover,
  isCoverBack,
  onSetCoverBack,
  customTags,
  appliedTags,
  onApplyTag,
  onRemoveCustomTag,
  onCreateTag,
  selected,
  onToggleSelection,
}: CardContextMenuProps) {
  const paper = useContext(PaperDeckContext);
  const paperZone = paper?.zones.get(card.identity.id);
  const focusMoved = useRef(false);
  const menuPress = useRef<LongPressTimer | null>(null);
  const menuOpenedOnPress = useRef(false);
  useEffect(() => () => menuPress.current?.cancel(), []);
  const showTagSubmenu = !!onApplyTag && ((customTags && customTags.length > 0) || !!onCreateTag);
  const commanderHandler = isCommander ? onRemoveCommander : onSetCommander;
  const showAll = count > 1;
  const hasMoveActions =
    (location !== "main" && (onMoveOneToMain || onMoveAllToMain)) ||
    (location !== "side" && (onMoveOneToSide || onMoveAllToSide)) ||
    (location !== "maybe" && (onMoveOneToMaybe || onMoveAllToMaybe));
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onPointerDown={(event) => {
          menuOpenedOnPress.current = false;
          const card = event.currentTarget;
          if (
            event.pointerType !== "touch" ||
            !event.isPrimary ||
            card.getAttribute("aria-haspopup") !== "menu" ||
            (event.target instanceof Element && event.target.closest("button"))
          )
            return;
          const { clientX, clientY } = event;
          (menuPress.current ??= new LongPressTimer()).start(clientX, clientY, () => {
            menuOpenedOnPress.current = true;
            if (card.dataset.state !== "open") dispatchCardContextMenu(card, clientX, clientY);
          });
        }}
        onPointerMove={(event) => {
          if (event.isPrimary) menuPress.current?.move(event.clientX, event.clientY);
        }}
        onPointerUp={() => menuPress.current?.cancel()}
        onPointerCancel={() => menuPress.current?.cancel()}
        onClickCapture={(event) => {
          if (!menuOpenedOnPress.current) return;
          menuOpenedOnPress.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const { left, top } = event.currentTarget.getBoundingClientRect();
          dispatchCardContextMenu(event.currentTarget, left, top);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        className="w-52"
        aria-label={`${card.identity.name} card actions`}
        onCloseAutoFocus={(event) => {
          if (focusMoved.current) event.preventDefault();
          focusMoved.current = false;
        }}
      >
        {paper && paperZone && (
          <ContextMenuItem
            onSelect={() => {
              focusMoved.current = true;
              paper.openCard(card.identity.name, paperZone);
            }}
          >
            <ArrowRightLeft className="mr-2 h-3.5 w-3.5" />
            {paper.deckId ? "Manage paper copies" : "View copy locations"}
          </ContextMenuItem>
        )}
        {onToggleSelection && (
          <ContextMenuItem onSelect={onToggleSelection}>
            <Check className="mr-2 h-3.5 w-3.5" /> {selected ? "Deselect card" : "Select card"}
          </ContextMenuItem>
        )}
        {onShowInfo && (
          <>
            <ContextMenuItem onSelect={onShowInfo}>
              <Info className="mr-2 h-3.5 w-3.5" /> Card info
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        {onAddOne && (
          <ContextMenuItem
            onSelect={(e: Event) => {
              e.preventDefault();
              onAddOne();
            }}
          >
            <Plus className="mr-2 h-3.5 w-3.5" /> Add 1
          </ContextMenuItem>
        )}
        {onRemoveOne && (
          <ContextMenuItem
            onSelect={(e: Event) => {
              e.preventDefault();
              onRemoveOne();
            }}
          >
            <Minus className="mr-2 h-3.5 w-3.5" /> Remove 1
          </ContextMenuItem>
        )}
        {onRemoveAll && showAll && (
          <ContextMenuItem onSelect={onRemoveAll} className="text-destructive">
            <Trash2 className="mr-2 h-3.5 w-3.5" /> Remove all ({count})
          </ContextMenuItem>
        )}
        {onReplaceCard && (
          <ContextMenuItem
            onSelect={() => {
              focusMoved.current = true;
              onReplaceCard();
            }}
          >
            <ArrowRightLeft className="mr-2 h-3.5 w-3.5" /> Replace this card
          </ContextMenuItem>
        )}
        {hasMoveActions && <ContextMenuSeparator />}
        {location !== "main" && (
          <MoveDestination
            label={`Move to main`}
            icon={ArrowUpToLine}
            count={count}
            onMoveOne={onMoveOneToMain}
            onMoveAll={onMoveAllToMain}
          />
        )}
        {location !== "side" && (
          <MoveDestination
            label={`Move to sideboard`}
            icon={ArrowDownToLine}
            count={count}
            onMoveOne={onMoveOneToSide}
            onMoveAll={onMoveAllToSide}
          />
        )}
        {location !== "maybe" && (
          <MoveDestination
            label={`Move to maybeboard`}
            icon={HelpCircle}
            count={count}
            onMoveOne={onMoveOneToMaybe}
            onMoveAll={onMoveAllToMaybe}
          />
        )}
        {(commanderHandler || onSetCover || onSetCoverBack) && <ContextMenuSeparator />}
        {commanderHandler && (
          <ContextMenuItem onSelect={commanderHandler}>
            <GameIcon name={commanderSlot.icon} className="mr-2 h-3.5 w-3.5" />
            {isCommander ? `Remove ${commanderSlot.noun}` : `Set as ${commanderSlot.noun}`}
          </ContextMenuItem>
        )}
        {onSetCover && (
          <ContextMenuItem onSelect={onSetCover}>
            <GameIcon name="book-cover" className="mr-2 h-3.5 w-3.5" />
            {isCover ? `Remove deck cover` : `Set as deck cover`}
          </ContextMenuItem>
        )}
        {onSetCoverBack && (
          <ContextMenuItem onSelect={onSetCoverBack}>
            <GameIcon
              name="book-cover"
              className="mr-2 h-3.5 w-3.5"
              style={{ transform: "scaleX(-1)" }}
            />
            {isCoverBack ? `Remove back face cover` : `Set back face as cover`}
          </ContextMenuItem>
        )}
        {showTagSubmenu && (
          <>
            <ContextMenuSeparator />
            <TagsSubmenu
              customTags={customTags}
              appliedTags={appliedTags}
              onApplyTag={onApplyTag!}
              onRemoveCustomTag={onRemoveCustomTag}
              onCreateTag={onCreateTag}
            />
          </>
        )}
        {canCustomize && onCustomize && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() => {
                focusMoved.current = true;
                onCustomize();
              }}
            >
              <Palette className="mr-2 h-3.5 w-3.5" /> Customize card…
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
function DraggableStackCard({
  group,
  dragId,
  cardWidth,
  index,
  onAddOne,
  onRemoveOne,
  onCustomize,
  onUntag,
  isSelected,
  onSelect,
  onShowInfo,
  topOffset,
  onCardHover,
  onCardLeave,
  contextLocation,
  contextActions,
  sourceTag,
}: {
  group: CardGroup;
  dragId: string;
  cardWidth: number;
  index: number;
  onAddOne: () => void;
  onRemoveOne: () => void;
  onCustomize?: (card: DeckCard) => void;
  onUntag?: (cardName: string) => void;
  isSelected?: boolean;
  onSelect?: (cardName: string, addToSelection: boolean) => void;
  onShowInfo?: () => void;
  topOffset: number;
  onCardHover: (index: number) => void;
  onCardLeave: () => void;
  contextLocation?: CardLocation;
  contextActions?: CardContextActions;
  sourceTag?: string;
}) {
  const { name } = group.card.identity;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { type: "deck-card", card: group.card, name, sourceTag },
  });
  const unsupported = useIsUnsupported(name);
  const isCombo = useIsComboCard(name);
  const isGameChanger = useIsGameChangerCard(name);
  const ownership = useCardCollectionOwnership(group.card);
  const ownershipSummary = useDeckCardOwnership(group.card);
  const content = (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={cn(
        "absolute left-0 group cursor-grab active:cursor-grabbing transition-[top] duration-200 ease-out",
        isDragging && "opacity-30",
        isSelected && cn(CARD_RING.selected, "z-50"),
        unsupported && "ring-2 ring-warning/70 rounded-[4%]",
        isCombo && !isSelected && !unsupported && "ring-2 ring-counter-charge/70 rounded-[4%]",
        ownershipHighlight(ownership, "stack"),
        ownershipSummary?.status === "partial" &&
          "rounded-[4%] outline outline-2 outline-warning/70",
      )}
      style={{ top: topOffset, width: cardWidth, zIndex: index + 1 }}
      data-card-name={name}
      data-card-id={group.card.identity.id}
      data-card-supported={unsupported ? "false" : undefined}
      data-card-ownership={ownership}
      aria-label={group.count === 1 ? `${name}, one copy` : `${name}, ${group.count} copies`}
      aria-haspopup={contextActions && contextLocation ? "menu" : undefined}
      aria-keyshortcuts={contextActions && contextLocation ? "Shift+F10" : undefined}
      aria-pressed={isSelected}
      onMouseEnter={() => onCardHover(index)}
      onMouseLeave={onCardLeave}
      onClick={(e) => handleCardClick(e, name, onSelect, onShowInfo)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === " ") {
          event.preventDefault();
          onSelect?.(name, event.shiftKey);
        } else if (event.key === "Enter") {
          event.preventDefault();
          onShowInfo?.();
        }
      }}
      onContextMenu={(e) => handleCardContextClick(e, name, onSelect)}
    >
      <CardThumbnail card={group.card} />
      <CardCornerActions
        card={group.card}
        count={group.count}
        hasActionMenu={!!contextActions}
        isCommander={contextActions?.isCommander}
        commanderSlot={contextActions?.commanderSlot}
        onSetCommander={contextActions?.onSetCommander}
        onRemoveCommander={contextActions?.onRemoveCommander}
        isCover={contextActions?.isCover}
        onSetCover={contextActions?.onSetCover}
        isCoverBack={contextActions?.isCoverBack}
        onSetCoverBack={contextActions?.onSetCoverBack}
      />
      {unsupported && (
        <div
          className="absolute top-1 right-8 z-30 rounded-full bg-warning/90 p-0.5 text-background shadow touch:right-12"
          title={`Unsupported by the Manabrew and Forge engines`}
        >
          <AlertTriangle className="h-3 w-3" />
        </div>
      )}
      <CardAnalysisBadges isCombo={isCombo} isGameChanger={isGameChanger} />
      <CardHoverOverlay
        actions={buildCardActions(onAddOne, onRemoveOne, onUntag ? () => onUntag(name) : undefined)}
        rounded="rounded-[4%]"
        className={cn(contextActions && "touch:hidden")}
      />
      <CardSelectionButton
        name={name}
        selected={isSelected}
        onSelect={onSelect}
        inMenu={!!contextActions}
      />
      {!contextActions && onCustomize && (
        <CardCustomizeButton inMenu={false} onCustomize={() => onCustomize(group.card)} />
      )}
    </div>
  );
  if (!contextActions || !contextLocation) return content;
  return (
    <CardContextMenu
      card={group.card}
      count={group.count}
      location={contextLocation}
      {...contextActions}
      selected={isSelected}
      onToggleSelection={onSelect ? () => onSelect(name, false) : undefined}
    >
      {content}
    </CardContextMenu>
  );
}
interface DragHandleProps {
  onMouseDown: (e: React.MouseEvent) => void;
}
function EmptyStackBoard({
  label,
  cardWidth,
  dragHandleProps,
  extraContent,
}: {
  label: string;
  cardWidth: number;
  dragHandleProps: DragHandleProps;
  extraContent?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col" style={{ width: cardWidth }}>
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <div
          className="shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground/40 hover:text-muted-foreground transition-colors"
          onMouseDown={dragHandleProps.onMouseDown}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </div>
        <span className="text-ui-label font-semibold text-muted-foreground">{label}</span>
        {extraContent}
      </div>
      <div className="border-2 border-dashed border-border/40 rounded-lg py-4 flex items-center justify-center">
        <p className="text-ui-meta text-muted-foreground/40">Drop here</p>
      </div>
    </div>
  );
}
interface StackColumnProps {
  label: string;
  sectionId: string;
  groups: CardGroup[];
  cardWidth: number;
  onAddOne: (g: CardGroup) => void;
  onRemoveOne: (card: DeckCard) => void;
  onCustomize?: (card: DeckCard) => void;
  onUntag?: (cardName: string) => void;
  selectedCards?: Set<string>;
  onSelectCard?: (cardName: string, addToSelection: boolean) => void;
  onShowInfo?: (card: DeckCard) => void;
  dragHandleProps?: DragHandleProps;
  contextMenuFor?: (g: CardGroup) => {
    location: CardLocation;
    actions: CardContextActions;
  } | null;
  sourceTag?: string;
  extraContent?: React.ReactNode;
}
function StackColumn({
  label,
  sectionId,
  groups,
  cardWidth,
  onAddOne,
  onRemoveOne,
  onCustomize,
  onUntag,
  selectedCards,
  onSelectCard,
  onShowInfo,
  dragHandleProps,
  contextMenuFor,
  sourceTag,
  extraContent,
}: StackColumnProps) {
  const [open, setOpen] = useDeckSectionOpen();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const cardHeight = Math.round(cardWidth * 1.4);
  const peek = Math.max(44, Math.round(cardHeight * 0.22));
  const count = groups.reduce((s, g) => s + g.count, 0);
  // When a card is hovered, cards below it slide down to reveal the full card
  const spreadAmount = cardHeight - peek;
  const getTop = (i: number) => {
    const base = i * peek;
    if (hoveredIdx === null || i <= hoveredIdx) return base;
    return base + spreadAmount;
  };
  const totalHeight =
    groups.length > 0
      ? hoveredIdx !== null
        ? getTop(groups.length - 1) + cardHeight
        : peek * (groups.length - 1) + cardHeight
      : 0;
  return (
    <div className="shrink-0 flex flex-col" style={{ width: cardWidth }}>
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {dragHandleProps && (
          <div
            className="shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground/40 hover:text-muted-foreground transition-colors"
            onMouseDown={dragHandleProps.onMouseDown}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </div>
        )}
        <button
          type="button"
          className="touch:min-w-11 touch:min-h-11 flex min-w-0 items-center gap-1 text-ui-label font-semibold text-muted-foreground"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDown
            className={cn("h-3.5 w-3.5 shrink-0 transition-transform", !open && "-rotate-90")}
          />
          <span className="truncate">
            {label} <span className="font-normal opacity-60">({count})</span>
          </span>
        </button>
        {extraContent}
      </div>
      {open && (
        <div
          className="relative transition-[height] duration-200 ease-out"
          style={{ height: totalHeight }}
        >
          {groups.map((g, i) => {
            const cm = contextMenuFor?.(g);
            return (
              <DraggableStackCard
                key={g.key}
                group={g}
                dragId={`deck-${sectionId}-${g.key}`}
                cardWidth={cardWidth}
                index={i}
                onAddOne={() => onAddOne(g)}
                onRemoveOne={() => onRemoveOne(g.card)}
                onCustomize={onCustomize}
                onUntag={onUntag ? () => onUntag(g.card.identity.name) : undefined}
                isSelected={selectedCards?.has(g.card.identity.name.toLowerCase())}
                onSelect={onSelectCard}
                onShowInfo={onShowInfo ? () => onShowInfo(g.card) : undefined}
                topOffset={getTop(i)}
                onCardHover={setHoveredIdx}
                onCardLeave={() => setHoveredIdx(null)}
                contextLocation={cm?.location}
                contextActions={cm?.actions}
                sourceTag={sourceTag}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
interface CardVisualProps {
  group: CardGroup;
  dragId: string;
  onAddOne: () => void;
  onRemoveOne: () => void;
  onCustomize: () => void;
  isSelected?: boolean;
  onSelect?: (cardName: string, addToSelection: boolean) => void;
  onShowInfo?: () => void;
  onUntag?: () => void;
  isCommander?: boolean;
  showCommander?: boolean;
  commanderSlot?: CommanderSlot;
  onSetCommander?: () => void;
  onRemoveCommander?: () => void;
  isCover?: boolean;
  isCoverBack?: boolean;
  onSetCover?: () => void;
  onSetCoverBack?: () => void;
  contextLocation?: CardLocation;
  contextActions?: CardContextActions;
  sourceTag?: string;
}
function CardVisual({
  group,
  dragId,
  onAddOne,
  onRemoveOne,
  onCustomize,
  isSelected,
  onSelect,
  onShowInfo,
  onUntag,
  isCommander,
  showCommander,
  commanderSlot = DEFAULT_COMMANDER_SLOT,
  onSetCommander,
  onRemoveCommander,
  isCover,
  isCoverBack,
  onSetCover,
  onSetCoverBack,
  contextLocation,
  contextActions,
  sourceTag,
}: CardVisualProps) {
  const { name } = group.card.identity;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { type: "deck-card", card: group.card, name, sourceTag },
  });
  const unsupported = useIsUnsupported(name);
  const isCombo = useIsComboCard(name);
  const isGameChanger = useIsGameChangerCard(name);
  const ownership = useCardCollectionOwnership(group.card);
  const ownershipSummary = useDeckCardOwnership(group.card);
  const visualContent = (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={cn(
        "relative group cursor-grab active:cursor-grabbing select-none transition-[box-shadow]",
        isDragging && "opacity-30",
        isSelected && cn(CARD_RING.selected, "rounded-lg"),
        unsupported && "ring-2 ring-warning/70 rounded-lg",
        isCombo && !isSelected && !unsupported && "ring-2 ring-counter-charge/70 rounded-lg",
        ownershipHighlight(ownership, "grid"),
        ownershipSummary?.status === "partial" && "rounded-lg outline outline-2 outline-warning/70",
      )}
      data-card-name={name}
      data-card-id={group.card.identity.id}
      data-card-supported={unsupported ? "false" : undefined}
      data-card-ownership={ownership}
      aria-label={group.count === 1 ? `${name}, one copy` : `${name}, ${group.count} copies`}
      aria-haspopup={contextActions && contextLocation ? "menu" : undefined}
      aria-keyshortcuts={contextActions && contextLocation ? "Shift+F10" : undefined}
      aria-pressed={isSelected}
      onClick={(e) => handleCardClick(e, name, onSelect, onShowInfo)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === " ") {
          event.preventDefault();
          onSelect?.(name, event.shiftKey);
        } else if (event.key === "Enter") {
          event.preventDefault();
          onShowInfo?.();
        }
      }}
      onContextMenu={(e) => handleCardContextClick(e, name, onSelect)}
    >
      <CardThumbnail card={group.card} />
      <CardCornerActions
        card={group.card}
        count={group.count}
        hasActionMenu={!!contextActions}
        isCommander={isCommander}
        commanderSlot={commanderSlot}
        onSetCommander={showCommander ? onSetCommander : undefined}
        onRemoveCommander={showCommander ? onRemoveCommander : undefined}
        isCover={isCover}
        onSetCover={onSetCover}
        isCoverBack={isCoverBack}
        onSetCoverBack={onSetCoverBack}
      />
      {unsupported && (
        <div
          className="absolute top-1 right-1 z-30 rounded-full bg-warning/90 p-0.5 text-background shadow"
          title={`Unsupported by the Manabrew and Forge engines`}
        >
          <AlertTriangle className="h-3 w-3" />
        </div>
      )}
      <CardAnalysisBadges isCombo={isCombo} isGameChanger={isGameChanger} />
      {contextActions?.canCustomize && (
        <CardCustomizeButton onCustomize={onCustomize} inMenu={!!contextActions} />
      )}
      <CardHoverOverlay
        actions={buildCardActions(onAddOne, onRemoveOne, onUntag)}
        className={cn(contextActions && "touch:hidden")}
      />
      <CardSelectionButton
        name={name}
        selected={isSelected}
        onSelect={onSelect}
        inMenu={!!contextActions}
      />
    </div>
  );
  if (!contextActions || !contextLocation) return visualContent;
  return (
    <CardContextMenu
      card={group.card}
      count={group.count}
      location={contextLocation}
      {...contextActions}
      selected={isSelected}
      onToggleSelection={onSelect ? () => onSelect(name, false) : undefined}
    >
      {visualContent}
    </CardContextMenu>
  );
}
const DraggableMiniRow = forwardRef<
  HTMLDivElement,
  {
    dragId: string;
    card: DeckCard;
    className?: string;
    children: React.ReactNode;
  } & React.HTMLAttributes<HTMLDivElement>
>(function DraggableMiniRow({ dragId, card, className, children, ...rest }, forwardedRef) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { type: "deck-card", card, name: card.identity.name },
  });
  // Merge dnd-kit's node ref with any ref injected by a wrapping
  // ContextMenuTrigger (`asChild`), which also needs it to anchor the menu.
  const setRefs = (node: HTMLDivElement | null) => {
    setNodeRef(node);
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };
  return (
    <div
      ref={setRefs}
      {...rest}
      {...listeners}
      {...attributes}
      className={cn(
        className,
        "cursor-grab active:cursor-grabbing select-none",
        isDragging && "opacity-30",
      )}
      data-card-name={card.identity.name}
      data-card-id={card.identity.id}
    >
      {children}
      <CardMenuButton alwaysVisible />
    </div>
  );
});
interface CardRowProps {
  group: CardGroup;
  dragId: string;
  isSelected?: boolean;
  onSelect?: (cardName: string, addToSelection: boolean) => void;
  onShowInfo?: () => void;
  onAddOne: () => void;
  onRemoveOne: () => void;
  contextActions?: CardContextActions;
  sourceTag?: string;
}
function CardRow({
  group,
  dragId,
  isSelected,
  onSelect,
  onShowInfo,
  onAddOne,
  onRemoveOne,
  contextActions,
  sourceTag,
}: CardRowProps) {
  const { name } = group.card.identity;
  const localizedDetails = useLocalizedCardDetails(group.card);
  const displayName = localizedDetails?.name ?? name;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { type: "deck-card", card: group.card, name, sourceTag },
  });
  const unsupported = useIsUnsupported(name);
  const isCombo = useIsComboCard(name);
  const isGameChanger = useIsGameChangerCard(name);
  const ownership = useCardCollectionOwnership(group.card);
  const ownershipSummary = useDeckCardOwnership(group.card);
  const rowContent = (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={cn(
        "flex touch:min-h-11 items-center gap-1 group hover:bg-muted/40 rounded px-1 py-0.5 cursor-grab active:cursor-grabbing select-none transition-colors",
        isDragging && "opacity-30",
        isSelected && "bg-selection/20",
        unsupported && "bg-warning/10 ring-1 ring-warning/40",
        ownership === "exact" && "border-l-2 border-legality-legal bg-legality-legal/10",
        ownership === "other" && "border-l-2 border-dashed border-primary/70 bg-primary/5",
        ownershipSummary?.status === "partial" && "border-l-2 border-warning bg-warning/10",
      )}
      data-card-name={name}
      data-card-id={group.card.identity.id}
      data-card-supported={unsupported ? "false" : undefined}
      data-card-ownership={ownership}
      aria-label={
        group.count === 1 ? `${displayName}, one copy` : `${displayName}, ${group.count} copies`
      }
      aria-pressed={isSelected}
      onClick={(e) => {
        e.stopPropagation();
        if ((e.shiftKey || e.ctrlKey || e.metaKey) && onSelect) {
          onSelect(name, e.shiftKey);
        } else if (onShowInfo) {
          onShowInfo();
        }
      }}
      onContextMenu={(e) => handleCardContextClick(e, name, onSelect)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === " ") {
          event.preventDefault();
          onSelect?.(name, event.shiftKey);
        } else if (event.key === "Enter") {
          event.preventDefault();
          onShowInfo?.();
        }
      }}
    >
      <CollectionOwnershipTooltip card={group.card} surface="text" />
      <button
        type="button"
        className={cn(
          "w-4 h-4 touch:min-h-11 touch:min-w-11 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:border-selection-border",
          isSelected
            ? "bg-selection border-selection-border text-selection-foreground"
            : "border-muted-foreground/40",
        )}
        aria-label={isSelected ? `Deselect ${displayName}` : `Select ${displayName}`}
        aria-pressed={isSelected}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onSelect?.(name, e.shiftKey);
        }}
      >
        {isSelected && <span className="text-ui-caption font-bold">✓</span>}
      </button>
      <CardQuantityControls
        name={displayName}
        count={group.count}
        onAddOne={onAddOne}
        onRemoveOne={onRemoveOne}
      />
      {unsupported && (
        <AlertTriangle
          className="h-3 w-3 text-warning shrink-0"
          aria-label={`Card unsupported by the Manabrew and Forge engines`}
        />
      )}
      <span
        className={cn("text-ui-label flex-1 truncate", unsupported && "text-warning")}
        title={
          unsupported
            ? `${displayName} - unsupported by the Manabrew and Forge engines`
            : displayName
        }
      >
        {displayName}
      </span>
      {isGameChanger && (
        <Gem className="h-3 w-3 text-pt-lethal shrink-0" aria-label={`Game Changer`} />
      )}
      {isCombo && (
        <Sparkles
          className="h-3 w-3 text-counter-charge shrink-0"
          aria-label={`Part of a combo in this deck`}
        />
      )}
      {group.card.manaCost && (
        <ManaSymbols cost={group.card.manaCost} size="sm" className="shrink-0" />
      )}
      {group.card.power && group.card.toughness && (
        <span className="text-ui-meta text-muted-foreground/60 shrink-0 font-mono">
          {group.card.power}/{group.card.toughness}
        </span>
      )}
      {contextActions && <CardMenuButton alwaysVisible />}
    </div>
  );
  if (!contextActions) return rowContent;
  return (
    <CardContextMenu
      card={group.card}
      count={group.count}
      location="main"
      {...contextActions}
      selected={isSelected}
      onToggleSelection={onSelect ? () => onSelect(name, false) : undefined}
    >
      {rowContent}
    </CardContextMenu>
  );
}
interface CardSectionProps {
  canCustomize: boolean;
  label: string;
  sectionId: string;
  groups: CardGroup[];
  commanderNames?: Set<string>;
  deckFormat?: string;
  viewMode: ViewMode;
  cardWidth: number;
  onAddOne: (g: CardGroup) => void;
  onRemoveOne: (card: DeckCard) => void;
  onRemoveAll: (name: string) => void;
  onReplaceCard?: (card: DeckCard) => void;
  onSetCommander: (card: DeckCard) => void;
  onRemoveCommander: (card?: DeckCard) => void;
  onMoveOneToSide: (name: string) => void;
  onMoveAllToSide: (name: string) => void;
  onMoveOneToMaybe: (name: string) => void;
  onMoveAllToMaybe: (name: string) => void;
  onCustomize: (card: DeckCard) => void;
  selectedCards?: Set<string>;
  onSelectCard?: (cardName: string, addToSelection: boolean) => void;
  onShowInfo?: (card: DeckCard) => void;
  // Tag-specific props (optional)
  tag?: string;
  onUntagCard?: (cardName: string) => void;
  onRemoveTag?: () => void;
  coverCardName?: string;
  coverCardFace?: number;
  onSetCover?: (card: DeckCard) => void;
  onSetCoverBack?: (card: DeckCard) => void;
  customTags?: string[];
  cardTagsByName?: Record<string, string[]>;
  onApplyCardTag?: (cardName: string, tag: string) => void;
  onCreateAndApplyTag?: (cardName: string, tag: string) => void;
  onRemoveCustomTag?: (tag: string) => void;
}
function CardSection({
  label,
  sectionId,
  groups,
  commanderNames,
  deckFormat,
  viewMode,
  cardWidth,
  canCustomize,
  onAddOne,
  onRemoveOne,
  onRemoveAll,
  onReplaceCard,
  onSetCommander,
  onRemoveCommander,
  onMoveOneToSide,
  onMoveAllToSide,
  onMoveOneToMaybe,
  onMoveAllToMaybe,
  onCustomize,
  selectedCards,
  onSelectCard,
  onShowInfo,
  tag,
  onUntagCard,
  onRemoveTag,
  coverCardName,
  coverCardFace,
  onSetCover,
  onSetCoverBack,
  customTags,
  cardTagsByName,
  onApplyCardTag,
  onCreateAndApplyTag,
  onRemoveCustomTag,
}: CardSectionProps) {
  const [open, setOpen] = useDeckSectionOpen();
  const isTagSection = !!tag;
  const { setNodeRef, isOver } = useDroppable({
    id: isTagSection ? `${DROP_ZONE.TAG_PREFIX}${tag}` : `section-${sectionId}`,
    disabled: !isTagSection,
  });
  if (!isTagSection && groups.length === 0) return null;
  const count = groups.reduce((s, g) => s + g.count, 0);
  const dragPrefix = isTagSection ? `deck-tag-${tag}` : `deck-${sectionId}`;
  const effectiveRemoveOne = (card: DeckCard) => {
    if (isTagSection && onUntagCard) onUntagCard(card.identity.name);
    else onRemoveOne(card);
  };
  const contextActionsFor = (group: CardGroup): CardContextActions => {
    const { name } = group.card.identity;
    return {
      canCustomize,
      onAddOne: () => onAddOne(group),
      onRemoveOne: () => effectiveRemoveOne(group.card),
      onRemoveAll: () => onRemoveAll(name),
      onReplaceCard: onReplaceCard ? () => onReplaceCard(group.card) : undefined,
      onMoveOneToSide: () => onMoveOneToSide(name),
      onMoveAllToSide: () => onMoveAllToSide(name),
      onMoveOneToMaybe: () => onMoveOneToMaybe(name),
      onMoveAllToMaybe: () => onMoveAllToMaybe(name),
      onShowInfo: onShowInfo ? () => onShowInfo(group.card) : undefined,
      onCustomize: () => onCustomize(group.card),
      isCommander: commanderNames?.has(name) ?? false,
      commanderSlot: commanderSlotFor(group.card, deckFormat),
      onSetCommander: formatRequiresCommander(deckFormat)
        ? () => onSetCommander(group.card)
        : undefined,
      onRemoveCommander: formatRequiresCommander(deckFormat)
        ? () => onRemoveCommander(group.card)
        : undefined,
      isCover: coverCardName === name && (coverCardFace ?? 0) === 0,
      onSetCover: onSetCover ? () => onSetCover(group.card) : undefined,
      isCoverBack: coverCardName === name && coverCardFace === 1,
      onSetCoverBack:
        group.card.isDoubleFaced && onSetCoverBack ? () => onSetCoverBack(group.card) : undefined,
      customTags,
      appliedTags: cardTagsByName?.[name.toLowerCase()],
      onApplyTag: onApplyCardTag ? (nextTag) => onApplyCardTag(name, nextTag) : undefined,
      onRemoveCustomTag,
      onCreateTag: onCreateAndApplyTag
        ? (nextTag) => onCreateAndApplyTag(name, nextTag)
        : undefined,
    };
  };
  const headerExtra =
    isTagSection && onRemoveTag ? (
      <Button
        size="icon"
        variant="ghost"
        className="touch:min-w-11 touch:min-h-11 min-h-5 w-5 text-destructive opacity-0 group-hover:opacity-100 touch:opacity-100 transition-opacity shrink-0"
        title={`Remove "${tag}" tag`}
        onClick={onRemoveTag}
      >
        <X className="h-3 w-3" />
      </Button>
    ) : undefined;
  return (
    <div
      ref={isTagSection ? setNodeRef : undefined}
      className={cn(
        "mb-3 [content-visibility:auto] [contain-intrinsic-size:auto_240px]",
        isTagSection && "rounded-lg transition-colors p-1 -mx-1",
        isOver && "bg-primary/10",
      )}
    >
      <SectionHeader
        label={label}
        count={count}
        extraContent={headerExtra}
        open={open}
        onToggle={() => setOpen((value) => !value)}
      />

      {!open ? null : groups.length === 0 ? (
        <EmptyDropZone message={`Drag cards here`} />
      ) : viewMode === "list" ? (
        <div className="space-y-0.5">
          {groups.map((g) => {
            const { name } = g.card.identity;
            return (
              <div
                key={g.key}
                className={cn("flex items-center gap-1", isTagSection && "group/tag")}
              >
                <div className="flex-1 min-w-0">
                  <CardRow
                    group={g}
                    dragId={`${dragPrefix}-${g.key}`}
                    sourceTag={isTagSection ? tag : undefined}
                    isSelected={selectedCards?.has(name.toLowerCase())}
                    onSelect={onSelectCard}
                    onShowInfo={onShowInfo ? () => onShowInfo(g.card) : undefined}
                    onAddOne={() => onAddOne(g)}
                    onRemoveOne={() => onRemoveOne(g.card)}
                    contextActions={contextActionsFor(g)}
                  />
                </div>
                {isTagSection && onUntagCard && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="touch:min-w-11 touch:min-h-11 min-h-5 w-5 text-muted-foreground/40 opacity-0 group-hover/tag:opacity-100 touch:opacity-100 transition-opacity shrink-0"
                    title={`Remove from this tag`}
                    onClick={() => onUntagCard(name)}
                  >
                    <Tag className="h-3 w-3" />
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {groups.map((g) => {
            const { name } = g.card.identity;
            return (
              <div key={g.key} className="shrink-0" style={{ width: cardWidth }}>
                <CardVisual
                  group={g}
                  dragId={`${dragPrefix}-${g.key}`}
                  sourceTag={isTagSection ? tag : undefined}
                  onAddOne={() => onAddOne(g)}
                  onRemoveOne={() => effectiveRemoveOne(g.card)}
                  onUntag={isTagSection && onUntagCard ? () => onUntagCard(name) : undefined}
                  onCustomize={() => onCustomize(g.card)}
                  isSelected={selectedCards?.has(name.toLowerCase())}
                  onSelect={onSelectCard}
                  onShowInfo={onShowInfo ? () => onShowInfo(g.card) : undefined}
                  isCommander={commanderNames?.has(name) ?? false}
                  showCommander={formatRequiresCommander(deckFormat)}
                  commanderSlot={commanderSlotFor(g.card, deckFormat)}
                  onSetCommander={() => onSetCommander(g.card)}
                  onRemoveCommander={onRemoveCommander}
                  isCover={coverCardName === name && (coverCardFace ?? 0) === 0}
                  isCoverBack={coverCardName === name && coverCardFace === 1}
                  onSetCover={onSetCover ? () => onSetCover(g.card) : undefined}
                  onSetCoverBack={
                    g.card.isDoubleFaced && onSetCoverBack
                      ? () => onSetCoverBack(g.card)
                      : undefined
                  }
                  contextLocation="main"
                  contextActions={contextActionsFor(g)}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
function DroppableStackTag({
  tag,
  groups,
  cardWidth,
  onAddOne,
  onRemoveOne,
  onCustomize,
  onRemoveTag,
  onUntagCard,
  selectedCards,
  onSelectCard,
  dragHandleProps,
  contextMenuFor,
}: {
  tag: string;
  groups: CardGroup[];
  cardWidth: number;
  onAddOne: (g: CardGroup) => void;
  onRemoveOne: (card: DeckCard) => void;
  onCustomize: (card: DeckCard) => void;
  onRemoveTag: () => void;
  onUntagCard?: (cardName: string, tag: string) => void;
  selectedCards?: Set<string>;
  onSelectCard?: (cardName: string, addToSelection: boolean) => void;
  dragHandleProps?: DragHandleProps;
  contextMenuFor?: (group: CardGroup) => {
    location: CardLocation;
    actions: CardContextActions;
  };
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${DROP_ZONE.TAG_PREFIX}${tag}` });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "shrink-0 rounded-lg transition-colors p-2 -m-1 min-h-[160px]",
        isOver && "bg-primary/10 border-2 border-dashed border-primary/40",
      )}
      style={{ minWidth: cardWidth + 8 }}
    >
      {groups.length > 0 ? (
        <StackColumn
          label={tag}
          sectionId={`tag-${tag}`}
          sourceTag={tag}
          groups={groups}
          cardWidth={cardWidth}
          onAddOne={onAddOne}
          onRemoveOne={onRemoveOne}
          onCustomize={onCustomize}
          onUntag={onUntagCard ? (cardName) => onUntagCard(cardName, tag) : undefined}
          selectedCards={selectedCards}
          onSelectCard={onSelectCard}
          dragHandleProps={dragHandleProps}
          contextMenuFor={contextMenuFor}
        />
      ) : (
        <div className="flex flex-col h-full" style={{ width: cardWidth }}>
          <div className="flex items-center gap-1 mb-2">
            {dragHandleProps && (
              <div
                className="shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground/40 hover:text-muted-foreground transition-colors touch-none"
                onMouseDown={dragHandleProps.onMouseDown}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </div>
            )}
            <Tag className="h-3 w-3 text-primary/60 shrink-0" />
            <span className="text-ui-label font-semibold text-muted-foreground truncate">
              {tag}
            </span>
            <Button
              size="icon"
              variant="ghost"
              className="touch:min-w-11 touch:min-h-11 min-h-4 w-4 text-destructive shrink-0 ml-auto"
              onClick={onRemoveTag}
            >
              <X className="h-2.5 w-2.5" />
            </Button>
          </div>
          <div className="border-2 border-dashed border-border/40 rounded-lg flex-1 flex items-center justify-center">
            <p className="text-ui-meta text-muted-foreground/40 text-center">Drop cards here</p>
          </div>
        </div>
      )}
    </div>
  );
}
export interface DeckListViewProps {
  canCustomize: boolean;
  viewMode: ViewMode;
  cardSize: number;
  commanders: DeckCard[];
  commandZone: React.ReactNode;
  tokensSection?: React.ReactNode;
  deckFormat: string;
  mainSections: Array<
    SectionDefinition & {
      groups: CardGroup[];
    }
  >;
  otherGroups: CardGroup[];
  sideboardGroups: CardGroup[];
  maybeboardGroups: CardGroup[];
  specialSections: Array<{
    id: string;
    label: string;
    groups: CardGroup[];
  }>;
  stackColumns: Array<
    SectionDefinition & {
      groups: CardGroup[];
    }
  >;
  isOverSide: boolean;
  setSideDropRef: (node: HTMLElement | null) => void;
  isOverMaybe: boolean;
  setMaybeDropRef: (node: HTMLElement | null) => void;
  onAddOne: (g: CardGroup) => void;
  onRemoveOne: (card: DeckCard) => void;
  onRemoveAll: (name: string) => void;
  onReplaceCard?: (card: DeckCard) => void;
  onSetCommander: (card: DeckCard) => void;
  onRemoveCommander: (card?: DeckCard) => void;
  onMoveOneToSide: (name: string) => void;
  onMoveAllToSide: (name: string) => void;
  onMoveOneToMaybe: (name: string) => void;
  onMoveAllToMaybe: (name: string) => void;
  onMoveOneFromSideToMain: (name: string) => void;
  onMoveAllFromSideToMain: (name: string) => void;
  onMoveOneFromSideToMaybe: (name: string) => void;
  onMoveAllFromSideToMaybe: (name: string) => void;
  onMoveOneFromMaybeToMain: (name: string) => void;
  onMoveAllFromMaybeToMain: (name: string) => void;
  onMoveOneFromMaybeToSide: (name: string) => void;
  onMoveAllFromMaybeToSide: (name: string) => void;
  onCustomize: (card: DeckCard) => void;
  onAddToSide: (card: DeckCard) => void;
  onRemoveFromSide: (card: DeckCard) => void;
  onAddToMaybe: (card: DeckCard) => void;
  onRemoveFromMaybe: (card: DeckCard) => void;
  totalCards: number;
  customTags?: string[];
  cardTags?: Record<string, string[]>;
  allMainCards?: DeckCard[];
  onUntagCard?: (cardName: string, tag: string) => void;
  onTagCard?: (cardName: string, tag: string) => void;
  onAddCustomTag?: (tag: string) => void;
  onRemoveTag?: (tag: string) => void;
  selectedCards?: Set<string>;
  onSelectCard?: (cardName: string, addToSelection: boolean) => void;
  onSelectAll?: (cardNames: string[]) => void;
  onShowInfo?: (card: DeckCard) => void;
  coverCardName?: string;
  coverCardFace?: number;
  onSetCover?: (card: DeckCard) => void;
  onSetCoverBack?: (card: DeckCard) => void;
  stackPositions?: Record<
    string,
    {
      x: number;
      y: number;
    }
  >;
  onStackPositionsChange?: (
    positions: Record<
      string,
      {
        x: number;
        y: number;
      }
    >,
  ) => void;
  onHover?: (card: DeckCard, e: React.MouseEvent, details?: LocalizedCardDetails | null) => void;
  onLeave?: () => void;
  localizedCardDetails?: ReadonlyMap<string, LocalizedCardDetails | null>;
  locale?: ScryfallLanguage;
  onOpenSideboardPlans?: () => void;
}

const LIST_COLUMNS_CLASS =
  "gap-4 [column-count:var(--deck-list-column-limit,auto)] [column-width:17rem]";

export function DeckListView({
  viewMode,
  cardSize,
  canCustomize,
  commanders,
  commandZone,
  tokensSection,
  deckFormat,
  mainSections,
  otherGroups,
  sideboardGroups,
  maybeboardGroups,
  specialSections,
  stackColumns,
  isOverSide,
  setSideDropRef,
  isOverMaybe,
  setMaybeDropRef,
  onAddOne,
  onRemoveOne,
  onRemoveAll,
  onReplaceCard,
  onSetCommander,
  onRemoveCommander,
  onMoveOneToSide,
  onMoveAllToSide,
  onMoveOneToMaybe,
  onMoveAllToMaybe,
  onMoveOneFromSideToMain,
  onMoveAllFromSideToMain,
  onMoveOneFromSideToMaybe,
  onMoveAllFromSideToMaybe,
  onMoveOneFromMaybeToMain,
  onMoveAllFromMaybeToMain,
  onMoveOneFromMaybeToSide,
  onMoveAllFromMaybeToSide,
  onCustomize,
  onAddToSide,
  onRemoveFromSide,
  onAddToMaybe,
  onRemoveFromMaybe,
  totalCards,
  customTags,
  cardTags,
  allMainCards,
  onUntagCard,
  onTagCard,
  onAddCustomTag,
  onRemoveTag,
  selectedCards,
  onSelectCard,
  onSelectAll,
  onShowInfo,
  coverCardName,
  coverCardFace,
  onSetCover,
  onSetCoverBack,
  stackPositions: savedStackPositions,
  onStackPositionsChange,
  onHover,
  onLeave,
  localizedCardDetails = new Map(),
  locale = "en",
  onOpenSideboardPlans,
}: DeckListViewProps) {
  const [sideboardOpen, setSideboardOpen] = useDeckSectionOpen();
  const [maybeboardOpen, setMaybeboardOpen] = useDeckSectionOpen();
  const [collapsedSpecialSections, setCollapsedSpecialSections] = useState<Set<string>>(
    () => new Set(),
  );
  const setSpecialSectionsExpanded = useCallback(
    (expanded: boolean) =>
      setCollapsedSpecialSections(
        expanded ? new Set() : new Set(specialSections.map((section) => section.id)),
      ),
    [specialSections],
  );
  useDeckSectionExpansionEffect(setSpecialSectionsExpanded);
  const cardWidth = CARD_WIDTH_MAP[cardSize] ?? CARD_WIDTH_MAP[DEFAULT_CARD_SIZE];
  const sideboardCount = sideboardGroups.reduce((s, g) => s + g.count, 0);
  const maybeboardCount = maybeboardGroups.reduce((s, g) => s + g.count, 0);
  const sideboardPlansAction = onOpenSideboardPlans ? (
    <Button
      variant="outline"
      size="sm"
      className="h-7 shrink-0 text-ui-meta"
      onClick={onOpenSideboardPlans}
    >
      Sideboard plans
    </Button>
  ) : undefined;
  const containerRef = useRef<HTMLDivElement>(null);
  const cardsById = useMemo(() => {
    const m = new Map<string, DeckCard>();
    for (const c of commanders) m.set(c.identity.id, c);
    for (const sec of mainSections) for (const g of sec.groups) m.set(g.card.identity.id, g.card);
    for (const g of otherGroups) m.set(g.card.identity.id, g.card);
    for (const g of sideboardGroups) m.set(g.card.identity.id, g.card);
    for (const g of maybeboardGroups) m.set(g.card.identity.id, g.card);
    for (const sec of specialSections)
      for (const g of sec.groups) m.set(g.card.identity.id, g.card);
    for (const sec of stackColumns) for (const g of sec.groups) m.set(g.card.identity.id, g.card);
    return m;
  }, [
    commanders,
    mainSections,
    otherGroups,
    sideboardGroups,
    maybeboardGroups,
    specialSections,
    stackColumns,
  ]);
  const handleContainerPointerOver = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!onHover || e.pointerType === "touch") return;
      const el = (e.target as HTMLElement).closest("[data-card-id]");
      if (!el || !e.currentTarget.contains(el)) return;
      const previous = (e.relatedTarget as HTMLElement | null)?.closest?.("[data-card-id]");
      if (previous === el) return;
      const id = el.getAttribute("data-card-id");
      if (!id) return;
      const card = cardsById.get(id);
      if (card)
        onHover(
          card,
          e as unknown as React.MouseEvent,
          localizedCardDetails.get(
            localizedCardDetailsKey(locale, card.identity.setCode, card.identity.cardNumber),
          ) ?? null,
        );
    },
    [onHover, cardsById, localizedCardDetails, locale],
  );
  const handleContainerPointerOut = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!onLeave || e.pointerType === "touch") return;
      const from = (e.target as HTMLElement).closest("[data-card-id]");
      const to = (e.relatedTarget as HTMLElement | null)?.closest?.("[data-card-id]");
      if (from && from !== to) onLeave();
    },
    [onLeave],
  );
  const GAP = 20;
  const STACK_COLUMN_EXTRA_PX = 8;
  const handleMarqueeComplete = useCallback(
    (
      rect: {
        left: number;
        top: number;
        width: number;
        height: number;
      },
      additive: boolean,
    ) => {
      if (!containerRef.current || !onSelectAll) return;
      // Convert container-local marquee rect to viewport coordinates
      const containerRect = containerRef.current.getBoundingClientRect();
      const mLeft = rect.left + containerRect.left;
      const mTop = rect.top + containerRect.top;
      const mRight = mLeft + rect.width;
      const mBottom = mTop + rect.height;
      const cardEls = containerRef.current.querySelectorAll("[data-card-name]");
      const selected: string[] = [];
      cardEls.forEach((el) => {
        const elRect = el.getBoundingClientRect();
        if (
          elRect.right >= mLeft &&
          elRect.left <= mRight &&
          elRect.bottom >= mTop &&
          elRect.top <= mBottom
        ) {
          const name = el.getAttribute("data-card-name");
          if (name) selected.push(name);
        }
      });
      if (selected.length > 0) {
        onSelectAll(additive ? [...(selectedCards ?? []), ...selected] : selected);
      }
    },
    [onSelectAll, selectedCards],
  );
  const { marqueeRect, handleContainerMouseDown } = useMarquee({
    onMarqueeComplete: handleMarqueeComplete,
    externalContainerRef: containerRef,
  });
  const wrappedHandleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-card-name], [data-command-zone], [data-token-section]")) return;
      handleContainerMouseDown(e);
    },
    [handleContainerMouseDown],
  );
  const handleCardKeyboardNavigation = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button, input, [role='menu']")) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const current = (event.target as HTMLElement).closest<HTMLElement>("[data-card-name]");
    if (!current || !containerRef.current) return;
    const cards = [...containerRef.current.querySelectorAll<HTMLElement>("[data-card-name]")];
    const index = cards.indexOf(current);
    if (index < 0) return;
    const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const next = cards[index + direction];
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  const applyCardTag = useCallback(
    (cardName: string, tagName: string) => {
      onTagCard?.(cardName, tagName);
    },
    [onTagCard],
  );
  const createAndApplyTag = useCallback(
    (cardName: string, tagName: string) => {
      onAddCustomTag?.(tagName);
      onTagCard?.(cardName, tagName);
    },
    [onAddCustomTag, onTagCard],
  );
  const sharedSectionProps = {
    canCustomize,
    commanderNames: new Set(commanders.map((c) => c.identity.name)),
    deckFormat,
    viewMode,
    cardWidth,
    onAddOne,
    onRemoveOne,
    onRemoveAll,
    onReplaceCard,
    onSetCommander,
    onRemoveCommander,
    onMoveOneToSide,
    onMoveAllToSide,
    onMoveOneToMaybe,
    onMoveAllToMaybe,
    onCustomize,
    selectedCards,
    onSelectCard,
    onShowInfo,
    coverCardName,
    coverCardFace,
    onSetCover,
    onSetCoverBack,
    customTags,
    cardTagsByName: cardTags,
    onApplyCardTag: applyCardTag,
    onCreateAndApplyTag: createAndApplyTag,
    onRemoveCustomTag: onRemoveTag,
  };
  const selectionBadge =
    (selectedCards?.size ?? 0) > 0 ? (
      <div className="absolute top-1 right-1 z-40">
        <span className="text-ui-meta px-1.5 py-0.5 rounded bg-card/90 border text-selection-border">
          {selectedCards!.size} selected
        </span>
      </div>
    ) : null;
  const marqueeOverlay = marqueeRect && (
    <div
      className="absolute pointer-events-none border-2 border-dashed border-selection-border bg-selection/10 z-[9999] rounded"
      style={{
        left: marqueeRect.left,
        top: marqueeRect.top,
        width: marqueeRect.width,
        height: marqueeRect.height,
      }}
    />
  );
  const naturalSectionIds = useMemo(() => {
    const ids: string[] = [];
    for (const col of stackColumns) ids.push(col.id);
    if (customTags && allMainCards) {
      for (const tag of customTags) ids.push(`${STACK_SECTION_TAG_PREFIX}${tag}`);
    }
    ids.push(STACK_SECTION_SIDEBOARD);
    ids.push(STACK_SECTION_MAYBEBOARD);
    for (const s of specialSections) ids.push(`${STACK_SECTION_SPECIAL_PREFIX}${s.id}`);
    return ids;
  }, [stackColumns, customTags, allMainCards, specialSections]);
  // Persisted through stackPositions as {x: index, y: 0}; legacy free-position
  // saves migrate by sorting (y, x).
  const orderRef = useRef<string[]>([]);
  const [orderVersion, setOrderVersion] = useState(0);
  const prevNaturalRef = useRef<string[]>([]);
  const naturalKey = naturalSectionIds.join(",");
  if (naturalKey !== prevNaturalRef.current.join(",")) {
    prevNaturalRef.current = naturalSectionIds;
    let order = orderRef.current;
    if (order.length === 0 && savedStackPositions) {
      order = Object.entries(savedStackPositions)
        .filter(([id]) => naturalSectionIds.includes(id))
        .sort(([, a], [, b]) => a.y - b.y || a.x - b.x)
        .map(([id]) => id);
    }
    order = order.filter((id) => naturalSectionIds.includes(id));
    for (const id of naturalSectionIds) {
      if (!order.includes(id)) order.push(id);
    }
    orderRef.current = order;
    setOrderVersion((v) => v + 1);
  }
  const orderedSectionIds = useMemo(
    () => [...orderRef.current],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orderVersion],
  );
  const [dragSection, setDragSection] = useState<string | null>(null);
  const [dragPos, setDragPos] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dropTargetRef = useRef<string | null>(null);
  const handleGripPointerDown = useCallback(
    (sectionId: string, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragSection(sectionId);
      setDragPos({ x: e.clientX, y: e.clientY });
      const handleMouseMove = (ev: MouseEvent) => {
        ev.preventDefault();
        setDragPos({ x: ev.clientX, y: ev.clientY });
        const el = document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest("[data-stack-id]") as HTMLElement | null;
        const target = el?.getAttribute("data-stack-id") ?? null;
        const next = target !== sectionId ? target : null;
        dropTargetRef.current = next;
        setDropTarget(next);
      };
      const handleMouseUp = () => {
        window.removeEventListener("mousemove", handleMouseMove);
        window.removeEventListener("mouseup", handleMouseUp);
        const target = dropTargetRef.current;
        if (target && target !== sectionId) {
          const current = orderRef.current;
          const fromIdx = current.indexOf(sectionId);
          const toIdx = current.indexOf(target);
          if (fromIdx !== -1 && toIdx !== -1) {
            const order = current.filter((id) => id !== sectionId);
            const insertAt = order.indexOf(target) + (fromIdx < toIdx ? 1 : 0);
            order.splice(insertAt, 0, sectionId);
            orderRef.current = order;
            setOrderVersion((v) => v + 1);
            onStackPositionsChange?.(
              Object.fromEntries(order.map((id, i) => [id, { x: i, y: 0 }])),
            );
          }
        }
        setDragSection(null);
        dropTargetRef.current = null;
        setDropTarget(null);
        setDragPos(null);
      };
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    },
    [onStackPositionsChange],
  );
  const makeDragHandleProps = useCallback(
    (sectionId: string): DragHandleProps => ({
      onMouseDown: (e: React.MouseEvent) => handleGripPointerDown(sectionId, e),
    }),
    [handleGripPointerDown],
  );
  function renderStackSection(id: string) {
    const dhProps = makeDragHandleProps(id);
    const isDragging = dragSection === id;
    const wrapperClass = cn(
      "break-inside-avoid mb-5 transition-all duration-200 ease-out",
      isDragging && "opacity-30 scale-95 ring-2 ring-selection-border/50 rounded-lg",
      dropTarget === id && !isDragging && "ring-2 ring-selection-border rounded-lg",
    );
    const mainContextMenuFor = (group: CardGroup) => {
      const { name } = group.card.identity;
      return {
        location: "main" as const,
        actions: {
          canCustomize,
          onAddOne: () => onAddOne(group),
          onRemoveOne: () => onRemoveOne(group.card),
          onRemoveAll: () => onRemoveAll(name),
          onReplaceCard: onReplaceCard ? () => onReplaceCard(group.card) : undefined,
          onMoveOneToSide: () => onMoveOneToSide(name),
          onMoveAllToSide: () => onMoveAllToSide(name),
          onMoveOneToMaybe: () => onMoveOneToMaybe(name),
          onMoveAllToMaybe: () => onMoveAllToMaybe(name),
          onShowInfo: onShowInfo ? () => onShowInfo(group.card) : undefined,
          onCustomize: () => onCustomize(group.card),
          isCommander: commanders.some((card) => card.identity.name === name),
          commanderSlot: commanderSlotFor(group.card, deckFormat),
          onSetCommander: formatRequiresCommander(deckFormat)
            ? () => onSetCommander(group.card)
            : undefined,
          onRemoveCommander: formatRequiresCommander(deckFormat)
            ? () => onRemoveCommander(group.card)
            : undefined,
          isCover: coverCardName === name && (coverCardFace ?? 0) === 0,
          onSetCover: onSetCover ? () => onSetCover(group.card) : undefined,
          isCoverBack: coverCardName === name && coverCardFace === 1,
          onSetCoverBack:
            group.card.isDoubleFaced && onSetCoverBack
              ? () => onSetCoverBack(group.card)
              : undefined,
          customTags,
          appliedTags: cardTags?.[name.toLowerCase()],
          onApplyTag: (tag: string) => applyCardTag(name, tag),
          onRemoveCustomTag: onRemoveTag,
          onCreateTag: (tag: string) => createAndApplyTag(name, tag),
        },
      };
    };
    if (id === STACK_SECTION_SIDEBOARD) {
      return (
        <div
          key={id}
          data-stack-id={id}
          ref={(el) => {
            if (el) setSideDropRef(el);
          }}
          className={cn(
            wrapperClass,
            "rounded-lg transition-colors p-2 -m-1 min-h-[100px]",
            isOverSide && "bg-primary/10 border-2 border-dashed border-primary/40",
          )}
        >
          {sideboardGroups.length > 0 ? (
            <StackColumn
              label={`Sideboard`}
              sectionId="sideboard"
              groups={sideboardGroups}
              cardWidth={cardWidth}
              extraContent={sideboardPlansAction}
              onAddOne={(g) =>
                onAddToSide({
                  ...g.card,
                  identity: { ...g.card.identity, id: crypto.randomUUID() },
                })
              }
              onRemoveOne={onRemoveFromSide}
              onCustomize={onCustomize}
              onShowInfo={onShowInfo}
              selectedCards={selectedCards}
              onSelectCard={onSelectCard}
              dragHandleProps={dhProps}
              contextMenuFor={(g) => ({
                location: "side",
                actions: {
                  canCustomize,
                  onAddOne: () =>
                    onAddToSide({
                      ...g.card,
                      identity: { ...g.card.identity, id: crypto.randomUUID() },
                    }),
                  onRemoveOne: () => onRemoveFromSide(g.card),
                  onReplaceCard: onReplaceCard ? () => onReplaceCard(g.card) : undefined,
                  onMoveOneToMain: () => onMoveOneFromSideToMain(g.card.identity.name),
                  onMoveAllToMain: () => onMoveAllFromSideToMain(g.card.identity.name),
                  onMoveOneToMaybe: () => onMoveOneFromSideToMaybe(g.card.identity.name),
                  onMoveAllToMaybe: () => onMoveAllFromSideToMaybe(g.card.identity.name),
                  onShowInfo: onShowInfo ? () => onShowInfo(g.card) : undefined,
                  onCustomize: () => onCustomize(g.card),
                  customTags,
                  appliedTags: cardTags?.[g.card.identity.name.toLowerCase()],
                  onApplyTag: (t) => applyCardTag(g.card.identity.name, t),
                  onRemoveCustomTag: onRemoveTag,
                  onCreateTag: (t) => createAndApplyTag(g.card.identity.name, t),
                },
              })}
            />
          ) : (
            <EmptyStackBoard
              label={`Sideboard`}
              cardWidth={cardWidth}
              dragHandleProps={dhProps}
              extraContent={sideboardPlansAction}
            />
          )}
        </div>
      );
    }
    if (id === STACK_SECTION_MAYBEBOARD) {
      const maybeboard = (
        <div
          data-stack-id={id}
          ref={(el) => {
            if (el) setMaybeDropRef(el);
          }}
          className={cn(
            wrapperClass,
            "rounded-lg transition-colors p-2 -m-1 min-h-[100px]",
            isOverMaybe && "bg-primary/10 border-2 border-dashed border-primary/40",
          )}
        >
          {maybeboardGroups.length > 0 ? (
            <StackColumn
              label={`Maybeboard`}
              sectionId="maybeboard"
              groups={maybeboardGroups}
              cardWidth={cardWidth}
              onAddOne={(g) =>
                onAddToMaybe({
                  ...g.card,
                  identity: { ...g.card.identity, id: crypto.randomUUID() },
                })
              }
              onRemoveOne={onRemoveFromMaybe}
              onCustomize={onCustomize}
              onShowInfo={onShowInfo}
              selectedCards={selectedCards}
              onSelectCard={onSelectCard}
              dragHandleProps={dhProps}
              contextMenuFor={(g) => ({
                location: "maybe",
                actions: {
                  canCustomize,
                  onAddOne: () =>
                    onAddToMaybe({
                      ...g.card,
                      identity: { ...g.card.identity, id: crypto.randomUUID() },
                    }),
                  onRemoveOne: () => onRemoveFromMaybe(g.card),
                  onReplaceCard: onReplaceCard ? () => onReplaceCard(g.card) : undefined,
                  onMoveOneToMain: () => onMoveOneFromMaybeToMain(g.card.identity.name),
                  onMoveAllToMain: () => onMoveAllFromMaybeToMain(g.card.identity.name),
                  onMoveOneToSide: () => onMoveOneFromMaybeToSide(g.card.identity.name),
                  onMoveAllToSide: () => onMoveAllFromMaybeToSide(g.card.identity.name),
                  onShowInfo: onShowInfo ? () => onShowInfo(g.card) : undefined,
                  onCustomize: () => onCustomize(g.card),
                  customTags,
                  appliedTags: cardTags?.[g.card.identity.name.toLowerCase()],
                  onApplyTag: (t) => applyCardTag(g.card.identity.name, t),
                  onRemoveCustomTag: onRemoveTag,
                  onCreateTag: (t) => createAndApplyTag(g.card.identity.name, t),
                },
              })}
            />
          ) : (
            <EmptyStackBoard label={`Maybeboard`} cardWidth={cardWidth} dragHandleProps={dhProps} />
          )}
        </div>
      );
      return (
        <div key={id} className="min-w-0">
          {maybeboard}
          {tokensSection && <div className="mt-3">{tokensSection}</div>}
        </div>
      );
    }
    if (id.startsWith(STACK_SECTION_TAG_PREFIX)) {
      const tag = id.slice(STACK_SECTION_TAG_PREFIX.length);
      const tagGroups = allMainCards ? getTaggedGroups(tag, allMainCards, cardTags) : [];
      return (
        <div key={id} data-stack-id={id} className={wrapperClass}>
          <DroppableStackTag
            tag={tag}
            groups={tagGroups}
            cardWidth={cardWidth}
            onAddOne={onAddOne}
            onRemoveOne={onRemoveOne}
            onCustomize={onCustomize}
            onRemoveTag={() => onRemoveTag?.(tag)}
            onUntagCard={onUntagCard ?? undefined}
            selectedCards={selectedCards}
            onSelectCard={onSelectCard}
            dragHandleProps={dhProps}
            contextMenuFor={(group) => {
              const menu = mainContextMenuFor(group);
              menu.actions.onRemoveOne = () => onUntagCard?.(group.card.identity.name, tag);
              return menu;
            }}
          />
        </div>
      );
    }
    if (id.startsWith(STACK_SECTION_SPECIAL_PREFIX)) {
      const specialId = id.slice(STACK_SECTION_SPECIAL_PREFIX.length);
      const section = specialSections.find((s) => s.id === specialId);
      if (!section) return null;
      return (
        <div key={id} data-stack-id={id} className={wrapperClass}>
          <StackColumn
            label={section.label}
            sectionId={section.id}
            groups={section.groups}
            cardWidth={cardWidth}
            onAddOne={(g) =>
              onAddToSide({ ...g.card, identity: { ...g.card.identity, id: crypto.randomUUID() } })
            }
            onRemoveOne={onRemoveFromSide}
            onCustomize={onCustomize}
            dragHandleProps={dhProps}
            contextMenuFor={(group) => ({
              location: "side",
              actions: {
                canCustomize,
                onShowInfo: onShowInfo ? () => onShowInfo(group.card) : undefined,
                onCustomize: () => onCustomize(group.card),
              },
            })}
          />
        </div>
      );
    }
    const col = stackColumns.find((c) => c.id === id);
    if (!col) return null;
    return (
      <div key={id} data-stack-id={id} className={wrapperClass}>
        <StackColumn
          label={col.label}
          sectionId={col.id}
          groups={col.groups}
          cardWidth={cardWidth}
          onAddOne={onAddOne}
          onRemoveOne={onRemoveOne}
          onCustomize={onCustomize}
          selectedCards={selectedCards}
          onSelectCard={onSelectCard}
          onShowInfo={onShowInfo}
          dragHandleProps={dhProps}
          contextMenuFor={mainContextMenuFor}
        />
      </div>
    );
  }
  if (viewMode === "stack") {
    return (
      <LocalizedCardDetailsContext.Provider value={{ locale, details: localizedCardDetails }}>
        <div className="relative">
          {selectionBadge}
          {marqueeOverlay}
          <div
            ref={containerRef}
            className={cn("px-4 py-3 relative", dragSection && "cursor-grabbing select-none")}
            onMouseDown={wrappedHandleMouseDown}
            onPointerOver={handleContainerPointerOver}
            onPointerOut={handleContainerPointerOut}
            onKeyDown={handleCardKeyboardNavigation}
          >
            <div
              className="grid items-start"
              style={{
                gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${cardWidth + STACK_COLUMN_EXTRA_PX}px), 1fr))`,
                gap: GAP,
              }}
            >
              {commandZone}
              {orderedSectionIds.map((id) => renderStackSection(id))}
            </div>

            {dragSection && dragPos && (
              <div
                className="fixed z-[200] pointer-events-none bg-selection text-selection-foreground rounded-md px-2.5 py-1 text-ui-meta font-semibold"
                style={{
                  left: dragPos.x + 12,
                  top: dragPos.y - 8,
                  boxShadow: "0 4px 16px color-mix(in srgb, var(--selection) 40%, transparent)",
                }}
              >
                Moving…
              </div>
            )}
          </div>
        </div>
      </LocalizedCardDetailsContext.Provider>
    );
  }
  return (
    <LocalizedCardDetailsContext.Provider value={{ locale, details: localizedCardDetails }}>
      <div className="relative">
        {selectionBadge}
        {marqueeRect && (
          <div
            className="absolute pointer-events-none border-2 border-dashed border-selection-border bg-selection/10 z-[9999] rounded"
            style={{
              left: marqueeRect.left,
              top: marqueeRect.top,
              width: marqueeRect.width,
              height: marqueeRect.height,
            }}
          />
        )}
        <div
          ref={containerRef}
          className="px-4 py-3 relative"
          onMouseDown={wrappedHandleMouseDown}
          onPointerOver={handleContainerPointerOver}
          onPointerOut={handleContainerPointerOut}
          onKeyDown={handleCardKeyboardNavigation}
        >
          {totalCards === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="text-4xl mb-3 opacity-20">🃏</div>
              <p className="text-ui-body text-muted-foreground">
                Drag cards here from the search panel
              </p>
              <p className="text-ui-meta text-muted-foreground/60 mt-1">
                or use the + buttons on hover
              </p>
            </div>
          )}

          {viewMode === "list" ? (
            <>
              <div data-deck-list-columns="" className={LIST_COLUMNS_CLASS}>
                {commandZone}
                {mainSections.map((s) => (
                  <div key={s.id} className="break-inside-avoid">
                    <CardSection
                      label={s.label}
                      groups={s.groups}
                      sectionId={s.id}
                      {...sharedSectionProps}
                    />
                  </div>
                ))}
                {otherGroups.length > 0 && (
                  <div className="break-inside-avoid">
                    <CardSection
                      label={`Other`}
                      groups={otherGroups}
                      sectionId="other"
                      {...sharedSectionProps}
                    />
                  </div>
                )}
              </div>

              {customTags && customTags.length > 0 && allMainCards && (
                <>
                  <div className="border-t border-border/30 my-3" />
                  <div className={LIST_COLUMNS_CLASS}>
                    {customTags.map((tag) => {
                      const tagGroups = getTaggedGroups(tag, allMainCards, cardTags);
                      return (
                        <div key={tag} className="break-inside-avoid">
                          <CardSection
                            label={tag}
                            sectionId={`tag-${tag}`}
                            tag={tag}
                            groups={tagGroups}
                            {...sharedSectionProps}
                            onUntagCard={(cardName) => onUntagCard?.(cardName, tag)}
                            onRemoveTag={() => onRemoveTag?.(tag)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              {commandZone}
              {mainSections.map((s) => (
                <CardSection
                  key={s.id}
                  label={s.label}
                  groups={s.groups}
                  sectionId={s.id}
                  {...sharedSectionProps}
                />
              ))}

              {otherGroups.length > 0 && (
                <CardSection
                  label={`Other`}
                  groups={otherGroups}
                  sectionId="other"
                  {...sharedSectionProps}
                />
              )}

              {customTags && customTags.length > 0 && allMainCards && (
                <>
                  <div className="border-t border-border/30 my-3" />
                  {customTags.map((tag) => {
                    const tagGroups = getTaggedGroups(tag, allMainCards, cardTags);
                    return (
                      <CardSection
                        key={tag}
                        label={tag}
                        sectionId={`tag-${tag}`}
                        tag={tag}
                        groups={tagGroups}
                        {...sharedSectionProps}
                        onUntagCard={(cardName) => onUntagCard?.(cardName, tag)}
                        onRemoveTag={() => onRemoveTag?.(tag)}
                      />
                    );
                  })}
                </>
              )}
            </>
          )}

          <div
            ref={setSideDropRef}
            className={cn(
              "mt-2 rounded-lg border-2 border-dashed transition-colors",
              isOverSide
                ? "border-primary bg-primary/10"
                : "border-border/40 hover:border-border/60",
            )}
          >
            <div className="px-2 pt-2 pb-1">
              <SectionHeader
                label={`Sideboard`}
                count={sideboardCount}
                open={sideboardOpen}
                onToggle={() => setSideboardOpen((value) => !value)}
                extraContent={sideboardPlansAction}
              />
              {!sideboardOpen ? null : sideboardGroups.length === 0 ? (
                <div className="py-3 text-center">
                  <p className="text-ui-meta text-muted-foreground/40">Drop cards here</p>
                </div>
              ) : viewMode === "list" ? (
                <div className="space-y-0.5 pb-1">
                  {sideboardGroups.map((g) => (
                    <CardContextMenu
                      card={g.card}
                      key={g.key}
                      count={g.count}
                      location="side"
                      canCustomize={canCustomize}
                      selected={selectedCards?.has(g.card.identity.name.toLowerCase())}
                      onToggleSelection={
                        onSelectCard ? () => onSelectCard(g.card.identity.name, false) : undefined
                      }
                      onAddOne={() =>
                        onAddToSide({
                          ...g.card,
                          identity: { ...g.card.identity, id: crypto.randomUUID() },
                        })
                      }
                      onRemoveOne={() => onRemoveFromSide(g.card)}
                      onReplaceCard={onReplaceCard ? () => onReplaceCard(g.card) : undefined}
                      onMoveOneToMain={() => onMoveOneFromSideToMain(g.card.identity.name)}
                      onMoveAllToMain={() => onMoveAllFromSideToMain(g.card.identity.name)}
                      onMoveOneToMaybe={() => onMoveOneFromSideToMaybe(g.card.identity.name)}
                      onMoveAllToMaybe={() => onMoveAllFromSideToMaybe(g.card.identity.name)}
                      onShowInfo={onShowInfo ? () => onShowInfo(g.card) : undefined}
                      onCustomize={() => onCustomize(g.card)}
                      customTags={customTags}
                      appliedTags={cardTags?.[g.card.identity.name.toLowerCase()]}
                      onApplyTag={(t) => applyCardTag(g.card.identity.name, t)}
                      onRemoveCustomTag={onRemoveTag}
                      onCreateTag={(t) => createAndApplyTag(g.card.identity.name, t)}
                    >
                      <DraggableMiniRow
                        dragId={`deck-sideboard-${g.key}`}
                        card={g.card}
                        className="flex items-center gap-1 group hover:bg-muted/40 rounded px-1 py-0.5"
                      >
                        <CardQuantityControls
                          name={g.card.identity.name}
                          count={g.count}
                          onAddOne={() =>
                            onAddToSide({
                              ...g.card,
                              identity: { ...g.card.identity, id: crypto.randomUUID() },
                            })
                          }
                          onRemoveOne={() => onRemoveFromSide(g.card)}
                        />
                        <span className="text-ui-label flex-1 truncate">
                          <LocalizedCardName card={g.card} />
                        </span>
                        {g.card.manaCost && (
                          <ManaSymbols cost={g.card.manaCost} size="sm" className="shrink-0" />
                        )}
                      </DraggableMiniRow>
                    </CardContextMenu>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2 pb-1">
                  {sideboardGroups.map((g) => (
                    <div key={g.key} className="shrink-0" style={{ width: cardWidth }}>
                      <CardVisual
                        group={g}
                        dragId={`deck-sideboard-${g.key}`}
                        onAddOne={() =>
                          onAddToSide({
                            ...g.card,
                            identity: { ...g.card.identity, id: crypto.randomUUID() },
                          })
                        }
                        onRemoveOne={() => onRemoveFromSide(g.card)}
                        onCustomize={() => onCustomize(g.card)}
                        isSelected={selectedCards?.has(g.card.identity.name.toLowerCase())}
                        onSelect={onSelectCard}
                        contextLocation="side"
                        contextActions={{
                          canCustomize,
                          onAddOne: () =>
                            onAddToSide({
                              ...g.card,
                              identity: { ...g.card.identity, id: crypto.randomUUID() },
                            }),
                          onRemoveOne: () => onRemoveFromSide(g.card),
                          onReplaceCard: onReplaceCard ? () => onReplaceCard(g.card) : undefined,
                          onMoveOneToMain: () => onMoveOneFromSideToMain(g.card.identity.name),
                          onMoveAllToMain: () => onMoveAllFromSideToMain(g.card.identity.name),
                          onMoveOneToMaybe: () => onMoveOneFromSideToMaybe(g.card.identity.name),
                          onMoveAllToMaybe: () => onMoveAllFromSideToMaybe(g.card.identity.name),
                          onShowInfo: onShowInfo ? () => onShowInfo(g.card) : undefined,
                          onCustomize: () => onCustomize(g.card),
                          customTags,
                          appliedTags: cardTags?.[g.card.identity.name.toLowerCase()],
                          onApplyTag: (t) => applyCardTag(g.card.identity.name, t),
                          onRemoveCustomTag: onRemoveTag,
                          onCreateTag: (t) => createAndApplyTag(g.card.identity.name, t),
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div
            ref={setMaybeDropRef}
            className={cn(
              "mt-2 rounded-lg border-2 border-dashed transition-colors",
              isOverMaybe
                ? "border-primary bg-primary/10"
                : "border-border/40 hover:border-border/60",
            )}
          >
            <div className="px-2 pt-2 pb-1">
              <SectionHeader
                label={`Maybeboard`}
                count={maybeboardCount}
                open={maybeboardOpen}
                onToggle={() => setMaybeboardOpen((value) => !value)}
                extraContent={
                  <span className="text-ui-meta italic text-muted-foreground/40">not in deck</span>
                }
              />
              {!maybeboardOpen ? null : maybeboardGroups.length === 0 ? (
                <div className="py-3 text-center">
                  <p className="text-ui-meta text-muted-foreground/40">
                    Cards you&apos;re considering
                  </p>
                </div>
              ) : viewMode === "list" ? (
                <div className="space-y-0.5 pb-1">
                  {maybeboardGroups.map((g) => (
                    <CardContextMenu
                      card={g.card}
                      key={g.key}
                      count={g.count}
                      location="maybe"
                      canCustomize={canCustomize}
                      selected={selectedCards?.has(g.card.identity.name.toLowerCase())}
                      onToggleSelection={
                        onSelectCard ? () => onSelectCard(g.card.identity.name, false) : undefined
                      }
                      onAddOne={() =>
                        onAddToMaybe({
                          ...g.card,
                          identity: { ...g.card.identity, id: crypto.randomUUID() },
                        })
                      }
                      onRemoveOne={() => onRemoveFromMaybe(g.card)}
                      onReplaceCard={onReplaceCard ? () => onReplaceCard(g.card) : undefined}
                      onMoveOneToMain={() => onMoveOneFromMaybeToMain(g.card.identity.name)}
                      onMoveAllToMain={() => onMoveAllFromMaybeToMain(g.card.identity.name)}
                      onMoveOneToSide={() => onMoveOneFromMaybeToSide(g.card.identity.name)}
                      onMoveAllToSide={() => onMoveAllFromMaybeToSide(g.card.identity.name)}
                      onShowInfo={onShowInfo ? () => onShowInfo(g.card) : undefined}
                      onCustomize={() => onCustomize(g.card)}
                      customTags={customTags}
                      appliedTags={cardTags?.[g.card.identity.name.toLowerCase()]}
                      onApplyTag={(t) => applyCardTag(g.card.identity.name, t)}
                      onRemoveCustomTag={onRemoveTag}
                      onCreateTag={(t) => createAndApplyTag(g.card.identity.name, t)}
                    >
                      <DraggableMiniRow
                        dragId={`deck-maybeboard-${g.key}`}
                        card={g.card}
                        className="flex items-center gap-1 group hover:bg-muted/40 rounded px-1 py-0.5"
                      >
                        <CardQuantityControls
                          name={g.card.identity.name}
                          count={g.count}
                          onAddOne={() =>
                            onAddToMaybe({
                              ...g.card,
                              identity: { ...g.card.identity, id: crypto.randomUUID() },
                            })
                          }
                          onRemoveOne={() => onRemoveFromMaybe(g.card)}
                        />
                        <span className="text-ui-label flex-1 truncate text-muted-foreground">
                          <LocalizedCardName card={g.card} />
                        </span>
                        {g.card.manaCost && (
                          <ManaSymbols
                            cost={g.card.manaCost}
                            size="sm"
                            className="shrink-0 opacity-60"
                          />
                        )}
                      </DraggableMiniRow>
                    </CardContextMenu>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2 pb-1">
                  {maybeboardGroups.map((g) => (
                    <div key={g.key} className="shrink-0" style={{ width: cardWidth }}>
                      <CardVisual
                        group={g}
                        dragId={`deck-maybeboard-${g.key}`}
                        onAddOne={() =>
                          onAddToMaybe({
                            ...g.card,
                            identity: { ...g.card.identity, id: crypto.randomUUID() },
                          })
                        }
                        onRemoveOne={() => onRemoveFromMaybe(g.card)}
                        onCustomize={() => onCustomize(g.card)}
                        isSelected={selectedCards?.has(g.card.identity.name.toLowerCase())}
                        onSelect={onSelectCard}
                        contextLocation="maybe"
                        contextActions={{
                          canCustomize,
                          onAddOne: () =>
                            onAddToMaybe({
                              ...g.card,
                              identity: { ...g.card.identity, id: crypto.randomUUID() },
                            }),
                          onRemoveOne: () => onRemoveFromMaybe(g.card),
                          onReplaceCard: onReplaceCard ? () => onReplaceCard(g.card) : undefined,
                          onMoveOneToMain: () => onMoveOneFromMaybeToMain(g.card.identity.name),
                          onMoveAllToMain: () => onMoveAllFromMaybeToMain(g.card.identity.name),
                          onMoveOneToSide: () => onMoveOneFromMaybeToSide(g.card.identity.name),
                          onMoveAllToSide: () => onMoveAllFromMaybeToSide(g.card.identity.name),
                          onShowInfo: onShowInfo ? () => onShowInfo(g.card) : undefined,
                          onCustomize: () => onCustomize(g.card),
                          customTags,
                          appliedTags: cardTags?.[g.card.identity.name.toLowerCase()],
                          onApplyTag: (t) => applyCardTag(g.card.identity.name, t),
                          onRemoveCustomTag: onRemoveTag,
                          onCreateTag: (t) => createAndApplyTag(g.card.identity.name, t),
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {tokensSection && <div className="mt-3">{tokensSection}</div>}

          {specialSections.map((section) => {
            const count = section.groups.reduce((s, g) => s + g.count, 0);
            const open = !collapsedSpecialSections.has(section.id);
            return (
              <div
                key={section.id}
                className="mt-2 rounded-lg border-2 border-dashed border-border/40 hover:border-border/60 transition-colors"
              >
                <div className="px-2 pt-2 pb-1">
                  <SectionHeader
                    label={section.label}
                    count={count}
                    open={open}
                    onToggle={() =>
                      setCollapsedSpecialSections((current) => {
                        const next = new Set(current);
                        if (next.has(section.id)) next.delete(section.id);
                        else next.add(section.id);
                        return next;
                      })
                    }
                  />
                  {!open ? null : viewMode === "list" ? (
                    <div className="space-y-0.5 pb-1">
                      {section.groups.map((g) => (
                        <CardContextMenu
                          key={g.key}
                          card={g.card}
                          count={g.count}
                          location="side"
                          canCustomize={canCustomize}
                          onShowInfo={onShowInfo ? () => onShowInfo(g.card) : undefined}
                          onCustomize={() => onCustomize(g.card)}
                        >
                          <div
                            key={g.key}
                            data-card-name={g.card.identity.name}
                            data-card-id={g.card.identity.id}
                            className="flex items-center gap-1 group hover:bg-muted/40 rounded px-1 py-0.5"
                          >
                            <span className="text-ui-meta font-mono min-w-5 text-right text-muted-foreground shrink-0">
                              {g.count}
                            </span>
                            <span className="text-ui-label flex-1 truncate">
                              <LocalizedCardName card={g.card} />
                            </span>
                            {g.card.manaCost && (
                              <ManaSymbols cost={g.card.manaCost} size="sm" className="shrink-0" />
                            )}
                            <Button
                              size="icon"
                              variant="ghost"
                              className="touch:min-w-11 touch:min-h-11 min-h-5 w-5 text-destructive shrink-0"
                              title={`Remove`}
                              onClick={() => onRemoveFromSide(g.card)}
                            >
                              <X className="h-3 w-3" />
                            </Button>
                            <CardMenuButton alwaysVisible />
                          </div>
                        </CardContextMenu>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2 pb-1">
                      {section.groups.map((g) => (
                        <div key={g.key} className="shrink-0" style={{ width: cardWidth }}>
                          <CardVisual
                            group={g}
                            dragId={`deck-${section.id}-${g.key}`}
                            onAddOne={() =>
                              onAddToSide({
                                ...g.card,
                                identity: { ...g.card.identity, id: crypto.randomUUID() },
                              })
                            }
                            onRemoveOne={() => onRemoveFromSide(g.card)}
                            onCustomize={() => onCustomize(g.card)}
                            contextLocation="side"
                            contextActions={{
                              canCustomize,
                              onShowInfo: onShowInfo ? () => onShowInfo(g.card) : undefined,
                              onCustomize: () => onCustomize(g.card),
                            }}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </LocalizedCardDetailsContext.Provider>
  );
}
