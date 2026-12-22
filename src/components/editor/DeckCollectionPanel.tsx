import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import {
  Download,
  LayoutGrid,
  LibraryBig,
  List,
  PackageCheck,
  ScanLine,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { scryfallCardKey } from "@/api/scryfall";
import { collectionQuantityForName, deckOwnershipByName } from "@/lib/collection";
import { ROUTES } from "@/lib/constants";
import type { DeckCard } from "@/protocol/deck";
import { useAuthStore } from "@/stores/useAuthStore";
import { PendingCollectionSyncError, useCollectionStore } from "@/stores/useCollectionStore";
import { EDITOR_PANEL_CLASS, EDITOR_SUBTLE_BLOCK_CLASS } from "./deckEditor.styles";
import { useScryfallStore } from "@/stores/useScryfallStore";
import { useDeckStore } from "@/stores/useDeckStore";
import { CardThumbnail } from "./deckEditor.primitives";
import { CARD_WIDTH_MAP, DEFAULT_CARD_SIZE } from "./deckBuilder.utils";
import { executeDeckEdit } from "./deckEditor.history";
import { PaperDeckCoverage } from "./PaperDeckCoverage";
import { usePaperDeck } from "./usePaperDeck";
export function DeckCollectionPanel({
  cardSize,
  onHover,
  onLeave,
  onOptimizeOwnedPrintings,
}: {
  cardSize: number;
  onHover?: (card: DeckCard, event: MouseEvent) => void;
  onLeave?: () => void;
  onOptimizeOwnedPrintings?: () => void;
}) {
  const [view, setView] = useState<"text" | "grid">("text");
  const { deckId } = usePaperDeck();
  const deck = useDeckStore((state) => state.currentDeck);
  const quantities = useCollectionStore((state) => state.quantities);
  const accountId = useAuthStore((state) => state.account?.id ?? null);
  const sessionExpired = useAuthStore((state) => !!state.expiredAccountId);
  const collectionAvailable = useCollectionStore((state) =>
    accountId
      ? state.accountId === accountId && state.accountLoaded
      : !sessionExpired && !state.accountId,
  );
  const loadError = useCollectionStore((state) => state.loadError);
  const syncError = useCollectionStore((state) => state.syncError);
  const pending = useCollectionStore((state) => state.pendingSync);
  const replacing = useCollectionStore((state) => state.replacing);
  const loading = useCollectionStore((state) => state.loading);
  const setQuantity = useCollectionStore((state) => state.setQuantity);
  const setEditorMetadata = useDeckStore((state) => state.setEditorMetadata);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const allCards = useMemo(
    () => [...deck.cards, ...deck.sideboard, ...(deck.commanders ?? [])],
    [deck.cards, deck.commanders, deck.sideboard],
  );
  const rows = useMemo(() => {
    const required = new Map<
      string,
      {
        name: string;
        quantity: number;
        card: DeckCard;
      }
    >();
    for (const card of allCards) {
      const key = card.identity.name.toLowerCase();
      const entry = required.get(key) ?? { name: card.identity.name, quantity: 0, card };
      entry.quantity += 1;
      required.set(key, entry);
    }
    return [...required].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [allCards]);
  const ownership = useMemo(
    () => deckOwnershipByName(quantities, allCards),
    [allCards, quantities],
  );
  const missing = useMemo(
    () =>
      rows.filter(([key]) => {
        const status = ownership.get(key)?.status;
        return status === "missing" || status === "partial";
      }),
    [ownership, rows],
  );
  const otherPrintingCount = useMemo(
    () => [...ownership.values()].filter((entry) => entry.status === "other").length,
    [ownership],
  );
  const cardWidth = CARD_WIDTH_MAP[cardSize] ?? CARD_WIDTH_MAP[DEFAULT_CARD_SIZE];
  const provider = deck.editor?.priceProvider ?? "tcgplayer";
  const acquisition = deck.editor?.acquisition ?? {};
  const missingPrintings = useMemo(
    () =>
      missing.map(([, entry]) => ({
        name: entry.name,
        setCode: entry.card.identity.setCode,
        collectorNumber: entry.card.identity.cardNumber,
      })),
    [missing],
  );
  useEffect(() => {
    if (missingPrintings.length === 0) return;
    let active = true;
    void useScryfallStore
      .getState()
      .fetchCardCollection(missingPrintings)
      .then((cards) => {
        if (!active) return;
        const next: Record<string, number> = {};
        for (const printing of missingPrintings) {
          const key = scryfallCardKey(printing.name, printing.setCode, printing.collectorNumber);
          const card = cards.get(key);
          const value = Number(
            provider === "cardmarket"
              ? card?.prices.eur
              : provider === "cardhoarder"
                ? card?.prices.tix
                : card?.prices.usd,
          );
          if (Number.isFinite(value)) next[printing.name.toLowerCase()] = value;
        }
        setPrices(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [missingPrintings, provider]);
  const estimatedTotal = missing.reduce((total, [key]) => {
    const shortage = ownership.get(key)?.shortage ?? 0;
    return total + (prices[key] ?? 0) * shortage;
  }, 0);
  function setOwnedQuantity(key: string, name: string, quantity: number) {
    const currentTotal = collectionQuantityForName(quantities, name);
    const printingTotal = currentTotal - (quantities[key] ?? 0);
    void setQuantity(key, Math.max(0, quantity - printingTotal), accountId).catch(
      (error: unknown) => {
        if (!(error instanceof PendingCollectionSyncError))
          toast.error("Couldn’t save this change.");
      },
    );
  }
  function exportMissing() {
    const csv = [
      "Quantity,Card Name,Set,Collector Number,Finish,Status,Estimated Unit Price",
      ...missing.map(([key, entry]) => {
        const shortage = ownership.get(key)?.shortage ?? 0;
        return `${shortage},"${entry.name.replaceAll('"', '""')}",${entry.card.identity.setCode},${entry.card.identity.cardNumber},${entry.card.identity.foil ? "foil" : "nonfoil"},${acquisition[key] ?? "needed"},${prices[key] ?? ""}`;
      }),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${deck.name || "deck"}-missing-cards.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }
  function setAcquisitionStatus(key: string, status?: "ordered" | "proxy") {
    const next = { ...acquisition };
    if (status) next[key] = status;
    else delete next[key];
    executeDeckEdit(`Mark ${key} as ${status ?? `needed`}`, () =>
      setEditorMetadata({
        ...deck.editor,
        version: 1,
        tags: deck.editor?.tags ?? [],
        layouts: deck.editor?.layouts ?? [],
        acquisition: next,
      }),
    );
  }
  return (
    <section className={EDITOR_PANEL_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <LibraryBig className="h-4 w-4 text-primary" />
          <div>
            <h3 className="text-ui-label font-semibold">Collection coverage</h3>
            <p className="text-ui-meta text-muted-foreground">
              {sessionExpired || loadError || syncError ? (
                <Link to={ROUTES.MY_COLLECTION} className="underline underline-offset-2">
                  {sessionExpired
                    ? "Sign in again to load your collection"
                    : loadError
                      ? "Collection needs to reload"
                      : "Review collection sync"}
                </Link>
              ) : pending ? (
                "Changes waiting to sync"
              ) : loading || !collectionAvailable ? (
                "Loading your collection…"
              ) : accountId ? (
                "Synced to your account"
              ) : (
                "Saved on this device"
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "text-ui-meta",
              missing.length > 0 ? "text-warning" : "text-legality-legal",
            )}
          >
            {loading || !collectionAvailable
              ? loadError || sessionExpired
                ? "Coverage unavailable"
                : "Loading…"
              : missing.length === 0
                ? otherPrintingCount > 0
                  ? otherPrintingCount === 1
                    ? `Complete · one other printing`
                    : `Complete · ${otherPrintingCount} other printings`
                  : `Deck complete`
                : `${missing.length} cards missing`}
          </span>
          {collectionAvailable && missing.length > 0 && estimatedTotal > 0 && (
            <span className="text-ui-meta font-mono text-muted-foreground">
              est. {provider === "cardmarket" ? "€" : provider === "cardhoarder" ? "" : "$"}
              {estimatedTotal.toFixed(2)}
              {provider === "cardhoarder" ? " tix" : ""}
            </span>
          )}
          {collectionAvailable &&
            (missing.length > 0 || otherPrintingCount > 0) &&
            onOptimizeOwnedPrintings && (
              <Button
                size="xs"
                variant="ghost"
                className="h-auto touch:min-h-11 touch:min-w-11 whitespace-normal text-ui-label"
                onClick={onOptimizeOwnedPrintings}
              >
                <Sparkles className="h-3.5 w-3.5" /> Use owned printings
              </Button>
            )}
          {collectionAvailable && missing.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              className="h-auto touch:min-h-11 touch:min-w-11 whitespace-normal text-ui-label"
              onClick={exportMissing}
            >
              <Download className="h-3.5 w-3.5" /> Missing CSV
            </Button>
          )}
          <div className="flex overflow-hidden rounded-md border">
            <ViewButton
              label={`Grid view`}
              active={view === "grid"}
              onClick={() => setView("grid")}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </ViewButton>
            <ViewButton
              label={`Text view`}
              active={view === "text"}
              onClick={() => setView("text")}
              bordered
            >
              <List className="h-3.5 w-3.5" />
            </ViewButton>
          </div>
        </div>
      </div>
      {deckId && <PaperDeckCoverage key={deckId} deckId={deckId} />}
      {collectionAvailable && missing.length > 0 && (
        <div
          className={cn(
            "mt-4",
            view === "text"
              ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-2"
              : "flex flex-wrap gap-4",
          )}
        >
          {missing.map(([key, entry]) => (
            <div
              key={key}
              className={cn(
                view === "text"
                  ? cn("flex flex-wrap items-center gap-2", EDITOR_SUBTLE_BLOCK_CLASS)
                  : "block min-w-0 max-w-full",
              )}
              style={view === "grid" ? { width: Math.max(cardWidth, 224) } : undefined}
              onMouseEnter={(event) => onHover?.(entry.card, event)}
              onMouseLeave={onLeave}
            >
              {view === "grid" && (
                <div style={{ width: cardWidth, maxWidth: "100%" }}>
                  <CardThumbnail card={entry.card} loading="lazy" />
                </div>
              )}
              <span
                className={cn(
                  "flex min-w-0 flex-wrap items-center gap-2",
                  view === "grid" && "mt-2",
                )}
              >
                <span className="min-w-0 flex-1 break-words text-ui-label">{entry.name}</span>
                <span className="text-ui-meta text-muted-foreground">
                  {ownership.get(key)?.status === "partial"
                    ? `partially owned · need ${ownership.get(key)?.shortage ?? entry.quantity}`
                    : `not owned · need ${ownership.get(key)?.shortage ?? entry.quantity}`}
                </span>
                <Input
                  type="number"
                  min="0"
                  className="min-h-9 h-auto touch:min-h-11 touch:min-w-11 w-20 text-right font-mono text-ui-input"
                  aria-label={`Owned copies of ${entry.name}`}
                  value={collectionQuantityForName(quantities, entry.name)}
                  readOnly={
                    loading ||
                    !!loadError ||
                    replacing ||
                    syncError === "unconfirmed" ||
                    (syncError === "storage" && !pending)
                  }
                  onChange={(event) =>
                    setOwnedQuantity(key, entry.name, Number(event.target.value))
                  }
                />
                <Button
                  type="button"
                  size="icon-sm"
                  className="touch:min-h-11 touch:min-w-11"
                  variant={acquisition[key] === "ordered" ? "selected" : "ghost"}
                  title={`Mark as ordered`}
                  aria-pressed={acquisition[key] === "ordered"}
                  onClick={() =>
                    setAcquisitionStatus(
                      key,
                      acquisition[key] === "ordered" ? undefined : "ordered",
                    )
                  }
                >
                  <PackageCheck className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  className="touch:min-h-11 touch:min-w-11"
                  variant={acquisition[key] === "proxy" ? "selected" : "ghost"}
                  title={`Mark as proxied`}
                  aria-pressed={acquisition[key] === "proxy"}
                  onClick={() =>
                    setAcquisitionStatus(key, acquisition[key] === "proxy" ? undefined : "proxy")
                  }
                >
                  <ScanLine className="h-3.5 w-3.5" />
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
function ViewButton({
  label,
  active,
  bordered = false,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  bordered?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant={active ? "selected" : "ghost"}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "touch:min-h-11 touch:min-w-11 rounded-none shadow-none",
        bordered && "border-l",
      )}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
