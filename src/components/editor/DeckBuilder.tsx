import { useDeckStore } from "@/stores/useDeckStore";
import { useNavigate } from "react-router-dom";
import { useAccountDecksStore } from "@/stores/useAccountDecksStore";
import { useAuthStore } from "@/stores/useAuthStore";
import { fetchAccountDeck, HubRequestError } from "@/api/hub";
import { scryfallCardKey } from "@/api/scryfall";
import { useGameDevStore } from "@/stores/useGameDevStore";
import { PublishDeckDialog } from "@/components/deck/PublishDeckDialog";
import { useKeybindings } from "@/hooks/useKeybindings";
import { registerEscapeHandler } from "@/lib/escapeKey";
import { useIsShortScreen, useIsTouch } from "@/hooks/useBreakpoints";
import { Button } from "@/components/ui/button";
import { CardCustomizerModal } from "./CardCustomizerModal";
import { Input } from "@/components/ui/input";
import { X, Save, Search, Plus, Loader2, Bookmark, LibraryBig, ArrowUp } from "lucide-react";
import { useState, useRef, useEffect, useCallback, useMemo, useDeferredValue } from "react";
import type { ComponentProps, RefObject } from "react";
import { toast } from "sonner";
import { showAccountSaveNudge } from "@/components/auth/accountSaveNudge";
import type { DeckCard, DeckCardIdentity } from "@/protocol/deck";
import type { CardDto } from "@/protocol/game";
import type { ScryfallCard } from "@/types/scryfall";
import type { ScryfallLanguage } from "@/i18n/locales";
import { localizedCardDetailsKey, type LocalizedCardDetails } from "@/lib/localizedCardDetails";
import type { EditorDeck } from "@/types/manabrew";
import { peekCard, useScryfallStore, type ScryfallCardLookup } from "@/stores/useScryfallStore";
import {
  deckCardToPreviewDto,
  frontFaceName,
  localizedDeckCardToPreviewDto,
  needsScryfallEnrichment,
  scryfallToDeckCard,
} from "@/lib/scryfall.utils";
import { DROP_ZONE, DEFAULT_DECK_NAME, ROUTES, STORAGE_KEYS } from "@/lib/constants";
import { parseDeckListText } from "@/lib/deckImport";
import { trackClientEvent } from "@/lib/clientAnalytics";
import { useDroppable } from "@dnd-kit/core";
import { cn } from "@/lib/utils";
import {
  getFormat,
  validateDeckSections,
  canHaveAnyNumberOf,
  isLegalCommander,
  canBePartners,
  canBePartnerCommander,
  canBeOathbreaker,
  canBeSignatureSpell,
  copyLimitFromText,
} from "@/lib/formats";
import { commanderSlotFor } from "./deckEditor.utils";
import { CardContextMenu, CardMenuButton, DeckListView } from "./DeckListView";
import { CollectionOwnershipTooltip } from "./CollectionOwnershipTooltip";
import { DeckHero } from "./DeckHero";
import type { CardPreviewController } from "@/hooks/useCardPreview";
import { CardDetailModal } from "./CardDetailModal";
import { DeckLabelsModal } from "./DeckLabelsModal";
import { DeckValidationPanel } from "./DeckValidationPanel";
import { useDeckAnalysis } from "@/hooks/useDeckAnalysis";
import { useDeckRoles } from "@/hooks/useDeckRoles";
import { isFeatureEnabled } from "@/featureFlags";
import { useDeckSelection } from "./useDeckSelection";
import {
  type CardGroup,
  type ViewMode,
  type GroupByMode,
  type SortMode,
  CMC_BUCKET_LABELS,
  cmcBucketIndex,
  groupCards,
  computeGroupedSections,
  computeGroupedStackColumns,
  sortCardGroups,
  DEFAULT_CARD_SIZE,
} from "./deckBuilder.utils";
import { exportEditableDeckList, exportToArena, exportWithPrintings } from "./deckExport";
import { deckShareLink } from "@/lib/deckShareLink";
import { TokenSection } from "./TokenSection";
import { useDerivedTokens, mergeDerivedAndCustomized } from "@/hooks/useDerivedTokens";
import {
  buildDeckSnapshot,
  setUnsavedState,
  setLastSavedDeckRef,
} from "./deckBuilder.unsavedChanges";
import { useUnsupportedCards } from "@/hooks/useUnsupportedCards";
import { useCardPool } from "@/hooks/useCardPool";
import { CommanderSlots } from "./CommanderSlots";
import { DeckTextWorkspace } from "./DeckTextWorkspace";
import { useDeckTextImportIntoCurrent, useDeckTextReplaceCurrent } from "./useDeckTextImport";
import {
  executeDeckEdit,
  redoDeckEdit,
  rebaseDeckHistory,
  resetDeckHistory,
  undoDeckEdit,
} from "./deckEditor.history";
import { DeckHistoryControls } from "./DeckHistoryControls";
import { DeckViewControls } from "./DeckViewControls";
import { setAllDeckSectionsExpanded } from "./deckSectionExpansion";
import { DeckCommandPalette } from "./DeckCommandPalette";
import type { DeckEditorCommand } from "./deckEditor.commands";
import { DeckTagDialog } from "./DeckTagDialog";
import { matchesDeckQuery } from "./deckEditor.query";
import { DeckChangeSummary } from "./DeckChangeSummary";
import { DeckTagManagerDialog } from "./DeckTagManagerDialog";
import { BatchPrintingDialog } from "./BatchPrintingDialog";
import {
  moveCardCopies,
  moveSelectedCards,
  removeCard,
  removeCardCopies,
  removeSelectedCards,
  type DeckSourceZone,
  type EditableDeckZone,
} from "./deckEditor.actions";
import { DeckSelectionTray } from "./DeckSelectionTray";
import { DeckCheckpointsDialog } from "./DeckCheckpointsDialog";
import { SideboardPlansDialog } from "./SideboardPlansDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  collectionQuantityForName,
  deckOwnershipByName,
  type DeckOwnershipStatus,
} from "@/lib/collection";
import { paperReady, useCollectionStore } from "@/stores/useCollectionStore";
import { normalizeCardName } from "@/lib/gameChangers";
import { useDeckAnalysisStore } from "@/stores/useDeckAnalysisStore";
import { DeckInsightsPanel } from "./DeckInsightsPanel";
import { DeckEditorWelcome } from "./DeckEditorWelcome";
import { openDeckEditorWelcome } from "./deckEditorWelcome.actions";
import { EditorCollectionScope } from "./EditorCollectionScope";
import { DeckSaveConflictDialog } from "./DeckSaveConflictDialog";
import { DeckStatusSummary } from "./DeckStatusSummary";
import { PrintingOptimizerDialog } from "./PrintingOptimizerDialog";
import { DeckActionsMenu } from "./DeckActionsMenu";
function enrichmentKey(
  locale: ScryfallLanguage,
  name: string,
  setCode: string,
  cardNumber: string,
): string {
  return `${locale}::${name.toLowerCase()}::${setCode.toLowerCase()}::${cardNumber.toLowerCase()}`;
}

type DeckSyncState = "saved" | "saving" | "local" | "synced" | "failed";
export function DeckBuilder({
  onToggleSearch,
  onOpenSearch,
  onReplaceCard,
  searchOpen,
  searchTriggerRef,
  onTogglePreview,
  resumedPublication,
  onResumedPublicationClose,
  onSelectionChange,
  onReadOnlyDeckImported,
  previewController: preview,
  onDeckDeleted,
  editListText,
  onEditListChange,
  onTextDirtyChange,
  textDraftDirty,
  previewComboId,
  onPreviewCombo,
}: {
  onToggleSearch?: () => void;
  onOpenSearch?: () => void;
  onReplaceCard?: (card: DeckCard) => void;
  searchOpen?: boolean;
  searchTriggerRef?: RefObject<HTMLButtonElement | null>;
  onTogglePreview?: () => void;
  resumedPublication?: {
    deck: EditorDeck;
    localDeckId: string | null;
  } | null;
  onResumedPublicationClose?: () => void;
  onSelectionChange?: (selectedCards: ReadonlySet<string>) => void;
  onReadOnlyDeckImported?: (deckId: string) => void;
  previewController: CardPreviewController;
  onDeckDeleted?: () => void;
  editListText: string | null;
  onEditListChange: (text: string | null) => void;
  onTextDirtyChange: (dirty: boolean) => void;
  textDraftDirty: boolean;
  previewComboId?: string;
  onPreviewCombo: ComponentProps<typeof DeckInsightsPanel>["onPreviewCombo"];
}) {
  const navigate = useNavigate();
  const shortScreen = useIsShortScreen();
  const isTouch = useIsTouch();
  const shortTouch = shortScreen && isTouch;
  const hubEnabled = isFeatureEnabled("deckHub");
  const accountsEnabled = isFeatureEnabled("accounts");
  const publishEnabled = hubEnabled && accountsEnabled;
  const [customization, setCustomization] = useState<{ card: DeckCard; token: boolean } | null>(
    null,
  );
  const [detail, setDetail] = useState<{
    name: string;
    card: ScryfallCard | null;
    token: DeckCard | null;
    printing: DeckCardIdentity | null;
  } | null>(null);
  const [localizedDetailsResult, setLocalizedDetailsResult] = useState<{
    key: string;
    details: ReadonlyMap<string, LocalizedCardDetails | null>;
  }>(() => ({ key: "", details: new Map() }));
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const editingText = editListText !== null;
  const [isSaving, setIsSaving] = useState(false);
  const [syncState, setSyncState] = useState<DeckSyncState>("saved");
  const [saveConflict, setSaveConflict] = useState<Awaited<
    ReturnType<typeof fetchAccountDeck>
  > | null>(null);
  const conflictDeckRef = useRef<EditorDeck | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [tagDialogOpen, setTagDialogOpen] = useState(false);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  const [batchPrintingOpen, setBatchPrintingOpen] = useState(false);
  const [batchPrintingSelectionOnly, setBatchPrintingSelectionOnly] = useState(false);
  const [printingOptimizerOpen, setPrintingOptimizerOpen] = useState(false);
  const saveInFlightRef = useRef(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [checkpointsOpen, setCheckpointsOpen] = useState(false);
  const [sideboardPlansOpen, setSideboardPlansOpen] = useState(false);
  const isReadOnly = useDeckStore((s) => s.isReadOnly);
  const readOnlySource = useDeckStore((s) => s.readOnlySource);
  const importReadOnlyDeck = useDeckStore((s) => s.importReadOnlyDeck);
  const currentDeckId = useDeckStore((s) => s.currentDeckId);
  const editorSessionId = useDeckStore((s) => s.editorSessionId);
  const {
    currentDeck,
    savedDecks,
    addToMain,
    addToSide,
    clearDeck,
    saveCurrentDeck,
    saveDraft,
    addToMaybe,
    deleteSavedDeck,
    enrichDeckCards,
    setCommander,
    removeCommander,
    addCustomTag,
    removeCustomTag,
    tagCard,
    untagCard,
    setCoverCard,
    setStackPositions,
    resetTokenPrint,
    updateAccountDeckVersion,
    linkSavedDeckToAccount,
    loadAccountDeck,
  } = useDeckStore();
  function handleCustomize(card: DeckCard) {
    if (!isReadOnly) setCustomization({ card, token: false });
  }
  const allowIllegalDecks = useGameDevStore((s) => s.allowIllegalDecks);
  const importIntoCurrentDeck = useDeckTextImportIntoCurrent();
  const replaceCurrentDeckList = useDeckTextReplaceCurrent();
  const { dismiss, showSticky } = preview;
  const onTextPreviewCard = useCallback(
    (card: CardDto | null) => {
      if (card) showSticky(card);
      else dismiss();
    },
    [dismiss, showSticky],
  );
  const { selectedCards, toggleCard, rangeSelect, clearSelection, selectCards } =
    useDeckSelection();
  useEffect(() => {
    onSelectionChange?.(selectedCards);
  }, [onSelectionChange, selectedCards]);
  const derivedTokens = useDerivedTokens(currentDeck);
  const mergedTokens = useMemo(
    () => mergeDerivedAndCustomized(derivedTokens, currentDeck.tokens),
    [derivedTokens, currentDeck.tokens],
  );
  const [deckFilter, setDeckFilter] = useState("");
  const deferredDeckFilter = useDeferredValue(deckFilter);
  const [cmcFilter, setCmcFilter] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState({ id: 0, message: "" });
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [groupBy, setGroupBy] = useState<GroupByMode>("type");
  const [sortBy, setSortBy] = useState<SortMode>("mana-value");
  const [collectionFilter, setCollectionFilter] = useState<"all" | DeckOwnershipStatus>("all");
  const [lastSavedDeck, setLastSavedDeck] = useState<EditorDeck>(() => {
    setLastSavedDeckRef(currentDeck);
    return currentDeck;
  });
  const [confirmClear, setConfirmClear] = useState(false);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const editorRootRef = useRef<HTMLDivElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const analysisRef = useRef<HTMLElement>(null);
  const enrichedCardsRef = useRef(new Set<string>());
  const skipPresentationSaveRef = useRef(true);
  const presentationKey = currentDeckId ?? currentDeck.name.toLowerCase();
  useEffect(() => {
    skipPresentationSaveRef.current = true;
    try {
      const all = JSON.parse(
        localStorage.getItem(STORAGE_KEYS.DECK_EDITOR_PRESENTATION) ?? "{}",
      ) as Record<
        string,
        Partial<{
          viewMode: ViewMode;
          groupBy: GroupByMode;
          sortBy: SortMode;
          collectionFilter: "all" | DeckOwnershipStatus;
        }>
      >;
      const saved = all[presentationKey];
      setViewMode(saved?.viewMode ?? "list");
      setGroupBy(saved?.groupBy ?? "type");
      setSortBy(saved?.sortBy ?? "mana-value");
      setCollectionFilter(saved?.collectionFilter ?? "all");
    } catch {
      localStorage.removeItem(STORAGE_KEYS.DECK_EDITOR_PRESENTATION);
      setViewMode("list");
      setGroupBy("type");
      setSortBy("mana-value");
      setCollectionFilter("all");
    }
  }, [editorSessionId, presentationKey]);
  useEffect(() => {
    if (skipPresentationSaveRef.current) {
      skipPresentationSaveRef.current = false;
      return;
    }
    const all = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.DECK_EDITOR_PRESENTATION) ?? "{}",
    ) as Record<string, unknown>;
    all[presentationKey] = {
      viewMode,
      groupBy,
      sortBy,
      collectionFilter,
    };
    localStorage.setItem(STORAGE_KEYS.DECK_EDITOR_PRESENTATION, JSON.stringify(all));
  }, [collectionFilter, groupBy, presentationKey, sortBy, viewMode]);
  useKeybindings(
    editingText
      ? {}
      : {
          "deck-editor-focus-filter": () => {
            if (!editorRootRef.current?.getClientRects().length) return false;
            filterInputRef.current?.focus();
            filterInputRef.current?.select();
          },
          "deck-editor-toggle-search": () => (onToggleSearch ? onToggleSearch() : false),
          "deck-editor-save": () => void handleSave(),
          "deck-editor-export": () => handleExport(),
          "deck-editor-undo": undoDeckEdit,
          "deck-editor-redo": redoDeckEdit,
          "deck-editor-command-palette": () => setCommandPaletteOpen(true),
          "deck-editor-collapse-sections": () => setAllDeckSectionsExpanded(false),
          "deck-editor-expand-sections": () => setAllDeckSectionsExpanded(true),
          "deck-editor-next-section": () => jumpToNextEditorSection(),
          "deck-editor-tag-selection": () => {
            if (selectedCards.size > 0) setTagDialogOpen(true);
          },
          "deck-editor-select-all": () => selectAllDeckCards(),
          ...(selectedCards.size > 0
            ? { "deck-editor-copy-selection": () => void copySelectedCards() }
            : {}),
          "deck-editor-paste-cards": () => {
            if (importOpen) return false;
            void pasteCards();
          },
          "deck-editor-remove-selection": () => {
            if (selectedCards.size > 0 && !isReadOnly) handleRemoveSelected();
          },
          "deck-editor-move-main": () => {
            if (selectedCards.size > 0 && !isReadOnly) handleMoveSelectedToMain();
          },
          "deck-editor-move-side": () => {
            if (selectedCards.size > 0 && !isReadOnly) handleMoveSelectedToSide();
          },
          "deck-editor-move-maybe": () => {
            if (selectedCards.size > 0 && !isReadOnly) handleMoveSelectedToMaybe();
          },
          "deck-editor-remove-one-selection": () => {
            if (selectedCards.size > 0 && !isReadOnly) removeOneEachSelected();
          },
          "deck-editor-add-one-selection": () => {
            if (selectedCards.size > 0 && !isReadOnly) addOneEachSelected();
          },
        },
  );
  function jumpToNextEditorSection() {
    const scroll = editorScrollRef.current;
    const analysis = analysisRef.current;
    if (!scroll?.getClientRects().length || !analysis) return false;
    const atAnalysis =
      analysis.getBoundingClientRect().top <= scroll.getBoundingClientRect().top + 1;
    if (atAnalysis || scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1) {
      scrollToDeckCards();
    } else {
      analysis.scrollIntoView({ block: "start" });
      analysis.focus({ preventScroll: true });
    }
  }

  function scrollToDeckCards() {
    editorScrollRef.current?.scrollTo({ top: 0 });
    editorScrollRef.current?.focus({ preventScroll: true });
  }
  function showUnsupportedCards() {
    setCmcFilter(null);
    setCollectionFilter("all");
    setDeckFilter("is:unsupported");
    scrollToDeckCards();
  }
  function navigateToDeckStatus(target: "validation" | "unsupported" | "collection" | "budget") {
    if (target === "unsupported") {
      showUnsupportedCards();
      return;
    }
    const analysis = analysisRef.current;
    const destination =
      target === "validation"
        ? analysis
        : analysis?.querySelector<HTMLElement>(`[data-editor-insight='${target}']`);
    destination?.scrollIntoView({ block: "start" });
  }
  const supplementaryCards = useMemo(
    () => [
      ...(currentDeck.commanders ?? []),
      ...currentDeck.sideboard,
      ...(currentDeck.maybeboard ?? []),
      ...(currentDeck.attractions ?? []),
      ...(currentDeck.contraptions ?? []),
      ...(currentDeck.schemes ?? []),
      ...(currentDeck.planes ?? []),
    ],
    [
      currentDeck.commanders,
      currentDeck.sideboard,
      currentDeck.maybeboard,
      currentDeck.attractions,
      currentDeck.contraptions,
      currentDeck.schemes,
      currentDeck.planes,
    ],
  );
  const currentSnapshot = useMemo(() => buildDeckSnapshot(currentDeck), [currentDeck]);
  const lastSavedSnapshot = useMemo(() => buildDeckSnapshot(lastSavedDeck), [lastSavedDeck]);
  const accountSavedDeck = savedDecks.find((saved) => saved.id === currentDeckId);
  // Read-only presets can't be edited; background Scryfall enrichment mutates the
  // deck after the baseline snapshot, so never treat a preset as dirty.
  const hasUnsavedChanges = !isReadOnly && currentSnapshot !== lastSavedSnapshot;
  useEffect(() => {
    setLastSavedDeckRef(lastSavedDeck);
    setUnsavedState(lastSavedSnapshot, isReadOnly ? lastSavedSnapshot : currentSnapshot);
  }, [lastSavedDeck, lastSavedSnapshot, currentSnapshot, isReadOnly]);
  useEffect(() => {
    const savedDeck = useDeckStore.getState().currentDeck;
    const snapshot = buildDeckSnapshot(savedDeck);
    setLastSavedDeck(savedDeck);
    setSyncState("saved");
    setSaveConflict(null);
    conflictDeckRef.current = null;
    setUnsavedState(snapshot, snapshot);
    resetDeckHistory();
    return resetDeckHistory;
  }, [editorSessionId]);
  // Warn on navigation/tab close with unsaved changes
  useEffect(() => {
    if (!hasUnsavedChanges && !textDraftDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [hasUnsavedChanges, textDraftDirty]);
  useDeckAnalysis();
  useDeckRoles();
  const collectionQuantities = useCollectionStore((state) => state.quantities);
  const collectionVersion = useCollectionStore((state) => state.version);
  const canChangePaper = useCollectionStore(paperReady);
  const accountDeckId = isReadOnly ? undefined : accountSavedDeck?.accountDeckId;
  const paperDeckId = useCollectionStore((state) =>
    accountDeckId && state.paperDeckIds.includes(accountDeckId) ? accountDeckId : undefined,
  );
  const assignedCopies = useCollectionStore((state) =>
    paperDeckId
      ? state.assignments.reduce((n, row) => (row.deckId === paperDeckId ? n + row.quantity : n), 0)
      : 0,
  );
  const [disablingPaper, setDisablingPaper] = useState<{ id: string; version: number }>();
  async function changePaperDeck(enabled: boolean, version: number) {
    if (!accountDeckId) return;
    try {
      await useCollectionStore.getState().setPaperDeck(accountDeckId, enabled, version);
      toast.success(
        enabled
          ? "Paper deck enabled. Assign copies in Collection."
          : "Paper tracking off. All copies are available.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change paper tracking.");
    } finally {
      setDisablingPaper(undefined);
    }
  }
  const scryfallLocale = useScryfallStore((state) => state.locale);
  const localizedCards = useMemo(() => {
    const cards = [
      ...currentDeck.cards,
      ...currentDeck.sideboard,
      ...(currentDeck.maybeboard ?? []),
      ...(currentDeck.commanders ?? []),
      ...supplementaryCards,
    ];
    return [
      ...new Map(
        cards.map((card) => [
          localizedCardDetailsKey(scryfallLocale, card.identity.setCode, card.identity.cardNumber),
          card,
        ]),
      ).values(),
    ];
  }, [
    currentDeck.cards,
    currentDeck.sideboard,
    currentDeck.maybeboard,
    currentDeck.commanders,
    supplementaryCards,
    scryfallLocale,
  ]);
  const localizedDetailsKey = localizedCards
    .map((card) =>
      localizedCardDetailsKey(scryfallLocale, card.identity.setCode, card.identity.cardNumber),
    )
    .sort()
    .join("|");
  const localizedCardDetails =
    localizedDetailsResult.key === `${scryfallLocale}::${localizedDetailsKey}`
      ? localizedDetailsResult.details
      : new Map<string, LocalizedCardDetails | null>();
  const comboCardNames = useDeckAnalysisStore((state) => state.comboCardNames);
  const gameChangerNames = useDeckAnalysisStore((state) => state.gameChangerNames);
  const ownershipByName = useMemo(
    () =>
      deckOwnershipByName(collectionQuantities, [
        ...currentDeck.cards,
        ...(currentDeck.commanders ?? []),
        ...currentDeck.sideboard,
        ...(paperDeckId && currentDeck.companion ? [currentDeck.companion] : []),
      ]),
    [
      collectionQuantities,
      currentDeck.cards,
      currentDeck.commanders,
      currentDeck.sideboard,
      currentDeck.companion,
      paperDeckId,
    ],
  );
  useEffect(() => {
    let cancelled = false;
    if (localizedCards.length === 0 || scryfallLocale === "en") {
      useScryfallStore.getState().setActiveLocalizedCards([], scryfallLocale);
      return () => {
        cancelled = true;
      };
    }
    const activeLookups = localizedCards.map((card) => ({
      oracleId: card.identity.oracleId,
      name: card.identity.name,
      setCode: card.identity.setCode,
      collectorNumber: card.identity.cardNumber,
    }));
    useScryfallStore.getState().setActiveLocalizedCards(activeLookups, scryfallLocale);
    const store = useScryfallStore.getState();
    void store
      .getLocalizedCardDetails(activeLookups, scryfallLocale)
      .then((details) => {
        if (!cancelled)
          setLocalizedDetailsResult({
            key: `${scryfallLocale}::${localizedDetailsKey}`,
            details,
          });
      })
      .catch((error) => {
        console.warn("[DeckBuilder] Failed to load localized card details:", error);
      });
    return () => {
      cancelled = true;
      useScryfallStore.getState().setActiveLocalizedCards([], scryfallLocale);
    };
  }, [localizedCards, localizedDetailsKey, scryfallLocale]);
  const collectionGapCount = useMemo(
    () =>
      [...ownershipByName.values()].filter(
        (ownership) => ownership.status === "missing" || ownership.status === "partial",
      ).length,
    [ownershipByName],
  );
  const isCardOwned = useCallback(
    (card: DeckCard) => collectionQuantityForName(collectionQuantities, card.identity.name) > 0,
    [collectionQuantities],
  );
  const { setNodeRef: setMainDropRef, isOver: isOverMain } = useDroppable({ id: DROP_ZONE.MAIN });
  const { setNodeRef: setSideDropRef, isOver: isOverSide } = useDroppable({ id: DROP_ZONE.SIDE });
  const { setNodeRef: setMaybeDropRef, isOver: isOverMaybe } = useDroppable({
    id: DROP_ZONE.MAYBE,
  });
  useEffect(() => {
    const allCards = [...currentDeck.cards, ...supplementaryCards];
    const toFetch = allCards
      .filter((card) => {
        const key = enrichmentKey(
          scryfallLocale,
          card.identity.name,
          card.identity.setCode,
          card.identity.cardNumber,
        );
        return !enrichedCardsRef.current.has(key) && needsScryfallEnrichment(card, scryfallLocale);
      })
      .map((card) => ({
        name: card.identity.name,
        setCode: card.identity.setCode,
        collectorNumber: card.identity.cardNumber,
      }));
    if (toFetch.length === 0) return;
    const uniqueCards = [
      ...new Map(
        toFetch.map((card) => [
          scryfallCardKey(card.name, card.setCode, card.collectorNumber),
          card,
        ]),
      ).values(),
    ];
    uniqueCards.forEach((card) => {
      const key = enrichmentKey(scryfallLocale, card.name, card.setCode, card.collectorNumber);
      enrichedCardsRef.current.add(key);
    });
    useScryfallStore
      .getState()
      .fetchCardCollection(uniqueCards)
      .then((scryfallMap) => {
        const updates = new Map<string, Partial<DeckCard>>();
        for (const { name, setCode, collectorNumber } of uniqueCards) {
          const key = scryfallCardKey(name, setCode, collectorNumber);
          const sc = scryfallMap.get(key);
          if (
            !sc ||
            (setCode &&
              collectorNumber &&
              scryfallCardKey(name, sc.set, sc.collector_number) !== key)
          )
            continue;
          const { identity: _identity, ...update } = scryfallToDeckCard(sc);
          updates.set(key, update);
        }
        if (!updates.size) return;
        const before = useDeckStore.getState().currentDeck;
        enrichDeckCards(updates);
        rebaseDeckHistory(before, useDeckStore.getState().currentDeck);
      })
      .catch((err) => {
        console.warn("[DeckBuilder] Failed to enrich card images:", err);
      });
  }, [currentDeck.cards, supplementaryCards, enrichDeckCards, scryfallLocale]);
  useEffect(
    () =>
      registerEscapeHandler({
        priority: "selection",
        handle: (event) => {
          if (
            editingText ||
            selectedCards.size === 0 ||
            (event.target instanceof HTMLElement &&
              event.target.closest(
                "input, textarea, select, [contenteditable]:not([contenteditable=false])",
              ))
          )
            return false;
          clearSelection();
          editorScrollRef.current?.focus({ preventScroll: true });
          return true;
        },
      }),
    [clearSelection, editingText, selectedCards.size],
  );
  function bulkAction(message: string, edit: () => void) {
    executeDeckEdit(message, edit);
    clearSelection();
    window.setTimeout(() => editorScrollRef.current?.focus({ preventScroll: true }));
    setAnnouncement((current) => ({ id: current.id + 1, message }));
    toast.success(message);
  }
  const handleRemoveSelected = () =>
    bulkAction(`Removed ${selectedCards.size} cards`, () => removeSelectedCards(selectedCards));
  const handleMoveSelectedToSide = () =>
    bulkAction(`Moved ${selectedCards.size} cards to sideboard`, () =>
      moveSelectedCards(selectedCards, "side"),
    );
  const handleMoveSelectedToMain = () =>
    bulkAction(`Moved ${selectedCards.size} cards to main`, () =>
      moveSelectedCards(selectedCards, "main"),
    );
  const handleMoveSelectedToMaybe = () =>
    bulkAction(`Moved ${selectedCards.size} cards to maybeboard`, () =>
      moveSelectedCards(selectedCards, "maybe"),
    );
  function allDeckCards() {
    return [
      ...currentDeck.cards,
      ...currentDeck.sideboard,
      ...(currentDeck.maybeboard ?? []),
      ...(currentDeck.attractions ?? []),
      ...(currentDeck.contraptions ?? []),
      ...(currentDeck.schemes ?? []),
      ...(currentDeck.planes ?? []),
    ];
  }
  function selectAllDeckCards() {
    selectCards(
      allDeckCards().map((card) => card.identity.name),
      true,
    );
  }
  function selectEditableCards(cardNames: Iterable<string>) {
    const editableNames = new Set(allDeckCards().map((card) => card.identity.name.toLowerCase()));
    selectCards(
      [...cardNames].filter((name) => editableNames.has(name.toLowerCase())),
      true,
    );
  }
  async function copySelectedCards() {
    if (selectedCards.size === 0) return;
    const counts = new Map<string, number>();
    for (const card of allDeckCards()) {
      if (!selectedCards.has(card.identity.name.toLowerCase())) continue;
      counts.set(card.identity.name, (counts.get(card.identity.name) ?? 0) + 1);
    }
    try {
      await navigator.clipboard.writeText(
        [...counts].map(([name, count]) => `${count} ${name}`).join("\n"),
      );
      toast.success(`Copied ${counts.size} selected card${counts.size === 1 ? "" : "s"}`);
    } catch {
      toast.error(`Could not write selected cards to the clipboard`);
    }
  }
  async function pasteCards() {
    if (isReadOnly) return;
    try {
      const entries = parseDeckListText(await navigator.clipboard.readText());
      if (entries.length === 0) {
        toast.error(`Clipboard does not contain a recognized card list`);
        return;
      }
      await importIntoCurrentDeck(entries, "", undefined, () => undefined, "clipboard");
    } catch {
      toast.error(`Could not read cards from the clipboard`);
    }
  }
  function addOneEachSelected() {
    const store = useDeckStore.getState();
    const editableCards = [
      ...currentDeck.cards,
      ...currentDeck.sideboard,
      ...(currentDeck.maybeboard ?? []),
    ];
    let added = 0;
    executeDeckEdit(`Add one copy of selected cards`, () => {
      for (const name of selectedCards) {
        const card = editableCards.find(
          (candidate) => candidate.identity.name.toLowerCase() === name,
        );
        if (!card) continue;
        if (currentDeck.sideboard.includes(card)) store.addToSide(card);
        else if ((currentDeck.maybeboard ?? []).includes(card)) store.addToMaybe(card);
        else store.addToMain(card);
        added += 1;
      }
    });
    if (added > 0) toast.success(`Added one copy of ${added} cards`);
    if (added < selectedCards.size) {
      toast.warning(`Command-zone and special-section cards were not duplicated`);
    }
  }
  function removeOneEachSelected() {
    executeDeckEdit(`Removed one copy of ${selectedCards.size} cards`, () => {
      for (const name of selectedCards) {
        for (const zone of ["main", "side", "maybe", "special"] as const) {
          if (removeCardCopies(name, zone, "one") > 0) break;
        }
      }
    });
    toast.success(`Removed one copy of ${selectedCards.size} cards`);
  }
  const handleTagSelected = (tag: string) =>
    bulkAction(`Tagged ${selectedCards.size} cards with "${tag}"`, () => {
      for (const name of selectedCards) tagCard(name, tag);
    });
  const handleUntagSelected = (tag: string) =>
    bulkAction(`Untagged ${selectedCards.size} cards from "${tag}"`, () => {
      for (const name of selectedCards) untagCard(name, tag);
    });
  const handleCreateAndTagSelected = (tag: string) => {
    executeDeckEdit(`Create ${tag} and tag ${selectedCards.size} cards`, () => {
      addCustomTag(tag);
      for (const name of selectedCards) tagCard(name, tag);
    });
    clearSelection();
    toast.success(`Tagged cards with "${tag}"`);
  };
  const selectedCardTags = (() => {
    if (selectedCards.size === 0 || !currentDeck.cardTags) return [];
    const tags = new Set<string>();
    for (const name of selectedCards) {
      const cardTagList = currentDeck.cardTags[name];
      if (cardTagList) cardTagList.forEach((t) => tags.add(t));
    }
    return [...tags];
  })();
  const unsupportedNames = useUnsupportedCards(currentDeck);
  const editableUnsupportedNames = new Set(
    [...unsupportedNames].filter((name) =>
      allDeckCards().some((card) => card.identity.name.toLowerCase() === name.toLowerCase()),
    ),
  );
  const hasUnsupportedCards = unsupportedNames.size > 0;
  const deckFormat = getFormat(currentDeck.format ?? "standard");
  const deckCommanderName = currentDeck.commanders?.[0]?.identity.name;
  const cardPool = useCardPool([
    { input: { deck: currentDeck, commanderName: deckCommanderName }, format: deckFormat },
  ]);
  const deckValidation = useMemo(
    () =>
      deckFormat
        ? validateDeckSections(
            { deck: currentDeck, commanderName: deckCommanderName },
            deckFormat,
            cardPool,
          )
        : { legal: false, errors: [] as string[] },
    [currentDeck, deckCommanderName, deckFormat, cardPool],
  );
  const matchesFilters = useCallback(
    (c: DeckCard, section: "main" | "sideboard" | "maybeboard" | "special" = "main") => {
      const tags = currentDeck.cardTags?.[c.identity.name.toLowerCase()] ?? [];
      const ownership = ownershipByName.get(c.identity.name.toLowerCase())?.status ?? "missing";
      if (collectionFilter !== "all" && ownership !== collectionFilter) return false;
      if (
        !matchesDeckQuery(c, deferredDeckFilter, {
          tags,
          unsupported: unsupportedNames.has(c.identity.name),
          ownership,
          combo: comboCardNames.has(normalizeCardName(c.identity.name)),
          gameChanger: gameChangerNames.has(normalizeCardName(c.identity.name)),
          section,
        })
      )
        return false;
      if (cmcFilter !== null && cmcBucketIndex(c) !== cmcFilter) return false;
      return true;
    },
    [
      currentDeck.cardTags,
      deferredDeckFilter,
      unsupportedNames,
      cmcFilter,
      ownershipByName,
      collectionFilter,
      comboCardNames,
      gameChangerNames,
    ],
  );
  const hasActiveFilter =
    deckFilter.trim().length > 0 || cmcFilter !== null || collectionFilter !== "all";
  const applyFilters = useCallback(
    (cards: DeckCard[], section: "main" | "sideboard" | "maybeboard" | "special" = "main") =>
      hasActiveFilter ? cards.filter((card) => matchesFilters(card, section)) : cards,
    [hasActiveFilter, matchesFilters],
  );
  const filteredMain = useMemo(
    () => applyFilters(currentDeck.cards),
    [applyFilters, currentDeck.cards],
  );
  const { sectionGroups, otherGroups, sideGroups, maybeGroups, specialSections } = useMemo(() => {
    const groupedMain = computeGroupedSections(
      filteredMain,
      groupBy,
      currentDeck.customTags,
      currentDeck.cardTags,
    );
    const groupZone = (cards: DeckCard[], section: "sideboard" | "maybeboard" | "special") =>
      sortCardGroups(groupCards(applyFilters(cards, section)), sortBy, isCardOwned);
    return {
      sectionGroups: groupedMain.sections.map((section) => ({
        ...section,
        groups: sortCardGroups(section.groups, sortBy, isCardOwned),
      })),
      otherGroups: sortCardGroups(groupedMain.otherGroups, sortBy, isCardOwned),
      sideGroups: groupZone(currentDeck.sideboard, "sideboard"),
      maybeGroups: groupZone(currentDeck.maybeboard ?? [], "maybeboard"),
      specialSections: [
        {
          id: "attractions",
          label: `Attractions`,
          groups: groupZone(currentDeck.attractions ?? [], "special"),
        },
        {
          id: "contraptions",
          label: `Contraptions`,
          groups: groupZone(currentDeck.contraptions ?? [], "special"),
        },
        {
          id: "schemes",
          label: `Schemes`,
          groups: groupZone(currentDeck.schemes ?? [], "special"),
        },
        {
          id: "planes",
          label: `Planes`,
          groups: groupZone(currentDeck.planes ?? [], "special"),
        },
      ].filter((section) => section.groups.length > 0),
    };
  }, [
    applyFilters,
    currentDeck.attractions,
    currentDeck.cardTags,
    currentDeck.contraptions,
    currentDeck.customTags,
    currentDeck.maybeboard,
    currentDeck.planes,
    currentDeck.schemes,
    currentDeck.sideboard,
    filteredMain,
    groupBy,
    isCardOwned,
    sortBy,
  ]);
  const stackColsData = useMemo(
    () =>
      computeGroupedStackColumns(
        filteredMain,
        groupBy,
        currentDeck.customTags,
        currentDeck.cardTags,
      ).map((section) => ({
        ...section,
        groups: sortCardGroups(section.groups, sortBy, isCardOwned),
      })),
    [filteredMain, groupBy, sortBy, currentDeck.customTags, currentDeck.cardTags, isCardOwned],
  );
  function removeCopies(cardName: string, source: DeckSourceZone, quantity: "one" | "all") {
    executeDeckEdit(quantity === "one" ? `Remove one ${cardName}` : `Remove all ${cardName}`, () =>
      removeCardCopies(cardName, source, quantity),
    );
  }
  function handleRemoveCard(card: DeckCard, source: DeckSourceZone) {
    executeDeckEdit(`Remove one ${card.identity.name}`, () => removeCard(card, source));
  }
  function moveCopies(
    cardName: string,
    source: EditableDeckZone,
    destination: EditableDeckZone,
    quantity: "one" | "all",
  ) {
    let moved = 0;
    executeDeckEdit(`Move ${cardName} to ${destination}`, () => {
      moved = moveCardCopies(cardName, source, destination, quantity);
    });
    if (moved > 0) {
      const label = destination === "main" ? `main` : `${destination}board`;
      toast.success(`Moved ${moved} ${cardName} to ${label}`);
    }
  }
  function handleRemoveOneFromMain(cardName: string) {
    removeCopies(cardName, "main", "one");
  }
  function handleRemoveAllFromMain(cardName: string) {
    removeCopies(cardName, "main", "all");
  }
  function handleMoveOneToSide(cardName: string) {
    moveCopies(cardName, "main", "side", "one");
  }
  function handleMoveAllToSide(cardName: string) {
    moveCopies(cardName, "main", "side", "all");
  }
  function handleMoveOneToMaybe(cardName: string) {
    moveCopies(cardName, "main", "maybe", "one");
  }
  function handleMoveAllToMaybe(cardName: string) {
    moveCopies(cardName, "main", "maybe", "all");
  }
  function openDetail(
    lookup: ScryfallCardLookup,
    name: string,
    token: DeckCard | null,
    printing: DeckCardIdentity | null,
  ) {
    const store = useScryfallStore.getState();
    const request = { name, card: peekCard(store.cards, lookup), token, printing };
    setDetail(request);
    if (request.card) return;
    store
      .getCard(lookup)
      .then((sc) =>
        setDetail((current) => (current === request ? { ...request, card: sc.info } : current)),
      )
      .catch(() => {
        setDetail((current) => (current === request ? null : current));
        toast.error(`Could not fetch info for "${name}"`);
      });
  }
  function handleShowInfo(deckCard: DeckCard) {
    openDetail(
      {
        name: deckCard.identity.name,
        setCode: deckCard.identity.setCode,
        collectorNumber: deckCard.identity.cardNumber,
      },
      deckCard.identity.name,
      null,
      deckCard.identity,
    );
  }
  function handleShowTokenInfo(token: DeckCard) {
    openDetail(
      { setCode: token.identity.setCode, collectorNumber: token.identity.cardNumber },
      token.identity.name,
      token,
      null,
    );
  }
  function handleMoveOneFromSideToMain(cardName: string) {
    moveCopies(cardName, "side", "main", "one");
  }
  function handleMoveAllFromSideToMain(cardName: string) {
    moveCopies(cardName, "side", "main", "all");
  }
  function handleMoveOneFromSideToMaybe(cardName: string) {
    moveCopies(cardName, "side", "maybe", "one");
  }
  function handleMoveAllFromSideToMaybe(cardName: string) {
    moveCopies(cardName, "side", "maybe", "all");
  }
  function handleMoveOneFromMaybeToMain(cardName: string) {
    moveCopies(cardName, "maybe", "main", "one");
  }
  function handleMoveAllFromMaybeToMain(cardName: string) {
    moveCopies(cardName, "maybe", "main", "all");
  }
  function handleMoveOneFromMaybeToSide(cardName: string) {
    moveCopies(cardName, "maybe", "side", "one");
  }
  function handleMoveAllFromMaybeToSide(cardName: string) {
    moveCopies(cardName, "maybe", "side", "all");
  }
  function handleSetCommander(card: DeckCard) {
    if (currentDeck.format === "oathbreaker") {
      if (!canBeOathbreaker(card) && !canBeSignatureSpell(card)) {
        toast.warning(
          `"${card.identity.name}" is not a legal oathbreaker or signature spell — an oathbreaker must be a planeswalker, a signature spell an instant or sorcery`,
        );
        return;
      }
      executeDeckEdit(`Set ${card.identity.name} in the command zone`, () => setCommander(card));
      return;
    }
    if (!isLegalCommander(card, currentDeck.format)) {
      toast.warning(`"${card.identity.name}" is not a legal commander`);
      return;
    }
    const existing = currentDeck.commanders ?? [];
    if (existing.length >= 1 && !canBePartners(existing[0], card)) {
      // Incompatible pairing — explain why before the store silently replaces
      const existingHasPartner = canBePartnerCommander(existing[0]);
      const newHasPartner = canBePartnerCommander(card);
      if (!existingHasPartner && !newHasPartner) {
        toast.info(
          `"${existing[0].identity.name}" replaced — neither commander has a partner ability`,
        );
      } else if (!existingHasPartner) {
        toast.info(`"${existing[0].identity.name}" replaced — it doesn't have a partner ability`);
      } else if (!newHasPartner) {
        toast.info(
          `"${card.identity.name}" set as sole commander — it doesn't have a partner ability`,
        );
      } else {
        toast.info(
          `"${existing[0].identity.name}" replaced — "${card.identity.name}" must partner with a different card`,
        );
      }
    }
    executeDeckEdit(`Set ${card.identity.name} as commander`, () => setCommander(card));
  }
  function handleRemoveCommander(card?: DeckCard) {
    executeDeckEdit(
      card ? `Remove ${card.identity.name} from the command zone` : `Remove commander`,
      () => removeCommander(card),
    );
  }
  function isAtCopyLimit(cardName: string): boolean {
    if (allowIllegalDecks) return false;
    const format = getFormat(currentDeck.format ?? "standard");
    if (!format) return false;
    const copies = currentDeck.cards.filter((c) => c.identity.name === cardName);
    if (copies.length === 0) return false;
    if (canHaveAnyNumberOf(copies[0])) return false;
    const limit = copyLimitFromText(copies[0].text) ?? format.deckRules.maxCopies;
    return copies.length >= limit;
  }
  function handleAddOneToMain(group: CardGroup) {
    if (isAtCopyLimit(group.card.identity.name)) {
      const format = getFormat(currentDeck.format ?? "standard");
      const formatName = format?.name ?? currentDeck.format ?? `this format`;
      toast.error(
        `Max ${format?.deckRules.maxCopies ?? 0} copies of "${group.card.identity.name}" allowed in ${formatName}`,
      );
      return;
    }
    executeDeckEdit(`Add ${group.card.identity.name}`, () => addToMain(group.card));
  }
  function handleAddOneToMainByName(cardName: string) {
    if (isAtCopyLimit(cardName)) {
      const format = getFormat(currentDeck.format ?? "standard");
      const formatName = format?.name ?? currentDeck.format ?? `this format`;
      toast.error(
        `Max ${format?.deckRules.maxCopies ?? 0} copies of "${cardName}" allowed in ${formatName}`,
      );
      return;
    }
    const existing = currentDeck.cards.find((c) => c.identity.name === cardName);
    if (existing) {
      executeDeckEdit(`Add ${cardName}`, () => addToMain(existing));
    }
  }
  function handleExport() {
    const text = exportToArena(currentDeck);
    navigator.clipboard.writeText(text).then(() => {
      trackClientEvent("feature_used", { feature: "deck_export" });
      toast.success(`Deck copied to clipboard`);
    });
  }
  function handleExactExport() {
    navigator.clipboard
      .writeText(exportWithPrintings(currentDeck))
      .then(() => {
        trackClientEvent("feature_used", { feature: "deck_export" });
        toast.success(`Exact printings copied to clipboard`);
      })
      .catch(() => toast.error(`Could not write to the clipboard`));
  }
  async function handleShareLink() {
    try {
      await navigator.clipboard.writeText(deckShareLink(currentDeck));
      trackClientEvent("feature_used", { feature: "deck_export" });
      toast.success("Play link copied");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not copy the play link.");
    }
  }
  function openEditList() {
    onEditListChange(exportEditableDeckList(currentDeck));
  }
  async function handleSave(deckOverride?: EditorDeck, quiet = false) {
    if (saveInFlightRef.current) return;
    const sourceDeck = deckOverride ?? currentDeck;
    const normalizedName = sourceDeck.name.trim();
    if (!normalizedName) {
      toast.error(`Give this deck a name before saving`);
      return;
    }
    // A full save always clears the draft flag; keeping it here used to leak
    // `draft: true` into the account snapshot, which then re-infected the
    // local copy via the server echo and left the deck stuck in Drafts.
    const deckToSave = { ...sourceDeck, name: normalizedName, draft: undefined };
    if (normalizedName !== sourceDeck.name) useDeckStore.getState().setDeckName(normalizedName);
    saveInFlightRef.current = true;
    setIsSaving(true);
    setSyncState("saving");
    try {
      const saved = savedDecks.find((candidate) => candidate.id === currentDeckId);
      saveCurrentDeck();
      const snapshot = buildDeckSnapshot(deckToSave);
      setLastSavedDeck(deckToSave);
      setUnsavedState(snapshot, snapshot);
      if (accountsEnabled && saved?.accountDeckId && saved.accountVersionNo) {
        const detail = await useAccountDecksStore
          .getState()
          .save(saved.accountDeckId, saved.accountVersionNo, deckToSave);
        const latestDeck = useDeckStore.getState().currentDeck;
        const changedDuringSave = buildDeckSnapshot(latestDeck) !== snapshot;
        const beforeAccountUpdate = useDeckStore.getState().currentDeck;
        updateAccountDeckVersion(detail.id, detail.currentVersionNo, detail.deck as EditorDeck);
        if (changedDuringSave) useDeckStore.setState({ currentDeck: latestDeck });
        else rebaseDeckHistory(beforeAccountUpdate, useDeckStore.getState().currentDeck);
        setSyncState("synced");
        if (!quiet) toast.success("Saved to your account");
      } else {
        setSyncState("local");
        if (!quiet) showAccountSaveNudge();
      }
      if (!quiet && hasUnsupportedCards) {
        toast.warning(
          unsupportedNames.size === 1
            ? `Saved "${deckToSave.name}" — one card is unsupported by the Manabrew and Forge engines`
            : `Saved "${deckToSave.name}" — ${unsupportedNames.size} cards are unsupported by the Manabrew and Forge engines`,
        );
      } else if (!quiet && !deckValidation.legal) {
        const validationError = deckValidation.errors[0] ?? `deck is not legal in this format`;
        toast.warning(`Saved "${deckToSave.name}" — ${validationError}`);
      }
    } catch (error) {
      if (
        error instanceof HubRequestError &&
        error.status === 409 &&
        accountSavedDeck?.accountDeckId
      ) {
        conflictDeckRef.current = deckToSave;
        try {
          setSaveConflict(await fetchAccountDeck(accountSavedDeck.accountDeckId));
        } catch {
          setSyncState("failed");
          toast.error(`The account version could not be loaded. Your local copy is still saved.`);
        }
      } else {
        setSyncState("failed");
        if (!quiet) {
          toast.error(
            error instanceof Error
              ? `${error.message} Your local copy is still saved.`
              : `Account save failed. Your local copy is still saved.`,
          );
        }
      }
    } finally {
      saveInFlightRef.current = false;
      setIsSaving(false);
    }
  }
  async function resolveSaveConflict(action: "mine" | "account" | "copy") {
    if (!saveConflict || !conflictDeckRef.current) return;
    setIsSaving(true);
    setSyncState("saving");
    try {
      if (action === "mine") {
        const detail = await useAccountDecksStore
          .getState()
          .save(saveConflict.id, saveConflict.currentVersionNo, conflictDeckRef.current);
        const beforeAccountUpdate = useDeckStore.getState().currentDeck;
        updateAccountDeckVersion(detail.id, detail.currentVersionNo, detail.deck as EditorDeck);
        rebaseDeckHistory(beforeAccountUpdate, useDeckStore.getState().currentDeck);
      } else if (action === "account") {
        loadAccountDeck(
          saveConflict.id,
          saveConflict.currentVersionNo,
          saveConflict.deck as EditorDeck,
        );
      } else {
        const copy = await useAccountDecksStore.getState().create({
          ...conflictDeckRef.current,
          name: `${conflictDeckRef.current.name} copy`,
        });
        linkSavedDeckToAccount(
          currentDeckId,
          copy.id,
          copy.currentVersionNo,
          copy.deck as EditorDeck,
        );
      }
      const savedDeck = useDeckStore.getState().currentDeck;
      const snapshot = buildDeckSnapshot(savedDeck);
      setLastSavedDeck(savedDeck);
      setUnsavedState(snapshot, snapshot);
      setSyncState("synced");
      setSaveConflict(null);
      conflictDeckRef.current = null;
      toast.success(
        action === "copy" ? `Saved as a separate account deck` : `Deck conflict resolved`,
      );
    } catch (error) {
      setSyncState("failed");
      toast.error(error instanceof Error ? error.message : `Could not resolve the deck conflict`);
    } finally {
      setIsSaving(false);
    }
  }
  function handleSaveDraft() {
    saveDraft();
    const savedDeck = { ...currentDeck, draft: true };
    const snapshot = buildDeckSnapshot(savedDeck);
    setLastSavedDeck(savedDeck);
    setUnsavedState(snapshot, snapshot);
    if (hasUnsupportedCards) {
      toast.warning(
        unsupportedNames.size === 1
          ? `Saved "${currentDeck.name}" as draft — one card is unsupported by the Manabrew and Forge engines`
          : `Saved "${currentDeck.name}" as draft — ${unsupportedNames.size} cards are unsupported by the Manabrew and Forge engines`,
      );
    } else {
      toast.success(`Draft "${currentDeck.name}" saved`);
    }
  }
  async function handleDeleteCurrentDeck() {
    if (isDeleting) return;
    const deckId = useDeckStore.getState().currentDeckId;
    const saved = deckId ? savedDecks.find((candidate) => candidate.id === deckId) : undefined;
    setIsDeleting(true);
    try {
      if (saved?.accountDeckId) {
        await useAccountDecksStore
          .getState()
          .remove(
            saved.accountDeckId,
            paperDeckId === saved.accountDeckId ? collectionVersion : undefined,
          );
      }
      if (deckId) deleteSavedDeck(deckId);
      clearDeck();
      resetDeckHistory();
      setConfirmClear(false);
      const savedDeck: EditorDeck = {
        format: "standard",
        cards: [],
        sideboard: [],
        commanders: [],
        attractions: [],
        contraptions: [],
        schemes: [],
        planes: [],
        name: DEFAULT_DECK_NAME,
      };
      const snapshot = buildDeckSnapshot(savedDeck);
      setLastSavedDeck(savedDeck);
      setUnsavedState(snapshot, snapshot);
      toast.success(`Deck deleted`);
      onDeckDeleted?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Failed to delete deck`);
    } finally {
      setIsDeleting(false);
    }
  }
  /**
   * Unified card-selection handler passed down to DeckListView.
   * Plain click → toggle individual card (others stay selected).
   * Shift+click → select the range from the last-clicked card to this one.
   */
  function handleSelectCard(cardName: string, shiftKey: boolean) {
    if (shiftKey) {
      const orderedNames = new Set<string>();
      for (const c of currentDeck.commanders ?? []) orderedNames.add(c.identity.name);
      for (const s of sectionGroups)
        for (const g of s.groups) orderedNames.add(g.card.identity.name);
      for (const g of otherGroups) orderedNames.add(g.card.identity.name);
      for (const g of sideGroups) orderedNames.add(g.card.identity.name);
      for (const g of maybeGroups) orderedNames.add(g.card.identity.name);
      for (const section of specialSections)
        for (const g of section.groups) orderedNames.add(g.card.identity.name);
      rangeSelect(cardName, [...orderedNames]);
    } else {
      toggleCard(cardName);
    }
  }
  async function handleImportReadOnlyDeck() {
    if (saveInFlightRef.current) return;
    const importedName = currentDeck.name;
    let importedId: string | null;
    if (readOnlySource === "preset") {
      const auth = useAuthStore.getState();
      if (!accountsEnabled || auth.status !== "signedIn") {
        toast.error("Sign in to save starter decks to My Decks");
        return;
      }
      if (!currentDeck.id) {
        toast.error("This starter deck has no preset identifier");
        return;
      }
      saveInFlightRef.current = true;
      setIsSaving(true);
      try {
        const detail = await useAccountDecksStore.getState().forkPreset(currentDeck.id);
        if (
          useDeckStore.getState().editorSessionId !== editorSessionId ||
          useAuthStore.getState().account?.id !== auth.account?.id
        )
          return;
        importedId = loadAccountDeck(detail.id, detail.currentVersionNo, detail.deck as EditorDeck);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to save starter deck");
        return;
      } finally {
        saveInFlightRef.current = false;
        setIsSaving(false);
      }
    } else {
      importedId = importReadOnlyDeck();
    }
    if (!importedId) return;
    onReadOnlyDeckImported?.(importedId);
    toast.success(`Copied "${importedName}" to My Decks`);
  }
  const editorCommands: DeckEditorCommand[] = [
    {
      id: "save",
      label: `Save deck`,
      keywords: ["persist", "version"],
      disabled: isReadOnly || isSaving,
      disabledReason: isReadOnly ? "Read only" : isSaving ? "Saving" : undefined,
      run: () => void handleSave(),
    },
    {
      id: "import",
      label: `Import a card list`,
      keywords: ["paste", "add cards"],
      disabled: isReadOnly,
      disabledReason: isReadOnly ? "Read only" : undefined,
      run: () => setImportOpen(true),
    },
    {
      id: "edit-list",
      label: `Edit deck as text`,
      keywords: ["list", "text", "replace", "bulk"],
      disabled: isReadOnly,
      disabledReason: isReadOnly ? "Read only" : undefined,
      run: openEditList,
    },
    {
      id: "undo",
      label: `Undo last deck edit`,
      run: undoDeckEdit,
    },
    {
      id: "redo",
      label: `Redo last deck edit`,
      run: redoDeckEdit,
    },
    {
      id: "view-list",
      label: `Switch to list view`,
      run: () => setViewMode("list"),
    },
    {
      id: "view-grid",
      label: `Switch to grid view`,
      run: () => setViewMode("visual"),
    },
    {
      id: "view-stacks",
      label: `Switch to stack view`,
      run: () => setViewMode("stack"),
    },
    {
      id: "next-editor-section",
      label: `Jump to next editor section`,
      keywords: ["cycle", "scroll", "navigate"],
      run: () => jumpToNextEditorSection(),
    },
    {
      id: "collapse-sections",
      label: `Collapse all deck sections`,
      keywords: ["fold", "close", "hide"],
      run: () => setAllDeckSectionsExpanded(false),
    },
    {
      id: "expand-sections",
      label: `Expand all deck sections`,
      keywords: ["unfold", "open", "show"],
      run: () => setAllDeckSectionsExpanded(true),
    },
    {
      id: "group-type",
      label: `Group cards by type`,
      run: () => setGroupBy("type"),
    },
    {
      id: "group-mana",
      label: `Group cards by mana value`,
      run: () => setGroupBy("cmc"),
    },
    {
      id: "group-color",
      label: `Group cards by color`,
      run: () => setGroupBy("color"),
    },
    {
      id: "group-tags",
      label: `Group cards by custom tags`,
      run: () => setGroupBy("custom"),
    },
    {
      id: "sort-name",
      label: `Sort cards by name`,
      run: () => setSortBy("name"),
    },
    {
      id: "sort-mana",
      label: `Sort cards by mana value`,
      run: () => setSortBy("mana-value"),
    },
    {
      id: "sort-quantity",
      label: `Sort cards by quantity`,
      run: () => setSortBy("quantity"),
    },
    {
      id: "sort-owned",
      label: `Sort owned cards first`,
      run: () => setSortBy("owned"),
    },
    {
      id: "sort-not-owned",
      label: `Sort not owned cards first`,
      run: () => setSortBy("not-owned"),
    },
    {
      id: "view-collection-gaps",
      label: `Show collection gaps`,
      keywords: ["missing", "owned", "filter"],
      run: () => setCollectionFilter("missing"),
    },
    {
      id: "filter-partial-owned",
      label: `Show partially owned cards`,
      keywords: ["collection", "shortage", "filter"],
      run: () => setCollectionFilter("partial"),
    },
    {
      id: "filter-exact-printings",
      label: `Show exact printings owned`,
      keywords: ["collection", "printing", "filter"],
      run: () => setCollectionFilter("exact"),
    },
    {
      id: "editor-tour",
      label: `Open deck editor guide`,
      keywords: ["help", "learn", "what can I do", "onboarding"],
      run: openDeckEditorWelcome,
    },
    {
      id: "clear-filter",
      label: `Clear card filters`,
      keywords: ["show all", "reset search"],
      disabled: !deckFilter && cmcFilter === null,
      disabledReason: !deckFilter && cmcFilter === null ? "No active filters" : undefined,
      run: () => {
        setDeckFilter("");
        setCmcFilter(null);
      },
    },
    {
      id: "select-all",
      label: `Select all cards`,
      keywords: ["bulk", "multi select"],
      disabled: allDeckCards().length === 0,
      disabledReason: allDeckCards().length === 0 ? "Deck is empty" : undefined,
      run: selectAllDeckCards,
    },
    {
      id: "select-filtered",
      label: `Select cards matching current filters`,
      keywords: ["visible", "search", "bulk"],
      disabled: !deckFilter && cmcFilter === null,
      disabledReason: !deckFilter && cmcFilter === null ? "No active filters" : undefined,
      run: () =>
        selectCards(
          currentDeck.cards
            .filter((card) => matchesFilters(card))
            .map((card) => card.identity.name),
          true,
        ),
    },
    {
      id: "select-unsupported",
      label: `Select unsupported cards`,
      keywords: ["engine", "warning", "bulk"],
      disabled: editableUnsupportedNames.size === 0,
      disabledReason:
        editableUnsupportedNames.size === 0 ? `No editable unsupported cards` : undefined,
      run: () => selectEditableCards(editableUnsupportedNames),
    },
    ...(currentDeck.customTags ?? []).map(
      (tag): DeckEditorCommand => ({
        id: `select-tag-${tag}`,
        label: `Select cards tagged ${tag}`,
        keywords: ["group", "role", "bulk"],
        run: () =>
          selectEditableCards(
            Object.entries(currentDeck.cardTags ?? {})
              .filter(([, tags]) => tags.includes(tag))
              .map(([name]) => name),
          ),
      }),
    ),
    {
      id: "toggle-search",
      label: "Toggle Browse cards",
      keywords: ["find", "scryfall"],
      disabled: !onToggleSearch,
      run: () => onToggleSearch?.(),
    },
    {
      id: "toggle-preview",
      label: `Toggle card preview panel`,
      keywords: ["inspector", "details"],
      disabled: !onTogglePreview,
      run: () => onTogglePreview?.(),
    },
    {
      id: "export",
      label: `Copy deck list`,
      keywords: ["export", "clipboard"],
      run: handleExport,
    },
    {
      id: "export-printings",
      label: `Copy deck with exact printings`,
      keywords: ["export", "moxfield", "archidekt", "foil", "sets"],
      run: handleExactExport,
    },
    {
      id: "share-link",
      label: "Copy play link",
      keywords: ["share", "url", "friend"],
      run: () => void handleShareLink(),
    },
    {
      id: "copy-selection",
      label: `Copy selected cards`,
      keywords: ["clipboard", "duplicate"],
      disabled: selectedCards.size === 0,
      disabledReason: selectedCards.size === 0 ? "No selection" : undefined,
      run: () => void copySelectedCards(),
    },
    {
      id: "paste-cards",
      label: `Paste cards into deck`,
      keywords: ["clipboard", "import"],
      disabled: isReadOnly,
      disabledReason: isReadOnly ? "Read only" : undefined,
      run: () => void pasteCards(),
    },
    {
      id: "labels",
      label: `Manage deck labels`,
      keywords: ["organize", "collection"],
      disabled: isReadOnly,
      disabledReason: isReadOnly ? "Read only" : undefined,
      run: () => setLabelsOpen(true),
    },
    {
      id: "remove-selection",
      label: `Remove selected cards`,
      disabled: selectedCards.size === 0 || isReadOnly,
      disabledReason: selectedCards.size === 0 ? "No selection" : "Read only",
      run: handleRemoveSelected,
    },
    {
      id: "tag-selection",
      label: `Tag selected cards`,
      keywords: ["group", "role", "organize"],
      disabled: selectedCards.size === 0 || isReadOnly,
      disabledReason: selectedCards.size === 0 ? "No selection" : "Read only",
      run: () => setTagDialogOpen(true),
    },
    {
      id: "move-selection-main",
      label: `Move selected cards to main deck`,
      disabled: selectedCards.size === 0 || isReadOnly,
      disabledReason: selectedCards.size === 0 ? "No selection" : "Read only",
      run: handleMoveSelectedToMain,
    },
    {
      id: "move-selection-side",
      label: `Move selected cards to sideboard`,
      disabled: selectedCards.size === 0 || isReadOnly,
      disabledReason: selectedCards.size === 0 ? "No selection" : "Read only",
      run: handleMoveSelectedToSide,
    },
    {
      id: "move-selection-maybe",
      label: `Move selected cards to maybeboard`,
      disabled: selectedCards.size === 0 || isReadOnly,
      disabledReason: selectedCards.size === 0 ? "No selection" : "Read only",
      run: handleMoveSelectedToMaybe,
    },
    {
      id: "add-selection-copy",
      label: `Add one copy of each selected card`,
      disabled: selectedCards.size === 0 || isReadOnly,
      disabledReason: selectedCards.size === 0 ? "No selection" : "Read only",
      run: addOneEachSelected,
    },
    {
      id: "remove-selection-copy",
      label: `Remove one copy of each selected card`,
      disabled: selectedCards.size === 0 || isReadOnly,
      disabledReason: selectedCards.size === 0 ? "No selection" : "Read only",
      run: removeOneEachSelected,
    },
    {
      id: "manage-tags",
      label: `Manage deck tags`,
      keywords: ["rename", "reorder", "delete", "groups"],
      disabled: isReadOnly,
      disabledReason: isReadOnly ? "Read only" : undefined,
      run: () => setTagManagerOpen(true),
    },
    {
      id: "batch-printings",
      label: `Change deck printings`,
      keywords: ["art", "edition", "set"],
      disabled: isReadOnly,
      disabledReason: isReadOnly ? "Read only" : undefined,
      run: () => {
        setBatchPrintingSelectionOnly(false);
        setBatchPrintingOpen(true);
      },
    },
    {
      id: "optimize-printings",
      label: `Optimize deck printings`,
      keywords: ["owned", "cheapest", "non-foil", "collection", "price"],
      disabled: isReadOnly,
      disabledReason: isReadOnly ? "Read only" : undefined,
      run: () => setPrintingOptimizerOpen(true),
    },
  ];
  const hasDeckCards = currentDeck.cards.length > 0 || supplementaryCards.length > 0;
  const saving = isSaving || syncState === "saving";
  const canSave = hasUnsavedChanges || currentDeck.draft;
  const saveStatus = saving
    ? "Saving…"
    : hasUnsavedChanges
      ? "Unsaved changes"
      : syncState === "local"
        ? "Saved locally"
        : syncState === "synced"
          ? "Synced"
          : syncState === "failed"
            ? "Sync failed"
            : currentDeck.draft
              ? "Draft"
              : "Saved";
  const commandZone = (
    <CommanderSlots
      key={`command-zone-${editorSessionId}`}
      cards={currentDeck.cards}
      commanders={currentDeck.commanders ?? []}
      format={currentDeck.format ?? "standard"}
      cardSize={DEFAULT_CARD_SIZE}
      viewMode={viewMode}
      readOnly={isReadOnly}
      onBrowseCommanders={onOpenSearch}
      onSetCommander={handleSetCommander}
      onShowInfo={handleShowInfo}
      onHover={(card, event) => {
        const details = localizedCardDetails.get(
          localizedCardDetailsKey(scryfallLocale, card.identity.setCode, card.identity.cardNumber),
        );
        preview.handleMouseEnter(
          details ? localizedDeckCardToPreviewDto(card, details) : deckCardToPreviewDto(card),
          event,
          { useDelay: true },
        );
      }}
      onLeave={preview.handleMouseLeave}
      contextMenuFor={(card, label) => {
        const name = card.identity.name;
        const isCover =
          currentDeck.coverCardName === name && (currentDeck.coverCardFace ?? 0) === 0;
        const isCoverBack = currentDeck.coverCardName === name && currentDeck.coverCardFace === 1;
        return {
          canCustomize: !isReadOnly,
          commanderLabel: label,
          customTags: currentDeck.customTags ?? [],
          appliedTags: currentDeck.cardTags?.[name.toLowerCase()] ?? [],
          isCover,
          isCoverBack,
          hasBackFace: !!card.backFace,
          onShowInfo: () => handleShowInfo(card),
          onRemoveCommander: () => handleRemoveCommander(card),
          onCustomize: () => handleCustomize(card),
          onSetCover: () => {
            executeDeckEdit(`Change deck cover`, () => setCoverCard(isCover ? undefined : name, 0));
            if (!isCover) useScryfallStore.getState().invalidateCard(name);
          },
          onSetCoverBack: () => {
            executeDeckEdit(`Change deck cover`, () =>
              setCoverCard(isCoverBack ? undefined : name, 1),
            );
            if (!isCoverBack) useScryfallStore.getState().invalidateCard(name);
          },
          onApplyTag: (tag) => {
            const isApplied = currentDeck.cardTags?.[name.toLowerCase()]?.includes(tag);
            executeDeckEdit(isApplied ? `Remove ${tag}` : `Apply ${tag}`, () => {
              if (isApplied) untagCard(name, tag);
              else tagCard(name, tag);
            });
          },
          onCreateTag: (tag) =>
            executeDeckEdit(`Create ${tag} tag`, () => {
              addCustomTag(tag);
              tagCard(name, tag);
            }),
        };
      }}
    />
  );
  return (
    <div ref={editorRootRef} className="deck-editor-root relative flex h-full w-full flex-col">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {selectedCards.size > 0
          ? `${selectedCards.size} card${selectedCards.size === 1 ? "" : "s"} selected`
          : `Selection cleared`}
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        <span key={announcement.id}>{announcement.message}</span>
      </div>
      {isReadOnly && (
        <div
          className={cn(
            "flex shrink-0 flex-wrap items-center gap-2 border-b border-warning/40 bg-warning/10 px-3 py-2",
            shortTouch && "flex-nowrap overflow-x-auto px-3 py-1",
          )}
        >
          <Bookmark className="h-3.5 w-3.5 text-warning shrink-0" />
          <span className="shrink-0 text-ui-meta font-semibold uppercase tracking-wide text-warning">
            {readOnlySource === "hub" ? `Hub snapshot — read only` : `Starter deck — read only`}
          </span>
          <span
            className={cn(
              "hidden min-w-0 flex-1 truncate text-ui-meta text-warning/70 sm:block",
              shortTouch && "sm:hidden",
            )}
          >
            Browse the cards below. Editing is locked.
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {hubEnabled && readOnlySource === "preset" && currentDeck.id && (
              <Button
                variant="outline"
                size="sm"
                className="touch:min-w-11 min-h-7 touch:min-h-11"
                onClick={() => {
                  if (!currentDeck.id) return;
                  navigate(
                    `${ROUTES.HUB}?deck=${encodeURIComponent(currentDeck.id)}&source=presets`,
                  );
                }}
              >
                <LibraryBig className="mr-1 h-3.5 w-3.5" />
                View in Community
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              className="touch:min-w-11 min-h-7 touch:min-h-11"
              disabled={isSaving}
              onClick={handleImportReadOnlyDeck}
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              Copy and edit
            </Button>
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="@container relative flex min-h-0 min-w-0 flex-1 flex-col">
          <DeckHero
            editingText={editingText}
            onNameCommit={(name) =>
              void handleSave({ ...useDeckStore.getState().currentDeck, name })
            }
            saveStatus={isReadOnly ? undefined : saveStatus}
            deckStatus={
              editingText ? null : (
                <DeckStatusSummary
                  paper={!!paperDeckId}
                  legalityErrors={deckValidation.errors.length}
                  unsupportedCards={unsupportedNames.size}
                  collectionGaps={collectionGapCount}
                  budgetTracked={currentDeck.editor?.budgetAmount !== undefined}
                  onNavigate={navigateToDeckStatus}
                />
              )
            }
            renderActions={(onEditPlaymat) =>
              !isReadOnly &&
              !editingText && (
                <div className="ml-auto flex shrink-0 items-center gap-1.5 @3xl:col-start-3 @3xl:row-start-1">
                  <DeckHistoryControls />
                  <Button
                    type="button"
                    variant={canSave && !saving ? "primary" : "ghost"}
                    size="sm"
                    disabled={saving || !canSave}
                    onClick={() => void handleSave()}
                  >
                    {saving ? (
                      <Loader2 className="size-3.5 motion-safe:animate-spin" />
                    ) : (
                      <Save className="hidden size-3.5 @sm:block" />
                    )}
                    Save
                  </Button>
                  <DeckActionsMenu
                    paper={!!paperDeckId}
                    paperDisabledReason={
                      !accountDeckId
                        ? "Save to your account first"
                        : !canChangePaper
                          ? "Sync your collection first"
                          : undefined
                    }
                    onPaperChange={
                      accountsEnabled
                        ? (enabled) => {
                            if (!enabled && paperDeckId && assignedCopies)
                              setDisablingPaper({ id: paperDeckId, version: collectionVersion });
                            else void changePaperDeck(enabled, collectionVersion);
                          }
                        : undefined
                    }
                    hasCards={hasDeckCards}
                    canPublish={currentDeck.cards.length > 0 || !!currentDeck.commanders?.length}
                    onEditText={openEditList}
                    onImport={() => setImportOpen(true)}
                    onExport={handleExport}
                    onExactExport={handleExactExport}
                    onShareLink={() => void handleShareLink()}
                    onDraft={handleSaveDraft}
                    onCheckpoints={() => setCheckpointsOpen(true)}
                    onLabels={() => setLabelsOpen(true)}
                    onTags={() => setTagManagerOpen(true)}
                    onPlaymat={onEditPlaymat}
                    onPrintings={() => {
                      setBatchPrintingSelectionOnly(false);
                      setBatchPrintingOpen(true);
                    }}
                    onOptimizePrintings={() => setPrintingOptimizerOpen(true)}
                    onPublish={publishEnabled ? () => setPublishOpen(true) : undefined}
                    onCommands={() => setCommandPaletteOpen(true)}
                    onGuide={openDeckEditorWelcome}
                    onDelete={() => setConfirmClear(true)}
                  />
                </div>
              )
            }
          >
            <div className={editingText ? "hidden" : "flex items-end gap-2 @3xl:flex-wrap"}>
              <div className="flex min-w-0 flex-1 flex-wrap items-end gap-2 @3xl:contents">
                <div className="relative min-w-32 max-w-64 flex-[1_1_12rem] @3xl:max-w-48 @3xl:basis-32">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    ref={filterInputRef}
                    className="min-h-8 border-transparent bg-muted pl-8 pr-9 shadow-none touch:pr-11"
                    aria-label="Filter deck"
                    placeholder="Filter deck…"
                    title="Filter by name or use tag:, type:, color:, section:, mv>=, is:owned, is:missing, is:partial, is:foil, is:combo, and - to negate"
                    value={deckFilter}
                    onChange={(event) => setDeckFilter(event.target.value)}
                  />
                  {deckFilter && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Clear deck filter"
                      className="absolute right-0 top-1/2 -translate-y-1/2"
                      onClick={() => setDeckFilter("")}
                    >
                      <X className="size-3.5" />
                    </Button>
                  )}
                </div>
                <DeckViewControls
                  groupBy={groupBy}
                  sortBy={sortBy}
                  viewMode={viewMode}
                  onGroupByChange={setGroupBy}
                  onSortByChange={setSortBy}
                  onViewModeChange={setViewMode}
                />
                {!isReadOnly && (
                  <DeckChangeSummary currentDeck={currentDeck} savedDeck={lastSavedDeck} />
                )}
                {cmcFilter !== null && (
                  <Button
                    type="button"
                    variant="selected"
                    size="sm"
                    title="Clear mana value filter"
                    onClick={() => setCmcFilter(null)}
                  >
                    {CMC_BUCKET_LABELS[cmcFilter]} mana <X className="size-3" />
                  </Button>
                )}
                {collectionFilter !== "all" && (
                  <Button
                    type="button"
                    variant="selected"
                    size="sm"
                    title="Clear collection filter"
                    onClick={() => setCollectionFilter("all")}
                  >
                    Collection: {collectionFilter.replace("-", " ")} <X className="size-3" />
                  </Button>
                )}
              </div>
              {onToggleSearch && (
                <Button
                  ref={searchTriggerRef}
                  type="button"
                  variant={searchOpen ? "selected" : "outline"}
                  size="sm"
                  className="ml-auto shrink-0"
                  aria-expanded={searchOpen}
                  onClick={onToggleSearch}
                >
                  <Plus
                    aria-hidden="true"
                    className={cn(
                      "size-4 motion-safe:transition-transform",
                      searchOpen && "rotate-45",
                    )}
                  />
                  {searchOpen ? "Close search" : "Add cards"}
                </Button>
              )}
            </div>
          </DeckHero>

          {editingText && (
            <DeckTextWorkspace
              open
              mode="edit"
              initialText={editListText}
              onOpenChange={(open) => {
                if (open) return;
                onEditListChange(null);
                requestAnimationFrame(() =>
                  editorScrollRef.current?.focus({ preventScroll: true }),
                );
              }}
              onTextDirtyChange={onTextDirtyChange}
              onPreviewCard={onTextPreviewCard}
              onImport={(...args) => {
                if (exportEditableDeckList(useDeckStore.getState().currentDeck) !== editListText) {
                  throw new Error("The deck list changed. Reopen Edit as text to review it again.");
                }
                return replaceCurrentDeckList(...args);
              }}
            />
          )}
          <EditorCollectionScope
            deckId={paperDeckId}
            preview={preview}
            disabled={isReadOnly || editingText}
            quantities={collectionQuantities}
            deckOwnership={ownershipByName}
          >
            <div
              ref={editorScrollRef}
              hidden={editingText}
              tabIndex={-1}
              aria-label="Deck and analysis"
              className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto xl:[scrollbar-gutter:stable]"
              onScroll={(event) => setShowBackToTop(event.currentTarget.scrollTop > 120)}
            >
              <div>
                {!isReadOnly && !hasDeckCards && (
                  <div className="border-b bg-muted/15 px-4 py-5">
                    <h2 className="font-serif text-xl font-bold">Start with a card or a list</h2>
                    <p className="mb-3 text-ui-body text-muted-foreground">
                      Use Add cards to browse or paste a list with any deck sections.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setImportOpen(true)}
                      >
                        Paste a list
                      </Button>
                    </div>
                  </div>
                )}
                {currentDeck.companion && (
                  <section className="mx-4 mb-4 rounded-lg border p-3">
                    <h3 className="mb-2 text-ui-label font-semibold">Companion</h3>
                    <CardContextMenu
                      card={currentDeck.companion}
                      count={1}
                      location="side"
                      canCustomize={!isReadOnly}
                      onShowInfo={() => handleShowInfo(currentDeck.companion!)}
                      onCustomize={
                        isReadOnly ? undefined : () => handleCustomize(currentDeck.companion!)
                      }
                    >
                      <div className="group flex items-center gap-2 rounded-md hover:bg-muted/40">
                        <button
                          type="button"
                          className="touch:min-w-11 touch:min-h-11 min-w-0 flex-1 truncate p-2 text-left text-ui-label focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => handleShowInfo(currentDeck.companion!)}
                        >
                          {currentDeck.companion.identity.name}
                        </button>
                        {paperDeckId && (
                          <CollectionOwnershipTooltip card={currentDeck.companion} surface="text" />
                        )}
                        <CardMenuButton />
                      </div>
                    </CardContextMenu>
                  </section>
                )}
                <div
                  ref={setMainDropRef}
                  className={cn("transition-colors", isOverMain && !isOverSide && "bg-primary/5")}
                >
                  <DeckListView
                    key={`deck-sections-${editorSessionId}`}
                    canCustomize={!isReadOnly}
                    onReplaceCard={isReadOnly ? undefined : onReplaceCard}
                    viewMode={viewMode}
                    cardSize={DEFAULT_CARD_SIZE}
                    commanders={currentDeck.commanders ?? []}
                    commandZone={commandZone}
                    tokensSection={
                      mergedTokens.length > 0 && (
                        <TokenSection
                          tokens={mergedTokens}
                          customizedTokens={currentDeck.tokens}
                          cardSize={DEFAULT_CARD_SIZE}
                          compact={viewMode === "stack"}
                          canCustomize={!isReadOnly}
                          onShowInfo={handleShowTokenInfo}
                          onCustomize={(card) => setCustomization({ card, token: true })}
                          onResetPrint={(token) =>
                            executeDeckEdit(`Reset ${token.identity.name} token printing`, () =>
                              resetTokenPrint(token),
                            )
                          }
                          onHover={(token, e) =>
                            preview.handleMouseEnter(deckCardToPreviewDto(token), e, {
                              useDelay: true,
                            })
                          }
                          onLeave={preview.handleMouseLeave}
                        />
                      )
                    }
                    onOpenSideboardPlans={
                      isReadOnly ? undefined : () => setSideboardPlansOpen(true)
                    }
                    deckFormat={currentDeck.format ?? "standard"}
                    mainSections={sectionGroups}
                    otherGroups={otherGroups}
                    sideboardGroups={sideGroups}
                    maybeboardGroups={maybeGroups}
                    localizedCardDetails={localizedCardDetails}
                    locale={scryfallLocale}
                    specialSections={specialSections}
                    stackColumns={stackColsData}
                    isOverSide={isOverSide}
                    setSideDropRef={setSideDropRef}
                    isOverMaybe={isOverMaybe}
                    setMaybeDropRef={setMaybeDropRef}
                    onAddOne={handleAddOneToMain}
                    onRemoveOne={(card) => handleRemoveCard(card, "main")}
                    onRemoveAll={handleRemoveAllFromMain}
                    onSetCommander={handleSetCommander}
                    onRemoveCommander={handleRemoveCommander}
                    onMoveOneToSide={handleMoveOneToSide}
                    onMoveAllToSide={handleMoveAllToSide}
                    onMoveOneToMaybe={handleMoveOneToMaybe}
                    onMoveAllToMaybe={handleMoveAllToMaybe}
                    onMoveOneFromSideToMain={handleMoveOneFromSideToMain}
                    onMoveAllFromSideToMain={handleMoveAllFromSideToMain}
                    onMoveOneFromSideToMaybe={handleMoveOneFromSideToMaybe}
                    onMoveAllFromSideToMaybe={handleMoveAllFromSideToMaybe}
                    onMoveOneFromMaybeToMain={handleMoveOneFromMaybeToMain}
                    onMoveAllFromMaybeToMain={handleMoveAllFromMaybeToMain}
                    onMoveOneFromMaybeToSide={handleMoveOneFromMaybeToSide}
                    onMoveAllFromMaybeToSide={handleMoveAllFromMaybeToSide}
                    onCustomize={handleCustomize}
                    onHover={(card, e, details) => {
                      const previewCard = deckCardToPreviewDto(card);
                      const localized = details
                        ? localizedDeckCardToPreviewDto(card, details)
                        : previewCard;
                      preview.handleMouseEnter(localized, e, { useDelay: true });
                    }}
                    onLeave={preview.handleMouseLeave}
                    onAddToSide={(card) =>
                      executeDeckEdit(`Add ${card.identity.name} to sideboard`, () =>
                        addToSide(card),
                      )
                    }
                    onRemoveFromSide={(card) => handleRemoveCard(card, "side")}
                    onAddToMaybe={(card) =>
                      executeDeckEdit(`Add ${card.identity.name} to maybeboard`, () =>
                        addToMaybe(card),
                      )
                    }
                    onRemoveFromMaybe={(card) => handleRemoveCard(card, "maybe")}
                    totalCards={currentDeck.cards.length + (currentDeck.commanders?.length ?? 0)}
                    customTags={currentDeck.customTags}
                    cardTags={currentDeck.cardTags}
                    allMainCards={currentDeck.cards}
                    onUntagCard={(name, tag) =>
                      executeDeckEdit(`Remove ${tag} from ${name}`, () => untagCard(name, tag))
                    }
                    onTagCard={(name, tag) =>
                      executeDeckEdit(`Tag ${name} with ${tag}`, () => tagCard(name, tag))
                    }
                    onAddCustomTag={(tag) =>
                      executeDeckEdit(`Create ${tag} tag`, () => addCustomTag(tag))
                    }
                    onRemoveTag={(tag) =>
                      executeDeckEdit(`Remove ${tag} tag`, () => removeCustomTag(tag))
                    }
                    selectedCards={selectedCards}
                    onSelectCard={handleSelectCard}
                    onSelectAll={(names) => selectCards(names, true)}
                    onShowInfo={handleShowInfo}
                    coverCardName={currentDeck.coverCardName}
                    coverCardFace={currentDeck.coverCardFace}
                    onSetCover={(card) => {
                      const isSameFront =
                        currentDeck.coverCardName === card.identity.name &&
                        (currentDeck.coverCardFace ?? 0) === 0;
                      executeDeckEdit(`Change deck cover`, () =>
                        setCoverCard(isSameFront ? undefined : card.identity.name, 0),
                      );
                      if (!isSameFront)
                        useScryfallStore.getState().invalidateCard(card.identity.name);
                    }}
                    onSetCoverBack={(card) => {
                      const isSameBack =
                        currentDeck.coverCardName === card.identity.name &&
                        currentDeck.coverCardFace === 1;
                      executeDeckEdit(`Change deck cover`, () =>
                        setCoverCard(isSameBack ? undefined : card.identity.name, 1),
                      );
                      if (!isSameBack)
                        useScryfallStore.getState().invalidateCard(card.identity.name);
                    }}
                    stackPositions={currentDeck.stackPositions}
                    onStackPositionsChange={setStackPositions}
                  />
                </div>
              </div>
              <section
                ref={analysisRef}
                tabIndex={-1}
                aria-labelledby="deck-analysis-heading"
                className="space-y-4 px-3 pb-8 pt-3 @lg:px-4"
              >
                <h2 id="deck-analysis-heading" className="font-serif text-xl font-bold">
                  Deck analysis
                </h2>
                <DeckValidationPanel unsupportedNames={unsupportedNames} />
                <DeckInsightsPanel
                  key={`insights-${editorSessionId}`}
                  deck={currentDeck}
                  unsupportedNames={unsupportedNames}
                  validationErrors={deckValidation.errors}
                  activeBucket={cmcFilter}
                  onBucketClick={(bucket) => {
                    setCmcFilter(bucket);
                    scrollToDeckCards();
                  }}
                  onShowUnsupported={showUnsupportedCards}
                  onOpenSearch={onOpenSearch}
                  cardSize={DEFAULT_CARD_SIZE}
                  onCardHover={(card, event) =>
                    preview.handleMouseEnter(deckCardToPreviewDto(card), event, {
                      useDelay: true,
                    })
                  }
                  onCardLeave={preview.handleMouseLeave}
                  previewComboId={previewComboId}
                  onPreviewCombo={onPreviewCombo}
                  onOptimizeOwnedPrintings={
                    isReadOnly ? undefined : () => setPrintingOptimizerOpen(true)
                  }
                />
              </section>
            </div>
          </EditorCollectionScope>
        </div>

        <DeckCheckpointsDialog
          open={checkpointsOpen}
          onOpenChange={setCheckpointsOpen}
          deck={currentDeck}
          deckKey={currentDeckId ?? currentDeck.name.toLowerCase()}
          onRestore={(deck, checkpointName) => {
            executeDeckEdit(`Restore ${checkpointName}`, () =>
              useDeckStore.setState({ currentDeck: deck }),
            );
            setCheckpointsOpen(false);
            toast.success(`Restored "${checkpointName}"`);
          }}
        />
        <SideboardPlansDialog open={sideboardPlansOpen} onOpenChange={setSideboardPlansOpen} />
      </div>

      {!editingText && showBackToTop && (
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className={cn(
            "touch:min-w-11 touch:min-h-11 absolute bottom-4 right-4 z-50 min-h-10 w-10 rounded-full border shadow-lg",
            selectedCards.size > 0 && "bottom-[calc(40%+1rem)]",
          )}
          title={`Back to top`}
          aria-label={`Back to top`}
          onClick={() => editorScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
        >
          <ArrowUp className="h-4 w-4" />
        </Button>
      )}

      <fieldset disabled={isReadOnly} className="contents">
        {!editingText && selectedCards.size > 0 && (
          <DeckSelectionTray
            count={selectedCards.size}
            tags={currentDeck.customTags ?? []}
            appliedTags={selectedCardTags}
            onMoveToMain={handleMoveSelectedToMain}
            onMoveToSide={handleMoveSelectedToSide}
            onMoveToMaybe={handleMoveSelectedToMaybe}
            onAddCopy={addOneEachSelected}
            onRemoveCopy={removeOneEachSelected}
            onCopy={() => void copySelectedCards()}
            onTag={handleTagSelected}
            onUntag={handleUntagSelected}
            onPrinting={() => {
              setBatchPrintingSelectionOnly(true);
              setBatchPrintingOpen(true);
            }}
            onRemove={handleRemoveSelected}
            onClear={() => {
              clearSelection();
              window.setTimeout(() => editorScrollRef.current?.focus({ preventScroll: true }));
            }}
          />
        )}

        {customization && !isReadOnly && (
          <CardCustomizerModal
            card={customization.card}
            token={customization.token}
            onClose={() => setCustomization(null)}
          />
        )}
        {detail && (
          <CardDetailModal
            card={detail.card}
            name={detail.name}
            readOnly={isReadOnly}
            onClose={() => setDetail(null)}
            deckEditorActions={{
              printing: detail.printing ?? undefined,
              onAddOne: handleAddOneToMainByName,
              onRemoveOne: handleRemoveOneFromMain,
              onSetCommander: (name) => {
                const existing = currentDeck.commanders?.find((c) => c.identity.name === name);
                if (existing) {
                  handleRemoveCommander(existing);
                } else {
                  const card = currentDeck.cards.find((c) => c.identity.name === name);
                  if (card) handleSetCommander(card);
                }
              },
              isCommander:
                currentDeck.commanders?.some(
                  (c) => c.identity.name === frontFaceName(detail.name),
                ) ?? false,
              commanderSlot: commanderSlotFor(
                [...currentDeck.cards, ...(currentDeck.commanders ?? [])].find(
                  (c) => c.identity.name === frontFaceName(detail.name),
                ),
                currentDeck.format,
              ),
              deckFormat: currentDeck.format ?? "standard",
              customTags: currentDeck.customTags,
              onTagCard: (name, tag) =>
                executeDeckEdit(`Tag ${name} with ${tag}`, () => tagCard(name, tag)),
              onUntagCard: (name, tag) =>
                executeDeckEdit(`Remove ${tag} from ${name}`, () => untagCard(name, tag)),
              onAddTag: (tag) => executeDeckEdit(`Create ${tag} tag`, () => addCustomTag(tag)),
              onSetCover: (name, face) => {
                const isCurrent =
                  currentDeck.coverCardName === name && (currentDeck.coverCardFace ?? 0) === face;
                executeDeckEdit(`Change deck cover`, () =>
                  setCoverCard(isCurrent ? undefined : name, face),
                );
              },
              token: detail.token ?? undefined,
            }}
          />
        )}
        <DeckLabelsModal open={labelsOpen} onClose={() => setLabelsOpen(false)} />
        <DeckTextWorkspace
          open={importOpen}
          onOpenChange={setImportOpen}
          mode="add"
          onImport={importIntoCurrentDeck}
        />
        <DeckCommandPalette
          open={commandPaletteOpen}
          onOpenChange={setCommandPaletteOpen}
          commands={editorCommands}
        />
        <DeckTagDialog
          open={tagDialogOpen}
          onOpenChange={setTagDialogOpen}
          tags={currentDeck.customTags ?? []}
          selectedCount={selectedCards.size}
          onApply={handleTagSelected}
          onCreateAndApply={handleCreateAndTagSelected}
        />
        <DeckTagManagerDialog open={tagManagerOpen} onOpenChange={setTagManagerOpen} />
        <BatchPrintingDialog
          open={batchPrintingOpen}
          onOpenChange={setBatchPrintingOpen}
          cardNames={batchPrintingSelectionOnly ? selectedCards : undefined}
        />
        <PrintingOptimizerDialog
          paperDeckId={paperDeckId}
          open={printingOptimizerOpen}
          onOpenChange={setPrintingOptimizerOpen}
        />
        {publishEnabled && resumedPublication ? (
          <PublishDeckDialog
            open
            onOpenChange={(open) => {
              if (!open) onResumedPublicationClose?.();
            }}
            deck={resumedPublication.deck}
            localDeckId={resumedPublication.localDeckId}
            resumeInEditor
          />
        ) : publishEnabled ? (
          <PublishDeckDialog
            open={publishOpen}
            onOpenChange={setPublishOpen}
            deck={currentDeck}
            localDeckId={currentDeckId}
            resumeInEditor
          />
        ) : null}
        <DeckSaveConflictDialog
          conflict={saveConflict}
          busy={isSaving}
          onKeepMine={() => void resolveSaveConflict("mine")}
          onUseAccount={() => void resolveSaveConflict("account")}
          onSaveCopy={() => void resolveSaveConflict("copy")}
          onCancel={() => {
            setSaveConflict(null);
            conflictDeckRef.current = null;
            setSyncState("failed");
          }}
        />

        {disablingPaper && disablingPaper.id === paperDeckId && (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) setDisablingPaper(undefined);
            }}
          >
            <DialogContent className="max-w-sm overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Turn off paper tracking?</DialogTitle>
                <DialogDescription>
                  Return all {assignedCopies} assigned {assignedCopies === 1 ? "copy" : "copies"}{" "}
                  from “{currentDeck.name}” to your collection. The deck list stays unchanged.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDisablingPaper(undefined)}>
                  Keep tracking
                </Button>
                <Button
                  variant="primary"
                  disabled={!canChangePaper}
                  onClick={() => void changePaperDeck(false, disablingPaper.version)}
                >
                  Return copies and turn off
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
        {confirmClear && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-overlay/50 backdrop-blur-sm">
            <div className="bg-card border rounded-xl shadow-xl p-6 max-w-sm space-y-4">
              <h3 className="text-lg font-semibold">Clear Deck</h3>
              <p className="text-ui-body text-muted-foreground">
                Are you sure you want to clear &quot;{currentDeck.name}&quot;? This will remove all
                cards and delete the saved deck.
                {paperDeckId && " This also returns all assigned copies to your collection."}
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isDeleting}
                  onClick={() => setConfirmClear(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={isDeleting || (!!paperDeckId && !canChangePaper)}
                  onClick={() => void handleDeleteCurrentDeck()}
                >
                  {isDeleting ? `Deleting\u2026` : `Delete`}
                </Button>
              </div>
            </div>
          </div>
        )}
      </fieldset>
      <DeckEditorWelcome readOnly={isReadOnly} />
    </div>
  );
}
