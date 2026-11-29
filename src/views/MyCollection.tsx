import { lazy, Suspense, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Download,
  LayoutGrid,
  LibraryBig,
  List,
  MoreHorizontal,
  ScanLine,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CollectionCard } from "@/components/collection/CollectionCard";
import { CollectionDeleteDialog } from "@/components/collection/CollectionDeleteDialog";
import { CollectionQuickAdd } from "@/components/collection/CollectionQuickAdd";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CollectionImportDialog } from "@/components/collection/CollectionImportDialog";
import { CardPreviewDetails } from "@/components/game/CardPreviewDetails";
import { CardPreviewRail } from "@/components/game/CardPreviewRail";
import { isFeatureEnabled } from "@/featureFlags";
import { useCardCollection } from "@/hooks/useCardCollection";
import { useCardPreview } from "@/hooks/useCardPreview";
import { useIsShortScreen, useIsTouch } from "@/hooks/useBreakpoints";
import { ROUTES } from "@/lib/constants";
import {
  collectionCardKey,
  collectionQuantityForName,
  parseCollectionCardKey,
} from "@/lib/collection";
import { cn } from "@/lib/utils";
import { deckCardToPreviewDto, scryfallToDeckCard } from "@/lib/scryfall.utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { useCollectionStore } from "@/stores/useCollectionStore";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";

const CollectionScanner = lazy(() => import("@/components/collection/CollectionScanner"));

export default function MyCollection() {
  useCardCollection();
  const authStatus = useAuthStore((state) => state.status);
  const accountId = useAuthStore((state) => state.account?.id);
  const [searchParams] = useSearchParams();
  if (authStatus === "unknown") return null;
  if (authStatus !== "signedIn") return <Navigate to={ROUTES.SETTINGS} replace />;

  const scannerEnabled = isFeatureEnabled("collectionScanner") && accountId;
  const showScanner = scannerEnabled && searchParams.get("tab") === "scan";
  const inventoryParams = new URLSearchParams(searchParams);
  inventoryParams.delete("tab");
  const scanParams = new URLSearchParams(inventoryParams);
  scanParams.set("tab", "scan");
  const tabs = scannerEnabled && (
    <nav aria-label="My Collection" className="mb-5 flex shrink-0 gap-2 border-b pb-3">
      <Button asChild variant={showScanner ? "ghost" : "selected"}>
        <Link
          to={{ search: inventoryParams.toString() }}
          aria-current={showScanner ? undefined : "page"}
        >
          <LibraryBig aria-hidden="true" /> Collection
        </Link>
      </Button>
      <Button asChild variant={showScanner ? "selected" : "ghost"}>
        <Link
          to={{ search: scanParams.toString() }}
          aria-current={showScanner ? "page" : undefined}
        >
          <ScanLine aria-hidden="true" /> Scan cards
        </Link>
      </Button>
    </nav>
  );

  if (showScanner && accountId) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
        {tabs}
        <Suspense
          fallback={
            <p role="status" className="text-ui-body">
              Opening scanner…
            </p>
          }
        >
          <CollectionScanner key={accountId} accountId={accountId} />
        </Suspense>
      </div>
    );
  }
  return <CollectionInventory tabs={tabs} />;
}

function CollectionInventory({ tabs }: { tabs: ReactNode }) {
  const shortScreen = useIsShortScreen();
  const isTouch = useIsTouch();
  const shortTouch = shortScreen && isTouch;
  const accountId = useAuthStore((state) => state.account?.id);
  const quantities = useCollectionStore((state) => state.quantities);
  const setQuantity = useCollectionStore((state) => state.setQuantity);
  const mergeQuantities = useCollectionStore((state) => state.mergeQuantities);
  const replaceQuantities = useCollectionStore((state) => state.replaceQuantities);
  const loading = useCollectionStore((state) => state.loading);
  const syncError = useCollectionStore((state) => state.error);
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get("q") ?? "");
  const [importOpen, setImportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [view, setView] = useState<"text" | "grid">("grid");
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const [visibleRowCount, setVisibleRowCount] = useState(100);
  const preview = useCardPreview();
  const collectionRows = useMemo(
    () =>
      Object.entries(quantities)
        .map(([cardKey, quantity]) => ({ cardKey, quantity, ...parseCollectionCardKey(cardKey) }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.cardKey.localeCompare(b.cardKey)),
    [quantities],
  );
  const rows = useMemo(
    () =>
      collectionRows.filter(({ name, setCode }) =>
        `${name} ${setCode ?? ""}`.includes(query.trim().toLowerCase()),
      ),
    [collectionRows, query],
  );
  const visibleRows = rows.slice(0, visibleRowCount);
  function exportCollection() {
    const csv = [
      "Quantity,Card Name,Set Code,Collector Number,Foil",
      ...collectionRows.map(
        ({ name, setCode, collectorNumber, foil, quantity }) =>
          `${quantity},"${name.replaceAll('"', '""')}",${setCode ?? ""},${collectorNumber ?? ""},${foil === undefined ? "" : foil}`,
      ),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "manabrew-collection.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  }
  function updateQuantity(cardKey: string, quantity: number) {
    void setQuantity(cardKey, quantity).catch(() => {
      toast.error(`Account sync failed. This change is preserved locally.`);
    });
  }
  async function deleteCollection() {
    try {
      await replaceQuantities({});
      setQuery("");
      toast.success(`Collection deleted`);
    } catch (error) {
      toast.error(`Account sync failed. The deletion is preserved locally and will retry.`);
      throw error;
    }
  }
  return (
    <div className="flex h-full min-h-0 min-w-0 w-full overflow-hidden">
      <div
        className={cn(
          "@container min-w-0 flex-1 overflow-y-auto px-4 py-8 sm:px-6 lg:px-8",
          shortTouch && "py-4 sm:py-4",
        )}
      >
        {tabs}
        <div className="w-full">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <LibraryBig className="h-5 w-5 text-primary" />
                <h1 className="text-2xl font-semibold">My Collection</h1>
              </div>
              <p className="mt-1 text-ui-meta text-muted-foreground">
                {loading
                  ? `Syncing with your account\u2026`
                  : `${Object.keys(quantities).length} collection entries`}
              </p>
              {syncError && (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <p role="status" className="text-ui-body text-destructive">
                    Account sync failed.
                  </p>
                  {accountId && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={loading}
                      onClick={() => void useCollectionStore.getState().initialize(accountId)}
                    >
                      Retry sync
                    </Button>
                  )}
                </div>
              )}
            </div>
            {isTouch ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" disabled={loading} onClick={() => setImportOpen(true)}>
                  <Upload className="h-4 w-4" /> Import
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline">
                      <MoreHorizontal className="h-4 w-4" /> Actions
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      disabled={collectionRows.length === 0}
                      onSelect={exportCollection}
                    >
                      <Download className="h-4 w-4" /> Export CSV
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={loading || collectionRows.length === 0}
                      onSelect={() => setDeleteOpen(true)}
                      className="text-destructive focus:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" /> Delete collection
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={loading} onClick={() => setImportOpen(true)}>
                  <Upload className="mr-1.5 h-4 w-4" /> Import
                </Button>
                <Button
                  variant="outline"
                  disabled={Object.keys(quantities).length === 0}
                  onClick={exportCollection}
                >
                  <Download className="mr-1.5 h-4 w-4" /> Export CSV
                </Button>
                <Button
                  variant="destructive-quiet"
                  disabled={loading || collectionRows.length === 0}
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" /> Delete collection
                </Button>
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <div
              className={cn(
                "relative min-w-0 basis-56 max-w-md flex-1",
                isTouch && "basis-full max-w-none",
              )}
            >
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                value={query}
                placeholder={`Search your collection`}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setVisibleRowCount(100);
                }}
              />
            </div>
            <CollectionQuickAdd
              disabled={loading}
              getCount={(name) => collectionQuantityForName(quantities, name)}
              onAdd={(name, quantity, setCode, collectorNumber, foil) => {
                const cardKey = collectionCardKey(name, setCode, collectorNumber, foil);
                updateQuantity(cardKey, (quantities[cardKey] ?? 0) + quantity);
              }}
              onHover={(card, event) => {
                if (!chooseImageUrisForCard(card, { frontOnly: true })) {
                  preview.handleMouseLeave();
                  return;
                }
                preview.handleMouseEnter(deckCardToPreviewDto(scryfallToDeckCard(card)), event, {
                  placement: "pinned",
                });
              }}
              onLeave={preview.handleMouseLeave}
            />
            <div className="flex shrink-0 overflow-hidden rounded-md border">
              <button
                type="button"
                title={`Grid view`}
                aria-label={`Grid view`}
                aria-pressed={view === "grid"}
                onClick={() => {
                  setView("grid");
                  setVisibleRowCount(100);
                }}
                className={cn(
                  "flex h-9 w-9 items-center justify-center p-0 transition-colors touch:min-h-11 touch:min-w-11",
                  view === "grid"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                title={`Text view`}
                aria-label={`Text view`}
                aria-pressed={view === "text"}
                onClick={() => {
                  setView("text");
                  setVisibleRowCount(100);
                }}
                className={cn(
                  "flex h-9 w-9 items-center justify-center border-l p-0 transition-colors touch:min-h-11 touch:min-w-11",
                  view === "text"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            className={cn(
              "mt-4",
              view === "text"
                ? "overflow-hidden rounded-xl border"
                : "grid grid-cols-2 gap-x-4 gap-y-6 @min-[36rem]:grid-cols-3 @min-[56rem]:grid-cols-4",
            )}
          >
            {visibleRows.map(({ cardKey, name, setCode, collectorNumber, foil, quantity }) => (
              <CollectionCard
                key={cardKey}
                name={name}
                setCode={setCode}
                collectorNumber={collectorNumber}
                foil={foil}
                quantity={quantity}
                view={view}
                onQuantityChange={(nextQuantity) => updateQuantity(cardKey, nextQuantity)}
                onHover={(card, event) =>
                  preview.handleMouseEnter(deckCardToPreviewDto(card), event, {
                    placement: "pinned",
                  })
                }
                onLeave={preview.handleMouseLeave}
              />
            ))}
            {!loading && rows.length === 0 && (
              <div
                className={cn(
                  "px-4 py-16 text-center text-ui-body text-muted-foreground",
                  view === "grid" && "col-span-full rounded-xl border",
                )}
              >
                {query
                  ? `No cards match your search.`
                  : `Import a CSV or text list to start your collection.`}
              </div>
            )}
          </div>
          {visibleRows.length < rows.length && (
            <div className="mt-6 flex justify-center">
              <Button variant="outline" onClick={() => setVisibleRowCount((count) => count + 100)}>
                Show 100 more · {rows.length - visibleRows.length} remaining
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="hidden lg:contents">
        <CardPreviewRail
          preview={preview}
          collapsed={previewCollapsed}
          onCollapsedChange={setPreviewCollapsed}
          renderDetails={(card) => <CardPreviewDetails card={card} />}
        />
      </div>
      <CollectionImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImport={(imported, mode) =>
          mode === "merge" ? mergeQuantities(imported) : replaceQuantities(imported)
        }
      />
      <CollectionDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        entryCount={collectionRows.length}
        onDelete={deleteCollection}
      />
    </div>
  );
}
