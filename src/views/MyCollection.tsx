import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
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
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CollectionCard } from "@/components/collection/CollectionCard";
import { CollectionDeleteDialog } from "@/components/collection/CollectionDeleteDialog";
import { CollectionEditDialog } from "@/components/collection/CollectionEditDialog";
import { CollectionQuickAdd } from "@/components/collection/CollectionQuickAdd";
import { CollectionSyncNotice } from "@/components/collection/CollectionSyncNotice";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { HoverCardPreview } from "@/components/game/HoverCardPreview";
import { isFeatureEnabled } from "@/featureFlags";
import { useCardCollection } from "@/hooks/useCardCollection";
import { useCardPreview } from "@/hooks/useCardPreview";
import { useIsShortScreen, useIsTouch } from "@/hooks/useBreakpoints";
import { ROUTES } from "@/lib/constants";
import {
  COLLECTION_CONDITIONS,
  collectionCardKey,
  collectionQuantityForName,
  moveCollectionCopies,
  parseCollectionCardKey,
} from "@/lib/collection";
import { cn } from "@/lib/utils";
import { deckCardToPreviewDto, scryfallToDeckCard } from "@/lib/scryfall.utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { PendingCollectionSyncError, useCollectionStore } from "@/stores/useCollectionStore";
import { useSignInDialog } from "@/stores/useSignInDialogStore";
import { chooseImageUrisForCard } from "@/stores/useScryfallStore";

const CollectionScanner = lazy(() => import("@/components/collection/CollectionScanner"));

export default function MyCollection() {
  useCardCollection();
  const authStatus = useAuthStore((state) => state.status);
  const signedInAccountId = useAuthStore((state) => state.account?.id);
  const expiredAccountId = useAuthStore((state) => state.expiredAccountId);
  const accountId = signedInAccountId ?? expiredAccountId;
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const scannerEnabled = !!accountId && isFeatureEnabled("collectionScanner");
  useEffect(() => {
    if (!scannerEnabled || authStatus !== "signedIn") return;
    const controller = new AbortController();
    void import("@/components/collection/collectionScannerClient")
      .then(({ CollectionScannerClient }) => CollectionScannerClient.prefetch(controller.signal))
      .catch(() => undefined);
    return () => controller.abort();
  }, [scannerEnabled, authStatus]);
  if (authStatus === "unknown") return null;
  if (authStatus !== "signedIn" && !expiredAccountId) {
    return <Navigate to={ROUTES.SETTINGS} replace />;
  }
  if (!accountId) return null;

  const showScanner = scannerEnabled && searchParams.get("tab") === "scan";
  function closeScanner() {
    if (location.state?.collectionScanner) {
      void navigate(-1);
    } else {
      setSearchParams(
        (params) => {
          const next = new URLSearchParams(params);
          next.delete("tab");
          return next;
        },
        { replace: true, preventScrollReset: true },
      );
    }
  }

  return (
    <Dialog
      open={showScanner}
      onOpenChange={(open) => {
        if (open) {
          const next = new URLSearchParams(searchParams);
          next.set("tab", "scan");
          setSearchParams(next, { state: { collectionScanner: true }, preventScrollReset: true });
        } else {
          closeScanner();
        }
      }}
    >
      <CollectionInventory
        key={accountId}
        accountId={accountId}
        sessionExpired={!signedInAccountId}
        scannerEnabled={scannerEnabled}
      />
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-modal-panel=""
          className="fixed inset-x-0 top-0 z-50 isolate flex h-[100dvh] flex-col overflow-hidden bg-background p-3 pt-[calc(var(--safe-area-inset-top)+0.75rem)] pr-[calc(var(--safe-area-inset-right)+0.75rem)] pb-[calc(var(--safe-area-inset-bottom)+0.75rem)] pl-[calc(var(--safe-area-inset-left)+0.75rem)]"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <DialogTitle className="sr-only">Scan cards</DialogTitle>
          <Suspense
            fallback={
              <div className="flex flex-wrap items-center gap-3">
                <DialogClose asChild>
                  <Button variant="outline">Back to My Collection</Button>
                </DialogClose>
                <p role="status" className="text-ui-body">
                  Opening scanner…
                </p>
              </div>
            }
          >
            {showScanner && (
              <CollectionScanner key={accountId} accountId={accountId} onClose={closeScanner} />
            )}
          </Suspense>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

const EMPTY_COLLECTION: Record<string, number> = {};

function CollectionInventory({
  accountId,
  sessionExpired,
  scannerEnabled,
}: {
  accountId: string;
  sessionExpired: boolean;
  scannerEnabled: boolean;
}) {
  const shortScreen = useIsShortScreen();
  const isTouch = useIsTouch();
  const shortTouch = shortScreen && isTouch;
  const quantities = useCollectionStore((state) =>
    !sessionExpired && state.accountId === accountId ? state.quantities : EMPTY_COLLECTION,
  );
  const setQuantity = useCollectionStore((state) => state.setQuantity);
  const mergeQuantities = useCollectionStore((state) => state.mergeQuantities);
  const replaceQuantities = useCollectionStore((state) => state.replaceQuantities);
  const version = useCollectionStore((state) => state.version);
  const accountLoaded = useCollectionStore(
    (state) => state.accountId === accountId && state.accountLoaded,
  );
  const loading = useCollectionStore((state) => state.loading || state.accountId !== accountId);
  const loadError = useCollectionStore((state) =>
    state.accountId === accountId ? state.loadError : null,
  );
  const syncError = useCollectionStore((state) =>
    state.accountId === accountId ? state.syncError : null,
  );
  const pending = useCollectionStore((state) => state.accountId === accountId && state.pendingSync);
  const replacing = useCollectionStore((state) => state.replacing);
  const showSignIn = useSignInDialog((state) => state.show);
  const [writeFailed, setWriteFailed] = useState(false);
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get("q") ?? "");
  const queryInputRef = useRef<HTMLInputElement>(null);
  const quickAddId = useId();
  const [importOpen, setImportOpen] = useState(false);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<{ cardKey: string; quantity: number; version: number }>();
  const [deleteVersion, setDeleteVersion] = useState<number | null>(null);
  const [reviewSyncOpen, setReviewSyncOpen] = useState(false);
  const [discardFailed, setDiscardFailed] = useState(false);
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
  const canBrowse = !sessionExpired && accountLoaded;
  const canEdit =
    canBrowse &&
    !loading &&
    !loadError &&
    !replacing &&
    syncError !== "unconfirmed" &&
    (syncError !== "storage" || pending);
  const canReplace = canEdit && !pending && !syncError;
  const firstUse = canReplace && collectionRows.length === 0 && !writeFailed;
  const scanAction = scannerEnabled && (
    <DialogTrigger asChild>
      <Button variant="primary" size={firstUse ? "lg" : "default"}>
        <ScanLine aria-hidden="true" /> Scan cards
      </Button>
    </DialogTrigger>
  );
  const visibleRows = rows.slice(0, visibleRowCount);
  function exportCollection() {
    const csv = [
      "Quantity,Card Name,Set Code,Collector Number,Foil,Condition",
      ...collectionRows.map(
        ({ name, setCode, collectorNumber, foil, condition, quantity }) =>
          `${quantity},"${name.replaceAll('"', '""')}",${setCode ?? ""},${collectorNumber ?? ""},${foil === undefined ? "" : foil},${condition ? COLLECTION_CONDITIONS[condition] : ""}`,
      ),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "manabrew-collection.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  }
  const signIn = { label: "Sign in again", run: () => showSignIn() };
  const reload = {
    label: "Try again",
    run: () => void useCollectionStore.getState().initialize(accountId),
  };
  const syncNow = { ...reload, label: "Sync now" };
  const recovery = sessionExpired
    ? signIn
    : loadError
      ? reload
      : syncError === "storage" && !pending
        ? syncNow
        : undefined;
  let notice:
    | {
        title: string;
        description?: string;
        action?: { label: string; run: () => void };
      }
    | undefined;
  if (sessionExpired) {
    notice = {
      title: "Sign in to load your collection",
      description: "Your session ended. Sign in to the same account to continue.",
      action: signIn,
    };
  } else if (loadError) {
    notice = {
      title: "Couldn’t load your collection",
      description: canBrowse
        ? "You can browse the last loaded copy. Editing is paused until it refreshes."
        : "You’re still signed in. Try loading your cards again.",
      action: reload,
    };
  } else if (writeFailed) {
    notice = {
      title: "Couldn’t save that change",
      description: pending
        ? "This edit wasn’t saved. Your earlier changes are still waiting to sync."
        : "Your collection wasn’t updated. Try the edit again.",
      action:
        pending && syncError !== "rejected" && syncError !== "unconfirmed" ? syncNow : undefined,
    };
  } else if (syncError === "rejected" || syncError === "unconfirmed") {
    notice = {
      title: "Changes need attention",
      description:
        syncError === "unconfirmed"
          ? "Sync couldn’t confirm your last save. Review the changes before editing again."
          : "Your changes are on this device. The server rejected them. Review your entries or export a copy.",
      action:
        syncError === "unconfirmed"
          ? {
              label: "Review sync",
              run: () => {
                setDiscardFailed(false);
                setReviewSyncOpen(true);
              },
            }
          : { label: "Export CSV", run: exportCollection },
    };
  } else if (syncError) {
    notice = {
      title: pending ? "Changes waiting to sync" : "Couldn’t prepare your device collection",
      description: !pending
        ? "Your device collection is still here. Try syncing it again."
        : syncError === "rate-limit"
          ? "Your changes are on this device. Wait a moment before trying to sync again."
          : "Saved on this device. Not yet saved to your account.",
      action: syncNow,
    };
  } else if (!canBrowse || (loading && pending)) {
    notice = { title: canBrowse ? "Syncing your changes…" : "Loading your collection…" };
  }
  function applyEdit(edit: () => Promise<void>) {
    setWriteFailed(false);
    return edit().then(
      () => true,
      (error: unknown) => {
        if (error instanceof PendingCollectionSyncError) return true;
        setWriteFailed(true);
        return false;
      },
    );
  }
  async function deleteCollection() {
    if (deleteVersion === null) return;
    await replaceQuantities({}, accountId, deleteVersion);
    setQuery("");
    toast.success("Collection deleted");
  }
  return (
    <div className="flex h-full min-h-0 min-w-0 w-full overflow-hidden">
      <div
        className={cn(
          "@container min-w-0 flex-1 overflow-y-auto px-4 py-8 sm:px-6 lg:px-8",
          shortTouch && "py-4 sm:py-4",
        )}
      >
        <div className="w-full">
          {firstUse ? (
            <section className="flex flex-col items-center gap-4 pt-5 text-center">
              <svg
                aria-hidden="true"
                viewBox="0 0 60 56"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                className="size-14 text-muted-foreground"
              >
                <rect x="19" y="9" width="30" height="41" rx="5" transform="rotate(14 34 29)" />
                <g transform="rotate(-11 22 27)">
                  <rect x="7" y="7" width="30" height="41" rx="5" className="fill-background" />
                  <path d="M14 22h12m-11 6h9" />
                </g>
                <path d="M53 2v12m-6-6h12" />
              </svg>
              <div className="space-y-1">
                <h1 className="text-2xl font-semibold">Start your collection</h1>
                <p className="text-ui-body text-muted-foreground">
                  Keep track of the cards and printings you own.
                </p>
              </div>
              {scannerEnabled && (
                <div className="flex w-full max-w-xs flex-col justify-center gap-2 sm:w-auto sm:flex-row">
                  {scanAction}
                  <Button variant="outline" size="lg" onClick={() => setImportOpen(true)}>
                    Import a list
                  </Button>
                </div>
              )}
            </section>
          ) : (
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <LibraryBig className="h-5 w-5 text-primary" />
                  <h1 className="text-2xl font-semibold">My Collection</h1>
                </div>
                {canBrowse && (
                  <p className="mt-1 text-ui-meta text-muted-foreground">
                    {collectionRows.length} collection entries
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {scanAction}
                {canBrowse && (
                  <>
                    <Button
                      variant={isTouch && !scannerEnabled ? "primary" : "outline"}
                      disabled={!canEdit}
                      onClick={() => setImportOpen(true)}
                    >
                      <Upload aria-hidden="true" /> Import
                    </Button>
                    {isTouch ? (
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
                            disabled={!canReplace || collectionRows.length === 0}
                            onSelect={() => setDeleteVersion(version)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" /> Delete collection
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <>
                        <Button
                          variant="outline"
                          disabled={Object.keys(quantities).length === 0}
                          onClick={exportCollection}
                        >
                          <Download className="mr-1.5 h-4 w-4" /> Export CSV
                        </Button>
                        <Button
                          variant="destructive-quiet"
                          disabled={!canReplace || collectionRows.length === 0}
                          onClick={() => setDeleteVersion(version)}
                        >
                          <Trash2 className="mr-1.5 h-4 w-4" /> Delete collection
                        </Button>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
          <CollectionSyncNotice {...notice} busy={!sessionExpired && loading} className="mt-4" />

          {canBrowse && (
            <>
              <div
                className={cn(
                  "mt-6 flex gap-2",
                  firstUse
                    ? "mx-auto w-full max-w-xs flex-col border-t pt-4"
                    : "flex-wrap items-center",
                )}
              >
                {firstUse ? (
                  <label htmlFor={quickAddId} className="text-ui-label font-semibold">
                    Add a card by name
                  </label>
                ) : (
                  <div
                    className={cn(
                      "relative min-w-0 basis-56 max-w-md flex-1",
                      isTouch && "basis-full max-w-none",
                    )}
                  >
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      ref={queryInputRef}
                      className="pl-9"
                      aria-label="Search your collection"
                      value={query}
                      placeholder={`Search your collection`}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setVisibleRowCount(100);
                      }}
                    />
                  </div>
                )}
                <CollectionQuickAdd
                  id={quickAddId}
                  placeholder={firstUse ? "Type a card name…" : undefined}
                  className={firstUse ? "w-full" : "basis-56 flex-1 sm:max-w-xs"}
                  disabled={!canEdit}
                  getCount={(name) => collectionQuantityForName(quantities, name)}
                  onAdd={(name, quantity, setCode, collectorNumber, foil) => {
                    const cardKey = collectionCardKey(name, setCode, collectorNumber, foil);
                    return applyEdit(() => mergeQuantities({ [cardKey]: quantity }, accountId));
                  }}
                  onHover={(card, event) => {
                    if (!chooseImageUrisForCard(card, { frontOnly: true })) {
                      preview.handleMouseLeave();
                      return;
                    }
                    preview.handleMouseEnter(
                      deckCardToPreviewDto(scryfallToDeckCard(card)),
                      event,
                      {
                        placement: firstUse ? "auto" : "pinned",
                      },
                    );
                  }}
                  onLeave={preview.handleMouseLeave}
                />
                {firstUse ? (
                  !scannerEnabled && (
                    <Button
                      variant="outline"
                      onClick={() => setImportOpen(true)}
                      className="mt-2 self-center"
                    >
                      Import a list
                    </Button>
                  )
                ) : (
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
                )}
              </div>

              {!loading && collectionRows.length > 0 && rows.length === 0 && (
                <div className="space-y-2 py-8 text-center">
                  <p role="status" className="text-ui-body text-muted-foreground">
                    No cards match your search.
                  </p>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setQuery("");
                      setVisibleRowCount(100);
                      queryInputRef.current?.focus();
                    }}
                  >
                    Clear search
                  </Button>
                </div>
              )}
              {visibleRows.length > 0 && (
                <div
                  className={cn(
                    "mt-4",
                    view === "text"
                      ? "overflow-hidden rounded-xl border"
                      : "grid grid-cols-2 gap-x-4 gap-y-6 @min-[36rem]:grid-cols-3 @min-[56rem]:grid-cols-4",
                  )}
                >
                  {visibleRows.map(
                    ({ cardKey, name, setCode, collectorNumber, foil, condition, quantity }) => (
                      <CollectionCard
                        key={cardKey}
                        name={name}
                        setCode={setCode}
                        collectorNumber={collectorNumber}
                        foil={foil}
                        condition={condition}
                        quantity={quantity}
                        view={view}
                        readOnly={!canEdit}
                        canEditDetails={canReplace}
                        onEdit={(trigger) => {
                          editTrigger.current = trigger;
                          preview.handleMouseLeave();
                          setEditing({ cardKey, quantity, version });
                        }}
                        onQuantityChange={(nextQuantity) =>
                          void applyEdit(() => setQuantity(cardKey, nextQuantity, accountId))
                        }
                        onHover={(card, event) =>
                          preview.handleMouseEnter(deckCardToPreviewDto(card), event, {
                            placement: "pinned",
                          })
                        }
                        onLeave={preview.handleMouseLeave}
                      />
                    ),
                  )}
                </div>
              )}
              {visibleRows.length < rows.length && (
                <div className="mt-6 flex justify-center">
                  <Button
                    variant="outline"
                    onClick={() => setVisibleRowCount((count) => count + 100)}
                  >
                    Show 100 more · {rows.length - visibleRows.length} remaining
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {firstUse ? (
        <HoverCardPreview preview={preview} imageSize="normal" />
      ) : (
        canBrowse && (
          <div className="hidden lg:contents">
            <CardPreviewRail
              preview={preview}
              collapsed={previewCollapsed}
              onCollapsedChange={setPreviewCollapsed}
              renderDetails={(card) => <CardPreviewDetails card={card} />}
            />
          </div>
        )
      )}
      {editing && (
        <CollectionEditDialog
          cardKey={editing.cardKey}
          quantity={editing.quantity}
          blockedReason={
            version !== editing.version
              ? "Your collection changed. Close this editor and reopen the card."
              : !canReplace
                ? "Reload or sync your collection before saving this edit."
                : undefined
          }
          onClose={() => setEditing(undefined)}
          onRestoreFocus={() => {
            const trigger = editTrigger.current;
            if (trigger?.isConnected && !trigger.disabled) trigger.focus();
            else queryInputRef.current?.focus();
          }}
          onSave={(nextCardKey, copies) =>
            replaceQuantities(
              moveCollectionCopies(quantities, editing.cardKey, nextCardKey, copies),
              accountId,
              editing.version,
            )
          }
        />
      )}
      <CollectionImportDialog
        accountId={accountId}
        sessionExpired={sessionExpired}
        canImport={canEdit}
        canReplace={canReplace}
        collectionVersion={version}
        recovery={recovery}
        recoveryBusy={!sessionExpired && loading}
        open={importOpen}
        onOpenChange={setImportOpen}
        onImport={(imported, replaceVersion) =>
          replaceVersion === null
            ? mergeQuantities(imported, accountId)
            : replaceQuantities(imported, accountId, replaceVersion)
        }
      />
      <CollectionDeleteDialog
        open={deleteVersion !== null}
        onOpenChange={(open) => setDeleteVersion(open ? version : null)}
        entryCount={collectionRows.length}
        canDelete={canReplace && collectionRows.length > 0 && version === deleteVersion}
        stale={deleteVersion !== null && version !== deleteVersion}
        recovery={recovery}
        recoveryBusy={!sessionExpired && loading}
        onDelete={deleteCollection}
      />
      <Dialog
        open={reviewSyncOpen && !sessionExpired && syncError === "unconfirmed"}
        onOpenChange={setReviewSyncOpen}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Keep the account copy?</DialogTitle>
            <DialogDescription>
              Your account collection won’t change. This removes the unconfirmed changes from this
              device. Export a copy first if you want to review them later.
            </DialogDescription>
          </DialogHeader>
          {discardFailed && (
            <p role="status" className="text-ui-body">
              Couldn’t remove the device changes. They’re still here.
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReviewSyncOpen(false)}>
              Cancel
            </Button>
            <Button variant="outline" onClick={exportCollection}>
              Export CSV
            </Button>
            <Button
              variant="destructive"
              disabled={loading || !!loadError}
              onClick={() => {
                void useCollectionStore
                  .getState()
                  .discardUnconfirmedChanges(accountId)
                  .then(
                    () => setReviewSyncOpen(false),
                    () => setDiscardFailed(true),
                  );
              }}
            >
              Use account copy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
