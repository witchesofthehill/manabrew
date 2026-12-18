import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Download,
  EllipsisVertical,
  LayoutGrid,
  List,
  Plus,
  ScanLine,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CollectionCard } from "@/components/collection/CollectionCard";
import { CollectionDeleteDialog } from "@/components/collection/CollectionDeleteDialog";
import { CollectionEntryEditor } from "@/components/collection/CollectionEntryEditor";
import { CollectionSummary } from "@/components/collection/CollectionSummary";
import { CollectionSyncNotice } from "@/components/collection/CollectionSyncNotice";
import { CardBrowseDock } from "@/components/deck/CardBrowseDock";
import { CardBrowsePanel } from "@/components/deck/CardBrowsePanel";
import { CardSizeSlider } from "@/components/editor/CardSizeSlider";
import { CardDetailModal } from "@/components/editor/CardDetailModal";
import { CardSearch } from "@/components/editor/CardSearch";
import { CARD_WIDTH_MAP, DEFAULT_CARD_SIZE } from "@/components/editor/deckBuilder.utils";
import {
  ScryfallQueryEditor,
  type ScryfallQueryEditorHandle,
} from "@/components/editor/ScryfallQueryEditor";
import { useDeckEditorPane } from "@/components/editor/useDeckEditorPane";
import { Button } from "@/components/ui/button";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import type { PaperAssignment } from "@/api/hubTypes";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CollectionImportDialog } from "@/components/collection/CollectionImportDialog";
import { CardPreviewDetails } from "@/components/game/CardPreviewDetails";
import { CardPreviewRail } from "@/components/game/CardPreviewRail";
import { HoverCardPreview } from "@/components/game/HoverCardPreview";
import { isCollectionRecognitionAvailable } from "@/featureFlags";
import { useCardCollection } from "@/hooks/useCardCollection";
import { useCardPreview } from "@/hooks/useCardPreview";
import { useIsDesktop, useIsShortTouchScreen, useIsTouch } from "@/hooks/useBreakpoints";
import { useKeybindings } from "@/hooks/useKeybindings";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { ROUTES } from "@/lib/constants";
import {
  COLLECTION_CONDITIONS,
  collectionCardKey,
  collectionQuantityForName,
  parseCollectionCardKey,
  paperPrinting,
  type CollectionCondition,
} from "@/lib/collection";
import { registerEscapeHandler } from "@/lib/escapeKey";
import { indexAssignments, paperReviewKeys } from "@/lib/paperDecks";
import { DECK_EDITOR_PREVIEW_QUERY, REDUCED_MOTION_QUERY } from "@/lib/responsive";
import { cn } from "@/lib/utils";
import { deckCardToPreviewDto, scryfallDisplayName } from "@/lib/scryfall.utils";
import { useAuthStore } from "@/stores/useAuthStore";
import {
  CollectionReplacementError,
  paperReady,
  PendingCollectionSyncError,
  useCollectionStore,
} from "@/stores/useCollectionStore";
import { useAccountDecksStore } from "@/stores/useAccountDecksStore";
import { useSignInDialog } from "@/stores/useSignInDialogStore";
import type { DeckCard } from "@/protocol/deck";
import type { ScryfallCard } from "@/types/scryfall";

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
  const [reviewSyncAccountId, setReviewSyncAccountId] = useState<string | null>(null);
  if (authStatus === "unknown") return null;
  if (authStatus !== "signedIn" && !expiredAccountId) {
    return <Navigate to={ROUTES.SETTINGS} replace />;
  }
  if (!accountId) return null;

  const recognitionAvailable = isCollectionRecognitionAvailable();
  const showScanner = recognitionAvailable && searchParams.get("tab") === "scan";
  function setReviewSyncOpen(open: boolean) {
    setReviewSyncAccountId(open ? accountId : null);
  }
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
        recognitionAvailable={recognitionAvailable}
        reviewSyncOpen={reviewSyncAccountId === accountId}
        setReviewSyncOpen={setReviewSyncOpen}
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
              <CollectionScanner
                key={accountId}
                accountId={accountId}
                onClose={closeScanner}
                onReviewSync={() => setReviewSyncOpen(true)}
              />
            )}
          </Suspense>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

const EMPTY_COLLECTION: Record<string, number> = {};
const EMPTY_ASSIGNMENTS: PaperAssignment[] = [];
const EMPTY_PAPER_DECK_IDS: string[] = [];
const COMPACT_COLLECTION_CARD_SIZE = 3;

function CollectionInventory({
  accountId,
  sessionExpired,
  recognitionAvailable,
  reviewSyncOpen,
  setReviewSyncOpen,
}: {
  accountId: string;
  sessionExpired: boolean;
  recognitionAvailable: boolean;
  reviewSyncOpen: boolean;
  setReviewSyncOpen: (open: boolean) => void;
}) {
  const shortTouch = useIsShortTouchScreen();
  const isTouch = useIsTouch();
  const desktop = useIsDesktop();
  const quantities = useCollectionStore((state) =>
    !sessionExpired && state.accountId === accountId ? state.quantities : EMPTY_COLLECTION,
  );
  const setQuantity = useCollectionStore((state) => state.setQuantity);
  const changePrinting = useCollectionStore((state) => state.changePrinting);
  const ready = useCollectionStore(paperReady) && !sessionExpired;
  const assignments = useCollectionStore((state) =>
    !sessionExpired && state.accountId === accountId ? state.assignments : EMPTY_ASSIGNMENTS,
  );
  const paperDeckIds = useCollectionStore((state) =>
    !sessionExpired && state.accountId === accountId ? state.paperDeckIds : EMPTY_PAPER_DECK_IDS,
  );
  const details = useAccountDecksStore((state) =>
    state.accountId === accountId ? state.details : undefined,
  );
  const refreshingDecks = useAccountDecksStore((state) => state.loading);
  const loadDeck = useAccountDecksStore((state) => state.load);
  const [paperDeckLoad, setPaperDeckLoad] = useState({ loading: false, error: false, attempt: 0 });
  useEffect(() => {
    if (!ready || refreshingDecks || paperDeckIds.length === 0) return;
    let active = true;
    setPaperDeckLoad((current) => ({ ...current, loading: true, error: false }));
    void Promise.all(paperDeckIds.map((id) => loadDeck(id))).then(
      () => {
        if (active) setPaperDeckLoad((current) => ({ ...current, loading: false }));
      },
      () => {
        if (active) setPaperDeckLoad((current) => ({ ...current, loading: false, error: true }));
      },
    );
    return () => {
      active = false;
    };
  }, [ready, refreshingDecks, paperDeckIds, loadDeck, paperDeckLoad.attempt]);
  const deckNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const id of paperDeckIds) {
      const detail = details?.[id];
      if (detail) names.set(id, detail.deck.name);
    }
    return names;
  }, [details, paperDeckIds]);
  const assignmentIndex = useMemo(() => indexAssignments(assignments), [assignments]);
  const reviewReady = ready && deckNames.size === paperDeckIds.length;
  const reviewKeys = useMemo(() => {
    const all = new Set<string>();
    const perDeck = new Map<string, Set<string>>();
    const byDeck = new Map<string, PaperAssignment[]>();
    for (const row of assignments) {
      const rows = byDeck.get(row.deckId);
      if (rows) rows.push(row);
      else byDeck.set(row.deckId, [row]);
    }
    for (const [id, rows] of byDeck) {
      const deck = details?.[id]?.deck;
      if (!deck) continue;
      const keys = paperReviewKeys(deck, rows);
      perDeck.set(id, keys);
      for (const key of keys) all.add(key);
    }
    return { all, perDeck };
  }, [assignments, details]);
  const assignedCopies = useMemo(
    () => assignments.reduce((sum, row) => sum + row.quantity, 0),
    [assignments],
  );
  const affectedDecks = useMemo(
    () =>
      [...new Set(assignments.map((row) => row.deckId))]
        .map((id) => deckNames.get(id) ?? `Paper deck ${id.slice(0, 8)}`)
        .join(", "),
    [assignments, deckNames],
  );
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
  const [query, setQuery] = useState(() => (searchParams.get("q") ?? "").replace(/\r\n?|\n/g, " "));
  const queryInputRef = useRef<ScryfallQueryEditorHandle>(null);
  const browseId = useId();
  const [browser, setBrowser] = useState({
    open: false,
    focusSignal: 0,
    focusSearch: false,
    fromLanding: false,
  });
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const browseTrigger = useRef<HTMLButtonElement>(null);
  const restoreBrowseFocus = useRef(false);
  const collectionPane = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const toolbarLayout = useRef({ width: 0, animation: null as Animation | null });
  const [importOpen, setImportOpen] = useState(false);
  const editId = useId();
  const inventoryRef = useRef<HTMLDivElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const restoreEntryFocus = useRef(false);
  const [editing, setEditing] = useState<{
    cardKey: string;
    quantity: number;
    version: number;
    mode?: "paper";
  }>();
  const [detailCard, setDetailCard] = useState<ScryfallCard | null>(null);
  const [savingEntry, setSavingEntry] = useState(false);
  const [deleteVersion, setDeleteVersion] = useState<number | null>(null);
  const syncReviewReturnFocus = useRef<{ trigger: HTMLElement; dialog: HTMLElement | null }>(null);
  const [discardFailed, setDiscardFailed] = useState(false);
  const [view, setView] = useState<"list" | "grid">("grid");
  const [paperFilter, setPaperFilter] = useState("all");
  const [selectedDeck, setPaperDeckFilter] = useState("all");
  const paperDeckFilter = paperDeckIds.includes(selectedDeck) ? selectedDeck : "all";
  const filteredReview =
    paperDeckFilter === "all" ? reviewKeys.all : reviewKeys.perDeck.get(paperDeckFilter);
  const [preferredCardSize, setCardSize] = useState<number>();
  const cardSize =
    preferredCardSize ?? (desktop ? DEFAULT_CARD_SIZE : COMPACT_COLLECTION_CARD_SIZE);
  const cardWidth = CARD_WIDTH_MAP[cardSize];
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const [visibleRowCount, setVisibleRowCount] = useState(100);
  const widePreview = useMediaQuery(DECK_EDITOR_PREVIEW_QUERY) && !isTouch;
  const preview = useCardPreview([query, view, widePreview], { subscribe: !widePreview });
  const { dismiss, getSnapshot, handleMouseEnter, handleMouseLeave, showSticky } = preview;
  const showTouchPreview = isTouch
    ? (card: DeckCard, anchor: DOMRect) =>
        showSticky(deckCardToPreviewDto(card), undefined, undefined, anchor)
    : undefined;
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const collectionRows = useMemo(
    () =>
      Object.entries(quantities)
        .map(([cardKey, quantity]) => {
          const allocated = assignmentIndex.get(cardKey) ?? EMPTY_ASSIGNMENTS;
          const assigned = allocated.reduce((sum, row) => sum + row.quantity, 0);
          const locations = !allocated.length
            ? ""
            : [...new Set(allocated.map((row) => row.deckId))]
                .map((id) => deckNames.get(id) ?? `Paper deck ${id.slice(0, 8)}`)
                .join(", ");
          return {
            cardKey,
            quantity,
            assigned,
            locations,
            ...parseCollectionCardKey(cardKey),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name) || a.cardKey.localeCompare(b.cardKey)),
    [quantities, assignmentIndex, deckNames],
  );
  const rows = useMemo(
    () =>
      collectionRows.filter(
        ({ name, setCode, cardKey, quantity, assigned }) =>
          `${name} ${setCode ?? ""}`.includes(query.trim().toLowerCase()) &&
          (!ready ||
            paperFilter === "all" ||
            (paperFilter === "available" && quantity > assigned) ||
            (paperFilter === "in-decks" && assigned > 0) ||
            (paperFilter === "fully-assigned" && assigned >= quantity) ||
            (paperFilter === "review" && (!reviewReady || filteredReview?.has(cardKey)))) &&
          (!ready ||
            paperDeckFilter === "all" ||
            assignmentIndex.get(cardKey)?.some((row) => row.deckId === paperDeckFilter)),
      ),
    [
      collectionRows,
      query,
      ready,
      reviewReady,
      filteredReview,
      paperFilter,
      paperDeckFilter,
      assignmentIndex,
    ],
  );
  const hasFilters = !!query.trim() || paperFilter !== "all" || paperDeckFilter !== "all";
  const canBrowse = !sessionExpired && accountLoaded;
  const canEdit =
    canBrowse &&
    !loading &&
    !loadError &&
    !replacing &&
    syncError !== "unconfirmed" &&
    (syncError !== "storage" || pending);
  const canReplace = canEdit && !pending && !syncError;
  const firstUse =
    canReplace && collectionRows.length === 0 && paperDeckIds.length === 0 && !writeFailed;
  const showLanding = firstUse && !browser.open;
  const browseOpen = canBrowse && browser.open;
  const showPreviewRail = canBrowse && widePreview && !showLanding;
  const {
    ref: browseRef,
    dockRef,
    visible: browseVisible,
  } = useDeckEditorPane(
    browseOpen,
    reducedMotion || (browseOpen && browser.fromLanding),
    false, // Keep the collection width fixed while Browse slides.
  );
  const {
    ref: previewPaneRef,
    visible: previewVisible,
    closing: previewClosing,
  } = useDeckEditorPane(
    showPreviewRail && !previewCollapsed,
    reducedMotion || !showPreviewRail,
    false,
  );
  const toolbarPaneState = useRef({ browseOpen, previewCollapsed });
  useLayoutEffect(() => {
    const pane = collectionPane.current;
    const toolbar = toolbarRef.current;
    const layout = toolbarLayout.current;
    const previousPanes = toolbarPaneState.current;
    const panel =
      browseOpen !== previousPanes.browseOpen
        ? browseRef.current
        : previewCollapsed !== previousPanes.previewCollapsed
          ? previewPaneRef.current
          : null;
    previousPanes.browseOpen = browseOpen;
    previousPanes.previewCollapsed = previewCollapsed;
    const width = pane?.getBoundingClientRect().width ?? 0;
    if (!pane || !toolbar || !width || reducedMotion) {
      layout.animation?.cancel();
      layout.animation = null;
      layout.width = 0;
      return;
    }

    const source = panel?.getAnimations?.()[0];
    const timing = source?.effect?.getTiming();
    const previousWidth = layout.width;
    layout.width = width;
    if (source && timing && previousWidth) {
      const from =
        layout.animation?.playState === "running"
          ? toolbar.getBoundingClientRect().width
          : previousWidth;
      layout.animation?.cancel();
      layout.animation = null;
      if (Math.abs(width - from) >= 0.5) {
        // Resize only the toolbar. The inventory takes its final width once.
        const animation = toolbar.animate(
          [{ inlineSize: `${from}px` }, { inlineSize: `${width}px` }],
          { ...timing, fill: "backwards" },
        );
        layout.animation = animation;
        const syncStart = () => {
          if (layout.animation === animation && source.startTime !== null) {
            animation.startTime = source.startTime;
          }
        };
        if (source.startTime === null) {
          void source.ready.then(syncStart, () => animation.cancel());
        } else {
          syncStart();
        }
      }
    } else if (width !== previousWidth) {
      layout.animation?.cancel();
      layout.animation = null;
    }

    const observer = new ResizeObserver(() => {
      const width = pane.getBoundingClientRect().width;
      if (width === layout.width) return;
      layout.animation?.cancel();
      layout.animation = null;
      layout.width = width;
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [
    browseOpen,
    browseVisible,
    previewCollapsed,
    canBrowse,
    showLanding,
    reducedMotion,
    browseRef,
    previewPaneRef,
    showPreviewRail,
  ]);
  const openBrowse = useCallback(
    (focusSearch = true) => {
      if (!canEdit) return false;
      if (!browseOpen) dismiss();
      restoreBrowseFocus.current = false;
      setBrowser((current) => ({
        open: true,
        focusSignal: current.focusSignal + 1,
        focusSearch,
        fromLanding: showLanding,
      }));
    },
    [browseOpen, canEdit, dismiss, showLanding],
  );
  const closeBrowse = useCallback(() => {
    restoreBrowseFocus.current = true;
    setBrowser((current) => ({ ...current, open: false }));
    dismiss();
  }, [dismiss]);
  useLayoutEffect(() => {
    if (browseVisible || !restoreBrowseFocus.current) return;
    restoreBrowseFocus.current = false;
    const trigger = browseTrigger.current;
    (trigger && !trigger.disabled ? trigger : queryInputRef.current?.element)?.focus({
      preventScroll: true,
    });
  }, [browseVisible]);
  useEffect(() => {
    if (!browseOpen) return;
    return registerEscapeHandler({
      priority: "shortcut",
      scope: () => browseRef.current,
      handle: () => {
        closeBrowse();
        return true;
      },
    });
  }, [browseOpen, browseRef, closeBrowse]);
  const toggleBrowse = browseOpen ? closeBrowse : openBrowse;
  useKeybindings({
    "card-search-focus": openBrowse,
    "deck-editor-toggle-search": toggleBrowse,
    ...(showPreviewRail && {
      "deck-editor-toggle-preview": () => setPreviewCollapsed((collapsed) => !collapsed),
    }),
  });
  const addAction = (
    <Button
      ref={browseTrigger}
      variant={browseOpen ? "selected" : recognitionAvailable ? "outline" : "primary"}
      size={showLanding ? "lg" : "sm"}
      className={
        showLanding
          ? undefined
          : "min-h-9 shrink-0 @max-[36rem]/collection:w-11 @max-[36rem]/collection:px-0"
      }
      title={browseOpen ? "Close search" : "Add cards"}
      disabled={!canEdit && !browseOpen}
      aria-expanded={browseOpen}
      aria-controls={browser.focusSignal > 0 ? browseId : undefined}
      onClick={(event) => {
        if (browseOpen) closeBrowse();
        else openBrowse(!isTouch || event.detail === 0);
      }}
    >
      <Plus
        aria-hidden="true"
        className={cn("size-4 motion-safe:transition-transform", browseOpen && "rotate-45")}
      />
      <span className={showLanding ? undefined : "@max-[36rem]/collection:sr-only"}>
        {browseOpen ? "Close search" : "Add cards"}
      </span>
    </Button>
  );
  const scanAction = recognitionAvailable && (
    <DialogTrigger asChild>
      <Button
        variant="primary"
        size={showLanding ? "lg" : "sm"}
        className={
          showLanding
            ? undefined
            : "min-h-9 shrink-0 @max-[36rem]/collection:w-11 @max-[36rem]/collection:px-0"
        }
        title="Scan cards"
      >
        <ScanLine aria-hidden="true" />
        <span className={showLanding ? undefined : "@max-[36rem]/collection:sr-only"}>
          Scan cards
        </span>
      </Button>
    </DialogTrigger>
  );
  const visibleRows = rows.slice(0, visibleRowCount);
  const editedRow = editing && collectionRows.find((row) => row.cardKey === editing.cardKey);
  const editingOutsideFilter =
    !!editedRow && !rows.some((row) => row.cardKey === editedRow.cardKey);
  if (editedRow && !visibleRows.some((row) => row.cardKey === editedRow.cardKey))
    visibleRows.push(editedRow);
  const quantityBlocked =
    editing && (editedRow?.quantity !== editing.quantity || editing.version !== version)
      ? "Your collection or paper decks changed. Close this editor and reopen the card."
      : !canEdit
        ? "Reload or sync your collection before editing this entry."
        : undefined;
  const detailsBlocked =
    quantityBlocked ??
    (!canReplace || !ready
      ? "Sync your collection before changing finish or condition."
      : undefined);

  useLayoutEffect(() => {
    if (editing || savingEntry || !restoreEntryFocus.current) return;
    restoreEntryFocus.current = false;
    const trigger = editTrigger.current;
    editTrigger.current = null;
    const target = trigger?.isConnected
      ? trigger
      : (inventoryRef.current?.querySelector<HTMLButtonElement>("[data-collection-count]") ??
        queryInputRef.current?.element ??
        browseTrigger.current);
    target?.focus({ preventScroll: true });
  }, [editing, savingEntry]);

  function closeEntry() {
    restoreEntryFocus.current = true;
    setEditing(undefined);
  }

  useEffect(() => {
    if (editing && !editedRow && !savingEntry) {
      restoreEntryFocus.current = true;
      setEditing(undefined);
    }
  }, [editing, editedRow, savingEntry]);

  async function saveEntry(write: () => Promise<void>) {
    setSavingEntry(true);
    try {
      await write();
      closeEntry();
    } catch (error) {
      if (!(error instanceof PendingCollectionSyncError)) throw error;
      closeEntry();
    } finally {
      setSavingEntry(false);
    }
  }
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
  } else if (writeFailed && syncError !== "unconfirmed") {
    notice = {
      title: "Couldn’t save that change",
      description: pending
        ? "This edit wasn’t saved. Your earlier changes are still waiting to sync."
        : "Your collection wasn’t updated. Try the edit again.",
      action: pending && syncError !== "rejected" ? syncNow : undefined,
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
          ? { label: "Review sync", run: () => setReviewSyncOpen(true) }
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
  async function addCopies(
    card: ScryfallCard,
    count: number,
    foil: boolean,
    condition?: CollectionCondition,
  ) {
    if (
      !canEdit ||
      addingRef.current ||
      !paperPrinting(card) ||
      (foil ? !card.foil : !card.nonfoil)
    ) {
      return false;
    }
    addingRef.current = true;
    setAdding(true);
    const key = collectionCardKey(card.name, card.set, card.collector_number, foil, condition);
    try {
      const added = await applyEdit(() => mergeQuantities({ [key]: count }, accountId));
      if (added) toast.success(`Added ${count} × ${scryfallDisplayName(card)}`);
      else toast.error("Couldn’t add this card.");
      return added;
    } finally {
      addingRef.current = false;
      setAdding(false);
    }
  }
  async function deleteCollection() {
    if (deleteVersion === null || !ready || assignedCopies > 0) {
      throw new CollectionReplacementError(
        "Return assigned copies and sync your collection before deleting it.",
      );
    }
    await replaceQuantities({}, accountId, deleteVersion);
    setQuery("");
    toast.success("Collection deleted");
  }
  return (
    <div className="grid h-full min-h-0 w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)] overflow-hidden [--deck-editor-preview-tab-width:2rem] touch:[--deck-editor-preview-tab-width:2.75rem]">
      <div className="@container/deck-panes relative grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)] [--deck-browse-width:min(35cqw,36rem,calc(100cqw-56rem))]">
        <div
          ref={collectionPane}
          className={cn(
            "@container/collection col-start-1 row-start-1 min-h-0 min-w-0",
            browseVisible && "hidden xl:@deck-browse-dock/deck-panes:block",
          )}
        >
          <CardBrowsePanel>
            {!showLanding && <h1 className="sr-only">My Collection</h1>}
            {!showLanding && canBrowse && (
              <div
                ref={toolbarRef}
                className="@container/collection flex min-h-0 max-h-[60%] shrink-0"
              >
                <CardBrowsePanel.Toolbar
                  standalone
                  className={cn(
                    "w-full max-h-none border-b-0",
                    !firstUse &&
                      "grid grid-cols-[minmax(0,var(--container-md))_max-content_auto] gap-x-2",
                    shortTouch && "space-y-1 py-1",
                  )}
                >
                  <header
                    className={cn(
                      "items-center gap-2",
                      firstUse ? "flex" : "col-span-full grid grid-cols-subgrid",
                    )}
                  >
                    {!firstUse && (
                      <div className="relative min-w-0">
                        <Search
                          aria-hidden="true"
                          className="pointer-events-none absolute left-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground"
                        />
                        <ScryfallQueryEditor
                          ref={queryInputRef}
                          plainText
                          className={cn(
                            "border-transparent bg-muted pl-8 shadow-none [--query-padding-start:0px]",
                            query && "pr-9 touch:pr-11",
                          )}
                          label="Search your collection"
                          value={query}
                          placeholderText="Search cards"
                          onChange={(text) => {
                            setQuery(text);
                            setVisibleRowCount(100);
                          }}
                        />
                        {query && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="absolute right-0 top-1/2 -translate-y-1/2"
                            aria-label="Clear collection search"
                            onClick={() => {
                              setQuery("");
                              setVisibleRowCount(100);
                              queryInputRef.current?.element?.focus();
                            }}
                          >
                            <X aria-hidden="true" className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                    <div className="flex shrink-0 items-center gap-2">
                      {scanAction}
                      {addAction}
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-1.5">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Collection actions"
                            title="Collection actions"
                          >
                            <EllipsisVertical aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={!canEdit}
                            onSelect={() => setImportOpen(true)}
                          >
                            <Upload aria-hidden="true" /> Import a list
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={collectionRows.length === 0}
                            onSelect={exportCollection}
                          >
                            <Download aria-hidden="true" /> Export CSV
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            disabled={!canReplace || collectionRows.length === 0}
                            onSelect={() => setDeleteVersion(version)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 aria-hidden="true" /> Delete collection
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </header>
                  <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2 [contain:inline-size] @max-[36rem]/collection:col-span-full">
                    {!firstUse && (
                      <>
                        <div
                          role="group"
                          aria-label="Collection view"
                          className="flex shrink-0 items-center gap-1"
                        >
                          <Button
                            variant={view === "grid" ? "selected" : "ghost"}
                            size="icon"
                            title="Grid view"
                            aria-label="Grid view"
                            aria-pressed={view === "grid"}
                            onClick={() => {
                              setView("grid");
                              setVisibleRowCount(100);
                            }}
                          >
                            <LayoutGrid aria-hidden="true" />
                          </Button>
                          <Button
                            variant={view === "list" ? "selected" : "ghost"}
                            size="icon"
                            title="List view"
                            aria-label="List view"
                            aria-pressed={view === "list"}
                            onClick={() => {
                              setView("list");
                              setVisibleRowCount(100);
                            }}
                          >
                            <List aria-hidden="true" />
                          </Button>
                        </div>
                        {view === "grid" && (
                          <div className="shrink-0 whitespace-nowrap">
                            <CardSizeSlider value={cardSize} onChange={setCardSize} />
                          </div>
                        )}
                      </>
                    )}
                    <CollectionSummary
                      rows={collectionRows}
                      assigned={assignedCopies}
                      paperDeckCount={paperDeckIds.length}
                      needsReview={reviewReady ? reviewKeys.all.size : null}
                      ready={ready}
                    />
                    {hasFilters && rows.length > 0 && (
                      <span
                        role="status"
                        className="shrink-0 whitespace-nowrap text-ui-meta text-muted-foreground tabular-nums"
                      >
                        {rows.length} {rows.length === 1 ? "match" : "matches"}
                      </span>
                    )}
                    {!firstUse && (
                      <>
                        {hasFilters && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setQuery("");
                              setPaperFilter("all");
                              setPaperDeckFilter("all");
                              setVisibleRowCount(100);
                            }}
                          >
                            Clear filters
                          </Button>
                        )}
                        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
                          <AppSelect
                            label="Copies"
                            className="my-1"
                            value={paperFilter}
                            disabled={!ready}
                            onValueChange={(value) => {
                              setPaperFilter(value);
                              setVisibleRowCount(100);
                            }}
                          >
                            <AppSelectOption value="all">All copies</AppSelectOption>
                            <AppSelectOption value="available">Available</AppSelectOption>
                            <AppSelectOption value="in-decks">In paper decks</AppSelectOption>
                            <AppSelectOption value="fully-assigned">Fully assigned</AppSelectOption>
                            <AppSelectOption value="review" disabled={!reviewReady}>
                              Needs review
                            </AppSelectOption>
                          </AppSelect>
                          <AppSelect
                            label="Paper deck"
                            value={paperDeckFilter}
                            disabled={!ready}
                            className="my-1 min-w-28 max-w-full"
                            onValueChange={(value) => {
                              setPaperDeckFilter(value);
                              setVisibleRowCount(100);
                            }}
                          >
                            <AppSelectOption value="all">All paper decks</AppSelectOption>
                            {paperDeckIds.map((id) => (
                              <AppSelectOption key={id} value={id}>
                                {deckNames.get(id) ??
                                  (paperDeckLoad.error
                                    ? `Paper deck ${id.slice(0, 8)}`
                                    : "Loading paper deck…")}
                              </AppSelectOption>
                            ))}
                          </AppSelect>
                        </div>
                      </>
                    )}
                  </div>
                </CardBrowsePanel.Toolbar>
              </div>
            )}
            <CardBrowsePanel.Body standalone>
              <CollectionSyncNotice
                {...notice}
                busy={!sessionExpired && loading}
                className="mb-3"
              />
              {paperDeckIds.length > 0 && (
                <CollectionSyncNotice
                  title={
                    !ready
                      ? "Sync your collection before managing paper decks"
                      : paperDeckLoad.error
                        ? "Couldn’t load paper deck details"
                        : paperDeckLoad.loading
                          ? "Loading paper deck details…"
                          : undefined
                  }
                  description={
                    !ready
                      ? "Paper filters are paused. Your full collection stays visible."
                      : paperDeckLoad.error
                        ? "Locations stay reserved. Reload deck details to check cards that need review."
                        : undefined
                  }
                  busy={ready && paperDeckLoad.loading}
                  action={
                    ready && paperDeckLoad.error
                      ? {
                          label: "Reload paper decks",
                          run: () =>
                            setPaperDeckLoad((current) => ({
                              ...current,
                              attempt: current.attempt + 1,
                            })),
                        }
                      : undefined
                  }
                  className="mb-3"
                />
              )}
              {canBrowse && !loading && !firstUse && collectionRows.length === 0 && (
                <p className="py-8 text-center text-ui-body text-muted-foreground">
                  No collection copies yet. Add cards, then open Paper decks on a card to assign
                  copies.
                </p>
              )}
              {editingOutsideFilter && (
                <p role="status" className="mb-3 text-ui-meta text-muted-foreground">
                  The open entry does not match your filters. It stays visible until you close it.
                </p>
              )}
              {showLanding && (
                <section
                  className={cn(
                    "flex flex-col items-center gap-4 py-10 text-center",
                    shortTouch && "py-4",
                  )}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 60 56"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    className="size-12 text-muted-foreground"
                  >
                    <rect x="19" y="9" width="30" height="41" rx="5" transform="rotate(14 34 29)" />
                    <g transform="rotate(-11 22 27)">
                      <rect x="7" y="7" width="30" height="41" rx="5" className="fill-background" />
                      <path d="M14 22h12m-11 6h9" />
                    </g>
                    <path d="M53 2v12m-6-6h12" />
                  </svg>
                  <div className="space-y-1">
                    <h1 className="text-xl font-semibold leading-tight">Start your collection</h1>
                    <p className="text-ui-body text-muted-foreground">
                      Keep track of the cards and printings you own.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    {scanAction}
                    {addAction}
                    <Button variant="outline" size="lg" onClick={() => setImportOpen(true)}>
                      Import a list
                    </Button>
                  </div>
                </section>
              )}
              {firstUse && !showLanding && (
                <p className="py-8 text-center text-ui-body text-muted-foreground">
                  Cards you add will appear here.
                </p>
              )}
              {!loading && collectionRows.length > 0 && rows.length === 0 && (
                <div className="space-y-2 py-8 text-center">
                  <p role="status" className="text-ui-body text-muted-foreground">
                    No cards match your search or paper deck filters.
                  </p>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setQuery("");
                      setPaperFilter("all");
                      setPaperDeckFilter("all");
                      setVisibleRowCount(100);
                      queryInputRef.current?.element?.focus();
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
              )}
              {visibleRows.length > 0 && (
                <div
                  ref={inventoryRef}
                  className={
                    view === "list"
                      ? "@container/collection divide-y divide-border/50"
                      : "grid grid-flow-row-dense items-start gap-x-3 gap-y-4"
                  }
                  style={
                    view === "grid"
                      ? {
                          gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${cardWidth}px), 1fr))`,
                        }
                      : undefined
                  }
                >
                  {/* Dense placement fills the rest of the selected row before its full-width editor. */}
                  {visibleRows.map(
                    ({
                      cardKey,
                      name,
                      setCode,
                      collectorNumber,
                      foil,
                      condition,
                      quantity,
                      assigned,
                      locations,
                    }) => (
                      <Fragment key={cardKey}>
                        <CollectionCard
                          name={name}
                          setCode={setCode}
                          collectorNumber={collectorNumber}
                          foil={foil}
                          condition={condition}
                          quantity={quantity}
                          assigned={assigned}
                          locations={locations}
                          needsReview={!!filteredReview?.has(cardKey)}
                          paperReady={ready}
                          view={view}
                          cardWidth={cardWidth}
                          editorId={cardKey === editedRow?.cardKey ? editId : undefined}
                          saving={savingEntry}
                          onInspect={(card) => {
                            dismiss();
                            setDetailCard(card);
                          }}
                          onPreview={showTouchPreview}
                          onCancelPreview={dismiss}
                          onEdit={(trigger, mode) => {
                            if (cardKey === editedRow?.cardKey) {
                              if (mode === "paper") {
                                const tab = document
                                  .getElementById(editId)
                                  ?.querySelector<HTMLButtonElement>("[data-paper-mode]");
                                tab?.click();
                                tab?.focus({ preventScroll: true });
                              } else {
                                closeEntry();
                              }
                            } else {
                              editTrigger.current = trigger;
                              if (!widePreview) dismiss();
                              setEditing({ cardKey, quantity, version, mode });
                            }
                          }}
                          onHover={(card, event) => {
                            if (!card) {
                              if (getSnapshot().card) dismiss();
                              return;
                            }
                            handleMouseEnter(deckCardToPreviewDto(card), event, {
                              placement: widePreview ? "pinned" : "auto",
                              useAnchor: !widePreview,
                            });
                          }}
                          onLeave={handleMouseLeave}
                        />
                        {editing && editing.cardKey === cardKey && (
                          <CollectionEntryEditor
                            key={cardKey}
                            id={editId}
                            initialMode={editing.mode}
                            assignments={assignmentIndex.get(cardKey) ?? EMPTY_ASSIGNMENTS}
                            deckNames={deckNames}
                            cardKey={cardKey}
                            quantity={editing.quantity}
                            quantityBlocked={quantityBlocked}
                            detailsBlocked={detailsBlocked}
                            saving={savingEntry}
                            onClose={closeEntry}
                            onSaveQuantity={(nextQuantity) =>
                              saveEntry(() =>
                                setQuantity(cardKey, nextQuantity, accountId, editing.quantity),
                              )
                            }
                            onSaveDetails={(nextCardKey, copies, assignmentsToMove) =>
                              saveEntry(() =>
                                changePrinting(
                                  cardKey,
                                  nextCardKey,
                                  copies,
                                  assignmentsToMove,
                                  editing.version,
                                ),
                              )
                            }
                          />
                        )}
                      </Fragment>
                    ),
                  )}
                </div>
              )}
              {visibleRowCount < rows.length && (
                <div className="flex justify-center py-4">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setVisibleRowCount((count) => count + 100)}
                  >
                    Show 100 more · {rows.length - visibleRowCount} remaining
                  </Button>
                </div>
              )}
            </CardBrowsePanel.Body>
          </CardBrowsePanel>
        </div>
        {canBrowse && browser.focusSignal > 0 && (
          <CardBrowseDock
            id={browseId}
            dockRef={dockRef}
            paneRef={browseRef}
            open={browseOpen}
            visible={browseVisible}
            overlayWhileClosing
          >
            <CardSearch
              onClose={closeBrowse}
              focusSignal={browser.focusSearch ? browser.focusSignal : undefined}
              previewController={preview}
              collection={{
                disabled: !canEdit || adding,
                ownedCount: (name) => collectionQuantityForName(quantities, name),
                onAdd: addCopies,
                onPreview: showTouchPreview,
              }}
            />
          </CardBrowseDock>
        )}
      </div>
      {showPreviewRail && (
        <div
          className={cn(
            "relative col-start-2 row-start-1 min-h-0",
            previewCollapsed && "w-(--deck-editor-preview-tab-width)",
          )}
        >
          <CardPreviewRail
            preview={preview}
            collapsed={!previewVisible}
            expandedRef={previewPaneRef}
            expandedInert={previewClosing}
            className={previewClosing ? "absolute inset-y-0 right-0" : undefined}
            onCollapsedChange={setPreviewCollapsed}
            renderDetails={(card) => <CardPreviewDetails card={card} />}
          />
        </div>
      )}
      {!widePreview && (
        <HoverCardPreview preview={preview} centerSticky={isTouch} imageSize="normal" />
      )}
      {detailCard && (
        <CardDetailModal card={detailCard} readOnly onClose={() => setDetailCard(null)} />
      )}
      <CollectionImportDialog
        accountId={accountId}
        sessionExpired={sessionExpired}
        canImport={canEdit}
        canReplace={canReplace}
        collectionVersion={version}
        assignmentNotice={
          assignedCopies > 0
            ? `${assignedCopies} copies are in ${affectedDecks}. A replacement must keep every assigned copy under its exact printing, finish, and condition. Adding to the collection keeps all assignments.`
            : undefined
        }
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
        canDelete={
          canReplace &&
          ready &&
          assignedCopies === 0 &&
          collectionRows.length > 0 &&
          version === deleteVersion
        }
        assignedCopies={assignedCopies}
        affectedDecks={affectedDecks}
        stale={deleteVersion !== null && version !== deleteVersion}
        recovery={recovery}
        recoveryBusy={!sessionExpired && loading}
        onDelete={deleteCollection}
      />
      <Dialog
        open={reviewSyncOpen && !sessionExpired && syncError === "unconfirmed"}
        onOpenChange={(open) => {
          if (!open) setDiscardFailed(false);
          setReviewSyncOpen(open);
        }}
      >
        <DialogContent
          className="max-w-md"
          onOpenAutoFocus={() => {
            const trigger = document.activeElement;
            syncReviewReturnFocus.current =
              trigger instanceof HTMLElement
                ? { trigger, dialog: trigger.closest<HTMLElement>('[role="dialog"]') }
                : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const previous = syncReviewReturnFocus.current;
            syncReviewReturnFocus.current = null;
            const target = previous?.trigger.isConnected
              ? previous.trigger
              : (previous?.dialog ?? queryInputRef.current?.element ?? browseTrigger.current);
            target?.focus({ preventScroll: true });
          }}
        >
          <DialogHeader>
            <DialogTitle>Keep the account copy?</DialogTitle>
            <DialogDescription>
              This removes the unconfirmed collection changes from this device. It does not change
              your account collection or any cards in an open batch. Export a copy to review the
              changes later.
            </DialogDescription>
          </DialogHeader>
          {discardFailed && (
            <p role="status" className="text-ui-body">
              Couldn’t remove the device changes. They’re still here.
            </p>
          )}
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => {
                setDiscardFailed(false);
                setReviewSyncOpen(false);
              }}
            >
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
                    () => {
                      setDiscardFailed(false);
                      setReviewSyncOpen(false);
                    },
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
