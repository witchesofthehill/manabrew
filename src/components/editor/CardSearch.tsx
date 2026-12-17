import {
  Fragment,
  useCallback,
  useState,
  useRef,
  useEffect,
  useMemo,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useCardSearch } from "@/hooks/useCards";
import { useLongPressPreview } from "@/hooks/useLongPressPreview";
import { useKeybindings } from "@/hooks/useKeybindings";
import { Input } from "@/components/ui/input";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { ManaSymbols } from "@/components/game/ManaSymbols";
import { CardBrowsePanel } from "@/components/deck/CardBrowsePanel";
import {
  ArrowLeft,
  ArrowRightLeft,
  Loader2,
  LayoutGrid,
  List,
  Info,
  Plus,
  SlidersHorizontal,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ScryfallCard } from "@/types/scryfall";
import type { DeckCard } from "@/protocol/deck";
import { useDraggable } from "@dnd-kit/core";
import { toast } from "sonner";
import { useDeckStore } from "@/stores/useDeckStore";
import { useCollectionStore } from "@/stores/useCollectionStore";
import { collectionQuantityForName, paperPrinting } from "@/lib/collection";
import { chooseImageUrisForCard, useScryfallStore } from "@/stores/useScryfallStore";
import { CardDetailModal } from "@/components/editor/CardDetailModal";
import {
  captureDeckEditSnapshot,
  commitDeckEdit,
  executeDeckEdit,
} from "@/components/editor/deckEditor.history";
import { CardThumbnail } from "@/components/editor/deckEditor.primitives";
import { CARD_WIDTH_MAP, DEFAULT_CARD_SIZE } from "@/components/editor/deckBuilder.utils";
import { replacementSearchQuery } from "@/components/editor/deckEditor.utils";
import { SetStudyToolbar } from "@/components/editor/SetStudyToolbar";
import { SetStudyPicker } from "@/components/editor/SetStudyPicker";
import { SetSelect } from "@/components/editor/SetSelect";
import { ScryfallQueryEditor } from "@/components/editor/ScryfallQueryEditor";
import type { ScryfallQueryEditorHandle } from "@/components/editor/ScryfallQueryEditor";
import {
  deckCardToPreviewDto,
  scryfallDisplayName,
  scryfallToSearchResult,
} from "@/lib/scryfall.utils";
import { shouldLocalizeScryfallSearchResults } from "@/lib/scryfallSearch";
import { manaSymbolUrl } from "@/api/scryfall";
import { ScryfallImg } from "@/components/ScryfallImg";
import { GeneratedCardImage } from "@/components/game/GeneratedCardImage";
import { CardPreviewDetails } from "@/components/game/CardPreviewDetails";
import { CardPreviewRail } from "@/components/game/CardPreviewRail";
import { HoverCardPreview } from "@/components/game/HoverCardPreview";
import { useCardPreview, type CardPreviewController } from "@/hooks/useCardPreview";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { REDUCED_MOTION_QUERY } from "@/lib/responsive";
import { useDeckEditorPane } from "./useDeckEditorPane";
import type { ManaCode } from "@/types/scryfall";
const COLOR_FILTERS = [
  {
    id: "W",
    label: `W`,
    scryfall: "c:w",
    title: `White`,
  },
  {
    id: "U",
    label: `U`,
    scryfall: "c:u",
    title: `Blue`,
  },
  {
    id: "B",
    label: `B`,
    scryfall: "c:b",
    title: `Black`,
  },
  {
    id: "R",
    label: `R`,
    scryfall: "c:r",
    title: `Red`,
  },
  {
    id: "G",
    label: `G`,
    scryfall: "c:g",
    title: `Green`,
  },
  {
    id: "C",
    label: `C`,
    scryfall: "c:c",
    title: `Colorless`,
  },
  {
    id: "M",
    label: `M`,
    scryfall: "c:m",
    title: `Multicolor`,
  },
] as const;
const TYPE_FILTERS = [
  {
    id: "Creature",
    label: `Creature`,
  },
  {
    id: "Land",
    label: `Land`,
  },
  {
    id: "Instant",
    label: `Instant`,
  },
  {
    id: "Sorcery",
    label: `Sorcery`,
  },
  {
    id: "Enchantment",
    label: `Enchant.`,
  },
  {
    id: "Artifact",
    label: `Artifact`,
  },
  {
    id: "Planeswalker",
    label: `PW`,
  },
] as const;
const CMC_FILTERS = [
  {
    id: "any",
    label: `Any`,
  },
  { id: "0", label: "0" },
  { id: "1", label: "1" },
  { id: "2", label: "2" },
  { id: "3", label: "3" },
  { id: "4", label: "4" },
  { id: "5", label: "5" },
  { id: "6", label: "6+" },
] as const;
const RARITY_FILTERS = [
  {
    id: "common",
    label: `C`,
    title: `Common`,
  },
  {
    id: "uncommon",
    label: `U`,
    title: `Uncommon`,
  },
  {
    id: "rare",
    label: `R`,
    title: `Rare`,
  },
  {
    id: "mythic",
    label: `M`,
    title: `Mythic`,
  },
] as const;
const FORMAT_FILTERS = [
  {
    id: "standard",
    label: `Standard`,
  },
  {
    id: "pioneer",
    label: `Pioneer`,
  },
  {
    id: "modern",
    label: `Modern`,
  },
  {
    id: "legacy",
    label: `Legacy`,
  },
  {
    id: "vintage",
    label: `Vintage`,
  },
  {
    id: "commander",
    label: `Commander`,
  },
  {
    id: "pauper",
    label: `Pauper`,
  },
  {
    id: "paupercommander",
    label: `Pauper Commander`,
  },
  {
    id: "premodern",
    label: `Premodern`,
  },
  {
    id: "historic",
    label: `Historic`,
  },
  {
    id: "brawl",
    label: `Brawl`,
  },
  {
    id: "alchemy",
    label: `Alchemy`,
  },
  {
    id: "explorer",
    label: `Explorer`,
  },
  {
    id: "penny",
    label: `Penny`,
  },
  {
    id: "oathbreaker",
    label: `Oathbreaker`,
  },
] as const;
const COLOR_IDENTITY_FILTERS = [
  {
    id: "W",
    label: `W`,
    scryfall: "id:w",
    title: `White`,
  },
  {
    id: "U",
    label: `U`,
    scryfall: "id:u",
    title: `Blue`,
  },
  {
    id: "B",
    label: `B`,
    scryfall: "id:b",
    title: `Black`,
  },
  {
    id: "R",
    label: `R`,
    scryfall: "id:r",
    title: `Red`,
  },
  {
    id: "G",
    label: `G`,
    scryfall: "id:g",
    title: `Green`,
  },
] as const;
const PRODUCES_FILTERS = [
  {
    id: "W",
    label: `W`,
    title: `White`,
  },
  {
    id: "U",
    label: `U`,
    title: `Blue`,
  },
  {
    id: "B",
    label: `B`,
    title: `Black`,
  },
  {
    id: "R",
    label: `R`,
    title: `Red`,
  },
  {
    id: "G",
    label: `G`,
    title: `Green`,
  },
  {
    id: "C",
    label: `C`,
    title: `Colorless`,
  },
] as const;
const FRAME_FILTERS = [
  {
    id: "old",
    label: `Old`,
  },
  {
    id: "modern",
    label: `Modern`,
  },
  {
    id: "future",
    label: `Future`,
  },
] as const;
const BORDER_FILTERS = [
  {
    id: "black",
    label: `Black`,
  },
  {
    id: "white",
    label: `White`,
  },
  {
    id: "borderless",
    label: `Borderless`,
  },
  {
    id: "gold",
    label: `Gold`,
  },
] as const;
const GAME_FILTERS = [
  {
    id: "paper",
    label: `Paper`,
  },
  {
    id: "arena",
    label: `Arena`,
  },
  {
    id: "mtgo",
    label: `MTGO`,
  },
] as const;
const SORT_OPTIONS = [
  {
    id: "cmc",
    label: `Mana Value`,
  },
  {
    id: "name",
    label: `Name`,
  },
  {
    id: "set",
    label: `Set`,
  },
  {
    id: "released",
    label: `Release Date`,
  },
  {
    id: "rarity",
    label: `Rarity`,
  },
  {
    id: "color",
    label: `Color`,
  },
  {
    id: "power",
    label: `Power`,
  },
  {
    id: "toughness",
    label: `Toughness`,
  },
  {
    id: "edhrec",
    label: `EDHREC Rank`,
  },
  {
    id: "usd",
    label: `Price (USD)`,
  },
  {
    id: "eur",
    label: `Price (EUR)`,
  },
  {
    id: "artist",
    label: `Artist`,
  },
] as const;
type CmcId = (typeof CMC_FILTERS)[number]["id"];
interface AdvancedFilters {
  rarity: Set<string>;
  format: string;
  colorIdentity: Set<string>;
  oracleText: string;
  flavorText: string;
  manaCost: string;
  power: string;
  powerOp: string;
  toughness: string;
  toughnessOp: string;
  loyalty: string;
  loyaltyOp: string;
  set: string;
  artist: string;
  keyword: string;
  produces: Set<string>;
  year: string;
  frame: string;
  border: string;
  game: string;
  language: string;
  is: Set<string>;
  sort: string;
  sortDir: string;
}
const INITIAL_ADVANCED: AdvancedFilters = {
  rarity: new Set(),
  format: "",
  colorIdentity: new Set(),
  oracleText: "",
  flavorText: "",
  manaCost: "",
  power: "",
  powerOp: "=",
  toughness: "",
  toughnessOp: "=",
  loyalty: "",
  loyaltyOp: "=",
  set: "",
  artist: "",
  keyword: "",
  produces: new Set(),
  year: "",
  frame: "",
  border: "",
  game: "",
  language: "",
  is: new Set(),
  sort: "",
  sortDir: "auto",
};
interface SearchFilters {
  activeColors: Set<string>;
  activeTypes: Set<string>;
  activeCmc: CmcId;
  showFilters: boolean;
  advanced: AdvancedFilters;
}
const INITIAL_FILTERS: SearchFilters = {
  activeColors: new Set(),
  activeTypes: new Set(),
  activeCmc: "any",
  showFilters: false,
  advanced: INITIAL_ADVANCED,
};
const IS_FILTERS = [
  {
    id: "transform",
    label: `Transform`,
  },
  {
    id: "modal",
    label: `Modal DFC`,
  },
  {
    id: "split",
    label: `Split`,
  },
  {
    id: "flip",
    label: `Flip`,
  },
  {
    id: "adventure",
    label: `Adventure`,
  },
  {
    id: "meld",
    label: `Meld`,
  },
  {
    id: "saga",
    label: `Saga`,
  },
  {
    id: "leveler",
    label: `Level Up`,
  },
  {
    id: "vanilla",
    label: `Vanilla`,
  },
  {
    id: "token",
    label: `Token`,
  },
  {
    id: "spell",
    label: `Spell`,
  },
  {
    id: "permanent",
    label: `Permanent`,
  },
  {
    id: "foil",
    label: `Foil`,
  },
  {
    id: "nonfoil",
    label: `Non-Foil`,
  },
  {
    id: "promo",
    label: `Promo`,
  },
  {
    id: "digital",
    label: `Digital Only`,
  },
  {
    id: "textless",
    label: `Textless`,
  },
  {
    id: "fullart",
    label: `Full Art`,
  },
  {
    id: "funny",
    label: `Un-cards`,
  },
  {
    id: "booster",
    label: `In Boosters`,
  },
  {
    id: "commander",
    label: `Commander`,
  },
  {
    id: "reserved",
    label: `Reserved List`,
  },
  {
    id: "reprint",
    label: `Reprint`,
  },
  {
    id: "firstprint",
    label: `First Print`,
  },
  {
    id: "unique",
    label: `Unique Art`,
  },
  {
    id: "fetchland",
    label: `Fetchland`,
  },
  {
    id: "dualland",
    label: `Dual Land`,
  },
  {
    id: "shockland",
    label: `Shockland`,
  },
] as const;
const COMPARISON_OPS = ["=", ">", "<", ">=", "<="] as const;
function pushOrGroup(parts: string[], items: Set<string>, prefix: string) {
  if (items.size === 0) return;
  const clauses = [...items].map((v) => `${prefix}${v}`);
  parts.push(clauses.length === 1 ? clauses[0] : `(${clauses.join(" or ")})`);
}
function buildScryfallQuery(
  text: string,
  colors: Set<string>,
  types: Set<string>,
  cmc: CmcId,
  adv: AdvancedFilters,
): string {
  const parts: string[] = [];
  if (text.trim()) parts.push(text.trim());
  if (colors.size > 0) {
    const clauses = [...colors].map((id) => COLOR_FILTERS.find((f) => f.id === id)!.scryfall);
    parts.push(clauses.length === 1 ? clauses[0] : `(${clauses.join(" or ")})`);
  }
  if (types.size > 0) {
    const clauses = [...types].map((t) => `t:${t.toLowerCase()}`);
    parts.push(clauses.length === 1 ? clauses[0] : `(${clauses.join(" or ")})`);
  }
  if (cmc !== "any") {
    parts.push(cmc === "6" ? "cmc>=6" : `cmc=${cmc}`);
  }
  pushOrGroup(parts, adv.rarity, "r:");
  if (adv.format) parts.push(`f:${adv.format}`);
  if (adv.colorIdentity.size > 0) {
    const clauses = [...adv.colorIdentity].map(
      (id) => COLOR_IDENTITY_FILTERS.find((f) => f.id === id)!.scryfall,
    );
    parts.push(clauses.length === 1 ? clauses[0] : `(${clauses.join(" or ")})`);
  }
  if (adv.oracleText.trim()) parts.push(`o:"${adv.oracleText.trim()}"`);
  if (adv.flavorText.trim()) parts.push(`ft:"${adv.flavorText.trim()}"`);
  if (adv.manaCost.trim()) parts.push(`m:${adv.manaCost.trim()}`);
  if (adv.power.trim()) parts.push(`pow${adv.powerOp}${adv.power.trim()}`);
  if (adv.toughness.trim()) parts.push(`tou${adv.toughnessOp}${adv.toughness.trim()}`);
  if (adv.loyalty.trim()) parts.push(`loy${adv.loyaltyOp}${adv.loyalty.trim()}`);
  if (adv.set.trim()) parts.push(`s:${adv.set.trim().toLowerCase()}`);
  if (adv.artist.trim()) parts.push(`a:"${adv.artist.trim()}"`);
  if (adv.keyword.trim()) parts.push(`kw:${adv.keyword.trim().toLowerCase()}`);
  pushOrGroup(parts, adv.produces, "produces:");
  if (adv.year.trim()) parts.push(`year:${adv.year.trim()}`);
  if (adv.frame) parts.push(`frame:${adv.frame}`);
  if (adv.border) parts.push(`border:${adv.border}`);
  if (adv.game) parts.push(`game:${adv.game}`);
  if (adv.language.trim()) parts.push(`lang:${adv.language.trim().toLowerCase()}`);
  for (const modifier of adv.is) parts.push(`is:${modifier}`);
  return parts.join(" ");
}
function countAdvancedFilters(adv: AdvancedFilters): number {
  let count = adv.rarity.size > 0 ? 1 : 0;
  if (adv.format) count++;
  count += adv.colorIdentity.size > 0 ? 1 : 0;
  if (adv.oracleText.trim()) count++;
  if (adv.flavorText.trim()) count++;
  if (adv.manaCost.trim()) count++;
  if (adv.power.trim()) count++;
  if (adv.toughness.trim()) count++;
  if (adv.loyalty.trim()) count++;
  if (adv.set.trim()) count++;
  if (adv.artist.trim()) count++;
  if (adv.keyword.trim()) count++;
  count += adv.produces.size > 0 ? 1 : 0;
  if (adv.year.trim()) count++;
  if (adv.frame) count++;
  if (adv.border) count++;
  if (adv.game) count++;
  if (adv.language.trim()) count++;
  count += adv.is.size;
  return count;
}
function FilterBtn({
  active,
  onClick,
  title,
  children,
  className,
}: {
  active: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "h-6 min-w-[1.5rem] select-none rounded border px-1.5 text-ui-label font-semibold transition-colors touch:min-h-11 touch:min-w-11",
        active
          ? "bg-selection text-selection-foreground border-selection-border"
          : "bg-background text-muted-foreground border-border hover:bg-muted",
        className,
      )}
    >
      {children}
    </button>
  );
}
function ManaFilterBtn({
  symbol,
  active,
  onClick,
  title,
}: {
  symbol: ManaCode;
  active: boolean;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "h-7 w-7 rounded-full border-2 transition-all select-none flex items-center justify-center p-0.5 touch:min-h-11 touch:min-w-11",
        active
          ? "border-selection-border ring-2 ring-selection-border/30 scale-110"
          : "border-transparent opacity-70 hover:opacity-100 hover:scale-105",
      )}
    >
      <ScryfallImg src={manaSymbolUrl(symbol)} alt={symbol} className="w-5 h-5" draggable={false} />
    </button>
  );
}
function FilterLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-ui-label font-medium text-muted-foreground w-16 shrink-0">
      {children}
    </span>
  );
}
function FilterRow({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-center gap-1.5", className)}>{children}</div>;
}
function FilterSeparator({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 pt-2 pb-1">
      <span className="text-ui-label font-semibold uppercase tracking-wider text-muted-foreground/50">
        {label}
      </span>
      <div className="flex-1 border-t border-border/30" />
    </div>
  );
}
type PrintingResult = {
  edition: string;
  owned?: number;
  printing: string;
  label: string;
  previewIndex?: number;
  add: ReactNode;
};

const SEARCH_RESULT_ROW =
  "flex items-center gap-2 rounded border-b border-border/30 px-2 py-1.5 last:border-0 hover:bg-muted/50 touch:min-h-11";

function DraggableCardGrid({
  card,
  displayName,
  onMoreInfo,
  onAdd,
  replacing = false,
  standalone,
  printingResult,
  onHover,
  onLeave,
}: {
  card: DeckCard;
  displayName: string;
  onMoreInfo: () => void;
  onAdd?: () => void;
  replacing?: boolean;
  standalone?: boolean;
  printingResult?: PrintingResult;
  onHover?: (card: DeckCard, e?: React.MouseEvent) => void;
  onLeave?: () => void;
}) {
  const dragDisabled = !!standalone || !!printingResult || replacing;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `search-${card.identity.id}`,
    data: { card },
    disabled: dragDisabled,
  });
  if (standalone) {
    return (
      <button
        type="button"
        onClick={onMoreInfo}
        onPointerEnter={(e) => e.pointerType !== "touch" && onHover?.(card, e)}
        onFocus={() => onHover?.(card)}
        title={`Inspect ${displayName}`}
        className="touch:min-w-11 touch:min-h-11 block aspect-[5/7] min-w-0 w-full cursor-zoom-in rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-transform motion-safe:hover:-translate-y-1"
      >
        <CardThumbnail card={card} loading="lazy" />
      </button>
    );
  }
  return (
    <div
      ref={dragDisabled ? undefined : setNodeRef}
      {...(dragDisabled ? {} : { ...listeners, ...attributes })}
      onPointerEnter={onHover ? (e) => e.pointerType !== "touch" && onHover(card, e) : undefined}
      onPointerMove={onHover ? (e) => e.pointerType !== "touch" && onHover(card, e) : undefined}
      onPointerLeave={onLeave ? (e) => e.pointerType !== "touch" && onLeave() : undefined}
      className={cn(
        "relative group",
        !dragDisabled && "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-30",
      )}
    >
      {printingResult ? (
        <button
          type="button"
          aria-label={printingResult.label}
          aria-haspopup="dialog"
          data-collection-preview-index={printingResult.previewIndex}
          onClick={onMoreInfo}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) onHover?.(card);
          }}
          title={`Inspect ${displayName}`}
          className="block w-full cursor-zoom-in rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:select-none touch:[-webkit-touch-callout:none]"
        >
          <CardThumbnail card={card} loading="lazy" />
        </button>
      ) : (
        <CardThumbnail card={card} />
      )}
      <div
        className={cn(
          "pointer-events-none absolute inset-0 flex flex-col gap-1.5 rounded-lg",
          printingResult
            ? "items-end justify-end p-1.5 transition-colors group-hover:bg-overlay/60 group-has-[:focus-visible]:bg-overlay/60"
            : "items-center justify-center bg-overlay/60 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:opacity-100 touch:pointer-events-auto touch:opacity-100",
        )}
      >
        {printingResult?.add}
        {onAdd && (
          <Button
            variant="primary"
            size="sm"
            className="touch:min-w-11 touch:min-h-11 w-full max-w-full gap-1 whitespace-normal px-1"
            onClick={(e) => {
              e.stopPropagation();
              onAdd();
            }}
          >
            {replacing ? <ArrowRightLeft className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
            {replacing ? "Replace" : "Add"}
          </Button>
        )}
        {!printingResult && (
          <Button
            size="sm"
            variant="secondary"
            className="touch:min-w-11 touch:min-h-11 w-full max-w-full gap-1 whitespace-normal px-1"
            onClick={(e) => {
              e.stopPropagation();
              onMoreInfo();
            }}
          >
            <Info className="h-3 w-3" />
            More Info
          </Button>
        )}
      </div>
    </div>
  );
}
function DraggableCardRow({
  card,
  displayName,
  onMoreInfo,
  onAdd,
  replacing = false,
  standalone,
  printingResult,
  onHover,
  onLeave,
}: {
  card: DeckCard;
  displayName: string;
  onMoreInfo: () => void;
  onAdd?: () => void;
  replacing?: boolean;
  standalone?: boolean;
  printingResult?: PrintingResult;
  onHover?: (card: DeckCard, e?: React.MouseEvent) => void;
  onLeave?: () => void;
}) {
  const dragDisabled = !!standalone || !!printingResult || replacing;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `search-${card.identity.id}`,
    data: { card },
    disabled: dragDisabled,
  });
  const typeStr = [...(card.supertypes ?? []), ...(card.types ?? [])].join(" ");
  const cardLabel = (
    <>
      <div className="h-8 w-8 shrink-0 overflow-hidden rounded bg-muted">
        <GeneratedCardImage deckCard={card} className="h-full w-full" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui-label font-medium leading-tight">{displayName}</div>
        <div className="truncate text-ui-meta leading-tight text-muted-foreground">
          {printingResult?.printing ?? typeStr}
        </div>
      </div>
      {card.manaCost && <ManaSymbols cost={card.manaCost} size="sm" className="shrink-0" />}
    </>
  );
  return (
    <div
      ref={dragDisabled ? undefined : setNodeRef}
      {...(dragDisabled ? {} : { ...listeners, ...attributes })}
      onPointerEnter={onHover ? (e) => e.pointerType !== "touch" && onHover(card, e) : undefined}
      onPointerMove={
        !standalone && onHover ? (e) => e.pointerType !== "touch" && onHover(card, e) : undefined
      }
      onPointerLeave={onLeave ? (e) => e.pointerType !== "touch" && onLeave() : undefined}
      className={cn(
        SEARCH_RESULT_ROW,
        "group",
        !printingResult && "flex-wrap",
        !dragDisabled && "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-30",
      )}
    >
      {printingResult ? (
        <Button
          variant="ghost"
          className="h-auto min-h-8 min-w-0 flex-1 cursor-pointer justify-start p-0 text-left hover:bg-transparent touch:select-none touch:[-webkit-touch-callout:none]"
          aria-haspopup="dialog"
          data-collection-preview-index={printingResult.previewIndex}
          onClick={onMoreInfo}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) onHover?.(card);
          }}
        >
          {cardLabel}
        </Button>
      ) : (
        cardLabel
      )}
      {printingResult?.add}

      {onAdd && (
        <Button
          size="sm"
          variant="ghost"
          className="touch:min-w-11 touch:min-h-11 min-h-6 px-2 text-ui-label gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100 transition-opacity shrink-0 pointer-events-none group-hover:pointer-events-auto touch:pointer-events-auto"
          onClick={(e) => {
            e.stopPropagation();
            onAdd();
          }}
        >
          {replacing ? <ArrowRightLeft className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
          {replacing ? "Replace" : "Add"}
        </Button>
      )}
      {!printingResult && (
        <Button
          size="sm"
          variant="ghost"
          className="touch:min-w-11 touch:min-h-11 min-h-6 px-2 text-ui-label gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100 transition-opacity shrink-0 pointer-events-none group-hover:pointer-events-auto touch:pointer-events-auto"
          onClick={(e) => {
            e.stopPropagation();
            onMoreInfo();
          }}
          onFocus={standalone && onHover ? () => onHover(card) : undefined}
        >
          <Info className="h-3 w-3" />
          Info
        </Button>
      )}
    </div>
  );
}
interface CardSearchProps {
  standalone?: boolean;
  initialSet?: string;
  onSetChange?: (code: string) => void;
  onClose?: () => void;
  previewController?: CardPreviewController;
  /** Bump to focus the search box (used by the deck editor's `/` shortcut). */
  focusSignal?: number;
  replacement?: DeckCard;
  onCancelReplacement?: () => void;
  collection?: NonNullable<ComponentProps<typeof CardDetailModal>["collection"]> & {
    ownedCount: (name: string) => number;
    onPreview?: (card: DeckCard, anchor: DOMRect) => void;
  };
  printingSelection?: NonNullable<ComponentProps<typeof CardDetailModal>["printingSelection"]> & {
    initialQuery: string;
    normalizeQuery: (query: string) => string;
  };
  children?: ReactNode;
}
export function CardSearch({
  standalone,
  initialSet = "",
  onSetChange,
  onClose,
  previewController,
  focusSignal,
  replacement,
  onCancelReplacement,
  collection,
  printingSelection,
  children,
}: CardSearchProps) {
  const addToMain = useDeckStore((s) => s.addToMain);
  const replacementFormat = useDeckStore((s) => (replacement ? s.currentDeck.format : undefined));
  const [ownedOnly, setOwnedOnly] = useState(false);
  const ownedMatchesOnly = Boolean(replacement && ownedOnly);
  const quantities = useCollectionStore((s) => (ownedMatchesOnly ? s.quantities : undefined));
  const locale = useScryfallStore((s) => s.locale);
  const addCard = (card: DeckCard) => {
    executeDeckEdit(`Add ${card.identity.name} to main deck`, () => addToMain(card));
    toast.success(`Added ${card.identity.name}`);
  };
  function applySearchResult(card: DeckCard) {
    if (!replacement) {
      addCard(card);
      return;
    }
    const before = captureDeckEditSnapshot();
    const result = useDeckStore.getState().replaceCard(replacement.identity.id, card);
    if (result === "copy-limit") {
      toast.error(`Your deck is already at the copy limit for ${card.identity.name}.`);
      return;
    }
    if (result === "unavailable") {
      toast.error("This card can no longer be replaced.");
      return;
    }
    commitDeckEdit(`Replace ${replacement.identity.name} with ${card.identity.name}`, before);
    toast.success(`Replaced ${replacement.identity.name} with ${card.identity.name}`);
    preview.handleMouseLeave();
    onClose?.();
  }
  const initialQuery = printingSelection?.initialQuery ?? "";
  const [text, setText] = useState(initialQuery);
  const [debouncedText, setDebouncedText] = useState(initialQuery);
  const [replacementSearch, setReplacementSearch] = useState<{
    focusSignal: number | undefined;
    draft: string;
    query: string;
  } | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [cardSize, setCardSize] = useState(DEFAULT_CARD_SIZE);
  const [detailCard, setDetailCard] = useState<ScryfallCard | null>(null);
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const [browseFilters, setBrowseFilters] = useState<SearchFilters>(() => ({
    ...INITIAL_FILTERS,
    advanced: {
      ...INITIAL_ADVANCED,
      set: initialSet,
      sort: initialSet ? "color" : "",
    },
  }));
  const [replacementFilters, setReplacementFilters] = useState<{
    focusSignal: number | undefined;
    filters: SearchFilters;
  } | null>(null);
  const currentReplacementFilters =
    replacementFilters?.focusSignal === focusSignal ? replacementFilters?.filters : undefined;
  const { activeColors, activeTypes, activeCmc, showFilters, advanced } = replacement
    ? (currentReplacementFilters ?? INITIAL_FILTERS)
    : browseFilters;
  function updateFilters(update: (filters: SearchFilters) => SearchFilters) {
    if (!replacement) {
      setBrowseFilters(update);
      return;
    }
    setReplacementFilters((current) => ({
      focusSignal,
      filters: update(
        current && current.focusSignal === focusSignal ? current.filters : INITIAL_FILTERS,
      ),
    }));
  }
  const advCount = countAdvancedFilters(advanced);
  const basicCount = activeColors.size + activeTypes.size + (activeCmc !== "any" ? 1 : 0);
  const hasActiveFilters = basicCount > 0 || advCount > 0;
  const observerTarget = useRef(null);
  const searchInputRef = useRef<ScryfallQueryEditorHandle>(null);
  const cancelReplacementRef = useRef<HTMLButtonElement>(null);
  const focusSearchInput = useCallback(() => {
    searchInputRef.current?.focusAndSelect();
  }, []);
  useEffect(() => {
    if (replacement) cancelReplacementRef.current?.focus({ preventScroll: true });
    else if (focusSignal) focusSearchInput();
  }, [focusSearchInput, focusSignal, replacement]);
  const suggestedQuery = replacement ? replacementSearchQuery(replacement, replacementFormat) : "";
  const currentReplacementSearch =
    replacement && replacementSearch?.focusSignal === focusSignal ? replacementSearch : null;
  const replacementDraft = currentReplacementSearch?.draft ?? suggestedQuery;
  const replacementQuery = currentReplacementSearch?.query ?? suggestedQuery;
  const searchText = replacement
    ? hasActiveFilters && replacementQuery
      ? `(${replacementQuery})`
      : replacementQuery
    : (printingSelection?.normalizeQuery(debouncedText) ?? debouncedText);
  const baseQuery = buildScryfallQuery(searchText, activeColors, activeTypes, activeCmc, advanced);
  const paperOnly = !!collection || !!printingSelection;
  const effectiveQuery =
    paperOnly && baseQuery ? `(${baseQuery}) game:paper -is:digital` : baseQuery;
  const landing = standalone && !text.trim() && !effectiveQuery;
  const fitsPreviewRail = useMediaQuery("(min-width: 64rem) and (any-hover: hover)");
  const showPreviewRail = !!standalone && !landing && fitsPreviewRail;
  const previewActive = showPreviewRail && !previewCollapsed;
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const {
    ref: previewRef,
    dockRef: previewDockRef,
    visible: previewVisible,
    closing: previewClosing,
  } = useDeckEditorPane(
    previewActive,
    reducedMotion || !showPreviewRail,
    true,
    "var(--deck-editor-preview-tab-width)",
  );
  useKeybindings({
    ...(standalone && { "card-search-focus": focusSearchInput }),
    ...(showPreviewRail && {
      "deck-editor-toggle-preview": () => setPreviewCollapsed((collapsed) => !collapsed),
    }),
  });
  const internalPreview = useCardPreview(
    standalone ? [effectiveQuery, advanced.sort, advanced.sortDir, viewMode, previewActive] : [],
    { subscribe: !standalone && !previewController && !printingSelection },
  );
  const preview = previewController ?? internalPreview;
  const pinnedCollectionPreview = !!collection && fitsPreviewRail;
  const previewResult =
    !printingSelection && (!standalone || previewActive)
      ? (card: DeckCard, event?: React.MouseEvent) =>
          preview.handleMouseEnter(deckCardToPreviewDto(card), event, {
            useDelay: !!event && !collection,
            placement: pinnedCollectionPreview ? "pinned" : undefined,
            useAnchor: !!collection && !pinnedCollectionPreview,
          })
      : undefined;
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, status } = useCardSearch(
    effectiveQuery,
    advanced.sort || (replacement ? "edhrec" : undefined),
    advanced.sortDir !== "auto" ? advanced.sortDir : undefined,
    paperOnly ? { offlineNameQuery: baseQuery, preservePrinting: true } : undefined,
  );
  const enteringSearch = standalone && !!text.trim() && !effectiveQuery;
  const hasClearableFilters = basicCount + advCount > Number(Boolean(advanced.set.trim()));
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedText(text.replace(/\n/g, " ")), 500);
    return () => clearTimeout(handler);
  }, [text]);
  useEffect(() => {
    if (!currentReplacementSearch) return;
    const query = currentReplacementSearch.draft.trim();
    if (query === currentReplacementSearch.query) return;
    const handler = setTimeout(() => {
      setReplacementSearch((current) =>
        current === currentReplacementSearch ? { ...current, query } : current,
      );
    }, 500);
    return () => clearTimeout(handler);
  }, [currentReplacementSearch]);
  useEffect(() => {
    if (ownedMatchesOnly) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage) fetchNextPage();
      },
      { threshold: 1.0 },
    );
    if (observerTarget.current) observer.observe(observerTarget.current);
    return () => observer.disconnect();
  }, [hasNextPage, fetchNextPage, ownedMatchesOnly, replacement]);
  function toggleBasicFilter(field: "activeColors" | "activeTypes", id: string) {
    updateFilters((filters) => {
      const next = new Set(filters[field]);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { ...filters, [field]: next };
    });
  }
  function toggleAdvSet(field: "rarity" | "is" | "colorIdentity" | "produces", id: string) {
    updateFilters((filters) => {
      const next = new Set(filters.advanced[field]);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { ...filters, advanced: { ...filters.advanced, [field]: next } };
    });
  }
  function setAdv<K extends keyof AdvancedFilters>(key: K, value: AdvancedFilters[K]) {
    updateFilters((filters) => ({ ...filters, advanced: { ...filters.advanced, [key]: value } }));
    if (!replacement && key === "set") onSetChange?.(String(value));
  }
  function toggleAdvString(key: keyof AdvancedFilters, value: string) {
    updateFilters((filters) => ({
      ...filters,
      advanced: { ...filters.advanced, [key]: filters.advanced[key] === value ? "" : value },
    }));
  }
  function clearSearchFilters(sort = advanced.sort) {
    updateFilters((filters) => ({
      ...INITIAL_FILTERS,
      showFilters: filters.showFilters,
      advanced: { ...INITIAL_ADVANCED, set: filters.advanced.set, sort },
    }));
  }
  const rawCards = useMemo(() => {
    const cards = data?.pages.flatMap((page) => page.data) ?? [];
    if (paperOnly) return cards.filter(paperPrinting);
    return quantities
      ? cards.filter((card) => collectionQuantityForName(quantities, card.name) > 0)
      : cards;
  }, [data, paperOnly, quantities]);
  const preserveSearchLanguage = !shouldLocalizeScryfallSearchResults(effectiveQuery);
  const searchResults = useMemo(
    () =>
      rawCards.map((card) => {
        if (paperOnly && !chooseImageUrisForCard(card, { frontOnly: true })) {
          return { card: null, displayName: scryfallDisplayName(card) };
        }
        const result = scryfallToSearchResult(card, locale, preserveSearchLanguage);
        if (paperOnly) result.card.identity.foil = !card.nonfoil;
        return result;
      }),
    [locale, paperOnly, preserveSearchLanguage, rawCards],
  );
  const longPress = useLongPressPreview({
    resolve: (event) => {
      const anchor = (event.target as Element).closest<HTMLElement>(
        "[data-collection-preview-index]",
      );
      const card = anchor
        ? searchResults[Number(anchor.dataset.collectionPreviewIndex)]?.card
        : null;
      return card && anchor ? { item: card, anchor } : null;
    },
    show: (card, anchor) => collection?.onPreview?.(card, anchor),
    hide: preview.dismiss,
    hideOnRelease: false,
  });
  function printingResultAt(index: number): PrintingResult | undefined {
    if (!collection && !printingSelection) return;
    const printing = rawCards[index];
    const { card, displayName } = searchResults[index];
    const edition = `${printing.set.toUpperCase()} #${printing.collector_number} · ${printing.nonfoil ? "Non-foil" : "Foil"}`;
    const owned = collection?.ownedCount(printing.name);
    const summary = owned === undefined ? edition : `${edition} · ${owned} owned`;
    const action = printingSelection?.label ?? "Add one copy";
    return {
      edition,
      owned,
      printing: summary,
      previewIndex: collection?.onPreview ? index : undefined,
      label: `Inspect ${displayName}, ${summary}`,
      add: (
        <Button
          variant={viewMode === "grid" ? "primary" : "ghost"}
          size="icon-sm"
          className="pointer-events-auto shrink-0 aria-disabled:opacity-50 touch:min-h-11 touch:min-w-11"
          title={action}
          aria-label={
            printingSelection
              ? `${action}: ${displayName}, ${edition}`
              : `Add one copy of ${displayName}, ${edition}`
          }
          aria-disabled={collection?.disabled}
          onFocus={
            collection
              ? (event) => {
                  if (!event.currentTarget.matches(":focus-visible")) return;
                  if (card) previewResult?.(card);
                  else preview.dismiss();
                }
              : undefined
          }
          onClick={() => {
            if (printingSelection) printingSelection.onSelect(printing);
            else if (collection && !collection.disabled)
              void collection.onAdd(printing, 1, !printing.nonfoil);
          }}
        >
          <Plus aria-hidden="true" />
        </Button>
      ),
    };
  }
  const detailIndex = detailCard ? rawCards.findIndex((card) => card.id === detailCard.id) : -1;
  useEffect(() => {
    if (
      detailIndex >= 0 &&
      detailIndex >= rawCards.length - 3 &&
      hasNextPage &&
      !isFetchingNextPage
    ) {
      void fetchNextPage();
    }
  }, [detailIndex, rawCards.length, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const viewToggle = (
    <div className="flex shrink-0 overflow-hidden rounded-md border">
      <button
        type="button"
        title="Grid view"
        aria-pressed={viewMode === "grid"}
        onClick={() => setViewMode("grid")}
        className={cn(
          "flex h-8 w-8 items-center justify-center text-ui-label transition-colors touch:min-h-11 touch:min-w-11",
          viewMode === "grid"
            ? "bg-selection text-selection-foreground"
            : "hover:bg-muted text-muted-foreground",
        )}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="List view"
        aria-pressed={viewMode === "list"}
        onClick={() => setViewMode("list")}
        className={cn(
          "flex h-8 w-8 items-center justify-center border-l text-ui-label transition-colors touch:min-h-11 touch:min-w-11",
          viewMode === "list"
            ? "bg-selection text-selection-foreground"
            : "hover:bg-muted text-muted-foreground",
        )}
      >
        <List className="h-3.5 w-3.5" />
      </button>
    </div>
  );
  const filtersToggle = (
    <Button
      size="sm"
      variant={showFilters || hasActiveFilters ? "secondary" : "outline"}
      aria-expanded={showFilters}
      className={cn(
        "touch:min-w-11 touch:min-h-11 min-h-8 px-2 gap-1 shrink-0",
        standalone && "min-h-9 px-3",
        hasActiveFilters && !showFilters && "border-primary",
      )}
      onClick={() =>
        updateFilters((filters) => ({ ...filters, showFilters: !filters.showFilters }))
      }
    >
      <SlidersHorizontal className="h-3.5 w-3.5" />
      <span className="text-ui-label">Filters</span>
      {hasActiveFilters && (
        <span className="bg-selection text-selection-foreground text-ui-meta rounded-full min-w-5 min-h-5 px-1 flex items-center justify-center">
          {basicCount + advCount}
        </span>
      )}
    </Button>
  );
  const SearchResult = viewMode === "grid" ? DraggableCardGrid : DraggableCardRow;
  const searchPanel = (
    <CardBrowsePanel>
      <CardBrowsePanel.Toolbar
        standalone={standalone}
        className={cn(standalone && "border-b-0", landing && "max-h-full")}
      >
        {onClose && !collection && (
          <div className="flex items-center gap-2 xl:@deck-browse-dock/deck-panes:hidden">
            <Button
              type="button"
              size="sm"
              variant="selected"
              className="ml-auto"
              onClick={onClose}
            >
              <Plus aria-hidden="true" className="size-4 rotate-45" />
              Close search
            </Button>
          </div>
        )}
        {replacement && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="min-w-0 break-words text-ui-label font-semibold">
                Replace {replacement.identity.name}
              </h3>
              <Button
                ref={cancelReplacementRef}
                type="button"
                size="sm"
                variant="ghost"
                onClick={onCancelReplacement}
              >
                Cancel
              </Button>
            </div>
            <div className="space-y-1">
              <span aria-hidden="true" className="block text-ui-label">
                Search query
              </span>
              <ScryfallQueryEditor
                key={focusSignal}
                label="Search query"
                value={replacementDraft}
                placeholderText="Card name or Scryfall query"
                className="font-mono [--query-min-height:calc(3lh+1rem+2px)] [--query-padding-y:0.5rem]"
                onChange={(draft) =>
                  setReplacementSearch({
                    focusSignal,
                    draft,
                    query: replacementQuery,
                  })
                }
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={
                  replacementDraft === suggestedQuery && replacementQuery === suggestedQuery
                }
                onClick={() => setReplacementSearch(null)}
              >
                Reset query
              </Button>
            </div>
          </div>
        )}
        <div>
          {standalone && (
            <div
              aria-hidden={!landing}
              className={cn(
                "grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200 motion-safe:ease-out [@media(max-height:480px)]:hidden",
                landing ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
              )}
            >
              <div className="min-h-0 overflow-hidden">
                <div className="mx-auto flex max-w-md flex-col items-center gap-4 pt-2 pb-3 text-center">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 60 56"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    className="size-14 text-muted-foreground"
                  >
                    <g transform="rotate(-9 25 26)">
                      <rect x="10" y="5" width="30" height="42" rx="5" />
                      <path d="M16 17h15m-15 6h8" />
                    </g>
                    <circle cx="39" cy="33" r="11" className="fill-background" />
                    <path d="m47 41 10 10" />
                  </svg>
                  <div className="space-y-1">
                    <h1 className="text-2xl font-semibold">Find a card</h1>
                    <p className="text-ui-body text-muted-foreground">
                      Look up a name, use a Scryfall query, or narrow with filters.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
          <div
            className={cn(
              landing
                ? "mx-auto grid max-w-md grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-3 lg:gap-x-3"
                : standalone &&
                    "flex flex-wrap items-start justify-center gap-2 @4xl/card-search:grid @4xl/card-search:grid-cols-[minmax(20rem,1fr)_minmax(0,var(--container-md))_minmax(20rem,1fr)] @4xl/card-search:gap-x-3",
            )}
          >
            <div
              className={cn(
                "flex items-start gap-2",
                paperOnly && "flex-wrap",
                standalone && "w-full justify-center",
                standalone &&
                  !landing &&
                  "@4xl/card-search:col-start-2 @4xl/card-search:row-start-1",
              )}
            >
              {collection && onClose && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="shrink-0 xl:@deck-browse-dock/deck-panes:hidden"
                  aria-label="Back to My Collection"
                  title="Back to My Collection"
                  onClick={onClose}
                >
                  <ArrowLeft aria-hidden="true" />
                </Button>
              )}
              <div
                className={cn(
                  "relative min-w-0 flex-1",
                  paperOnly && "@max-[28rem]/card-search:basis-[calc(100%-3.25rem)]",
                  standalone && !landing && "max-w-md",
                  replacement && "hidden",
                )}
              >
                <ScryfallQueryEditor
                  ref={searchInputRef}
                  label={
                    printingSelection
                      ? "Browse paper cards"
                      : standalone
                        ? "Search cards"
                        : "Search for cards to add"
                  }
                  placeholderText={collection ? "Search cards to add…" : "Search cards…"}
                  value={text}
                  onChange={setText}
                  className={cn(
                    standalone && "border-foreground/50 [--query-padding-start:2.25rem]",
                    paperOnly && "touch:resize-none",
                  )}
                />
                {standalone && (
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground touch:top-3.5"
                  />
                )}
              </div>
              {!standalone && (
                <>
                  <div
                    className={cn(
                      "contents",
                      paperOnly &&
                        "@max-[28rem]/card-search:flex @max-[28rem]/card-search:w-full @max-[28rem]/card-search:items-center @max-[28rem]/card-search:justify-between @max-[28rem]/card-search:gap-2",
                    )}
                  >
                    {filtersToggle}
                    {viewToggle}
                  </div>
                  {replacement && (
                    <label className="flex min-h-9 touch:min-h-11 flex-1 items-center gap-2 text-ui-label">
                      <input
                        type="checkbox"
                        checked={ownedOnly}
                        onChange={(event) => setOwnedOnly(event.target.checked)}
                      />
                      Owned only
                    </label>
                  )}
                </>
              )}
            </div>
            {standalone && (
              <SetStudyToolbar
                showResultControls={!landing}
                filtersToggle={filtersToggle}
                setCode={advanced.set}
                onSetChange={(code) => setAdv("set", code)}
                colors={COLOR_FILTERS}
                activeColors={activeColors}
                onColorToggle={(id) => toggleBasicFilter("activeColors", id)}
                onClearColors={() =>
                  updateFilters((filters) => ({ ...filters, activeColors: new Set() }))
                }
                rarities={advanced.rarity}
                onRaritiesChange={(rarities) => setAdv("rarity", rarities)}
                sort={advanced.sort}
                onSortChange={(sort) => setAdv("sort", sort)}
                sortOptions={SORT_OPTIONS}
                cardSize={cardSize}
                onCardSizeChange={setCardSize}
                grid={viewMode === "grid"}
                onReset={() => {
                  setText("");
                  setDebouncedText("");
                  clearSearchFilters("color");
                }}
              >
                {viewToggle}
              </SetStudyToolbar>
            )}
            {landing && (
              <div className="col-span-full flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <div>
                  <h2 className="text-ui-label font-semibold">Study a set</h2>
                  <p className="text-ui-meta text-muted-foreground">
                    Browse cards before a draft or prerelease.
                  </p>
                </div>
                <SetStudyPicker
                  value={advanced.set}
                  onChange={(code) => setAdv("set", code)}
                  className="ml-auto w-auto sm:w-auto"
                />
              </div>
            )}
          </div>
        </div>

        {showFilters && (
          <div className="space-y-1 pt-1">
            <FilterSeparator label={`Colors & Mana`} />

            <FilterRow>
              <FilterLabel>Color</FilterLabel>
              <div className="flex flex-wrap items-center gap-0.5">
                {COLOR_FILTERS.map((f) =>
                  f.id === "M" ? (
                    <FilterBtn
                      key={f.id}
                      active={activeColors.has(f.id)}
                      onClick={() => toggleBasicFilter("activeColors", f.id)}
                      title={f.title}
                    >
                      M
                    </FilterBtn>
                  ) : (
                    <ManaFilterBtn
                      key={f.id}
                      symbol={f.id}
                      active={activeColors.has(f.id)}
                      onClick={() => toggleBasicFilter("activeColors", f.id)}
                      title={f.title}
                    />
                  ),
                )}
              </div>
            </FilterRow>

            <FilterRow>
              <FilterLabel>Identity</FilterLabel>
              <div className="flex flex-wrap items-center gap-0.5">
                {COLOR_IDENTITY_FILTERS.map((f) => (
                  <ManaFilterBtn
                    key={f.id}
                    symbol={f.id}
                    active={advanced.colorIdentity.has(f.id)}
                    onClick={() => toggleAdvSet("colorIdentity", f.id)}
                    title={`Color Identity: ${f.title}`}
                  />
                ))}
              </div>
            </FilterRow>

            <FilterRow>
              <FilterLabel>Produces</FilterLabel>
              <div className="flex flex-wrap items-center gap-0.5">
                {PRODUCES_FILTERS.map((f) => (
                  <ManaFilterBtn
                    key={f.id}
                    symbol={f.id}
                    active={advanced.produces.has(f.id)}
                    onClick={() => toggleAdvSet("produces", f.id)}
                    title={`Produces ${f.title} mana`}
                  />
                ))}
              </div>
            </FilterRow>

            <FilterRow>
              <FilterLabel>Mana</FilterLabel>
              <Input
                className="touch:min-h-11 min-h-7 text-ui-input w-40"
                placeholder={`e.g. {2}{W}{W}`}
                value={advanced.manaCost}
                onChange={(e) => setAdv("manaCost", e.target.value)}
              />
            </FilterRow>

            <FilterSeparator label={`Card Properties`} />

            <FilterRow className="flex-wrap">
              <FilterLabel>Type</FilterLabel>
              {TYPE_FILTERS.map((f) => (
                <FilterBtn
                  key={f.id}
                  active={activeTypes.has(f.id)}
                  onClick={() => toggleBasicFilter("activeTypes", f.id)}
                >
                  {f.label}
                </FilterBtn>
              ))}
            </FilterRow>

            <FilterRow className="flex-wrap">
              <FilterLabel>CMC</FilterLabel>
              {CMC_FILTERS.map((f) => (
                <FilterBtn
                  key={f.id}
                  active={activeCmc === f.id}
                  onClick={() => updateFilters((filters) => ({ ...filters, activeCmc: f.id }))}
                >
                  {f.label}
                </FilterBtn>
              ))}
            </FilterRow>

            <FilterRow className="flex-wrap">
              <FilterLabel>Rarity</FilterLabel>
              {RARITY_FILTERS.map((f) => (
                <FilterBtn
                  key={f.id}
                  active={advanced.rarity.has(f.id)}
                  onClick={() => toggleAdvSet("rarity", f.id)}
                  title={f.title}
                >
                  {f.label}
                </FilterBtn>
              ))}
            </FilterRow>

            <FilterRow className="flex-wrap">
              <FilterLabel>Stats</FilterLabel>
              <div className="flex items-center gap-1">
                <span className="text-ui-label text-muted-foreground/60 uppercase">pow</span>
                <AppSelect
                  className="min-h-6 text-ui-label touch:min-h-11 bg-background border rounded px-1"
                  aria-label="Power comparison"
                  value={advanced.powerOp}
                  onValueChange={(value) => setAdv("powerOp", value)}
                >
                  {COMPARISON_OPS.map((op) => (
                    <AppSelectOption key={op} value={op}>
                      {op}
                    </AppSelectOption>
                  ))}
                </AppSelect>
                <Input
                  className="touch:min-h-11 min-h-6 text-ui-input w-16"
                  placeholder="—"
                  value={advanced.power}
                  onChange={(e) => setAdv("power", e.target.value)}
                />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-ui-label text-muted-foreground/60 uppercase">tou</span>
                <AppSelect
                  className="min-h-6 text-ui-label touch:min-h-11 bg-background border rounded px-1"
                  aria-label="Toughness comparison"
                  value={advanced.toughnessOp}
                  onValueChange={(value) => setAdv("toughnessOp", value)}
                >
                  {COMPARISON_OPS.map((op) => (
                    <AppSelectOption key={op} value={op}>
                      {op}
                    </AppSelectOption>
                  ))}
                </AppSelect>
                <Input
                  className="touch:min-h-11 min-h-6 text-ui-input w-16"
                  placeholder="—"
                  value={advanced.toughness}
                  onChange={(e) => setAdv("toughness", e.target.value)}
                />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-ui-label text-muted-foreground/60 uppercase">loy</span>
                <AppSelect
                  className="min-h-6 text-ui-label touch:min-h-11 bg-background border rounded px-1"
                  aria-label="Loyalty comparison"
                  value={advanced.loyaltyOp}
                  onValueChange={(value) => setAdv("loyaltyOp", value)}
                >
                  {COMPARISON_OPS.map((op) => (
                    <AppSelectOption key={op} value={op}>
                      {op}
                    </AppSelectOption>
                  ))}
                </AppSelect>
                <Input
                  className="touch:min-h-11 min-h-6 text-ui-input w-16"
                  placeholder="—"
                  value={advanced.loyalty}
                  onChange={(e) => setAdv("loyalty", e.target.value)}
                />
              </div>
            </FilterRow>

            <FilterSeparator label={`Text Search`} />

            <FilterRow>
              <FilterLabel>Oracle</FilterLabel>
              <Input
                className="touch:min-h-11 min-h-7 text-ui-input flex-1"
                placeholder={`Card text contains\u2026`}
                value={advanced.oracleText}
                onChange={(e) => setAdv("oracleText", e.target.value)}
              />
            </FilterRow>

            <FilterRow>
              <FilterLabel>Flavor</FilterLabel>
              <Input
                className="touch:min-h-11 min-h-7 text-ui-input flex-1"
                placeholder={`Flavor text contains\u2026`}
                value={advanced.flavorText}
                onChange={(e) => setAdv("flavorText", e.target.value)}
              />
            </FilterRow>

            <FilterRow>
              <FilterLabel>Keyword</FilterLabel>
              <Input
                className="touch:min-h-11 min-h-7 text-ui-input flex-1"
                placeholder={`e.g. flying, haste, deathtouch`}
                value={advanced.keyword}
                onChange={(e) => setAdv("keyword", e.target.value)}
              />
            </FilterRow>

            <FilterSeparator label={`Format & Legality`} />

            <FilterRow className="flex-wrap">
              <FilterLabel>Format</FilterLabel>
              {FORMAT_FILTERS.map((f) => (
                <FilterBtn
                  key={f.id}
                  active={advanced.format === f.id}
                  onClick={() => toggleAdvString("format", f.id)}
                >
                  {f.label}
                </FilterBtn>
              ))}
            </FilterRow>

            <FilterSeparator label={`Printing & Availability`} />

            <FilterRow className="flex-wrap">
              <FilterLabel>Set</FilterLabel>
              <SetSelect value={advanced.set} onChange={(v) => setAdv("set", v)} className="w-48" />
              <FilterLabel>Artist</FilterLabel>
              <Input
                className="touch:min-h-11 min-h-7 text-ui-input flex-1"
                placeholder={`Artist name\u2026`}
                value={advanced.artist}
                onChange={(e) => setAdv("artist", e.target.value)}
              />
              <FilterLabel>Year</FilterLabel>
              <Input
                className="touch:min-h-11 min-h-7 text-ui-input w-20"
                placeholder="2024"
                value={advanced.year}
                onChange={(e) => setAdv("year", e.target.value)}
              />
            </FilterRow>

            <FilterRow className="flex-wrap gap-3">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-ui-label text-muted-foreground/60 uppercase shrink-0">
                  Frame
                </span>
                {FRAME_FILTERS.map((f) => (
                  <FilterBtn
                    key={f.id}
                    active={advanced.frame === f.id}
                    onClick={() => toggleAdvString("frame", f.id)}
                  >
                    {f.label}
                  </FilterBtn>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-ui-label text-muted-foreground/60 uppercase shrink-0">
                  Border
                </span>
                {BORDER_FILTERS.map((f) => (
                  <FilterBtn
                    key={f.id}
                    active={advanced.border === f.id}
                    onClick={() => toggleAdvString("border", f.id)}
                  >
                    {f.label}
                  </FilterBtn>
                ))}
              </div>
              {!paperOnly && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-ui-label text-muted-foreground/60 uppercase shrink-0">
                    Game
                  </span>
                  {GAME_FILTERS.map((f) => (
                    <FilterBtn
                      key={f.id}
                      active={advanced.game === f.id}
                      onClick={() => toggleAdvString("game", f.id)}
                    >
                      {f.label}
                    </FilterBtn>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-ui-label text-muted-foreground/60 uppercase shrink-0">
                  Lang
                </span>
                <Input
                  className="touch:min-h-11 min-h-6 text-ui-input w-20"
                  placeholder={`en`}
                  value={advanced.language}
                  onChange={(e) => setAdv("language", e.target.value)}
                />
              </div>
            </FilterRow>

            <FilterSeparator label={`Card Modifiers`} />

            <FilterRow className="flex-wrap">
              <FilterLabel>Is</FilterLabel>
              {IS_FILTERS.map((f) => (
                <FilterBtn
                  key={f.id}
                  active={advanced.is.has(f.id)}
                  onClick={() => toggleAdvSet("is", f.id)}
                >
                  {f.label}
                </FilterBtn>
              ))}
            </FilterRow>

            <FilterSeparator label={`Sort & Order`} />

            <FilterRow>
              <FilterLabel>Sort by</FilterLabel>
              <AppSelect
                className="min-h-7 text-ui-label touch:min-h-11 bg-background border rounded px-2"
                aria-label="Sort cards by"
                value={advanced.sort}
                onValueChange={(value) => setAdv("sort", value)}
              >
                <AppSelectOption value="">
                  {replacement ? "Default (EDHREC)" : "Default (CMC)"}
                </AppSelectOption>
                {SORT_OPTIONS.map((s) => (
                  <AppSelectOption key={s.id} value={s.id}>
                    {s.label}
                  </AppSelectOption>
                ))}
              </AppSelect>
              <AppSelect
                className="min-h-7 text-ui-label touch:min-h-11 bg-background border rounded px-2"
                aria-label="Sort direction"
                value={advanced.sortDir}
                onValueChange={(value) => setAdv("sortDir", value)}
              >
                <AppSelectOption value="auto">Auto</AppSelectOption>
                <AppSelectOption value="asc">Ascending</AppSelectOption>
                <AppSelectOption value="desc">Descending</AppSelectOption>
              </AppSelect>
            </FilterRow>
          </div>
        )}
      </CardBrowsePanel.Toolbar>

      <div className="flex min-h-0 flex-1">
        <CardBrowsePanel.Body key={replacement?.identity.id ?? "search"} standalone={standalone}>
          {children}
          {data && (
            <p className="mb-3 text-ui-meta text-muted-foreground">
              {ownedMatchesOnly
                ? `${rawCards.length} owned matches loaded`
                : paperOnly
                  ? `${rawCards.length} paper cards loaded`
                  : `${rawCards.length} of ${data.pages[0].total_cards} cards`}
            </p>
          )}
          {((status === "pending" && effectiveQuery) || enteringSearch) && (
            <div className="flex justify-center p-8">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          )}
          {status === "error" && (!standalone || effectiveQuery) && (
            <div className="text-center p-8 text-destructive">
              Error fetching cards. Please try again.
            </div>
          )}
          {!standalone && !effectiveQuery && (
            <p
              className={cn(
                "text-center text-ui-body text-muted-foreground",
                collection ? "py-6" : "py-12",
              )}
            >
              {replacement
                ? "Enter a card name or Scryfall query to find a replacement."
                : printingSelection
                  ? "Enter a card name or a set code and collector number, such as TDC #8."
                  : "Enter a card name or select filters to search."}
            </p>
          )}
          {status === "success" &&
            effectiveQuery &&
            rawCards.length === 0 &&
            (standalone ? (
              <div className="space-y-2 py-8 text-center">
                <p role="status" className="text-ui-body text-muted-foreground">
                  No cards match this search.
                </p>
                {hasClearableFilters && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      clearSearchFilters();
                      focusSearchInput();
                    }}
                  >
                    Clear filters
                  </Button>
                )}
              </div>
            ) : (
              <p className="py-12 text-center text-ui-body text-muted-foreground">
                {replacement
                  ? ownedMatchesOnly
                    ? "No owned replacements in the results loaded so far."
                    : "No matching replacements found."
                  : paperOnly
                    ? "No paper cards match this search."
                    : "No cards match these filters. Try another color or reset your filters."}
              </p>
            ))}

          <div
            {...(collection?.onPreview ? longPress : undefined)}
            className={cn(
              "pb-4",
              viewMode === "grid" && "gap-3",
              viewMode === "grid" &&
                (standalone
                  ? "flex flex-wrap justify-center sm:justify-start"
                  : cn("grid grid-cols-3", paperOnly && "@max-[24rem]/card-search:grid-cols-2")),
            )}
          >
            {searchResults.map(({ card, displayName }, i) => {
              const raw = rawCards[i];
              const printingResult = printingResultAt(i);
              const result = card ? (
                <SearchResult
                  card={card}
                  displayName={displayName}
                  onMoreInfo={() => {
                    if (collection) preview.dismiss();
                    setDetailCard(raw);
                  }}
                  onAdd={standalone || paperOnly ? undefined : () => applySearchResult(card)}
                  replacing={!!replacement}
                  standalone={standalone}
                  printingResult={printingResult}
                  onHover={previewResult}
                  onLeave={standalone || printingSelection ? undefined : preview.handleMouseLeave}
                />
              ) : (
                printingResult && (
                  <div
                    className={
                      viewMode === "grid"
                        ? "flex h-full min-w-0 flex-col justify-between gap-2 rounded-lg border bg-muted/30 p-2"
                        : SEARCH_RESULT_ROW
                    }
                  >
                    <Button
                      variant="ghost"
                      className="h-auto min-h-8 min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 whitespace-normal p-0 text-left hover:bg-transparent"
                      aria-haspopup="dialog"
                      onFocus={preview.dismiss}
                      onPointerEnter={(event) => {
                        if (event.pointerType !== "touch") preview.dismiss();
                      }}
                      onClick={() => setDetailCard(raw)}
                    >
                      <span className="break-words text-ui-label font-medium">{displayName}</span>
                      <span className="text-ui-meta text-muted-foreground">
                        {printingResult.printing}
                      </span>
                    </Button>
                    {viewMode === "grid" ? (
                      <div className="self-end">{printingResult.add}</div>
                    ) : (
                      printingResult.add
                    )}
                  </div>
                )
              );
              return viewMode === "grid" ? (
                <div
                  key={raw.id}
                  className={standalone ? "max-w-full shrink-0" : "min-w-0"}
                  style={standalone ? { width: CARD_WIDTH_MAP[cardSize] } : undefined}
                >
                  {result}
                  {card && printingResult && (
                    <div className="mt-1.5 min-w-0 text-ui-meta leading-tight text-muted-foreground">
                      <p className="truncate font-medium text-foreground" title={displayName}>
                        {displayName}
                      </p>
                      <p className="truncate" title={printingResult.edition}>
                        {printingResult.edition}
                      </p>
                      {printingResult.owned !== undefined && (
                        <p className="tabular-nums">{printingResult.owned} owned</p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <Fragment key={raw.id}>{result}</Fragment>
              );
            })}
          </div>

          <div ref={observerTarget} className="h-10 flex justify-center items-center">
            {isFetchingNextPage && (
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            )}
            {ownedMatchesOnly && hasNextPage && !isFetchingNextPage && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void fetchNextPage()}
              >
                Load more matches
              </Button>
            )}
          </div>
        </CardBrowsePanel.Body>
      </div>

      {detailCard && (
        <CardDetailModal
          card={detailCard}
          collection={collection}
          printingSelection={
            printingSelection && {
              label: printingSelection.label,
              onSelect: (printing) => {
                setDetailCard(null);
                printingSelection.onSelect(printing);
              },
            }
          }
          onClose={() => setDetailCard(null)}
          navigation={
            standalone && detailIndex >= 0
              ? {
                  position: detailIndex + 1,
                  total: data?.pages[0].total_cards ?? rawCards.length,
                  onPrevious:
                    detailIndex > 0 ? () => setDetailCard(rawCards[detailIndex - 1]) : undefined,
                  onNext:
                    detailIndex < rawCards.length - 1
                      ? () => setDetailCard(rawCards[detailIndex + 1])
                      : undefined,
                }
              : undefined
          }
        />
      )}
      {!standalone && !previewController && !printingSelection && (
        <HoverCardPreview preview={preview} pinned imageSize="normal" />
      )}
    </CardBrowsePanel>
  );

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)] [--deck-editor-preview-tab-width:2rem] touch:[--deck-editor-preview-tab-width:2.75rem]">
      <div className="@container/card-search min-h-0">{searchPanel}</div>
      {showPreviewRail && (
        <div ref={previewDockRef} className="min-h-0 min-w-0 w-max overflow-clip">
          <CardPreviewRail
            preview={preview}
            collapsed={!previewVisible}
            expandedRef={previewRef}
            expandedInert={previewClosing}
            onCollapsedChange={setPreviewCollapsed}
            renderDetails={(card) => (
              <div className="shrink-0">
                <CardPreviewDetails card={card} />
              </div>
            )}
          />
        </div>
      )}
    </div>
  );
}
