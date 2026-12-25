import { DeckBuilder } from "@/components/editor/DeckBuilder";
import { CardPreviewRail } from "@/components/game/CardPreviewRail";
import { PreviewCardInfo } from "@/components/editor/PreviewCardInfo";
import { ComboPreview } from "@/components/editor/CombosPanel";
import {
  useDeckUnsavedChanges,
  revertDeckToLastSaved,
} from "@/components/editor/deckBuilder.unsavedChanges";
import { CardBrowseDock } from "@/components/deck/CardBrowseDock";
import { CardSearch } from "@/components/editor/CardSearch";
import { useDeckEditorPane } from "@/components/editor/useDeckEditorPane";
import { useTopBarOverride } from "@/components/layout/TopBarOverride";
import { useKeybindings } from "@/hooks/useKeybindings";
import { useCardPreview } from "@/hooks/useCardPreview";
import { useCardCollection } from "@/hooks/useCardCollection";
import { paperReady, useCollectionStore } from "@/stores/useCollectionStore";
import { useIsShortScreen, useIsTouch } from "@/hooks/useBreakpoints";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  DECK_EDITOR_PREVIEW_QUERY,
  REDUCED_MOTION_QUERY,
  TOUCH_MOVE_SLOP_PX,
} from "@/lib/responsive";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  useDroppable,
  pointerWithin,
} from "@dnd-kit/core";
import type { CollisionDetection, DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { useDeckStore } from "@/stores/useDeckStore";
import { isFeatureEnabled } from "@/featureFlags";
import { DROP_ZONE, DEFAULT_DECK_NAME, ROUTES } from "@/lib/constants";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DeckCard, DeckFormat } from "@/protocol/deck";
import type { Deck as DeckType } from "@/protocol/deck";
import type { SpellbookCombo } from "@/api/commanderSpellbook";
import { registerEscapeHandler } from "@/lib/escapeKey";
import { CardThumbnail } from "@/components/editor/deckEditor.primitives";
import { useBlocker, useLocation, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DeckGridCard } from "@/components/deck/DeckGridCard";
import { DeckListControls } from "@/components/deck/DeckListControls";
import { PublishDeckDialog } from "@/components/deck/PublishDeckDialog";
import { cn } from "@/lib/utils";
import { Bookmark, HelpCircle, Layers, Plus } from "lucide-react";
import { toast } from "sonner";
import { DeckTextWorkspace } from "@/components/editor/DeckTextWorkspace";
import { NewDeckChoiceDialog } from "@/components/editor/NewDeckChoiceDialog";
import type { ParsedDeckEntry } from "@/lib/deckImport";
import { useDeckTextImport } from "@/components/editor/useDeckTextImport";
import { applyDeckFilters, presetDeckParamId, PRESET_DECK_ID_PREFIX } from "@/views/myDecks.utils";
import type { SortBy } from "@/views/myDecks.utils";
import { usePresetDecks, usePresetDecksResolved } from "@/stores/usePresetDecksStore";
import { useQuickPlaytest } from "@/hooks/useQuickPlaytest";
import { useMyDeckHubEntries } from "@/hooks/useMyDeckHubEntries";
import { useAccountDecks } from "@/hooks/useAccountDecks";
import { useAccountDecksStore } from "@/stores/useAccountDecksStore";
import { useAuthStore } from "@/stores/useAuthStore";
import { useNavigate } from "react-router";
import type { SavedDeck } from "@/stores/useDeckStore";
import { DeckHubEntryCard } from "@/components/deck/DeckHubEntryCard";
import { HubDeckPreviewDialog } from "@/components/deck/HubDeckPreviewDialog";
import { isLegalCommander, canBeOathbreaker, canBeSignatureSpell } from "@/lib/formats";
import {
  executeDeckEdit,
  resetDeckHistory,
  undoDeckEdit,
} from "@/components/editor/deckEditor.history";
import { moveCardCopies, moveSelectedCards } from "@/components/editor/deckEditor.actions";
const DRAG_TRAY_MAIN = "drag-tray-main";
const DRAG_TRAY_SIDE = "drag-tray-side";
const DRAG_TRAY_MAYBE = "drag-tray-maybe";
const DRAG_TRAY_TAG_PREFIX = "drag-tray-tag:";
const DRAG_TRAY_NEW_TAG = "drag-tray-new-tag";
const TOUCH_DRAG_HOLD_MS = 250;

class DeckTouchSensor extends TouchSensor {
  constructor(props: ConstructorParameters<typeof TouchSensor>[0]) {
    const card = props.activeNode.node.current;
    if (card?.getAttribute("aria-haspopup") !== "menu") {
      super(props);
      return;
    }
    const readyAt = performance.now() + TOUCH_DRAG_HOLD_MS;
    super({
      ...props,
      options: {
        ...props.options,
        activationConstraint: {
          distance: TOUCH_MOVE_SLOP_PX,
          get tolerance() {
            return performance.now() < readyAt || card.dataset.state === "open"
              ? TOUCH_MOVE_SLOP_PX
              : undefined;
          },
        },
      },
    });
  }
}

const COMBO_PREVIEW_OPEN_DELAY_MS = 60;
const COMBO_PREVIEW_CLOSE_DELAY_MS = 100;

const detectDeckCollision: CollisionDetection = (args) => {
  const collisions = pointerWithin(args);
  const command = collisions.find(({ id }) => id === DROP_ZONE.COMMAND);
  return command ? [command] : collisions;
};
function DragTrayTarget({
  id,
  label,
  icon: Icon,
}: {
  id: string;
  label: string;
  icon: React.ComponentType<{
    className?: string;
  }>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex min-h-14 min-w-28 flex-1 items-center justify-center gap-2 rounded-lg border border-dashed bg-background/90 px-3 py-2 text-ui-label font-medium shadow-sm transition-all",
        isOver ? "scale-105 border-primary bg-primary/15 text-primary" : "border-border",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 break-words">{label}</span>
    </div>
  );
}
export default function DeckEditor() {
  useCardCollection();
  const paperDeckIds = useCollectionStore((state) => state.paperDeckIds);
  const collectionVersion = useCollectionStore((state) => state.version);
  const canChangePaper = useCollectionStore(paperReady);
  const previewController = useCardPreview([], { subscribe: false });
  const shortScreen = useIsShortScreen();
  const isTouch = useIsTouch();
  const shortTouch = shortScreen && isTouch;
  const {
    currentDeck,
    tagCard,
    untagCard,
    addCustomTag,
    setCommander,
    removeCommander,
    savedDecks,
    loadSavedDeck,
    clearDeck,
    setDeckName,
    deleteSavedDeck,
    currentDeckId: _currentDeckId,
    loadAccountDeck,
  } = useDeckStore();
  const importDeckText = useDeckTextImport();
  const isReadOnly = useDeckStore((s) => s.isReadOnly);
  const editorSessionId = useDeckStore((s) => s.editorSessionId);
  const loadPresetDeck = useDeckStore((s) => s.loadPresetDeck);
  const presetDecks = usePresetDecks();
  const presetDecksResolved = usePresetDecksResolved();
  const { quickPlaytest } = useQuickPlaytest();
  const {
    entries: publishedDecks,
    loading: publishedDecksLoading,
    error: publishedDecksError,
    signedIn,
    refresh: refreshPublishedDecks,
  } = useMyDeckHubEntries();
  const {
    details: accountDeckDetails,
    loading: accountDecksLoading,
    error: accountDecksError,
    available: accountDecksAvailable,
    signedIn: accountDecksSignedIn,
    resolved: accountDecksResolved,
    refresh: refreshAccountDecks,
  } = useAccountDecks();
  const authStatus = useAuthStore((state) => state.status);
  const navigate = useNavigate();
  const hubEnabled = isFeatureEnabled("deckHub");
  const publishEnabled = hubEnabled && isFeatureEnabled("accounts");
  const location = useLocation();
  const selectedCardsRef = useRef<ReadonlySet<string>>(new Set());
  const routeState = location.state as {
    directToEditor?: boolean;
    deckEditorFromList?: boolean;
    resumePublishDeckId?: string;
    resumePublishDeck?: SavedDeck["deck"];
    resumeCurrentPublish?: boolean;
  } | null;
  function handleOpenPreset(deck: DeckType) {
    setSearchParams({ deck: presetDeckParamId(deck) }, { state: { deckEditorFromList: true } });
  }
  const forkedPresetKeys = new Set(
    Object.values(accountDeckDetails)
      .map((detail) => detail.derivedFromPresetKey?.toLowerCase())
      .filter((key): key is string => key !== undefined),
  );
  const presetSavedDecksUnfiltered: SavedDeck[] = presetDecks
    .filter((deck) => !forkedPresetKeys.has((deck.id ?? "").toLowerCase()))
    .map((deck) => ({
      id: presetDeckParamId(deck),
      deck,
      savedAt: 0,
    }));
  const presetEnginesBySavedId = new Map(
    presetDecks.map((deck) => [presetDeckParamId(deck), deck.engines]),
  );
  const [textEdit, setTextEdit] = useState<{
    session: string;
    initialText: string;
    dirty: boolean;
    previewCollapsed?: boolean;
  } | null>(null);
  const activeTextEdit = !isReadOnly && textEdit?.session === editorSessionId ? textEdit : null;
  const textDraftDirty = activeTextEdit?.dirty ?? false;
  const [comboPreview, setComboPreview] = useState<{
    session: string;
    combo: SpellbookCombo;
    suggested: boolean;
    trigger: HTMLButtonElement;
    fromHover: boolean;
  } | null>(null);
  const comboHover = useRef<{ trigger: HTMLButtonElement | null; timer: number } | null>(null);
  const cancelComboHover = useCallback(() => {
    window.clearTimeout(comboHover.current?.timer);
    comboHover.current = null;
  }, []);
  const activeComboPreview =
    !activeTextEdit && comboPreview?.session === editorSessionId ? comboPreview : null;
  const comboOpen = activeComboPreview !== null;
  const comboPreviewColumns = comboOpen ? 3 : 0;
  const { subscribe: subscribePreview, getSnapshot: getPreviewSnapshot } = previewController;
  useLayoutEffect(() => {
    if (!comboOpen) return;
    const showCard = () => {
      if (getPreviewSnapshot().phase === "open") {
        cancelComboHover();
        setComboPreview(null);
      }
    };
    showCard();
    return subscribePreview(showCard);
  }, [cancelComboHover, comboOpen, getPreviewSnapshot, subscribePreview]);
  const onTextDirtyChange = useCallback((dirty: boolean) => {
    setTextEdit((previous) =>
      previous && previous.dirty !== dirty ? { ...previous, dirty } : previous,
    );
  }, []);
  const [draggedCards, setDraggedCards] = useState<DeckCard[]>([]);
  const [newTagDropOpen, setNewTagDropOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [pendingTagCards, setPendingTagCards] = useState<string[]>([]);
  const [cardBrowser, setCardBrowser] = useState<{
    session: string;
    open: boolean;
    focusSignal: number;
    replacement?: DeckCard;
  } | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreSearchFocus = useRef(false);
  const activeBrowser = cardBrowser?.session === editorSessionId ? cardBrowser : null;
  const showSearch = !activeTextEdit && !isReadOnly && (activeBrowser?.open ?? false);
  const [importDialogOpen, setImportDialogOpen] = useState(() =>
    Boolean(
      (
        location.state as {
          openImport?: boolean;
        } | null
      )?.openImport,
    ),
  );
  const [choiceDialogOpen, setChoiceDialogOpen] = useState(false);
  const [selectedPublishingDeck, setPublishingDeck] = useState<SavedDeck | null>(null);
  const [hubPreviewId, setHubPreviewId] = useState<string | null>(null);
  const routePublishingDeck =
    publishEnabled && routeState?.resumePublishDeck
      ? {
          deck: routeState.resumePublishDeck,
          localDeckId: routeState.resumePublishDeckId ?? null,
        }
      : null;
  const publishingDeck = selectedPublishingDeck
    ? { deck: selectedPublishingDeck.deck, localDeckId: selectedPublishingDeck.id }
    : routePublishingDeck;
  const [previewCollapsed, setPreviewCollapsed] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      window.localStorage.getItem("deckEditor.previewRailCollapsed") === "true",
  );
  const widePreview = useMediaQuery(DECK_EDITOR_PREVIEW_QUERY);
  const railCollapsed = activeTextEdit
    ? (activeTextEdit.previewCollapsed ?? !widePreview)
    : !comboOpen && previewCollapsed;
  const showCompactPreview = activeTextEdit !== null || comboOpen;
  function togglePreview() {
    setPreviewCollapsedValue(!railCollapsed);
  }
  function setPreviewCollapsedValue(collapsed: boolean) {
    if (activeTextEdit) {
      setTextEdit((previous) =>
        previous?.session === editorSessionId
          ? { ...previous, previewCollapsed: collapsed }
          : previous,
      );
      return;
    }
    if (collapsed && activeComboPreview) {
      closeComboPreview();
      if (!widePreview) return;
    }
    setPreviewCollapsed(collapsed);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("deckEditor.previewRailCollapsed", String(collapsed));
    }
  }
  const hasUnsavedChanges = useDeckUnsavedChanges();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentDeckId = useDeckStore((s) => s.currentDeckId);
  const [stateView, setStateView] = useState<"list" | "editor">(() => {
    if (useDeckStore.getState().isReadOnly) return "editor";
    return routeState?.directToEditor || (publishEnabled && routeState?.resumeCurrentPublish)
      ? "editor"
      : "list";
  });
  const view = isReadOnly ? "editor" : stateView;
  useLayoutEffect(
    () => cancelComboHover,
    [cancelComboHover, editorSessionId, view, activeTextEdit?.session, showSearch],
  );
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const {
    ref: searchRef,
    dockRef: searchDockRef,
    visible: searchPresent,
  } = useDeckEditorPane(view === "editor" && showSearch, reducedMotion);
  const {
    ref: previewRef,
    dockRef: previewDockRef,
    visible: previewPresent,
    closing: previewClosing,
  } = useDeckEditorPane(
    view === "editor" && !railCollapsed && (widePreview || showCompactPreview),
    reducedMotion,
    widePreview,
    "var(--deck-editor-preview-tab-width)",
    comboPreviewColumns,
  );
  const comboTrigger = activeComboPreview?.trigger;
  const closeComboPreview = useCallback(() => {
    cancelComboHover();
    if (previewRef.current?.contains(document.activeElement)) {
      const target = comboTrigger?.isConnected
        ? comboTrigger
        : workspaceRef.current?.querySelector<HTMLButtonElement>(
            '[data-editor-insight="combos"] > button',
          );
      target?.focus({ preventScroll: true });
    }
    setComboPreview(null);
  }, [cancelComboHover, comboTrigger, previewRef]);
  useEffect(() => {
    if (!comboOpen) return;
    return registerEscapeHandler({
      priority: "shortcut",
      handle: () => {
        closeComboPreview();
        return true;
      },
    });
  }, [comboOpen, closeComboPreview]);
  function trackComboPointer(target: EventTarget | null) {
    const pending = comboHover.current;
    const node = target instanceof Node ? target : null;
    if (pending?.trigger && !pending.trigger.contains(node)) cancelComboHover();
    if (!activeComboPreview?.fromHover) return;

    if (
      node &&
      (comboTrigger?.closest('[data-editor-insight="combos"]')?.contains(node) ||
        previewDockRef.current?.contains(node))
    ) {
      if (pending?.trigger === null) cancelComboHover();
    } else if (pending?.trigger !== null) {
      const timer = window.setTimeout(closeComboPreview, COMBO_PREVIEW_CLOSE_DELAY_MS);
      comboHover.current = { trigger: null, timer };
    }
  }
  const searchVisible = searchPresent && activeBrowser !== null && !isReadOnly;
  useLayoutEffect(() => {
    if (searchVisible || !restoreSearchFocus.current) return;
    restoreSearchFocus.current = false;
    searchTriggerRef.current?.focus({ preventScroll: true });
  }, [searchVisible]);
  useLayoutEffect(() => {
    if (!widePreview || reducedMotion) return;
    const workspace = workspaceRef.current;
    const list = workspace?.querySelector<HTMLElement>("[data-deck-list-columns]");
    if (!workspace || !list) return;

    const searchDock = searchDockRef.current;
    const previewDock = previewDockRef.current;
    const animations = [
      ...(searchDock?.getAnimations() ?? []),
      ...(previewDock?.getAnimations() ?? []),
    ];
    if (animations.length === 0) return;

    const reservedWidth =
      Math.max(0, (searchRef.current?.offsetWidth ?? 0) - (searchDock?.offsetWidth ?? 0)) +
      Math.max(0, (previewRef.current?.offsetWidth ?? 0) - (previewDock?.offsetWidth ?? 0));
    const style = getComputedStyle(list);
    const gap = Number.parseFloat(style.columnGap);
    const columnWidth = Number.parseFloat(style.columnWidth);
    const limit = Math.max(
      1,
      Math.floor((list.clientWidth - reservedWidth + gap) / (columnWidth + gap)),
    );
    const property = "--deck-list-column-limit";
    workspace.style.setProperty(property, String(limit));
    let listening = true;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (listening) workspace.style.removeProperty(property);
    });
    return () => {
      listening = false;
      workspace.style.removeProperty(property);
    };
  }, [
    comboPreviewColumns,
    railCollapsed,
    previewDockRef,
    previewRef,
    reducedMotion,
    searchDockRef,
    searchRef,
    showSearch,
    view,
    widePreview,
  ]);
  const setView = setStateView;
  const [showBackConfirm, setShowBackConfirm] = useState(false);
  const [deletingAccountDeck, setDeletingAccountDeck] = useState<SavedDeck | null>(null);
  const deletingPaper =
    !!deletingAccountDeck?.accountDeckId &&
    paperDeckIds.includes(deletingAccountDeck.accountDeckId);
  const [deletingAccountBusy, setDeletingAccountBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [formatFilter, setFormatFilter] = useState("");
  const [colorFilter, setColorFilter] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortBy>("name");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const blocker = useBlocker(
    (hasUnsavedChanges || textDraftDirty) && view === "editor" && !isReadOnly,
  );
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(DeckTouchSensor, {
      activationConstraint: { delay: TOUCH_DRAG_HOLD_MS, tolerance: 8 },
    }),
  );
  useEffect(() => {
    return () => {
      useDeckStore.getState().clearDeck();
      resetDeckHistory();
    };
  }, []);
  const restoredParamRef = useRef<string | null>(null);
  useEffect(() => {
    const deckParam = searchParams.get("deck");
    if (!deckParam) {
      const closedQueryEditor = restoredParamRef.current !== null;
      restoredParamRef.current = null;
      if (closedQueryEditor) {
        clearDeck();
        resetDeckHistory();
        setStateView("list");
        return;
      }
      if (!isReadOnly && stateView === "editor" && currentDeckId) {
        setSearchParams({ deck: currentDeckId }, { replace: true, state: routeState ?? undefined });
      }
      return;
    }
    if (restoredParamRef.current === deckParam) {
      if (!isReadOnly && currentDeckId && currentDeckId !== deckParam) {
        restoredParamRef.current = currentDeckId;
        setSearchParams({ deck: currentDeckId }, { replace: true, state: routeState ?? undefined });
      } else if (!isReadOnly && !currentDeckId) {
        restoredParamRef.current = null;
        setSearchParams({}, { replace: true, state: routeState ?? undefined });
      }
      return;
    }
    if (deckParam.startsWith(PRESET_DECK_ID_PREFIX)) {
      const presetId = deckParam.slice(PRESET_DECK_ID_PREFIX.length);
      const preset = presetDecks.find((d) => (d.id ?? d.name) === presetId);
      if (!preset) return;
      loadPresetDeck(preset);
      resetDeckHistory();
      setStateView("editor");
      restoredParamRef.current = deckParam;
      return;
    }
    if (deckParam.startsWith("account:")) {
      const accountDeckId = deckParam.slice("account:".length);
      const detail = accountDeckDetails[accountDeckId];
      if (!detail) return;
      const id = loadAccountDeck(
        detail.id,
        detail.currentVersionNo,
        detail.deck as SavedDeck["deck"],
      );
      resetDeckHistory();
      setStateView("editor");
      restoredParamRef.current = id;
      return;
    }
    const saved = savedDecks.find((s) => s.id === deckParam);
    if (!saved) return;
    loadSavedDeck(deckParam);
    resetDeckHistory();
    setStateView("editor");
    restoredParamRef.current = deckParam;
  }, [
    searchParams,
    presetDecks,
    accountDeckDetails,
    savedDecks,
    loadAccountDeck,
    loadPresetDeck,
    loadSavedDeck,
    clearDeck,
    isReadOnly,
    stateView,
    currentDeckId,
    setSearchParams,
    routeState,
  ]);
  function toggleColor(color: string) {
    setColorFilter((prev) =>
      prev.includes(color) ? prev.filter((c) => c !== color) : [...prev, color],
    );
  }
  const deckFilterArgs = { search, formatFilter, colorFilter, sortBy };
  const { valid: presetSavedDecks } = applyDeckFilters(presetSavedDecksUnfiltered, deckFilterArgs);
  const localSavedDecks = savedDecks.filter((saved) => !saved.accountDeckId);
  const accountSavedDecks: SavedDeck[] = Object.values(accountDeckDetails).map((detail) => ({
    id: `account:${detail.id}`,
    deck: detail.deck as SavedDeck["deck"],
    savedAt: new Date(detail.updatedAt).getTime(),
    accountDeckId: detail.id,
    accountVersionNo: detail.currentVersionNo,
  }));
  const collectionPending =
    (isFeatureEnabled("accounts") && authStatus === "unknown") ||
    (accountDecksSignedIn && !accountDecksResolved);
  const deckCatalogPending = collectionPending || !presetDecksResolved;
  const collectionDecks = collectionPending
    ? []
    : accountDecksAvailable && accountDecksSignedIn
      ? [...accountSavedDecks, ...localSavedDecks]
      : localSavedDecks;
  const { valid: filteredCollectionDecks, drafts: filteredCollectionDrafts } = applyDeckFilters(
    collectionDecks,
    deckFilterArgs,
  );
  const compactAddDeck =
    isTouch && filteredCollectionDecks.length === 0 && filteredCollectionDrafts.length === 0;
  const filteredPublishedDecks = publishedDecks
    .filter((deck) => {
      if (search && !deck.title.toLowerCase().includes(search.toLowerCase())) return false;
      if (formatFilter && (deck.format ?? "standard") !== formatFilter) return false;
      return colorFilter.every((color) => deck.colors.includes(color));
    })
    .slice()
    .sort((left, right) => {
      if (sortBy === "name") return left.title.localeCompare(right.title);
      if (sortBy === "color") return left.colors.localeCompare(right.colors);
      return new Date(right.publishedAt).getTime() - new Date(left.publishedAt).getTime();
    });
  function handleSelectDeck(id: string) {
    setSearchParams({ deck: id }, { state: { deckEditorFromList: true } });
  }
  function handleSelectAccountDeck(saved: SavedDeck) {
    if (!saved.accountDeckId || !saved.accountVersionNo) return;
    const id = loadAccountDeck(saved.accountDeckId, saved.accountVersionNo, saved.deck);
    resetDeckHistory();
    setSearchParams({ deck: id }, { state: { deckEditorFromList: true } });
  }
  function viewPresetInHub(presetKey: string) {
    navigate(`${ROUTES.HUB}?deck=${encodeURIComponent(presetKey)}&source=presets`);
  }
  async function confirmDeleteAccountDeck() {
    const saved = deletingAccountDeck;
    if (!saved?.accountDeckId || deletingAccountBusy) return;
    setDeletingAccountBusy(true);
    try {
      await useAccountDecksStore
        .getState()
        .remove(saved.accountDeckId, deletingPaper ? collectionVersion : undefined);
      deleteSavedDeck(saved.id);
      toast.success(`"${saved.deck.name}" removed from your account`);
      setDeletingAccountDeck(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Failed to remove account deck`);
    } finally {
      setDeletingAccountBusy(false);
    }
  }
  function handleNewDeck() {
    setSearchParams({}, { replace: true, state: null });
    clearDeck();
    resetDeckHistory();
    setDeckName(DEFAULT_DECK_NAME);
    setView("editor");
  }
  async function handleTextImport(
    entries: ParsedDeckEntry[],
    name: string,
    formatId: DeckFormat | undefined,
    onProgress: (fraction: number) => void,
    source: "text" | "clipboard",
  ) {
    const id = await importDeckText(entries, name, formatId, onProgress, source);
    handleSelectDeck(id);
  }
  function returnToDeckList() {
    setTextEdit(null);
    setComboPreview(null);
    const historyIndex = window.history.state?.idx;
    const popEditorEntry =
      routeState?.deckEditorFromList === true &&
      typeof historyIndex === "number" &&
      historyIndex > 0;
    setView("list");
    if (popEditorEntry) {
      navigate(-1);
    } else {
      setSearchParams({}, { replace: true, state: null });
    }
  }
  function handleBack() {
    if (comboOpen && !widePreview) {
      closeComboPreview();
      return;
    }
    if (isReadOnly) {
      useDeckStore.getState().clearDeck();
      resetDeckHistory();
      returnToDeckList();
      return;
    }
    if (hasUnsavedChanges || textDraftDirty) {
      setShowBackConfirm(true);
    } else {
      returnToDeckList();
    }
  }
  function renderCollectionDeck(saved: SavedDeck, draft = false) {
    const accountDeckId = saved.accountDeckId;
    const presetKey = accountDeckId
      ? accountDeckDetails[accountDeckId]?.derivedFromPresetKey
      : undefined;
    const accountDeck = accountDeckId !== undefined;
    return (
      <DeckGridCard
        key={saved.id}
        deck={saved}
        onOpen={() => (accountDeck ? handleSelectAccountDeck(saved) : handleSelectDeck(saved.id))}
        onPlaytest={draft ? undefined : () => quickPlaytest(saved.deck, saved.id)}
        onDelete={() => (accountDeck ? setDeletingAccountDeck(saved) : handleDelete(saved.id))}
        onRename={accountDeck ? undefined : () => startRename(saved.id, saved.deck.name)}
        onPublish={!draft && publishEnabled ? () => setPublishingDeck(saved) : undefined}
        onViewInHub={hubEnabled && presetKey ? () => viewPresetInHub(presetKey) : undefined}
        onPlay={
          draft
            ? undefined
            : () => {
                navigate(`${ROUTES.PLAY_DECK}/${encodeURIComponent(saved.id)}`);
              }
        }
        badge={
          accountDeckId && paperDeckIds.includes(accountDeckId)
            ? presetKey
              ? "Paper · Preset copy"
              : "Paper"
            : presetKey
              ? "Preset copy"
              : accountDecksSignedIn && !accountDeck
                ? "Sync pending"
                : undefined
        }
      />
    );
  }
  useTopBarOverride({
    title: view === "editor" ? "Deck Editor" : undefined,
  });
  function changeTextEdit(initialText: string | null) {
    previewController.dismiss();
    if (initialText === null) {
      setTextEdit(null);
      return;
    }
    setComboPreview(null);
    restoreSearchFocus.current = false;
    setCardBrowser(null);
    setTextEdit({ session: editorSessionId, initialText, dirty: false });
  }
  function showComboPreview(
    combo: SpellbookCombo,
    suggested: boolean,
    trigger: HTMLButtonElement,
    fromHover = false,
  ) {
    if (fromHover && comboHover.current?.trigger === trigger) return;
    cancelComboHover();
    if (
      activeComboPreview?.combo === combo &&
      activeComboPreview.trigger === trigger &&
      (!activeComboPreview.fromHover || fromHover)
    ) {
      return;
    }
    const openPreview = () => {
      previewController.dismiss();
      setComboPreview({ session: editorSessionId, combo, suggested, trigger, fromHover });
    };
    if (!fromHover || comboOpen) {
      openPreview();
      return;
    }
    const timer = window.setTimeout(() => {
      comboHover.current = null;
      if (trigger.isConnected && trigger.matches(":hover")) openPreview();
    }, COMBO_PREVIEW_OPEN_DELAY_MS);
    comboHover.current = { trigger, timer };
  }
  function openCardSearch() {
    if (view !== "editor" || isReadOnly || activeTextEdit) return false;
    setComboPreview(null);
    restoreSearchFocus.current = false;
    setCardBrowser((previous) => ({
      session: editorSessionId,
      open: true,
      focusSignal: (previous?.session === editorSessionId ? previous.focusSignal : 0) + 1,
    }));
  }
  function openCardReplacement(card: DeckCard) {
    setComboPreview(null);
    restoreSearchFocus.current = false;
    setCardBrowser((previous) => ({
      session: editorSessionId,
      open: true,
      focusSignal: (previous?.session === editorSessionId ? previous.focusSignal : 0) + 1,
      replacement: card,
    }));
  }
  function closeCardSearch() {
    restoreSearchFocus.current = true;
    setCardBrowser((browser) => (browser ? { ...browser, open: false } : null));
  }
  useKeybindings({
    "card-search-focus": openCardSearch,
    ...(view === "editor" &&
      (widePreview || showCompactPreview) && {
        "deck-editor-toggle-preview": togglePreview,
      }),
    "go-back": view === "editor" ? handleBack : () => navigate(ROUTES.PLAY),
  });
  function handleDelete(id: string) {
    deleteSavedDeck(id);
    toast.success(`Deck deleted`);
  }
  function startRename(id: string, name: string) {
    setRenamingId(id);
    setRenameInput(name);
  }
  function confirmRename() {
    if (!renamingId || !renameInput.trim()) return;
    const newName = renameInput.trim();
    useDeckStore.setState((state) => ({
      savedDecks: state.savedDecks.map((s) =>
        s.id === renamingId ? { ...s, deck: { ...s.deck, name: newName } } : s,
      ),
      currentDeck:
        state.currentDeckId === renamingId
          ? { ...state.currentDeck, name: newName }
          : state.currentDeck,
    }));
    setRenamingId(null);
    toast.success(`Deck renamed`);
  }
  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current;
    if (!data?.card) return;
    const card = data.card as DeckCard;
    const selectedCards = selectedCardsRef.current;
    if (!selectedCards.has(card.identity.name.toLowerCase())) {
      setDraggedCards([card]);
      return;
    }
    const allCards = [
      ...currentDeck.cards,
      ...currentDeck.sideboard,
      ...(currentDeck.maybeboard ?? []),
    ];
    const seen = new Set<string>();
    setDraggedCards(
      allCards.filter((candidate) => {
        const name = candidate.identity.name.toLowerCase();
        if (!selectedCards.has(name) || seen.has(name)) return false;
        seen.add(name);
        return true;
      }),
    );
  }
  function handleDragEnd(event: DragEndEvent) {
    setDraggedCards([]);
    if (isReadOnly) return;
    const { active, over } = event;
    if (!over) return;
    const dragData = active.data.current;
    if (!dragData?.card) return;
    const card = dragData.card as DeckCard;
    const overId = String(over.id);
    const activeId = String(active.id);
    const cardName = (dragData.name as string) ?? card.identity.name;
    const selectedCards = selectedCardsRef.current;
    const draggedNames = selectedCards.has(cardName.toLowerCase())
      ? [...selectedCards]
      : [cardName.toLowerCase()];
    const sourceTag = typeof dragData.sourceTag === "string" ? dragData.sourceTag : null;
    if (overId === DROP_ZONE.COMMAND) {
      if (activeId.startsWith("deck-commander-")) return;
      const eligible =
        currentDeck.format === "oathbreaker"
          ? canBeOathbreaker(card) || canBeSignatureSpell(card)
          : isLegalCommander(card, currentDeck.format);
      if (!eligible) {
        toast.error(`${card.identity.name} is not eligible for the command zone`);
        return;
      }
      executeDeckEdit(`Set ${card.identity.name} in the command zone`, () => setCommander(card));
      toast.success(`Set ${card.identity.name} in the command zone`, {
        action: {
          label: `Undo`,
          onClick: undoDeckEdit,
        },
      });
      return;
    }
    if (overId === DRAG_TRAY_NEW_TAG) {
      setPendingTagCards(draggedNames);
      setNewTagName("");
      setNewTagDropOpen(true);
      return;
    }
    const trayTag = overId.startsWith(DRAG_TRAY_TAG_PREFIX)
      ? overId.slice(DRAG_TRAY_TAG_PREFIX.length)
      : null;
    if (overId.startsWith(DROP_ZONE.TAG_PREFIX) || trayTag) {
      const destTag = trayTag ?? overId.slice(DROP_ZONE.TAG_PREFIX.length);
      executeDeckEdit(`Tag ${draggedNames.length} cards with ${destTag}`, () => {
        for (const name of draggedNames) {
          if (sourceTag && sourceTag !== destTag) {
            untagCard(name, sourceTag);
          }
          tagCard(name, destTag);
        }
      });
      toast.success(`Tagged ${draggedNames.length} cards with ${destTag}`, {
        action: {
          label: `Undo`,
          onClick: undoDeckEdit,
        },
      });
    } else if (
      overId === DROP_ZONE.MAIN ||
      overId === DROP_ZONE.SIDE ||
      overId === DROP_ZONE.MAYBE ||
      overId === DRAG_TRAY_MAIN ||
      overId === DRAG_TRAY_SIDE ||
      overId === DRAG_TRAY_MAYBE
    ) {
      let source: "main" | "side" | "maybe" | "special" | "commander" = "main";
      if (activeId.startsWith("deck-sideboard-")) source = "side";
      else if (activeId.startsWith("deck-maybeboard-")) source = "maybe";
      else if (activeId.startsWith("deck-commander-")) source = "commander";
      else if (
        activeId.startsWith("deck-attractions-") ||
        activeId.startsWith("deck-contraptions-") ||
        activeId.startsWith("deck-schemes-") ||
        activeId.startsWith("deck-planes-")
      )
        source = "special";
      const dest: "main" | "side" | "maybe" =
        overId === DROP_ZONE.MAIN || overId === DRAG_TRAY_MAIN
          ? "main"
          : overId === DROP_ZONE.SIDE || overId === DRAG_TRAY_SIDE
            ? "side"
            : "maybe";
      if (source === "special") return;
      if (draggedNames.length === 1 && source === dest) return;
      if (source === "commander") {
        if (dest === "main") {
          executeDeckEdit(`Return ${card.identity.name} to main deck`, () => removeCommander(card));
        }
        return;
      }
      if (draggedNames.length > 1) {
        executeDeckEdit(`Move ${draggedNames.length} cards to ${dest}`, () => {
          if (sourceTag) {
            for (const name of draggedNames) untagCard(name, sourceTag);
          }
          moveSelectedCards(draggedNames, dest);
        });
        toast.success(`Moved ${draggedNames.length} cards to ${dest}`, {
          action: {
            label: `Undo`,
            onClick: undoDeckEdit,
          },
        });
        return;
      }
      executeDeckEdit(`Move ${cardName} to ${dest}`, () => {
        if (sourceTag) untagCard(cardName, sourceTag);
        moveCardCopies(cardName, source, dest, "one");
      });
      toast.success(`Moved ${cardName} to ${dest}`, {
        action: {
          label: `Undo`,
          onClick: undoDeckEdit,
        },
      });
    }
  }
  function createDroppedTag() {
    const tag = newTagName.trim();
    if (!tag) return;
    executeDeckEdit(`Create ${tag} and tag ${pendingTagCards.length} cards`, () => {
      addCustomTag(tag);
      for (const name of pendingTagCards) tagCard(name, tag);
    });
    setNewTagDropOpen(false);
    setPendingTagCards([]);
  }
  if (view === "list") {
    return (
      <>
        <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
          <DeckListControls
            search={search}
            onSearchChange={setSearch}
            formatFilter={formatFilter}
            onFormatChange={setFormatFilter}
            colorFilter={colorFilter}
            onColorToggle={toggleColor}
            sortBy={sortBy}
            onSortChange={setSortBy}
          />

          <ScrollArea className="min-h-0 min-w-0 flex-1">
            <div className={cn("p-4 sm:px-6 lg:px-8", shortTouch && "py-2 sm:py-2")}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-ui-label font-semibold uppercase tracking-wide text-muted-foreground">
                  My decks
                </span>
                <span className="text-ui-meta text-muted-foreground">
                  ({collectionDecks.length})
                </span>
                {accountDecksAvailable && accountDecksSignedIn && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    disabled={accountDecksLoading}
                    onClick={() => void refreshAccountDecks()}
                  >
                    Refresh
                  </Button>
                )}
              </div>
              {accountDecksAvailable && accountDecksSignedIn && accountDecksError && (
                <p className="mb-3 break-words text-ui-body text-destructive">
                  {accountDecksError}
                </p>
              )}
              {(deckCatalogPending ||
                (accountDecksAvailable &&
                  accountDecksSignedIn &&
                  accountDecksLoading &&
                  collectionDecks.length === 0)) && (
                <div
                  className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3"
                  aria-label={`Loading your decks`}
                  aria-busy="true"
                >
                  {Array.from({ length: 5 }, (_, index) => (
                    <div
                      key={index}
                      className="aspect-[4/3] animate-pulse rounded-lg border border-border/60 bg-muted/40"
                    />
                  ))}
                </div>
              )}
              {!deckCatalogPending && (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3">
                  <div className={cn("group relative", compactAddDeck && "col-span-full")}>
                    <button
                      type="button"
                      onClick={() => setChoiceDialogOpen(true)}
                      className={cn(
                        "aspect-[4/3] w-full rounded-lg border-2 border-dashed border-muted-foreground/30",
                        "flex flex-col items-center justify-center gap-1.5 p-3 touch:min-h-11 touch:min-w-11",
                        "cursor-pointer bg-muted/30 text-muted-foreground transition-all",
                        "group-hover:border-primary group-hover:bg-muted/60 group-hover:text-foreground",
                        compactAddDeck &&
                          (shortTouch
                            ? "min-h-12 flex-row gap-3 aspect-auto"
                            : "min-h-16 flex-row gap-3 aspect-auto"),
                      )}
                    >
                      <Plus className={cn("h-6 w-6", compactAddDeck && "h-5 w-5")} />
                      <span className="text-ui-label font-medium">Add deck</span>
                    </button>
                  </div>

                  {filteredCollectionDecks.map((saved) => renderCollectionDeck(saved))}
                </div>
              )}

              {!deckCatalogPending && filteredCollectionDrafts.length > 0 && (
                <div className={cn("mt-4", filteredCollectionDecks.length > 0 && "border-t pt-4")}>
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="text-ui-label font-semibold text-muted-foreground uppercase tracking-wide">
                      Drafts
                    </span>
                    <span className="text-ui-meta text-muted-foreground">
                      ({filteredCollectionDrafts.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3">
                    {filteredCollectionDrafts.map((saved) => renderCollectionDeck(saved, true))}
                  </div>
                </div>
              )}

              {!deckCatalogPending && publishEnabled && signedIn && (
                <div className="mt-4 border-t pt-4">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="text-ui-label font-semibold uppercase tracking-wide text-muted-foreground">
                      Published in Community
                    </span>
                    {!publishedDecksLoading && (
                      <span className="text-ui-meta text-muted-foreground">
                        ({filteredPublishedDecks.length})
                      </span>
                    )}
                  </div>
                  {publishedDecksError ? (
                    <div className="flex flex-wrap items-center gap-2 text-ui-body text-destructive">
                      <span className="min-w-0 break-words">{publishedDecksError}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void refreshPublishedDecks()}
                      >
                        Retry
                      </Button>
                    </div>
                  ) : publishedDecksLoading && publishedDecks.length === 0 ? (
                    <p className="text-ui-meta text-muted-foreground">Loading published decks…</p>
                  ) : publishedDecks.length === 0 ? (
                    <div className="flex flex-wrap items-center gap-2 text-ui-body text-muted-foreground">
                      <span>
                        You haven’t published a deck yet. Use the share action on any deck.
                      </span>
                      <Button variant="outline" size="sm" onClick={() => navigate(ROUTES.HUB)}>
                        Browse Community
                      </Button>
                    </div>
                  ) : filteredPublishedDecks.length > 0 ? (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3">
                      {filteredPublishedDecks.map((deck) => (
                        <DeckHubEntryCard
                          key={deck.id}
                          entry={deck}
                          onOpen={() => setHubPreviewId(deck.id)}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-ui-body text-muted-foreground">
                      No published decks match your filters.
                    </p>
                  )}
                </div>
              )}

              {!deckCatalogPending && presetSavedDecks.length > 0 && (
                <div
                  className={cn(
                    "mt-4",
                    shortTouch && "mt-2",
                    (filteredCollectionDecks.length > 0 || filteredCollectionDrafts.length > 0) &&
                      "border-t pt-4",
                  )}
                >
                  <div
                    className={cn("mb-3 flex flex-wrap items-center gap-2", shortTouch && "mb-2")}
                  >
                    <span className="text-ui-label font-semibold uppercase tracking-wide text-muted-foreground">
                      Starter Decks
                    </span>
                    <span className="text-ui-meta text-muted-foreground">
                      ({presetSavedDecks.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3">
                    {presetSavedDecks.map((s) => (
                      <DeckGridCard
                        key={s.id}
                        deck={s}
                        readOnly
                        onOpen={() => handleOpenPreset(s.deck)}
                        onPlay={() => quickPlaytest(s.deck)}
                        onPlaytest={() => quickPlaytest(s.deck)}
                        onViewInHub={
                          hubEnabled
                            ? () =>
                                navigate(
                                  `${ROUTES.HUB}?deck=${encodeURIComponent(s.deck.id ?? s.deck.name)}&source=presets`,
                                )
                            : undefined
                        }
                        badge="Official preset"
                        engines={presetEnginesBySavedId.get(s.id)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {!deckCatalogPending &&
                filteredCollectionDecks.length === 0 &&
                filteredCollectionDrafts.length === 0 &&
                presetSavedDecks.length === 0 &&
                collectionDecks.length > 0 && (
                  <p className="col-span-full pt-6 text-center text-ui-body text-muted-foreground">
                    No decks match your filters.
                  </p>
                )}
            </div>
          </ScrollArea>
        </div>

        <NewDeckChoiceDialog
          open={choiceDialogOpen}
          onOpenChange={setChoiceDialogOpen}
          onImport={() => {
            setChoiceDialogOpen(false);
            setImportDialogOpen(true);
          }}
          onFromScratch={() => {
            setChoiceDialogOpen(false);
            handleNewDeck();
          }}
        />

        <DeckTextWorkspace
          open={importDialogOpen}
          onOpenChange={setImportDialogOpen}
          onImport={handleTextImport}
        />

        {hubEnabled && (
          <HubDeckPreviewDialog
            deckId={hubPreviewId}
            onClose={() => setHubPreviewId(null)}
            onViewSnapshot={() => setView("editor")}
          />
        )}

        {publishEnabled && publishingDeck && (
          <PublishDeckDialog
            open
            onOpenChange={(open) => {
              if (!open) {
                setPublishingDeck(null);
                if (routeState?.resumePublishDeck) {
                  navigate(`${location.pathname}${location.search}`, { replace: true });
                }
              }
            }}
            deck={publishingDeck.deck}
            localDeckId={publishingDeck.localDeckId}
          />
        )}

        <Dialog
          open={renamingId !== null}
          onOpenChange={(open) => {
            if (!open) setRenamingId(null);
          }}
        >
          <DialogContent className="max-w-sm overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Rename Deck</DialogTitle>
            </DialogHeader>
            <Input
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") confirmRename();
              }}
              placeholder={`Deck name`}
              autoFocus
            />
            <DialogFooter className="gap-2">
              <Button variant="ghost" size="sm" onClick={() => setRenamingId(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={confirmRename}
                disabled={!renameInput.trim()}
              >
                Rename
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={deletingAccountDeck !== null}
          onOpenChange={(open) => {
            if (!open && !deletingAccountBusy) setDeletingAccountDeck(null);
          }}
        >
          <DialogContent className="max-w-sm overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Remove account deck</DialogTitle>
              <DialogDescription>
                “{deletingAccountDeck?.deck.name}” and all its versions will be permanently removed
                from your account on every device. Publications of it in Community stay online.
                {deletingPaper && " This also returns all assigned copies to your collection."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={deletingAccountBusy}
                onClick={() => setDeletingAccountDeck(null)}
              >
                Keep deck
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={deletingAccountBusy || (deletingPaper && !canChangePaper)}
                onClick={() => void confirmDeleteAccountDeck()}
              >
                {deletingAccountBusy ? `Removing\u2026` : `Remove deck`}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={detectDeckCollision}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setDraggedCards([])}
      >
        <div
          ref={workspaceRef}
          onPointerMove={(event) => {
            if (event.pointerType === "mouse") trackComboPointer(event.target);
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") trackComboPointer(null);
          }}
          className="@container/deck-workspace relative grid h-full min-h-0 w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)] overflow-hidden [--deck-editor-preview-tab-width:2rem] touch:[--deck-editor-preview-tab-width:2.75rem]"
        >
          <div className="@container/deck-panes grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)] [--deck-browse-width:min(35cqw,36rem,calc(100cqw-56rem))]">
            <div
              className={cn(
                "col-start-1 row-start-1 min-h-0 min-w-0",
                searchVisible && "hidden xl:@deck-browse-dock/deck-panes:block",
              )}
            >
              <DeckBuilder
                key={editorSessionId}
                editListText={activeTextEdit?.initialText ?? null}
                textDraftDirty={textDraftDirty}
                onEditListChange={changeTextEdit}
                onTextDirtyChange={onTextDirtyChange}
                previewComboId={activeComboPreview?.combo.id}
                onPreviewCombo={showComboPreview}
                onSelectionChange={(selectedCards) => {
                  selectedCardsRef.current = selectedCards;
                }}
                onOpenSearch={isReadOnly ? undefined : openCardSearch}
                onReplaceCard={openCardReplacement}
                onToggleSearch={
                  isReadOnly ? undefined : () => (showSearch ? closeCardSearch() : openCardSearch())
                }
                searchOpen={showSearch}
                searchTriggerRef={searchTriggerRef}
                onReadOnlyDeckImported={(id) => {
                  restoredParamRef.current = id;
                  setStateView("editor");
                  setSearchParams({ deck: id }, { replace: true, state: { directToEditor: true } });
                }}
                previewController={previewController}
                onTogglePreview={togglePreview}
                onDeckDeleted={() => {
                  setComboPreview(null);
                  setCardBrowser(null);
                  setStateView("list");
                  navigate(ROUTES.DECK_EDITOR, { replace: true, state: null });
                }}
                resumedPublication={
                  publishEnabled && routeState?.resumeCurrentPublish ? routePublishingDeck : null
                }
                onResumedPublicationClose={() =>
                  navigate(`${location.pathname}${location.search}`, {
                    replace: true,
                    state: { directToEditor: true },
                  })
                }
              />
            </div>
            {activeBrowser && !isReadOnly && (
              <CardBrowseDock
                dockRef={searchDockRef}
                paneRef={searchRef}
                open={showSearch}
                visible={searchVisible}
              >
                <CardSearch
                  key={editorSessionId}
                  onClose={closeCardSearch}
                  previewController={previewController}
                  focusSignal={activeBrowser.focusSignal}
                  replacement={activeBrowser.replacement}
                  onCancelReplacement={openCardSearch}
                />
              </CardBrowseDock>
            )}
          </div>
          <div
            ref={previewDockRef}
            className={cn(
              "col-start-2 row-start-1 min-h-0 min-w-0 lg:w-max lg:overflow-clip",
              !showCompactPreview && "max-lg:hidden",
              showCompactPreview &&
                previewPresent &&
                "max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:max-w-full",
              comboOpen && "max-lg:z-60",
            )}
          >
            <CardPreviewRail
              expandedRef={previewRef}
              expandedInert={previewClosing}
              preview={previewController}
              collapsed={!previewPresent}
              onCollapsedChange={setPreviewCollapsedValue}
              className={cn(
                showCompactPreview && "max-lg:max-w-full max-lg:bg-card",
                comboOpen && "lg:max-w-[calc(100cqw-20rem)]",
              )}
              emptyMessage={
                activeTextEdit ? "Move the cursor to a card line to preview" : undefined
              }
              content={
                activeComboPreview
                  ? {
                      columns: comboPreviewColumns,
                      render: (cardWidth) => (
                        <ComboPreview
                          key={activeComboPreview.combo.id}
                          combo={activeComboPreview.combo}
                          suggested={activeComboPreview.suggested}
                          cardWidth={cardWidth}
                        />
                      ),
                    }
                  : undefined
              }
              renderDetails={(card) => <PreviewCardInfo card={card} />}
            />
          </div>
        </div>

        {draggedCards.length > 0 && (
          <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-area-inset-top)+4rem)] z-[80] flex justify-center px-4">
            <div className="pointer-events-auto flex max-h-[50dvh] min-w-0 max-w-5xl flex-wrap gap-2 overflow-y-auto rounded-xl border bg-popover/95 p-3 shadow-2xl backdrop-blur-md">
              <DragTrayTarget id={DRAG_TRAY_MAIN} label={`Main deck`} icon={Layers} />
              <DragTrayTarget id={DRAG_TRAY_SIDE} label={`Sideboard`} icon={Layers} />
              <DragTrayTarget id={DRAG_TRAY_MAYBE} label={`Maybeboard`} icon={HelpCircle} />
              {(currentDeck.customTags ?? []).map((tag) => (
                <DragTrayTarget
                  key={tag}
                  id={`${DRAG_TRAY_TAG_PREFIX}${tag}`}
                  label={tag}
                  icon={Bookmark}
                />
              ))}
              <DragTrayTarget id={DRAG_TRAY_NEW_TAG} label={`New tag`} icon={Plus} />
            </div>
          </div>
        )}

        <DragOverlay>
          {draggedCards.length > 0 && (
            <div className="relative h-36 w-36 pointer-events-none">
              {draggedCards.slice(0, 5).map((card, index) => {
                const visibleCards = Math.min(draggedCards.length, 5);
                const center = (visibleCards - 1) / 2;
                return (
                  <div
                    key={card.identity.id}
                    className="absolute left-5 top-1 w-24 origin-bottom shadow-2xl transition-transform motion-reduce:transition-none"
                    style={{
                      transform: `translateX(${(index - center) * 13}px) translateY(${Math.abs(index - center) * 3}px) rotate(${(index - center) * 7}deg)`,
                      zIndex: index + 1,
                    }}
                  >
                    <CardThumbnail card={card} />
                  </div>
                );
              })}
              {draggedCards.length > 1 && (
                <div className="absolute right-0 top-0 z-20 flex min-h-7 min-w-7 items-center justify-center rounded-full bg-primary px-2 text-ui-meta font-bold text-primary-foreground shadow-lg">
                  {draggedCards.length}
                </div>
              )}
              <div className="absolute -bottom-2 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border bg-popover/95 px-2 py-1 text-ui-meta font-medium shadow">
                Moving {draggedCards.length} card{draggedCards.length === 1 ? "" : "s"}
              </div>
            </div>
          )}
        </DragOverlay>
      </DndContext>

      <Dialog open={newTagDropOpen} onOpenChange={setNewTagDropOpen}>
        <DialogContent className="max-w-sm overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create tag</DialogTitle>
            <DialogDescription>
              Create a reusable tag and add the dropped cards to it.
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={newTagName}
            placeholder={`Ramp, removal, combo\u2026`}
            onChange={(event) => setNewTagName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !newTagName.trim()) return;
              createDroppedTag();
            }}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNewTagDropOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!newTagName.trim()} onClick={createDroppedTag}>
              Create tag
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {showBackConfirm && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto bg-overlay/50 p-4 backdrop-blur-sm">
          <div className="max-h-full min-w-0 max-w-sm space-y-4 overflow-y-auto rounded-xl border bg-card p-6 shadow-xl">
            <h3 className="text-lg font-semibold">Unsaved Changes</h3>
            <p className="text-ui-body text-muted-foreground">
              {textDraftDirty
                ? "You have unapplied changes to the deck list. Do you want to go back without saving?"
                : "You have unsaved changes to your deck. Do you want to go back without saving?"}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowBackConfirm(false)}>
                Stay
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  if (hasUnsavedChanges) revertDeckToLastSaved();
                  setShowBackConfirm(false);
                  returnToDeckList();
                }}
              >
                Leave Without Saving
              </Button>
            </div>
          </div>
        </div>
      )}

      {blocker.state === "blocked" && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto bg-overlay/50 p-4 backdrop-blur-sm">
          <div className="max-h-full min-w-0 max-w-sm space-y-4 overflow-y-auto rounded-xl border bg-card p-6 shadow-xl">
            <h3 className="text-lg font-semibold">Unsaved Changes</h3>
            <p className="text-ui-body text-muted-foreground">
              {textDraftDirty
                ? "You have unapplied changes to the deck list. Do you want to leave without saving?"
                : "You have unsaved changes to your deck. Do you want to leave without saving?"}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => blocker.reset()}>
                Stay
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  if (hasUnsavedChanges) revertDeckToLastSaved();
                  setTextEdit(null);
                  blocker.proceed();
                }}
              >
                Leave Without Saving
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
