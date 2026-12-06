import { ArrowLeft, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBeforeUnload, useBlocker, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useIsDesktop } from "@/hooks/useBreakpoints";
import { collectionCardKey } from "@/lib/collection";
import { ROUTES } from "@/lib/constants";
import { haptic } from "@/lib/haptics";
import { scryfallToDeckCard } from "@/lib/scryfall.utils";
import { playSound } from "@/lib/soundRuntime";
import type { DeckCard } from "@/protocol/deck";
import { useAuthStore } from "@/stores/useAuthStore";
import { PendingCollectionSyncError, useCollectionStore } from "@/stores/useCollectionStore";
import { useDeckStore } from "@/stores/useDeckStore";
import { useSignInDialog } from "@/stores/useSignInDialogStore";
import type { ScryfallCard } from "@/types/scryfall";
import { CollectionScannerCamera } from "./CollectionScannerCamera";
import type { ScannerEntry } from "./CollectionScannerCard";
import { CollectionScannerPanel } from "./CollectionScannerPanel";
import { CollectionScannerReview } from "./CollectionScannerReview";
import { CollectionScannerSettings } from "./CollectionScannerSettings";
import { CollectionSyncNotice } from "./CollectionSyncNotice";
import { CardPresentation } from "./collectionScannerEvidence";
import { resolveScan, type PrintingReview } from "./collectionScannerResolve";
import { useCollectionScannerCapture } from "./useCollectionScannerCapture";

const MAX_CHECKING_PRINTINGS = 4;
const PRINTING_CHECK_TIMEOUT_MS = 15_000;

export default function CollectionScanner({
  accountId,
  onClose,
  recognitionAvailable,
  onReviewSync,
}: {
  accountId: string;
  onClose: () => void;
  recognitionAvailable: boolean;
  onReviewSync: () => void;
}) {
  const navigate = useNavigate();
  const sessionExpired = useAuthStore((state) => state.expiredAccountId === accountId);
  const loadingCollection = useCollectionStore(
    (state) => state.loading || state.accountId !== accountId,
  );
  const collectionIssue = useCollectionStore((state) =>
    state.accountId !== accountId
      ? null
      : state.loadError
        ? "load"
        : state.syncError === "unconfirmed"
          ? "unconfirmed"
          : state.syncError === "storage" && !state.pendingSync
            ? "storage"
            : null,
  );
  const collectionLoaded = useCollectionStore(
    (state) => state.accountLoaded && state.accountId === accountId && !state.replacing,
  );
  const collectionReady =
    !sessionExpired && collectionLoaded && !loadingCollection && !collectionIssue;
  const showSignIn = useSignInDialog((state) => state.show);
  const signingIn = useSignInDialog((state) => state.open);
  const draftKey = `manabrew-collection-scan:${accountId}`;
  const manual = !recognitionAvailable;
  const cameraAllowed = recognitionAvailable && !!navigator.mediaDevices?.getUserMedia;
  const desktop = useIsDesktop();
  const [restoredEntries] = useState<ScannerEntry[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(draftKey) ?? "[]") as ScannerEntry[];
    } catch {
      return [];
    }
  });
  const [entries, setEntries] = useState(restoredEntries);
  const [reviewing, setReviewing] = useState(manual || restoredEntries.length > 0);
  const [panelPreference, setPanelPreference] = useState<boolean | null>(null);
  const dockPanel = !manual && desktop && reviewing;
  const panelOpen = panelPreference ?? dockPanel;
  const [selected, setSelected] = useState<number | "manual" | null>(
    manual && restoredEntries.length === 0 ? "manual" : null,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [setLock, setSetLock] = useState("");
  const [setPickerOpen, setSetPickerOpen] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [waitingForRemoval, setWaitingForRemoval] = useState(false);
  const [presentation] = useState(() => new CardPresentation());
  const panelTrigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const stageTitle = useRef<HTMLHeadingElement>(null);
  const nextId = useRef(restoredEntries.reduce((max, entry) => Math.max(max, entry.id), 0));
  const outputInFlight = useRef(false);
  const committed = useRef(false);
  const draftSavedForSignIn = useRef(restoredEntries.length > 0);
  const mounted = useRef(false);
  const [checking] = useState(
    () => new Map<number, { timeout: number; controller: AbortController }>(),
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const { timeout, controller } of checking.values()) {
        clearTimeout(timeout);
        controller.abort();
      }
      checking.clear();
    };
  }, [checking]);
  const accountIsCurrent = () => useAuthStore.getState().account?.id === accountId;
  const ownsBatch = () => {
    const { account, expiredAccountId } = useAuthStore.getState();
    return (account?.id ?? expiredAccountId) === accountId;
  };
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      entries.length > 0 &&
      !committed.current &&
      !(draftSavedForSignIn.current && signingIn) &&
      ownsBatch() &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  const leaving = blocker.state === "blocked";
  useBeforeUnload((event) => {
    if (entries.length && !committed.current && !(draftSavedForSignIn.current && signingIn)) {
      event.preventDefault();
    }
  });

  const drawerOpen = panelOpen && !reviewing && !leaving && !setPickerOpen;
  const captureOverlayOpen = drawerOpen || setPickerOpen;
  useEffect(() => {
    if (captureOverlayOpen) presentation.interrupt();
  }, [captureOverlayOpen, presentation]);

  function closePanel() {
    setPanelPreference(false);
    setSelected(null);
    if (dockPanel) panelTrigger.current?.focus();
  }

  const capture = useCollectionScannerCapture({
    frameMode: () => {
      if (presentation.waitingForRemoval || checking.size >= MAX_CHECKING_PRINTINGS) {
        return "presence";
      }
      return presentation.hasPreviousFrame ? "footer" : "rank";
    },
    paused: reviewing || captureOverlayOpen || leaving || sessionExpired,
    set: setLock,
    onInterrupt: () => presentation.interrupt(),
    onFrame: (frame, mode, ocr, fromPhoto) => {
      if (!accountIsCurrent()) return false;
      if (!fromPhoto) {
        const wasWaiting = presentation.waitingForRemoval;
        if (mode === "presence" && !wasWaiting && frame.presence === "present") return false;
        const stable = presentation.observe(frame);
        if (wasWaiting && !presentation.waitingForRemoval) setWaitingForRemoval(false);
        if (!stable) return false;
      }
      if (checking.size >= MAX_CHECKING_PRINTINGS) return false;
      if (frame.presence !== "present") {
        setScanNotice("No card found. Keep all four corners in view.");
        return false;
      }
      if (!fromPhoto) {
        presentation.latch();
        setWaitingForRemoval(true);
      }
      const entry = {
        id: ++nextId.current,
        review: { candidates: frame.candidates },
        checking: true,
      };
      setEntries((previous) => [...previous, entry]);
      setScanNotice(null);
      playSound("buttonClick");
      haptic("confirm");
      const controller = new AbortController();
      const current = () => mounted.current && accountIsCurrent() && !controller.signal.aborted;
      const finish = (result: PrintingReview | { card: ScryfallCard }) => {
        if (!clearPrintingCheck(entry.id) || !mounted.current) return;
        if (accountIsCurrent() && "card" in result) {
          addPrinting(result.card, entry);
        } else {
          const review = "card" in result ? entry.review : result;
          setEntries((previous) =>
            previous.map((item) => (item === entry ? { id: entry.id, review } : item)),
          );
        }
      };
      checking.set(entry.id, {
        controller,
        timeout: window.setTimeout(() => finish(entry.review), PRINTING_CHECK_TIMEOUT_MS),
      });
      void resolveScan(frame, ocr, setLock, current, controller.signal).then(finish, () =>
        finish(entry.review),
      );
      return true;
    },
  });
  const checkingCount = entries.filter((item) => "review" in item && item.checking).length;
  const captureDisabled =
    sessionExpired ||
    capture.takingPhoto ||
    capture.finishing ||
    capture.camera === "starting" ||
    drawerOpen ||
    leaving;
  const stopCapture = capture.stop;
  useEffect(() => {
    if (leaving || sessionExpired || (reviewing && checkingCount === 0)) stopCapture();
  }, [leaving, sessionExpired, reviewing, checkingCount, stopCapture]);

  function addPrinting(card: ScryfallCard, target: ScannerEntry | "manual") {
    const existing = target === "manual" ? null : target;
    const previousPrinting = existing && "card" in existing ? existing : undefined;
    const row = {
      id: existing?.id ?? ++nextId.current,
      card,
      quantity: previousPrinting?.quantity ?? 1,
      foil: card.foil && (!card.nonfoil || previousPrinting?.foil === true),
      condition: previousPrinting?.condition,
    };
    setEntries((previous) =>
      existing ? previous.map((entry) => (entry.id === row.id ? row : entry)) : [...previous, row],
    );
  }

  const entry = selected === "manual" ? selected : entries.find((item) => item.id === selected);
  const rows = reviewing ? entries.filter((item) => "card" in item) : [];
  const pendingCount = reviewing ? entries.length - rows.length - checkingCount : 0;
  const copies = entries.reduce((sum, item) => sum + ("card" in item ? item.quantity : 1), 0);
  const canOutput = reviewing && copies > 0 && pendingCount === 0 && checkingCount === 0 && !saving;

  async function finishScanning() {
    if (!(await capture.finish())) return;
    setSelected(null);
    setPanelPreference(null);
    requestAnimationFrame(() => stageTitle.current?.focus());
    setReviewing(true);
  }

  function clearPrintingCheck(id: number) {
    const check = checking.get(id);
    if (!check) return false;
    checking.delete(id);
    clearTimeout(check.timeout);
    check.controller.abort();
    return true;
  }

  function removeEntry(id: number) {
    clearPrintingCheck(id);
    setEntries((previous) => previous.filter((entry) => entry.id !== id));
    setSelected(null);
    setError("");
  }

  const clearSavedDraft = useCallback(() => {
    draftSavedForSignIn.current = false;
    try {
      sessionStorage.removeItem(draftKey);
    } catch {
      return;
    }
  }, [draftKey]);

  const saveRecoveryDraft = useCallback(
    (items: ScannerEntry[]) => {
      try {
        const draft = items.map((item) =>
          "review" in item ? { id: item.id, review: item.review } : item,
        );
        sessionStorage.setItem(draftKey, JSON.stringify(draft));
        draftSavedForSignIn.current = true;
        return true;
      } catch {
        clearSavedDraft();
        setError(
          "Couldn’t keep this batch through sign-in. Keep this review open or create a deck draft.",
        );
        return false;
      }
    },
    [clearSavedDraft, draftKey],
  );

  useLayoutEffect(() => {
    if (!draftSavedForSignIn.current) return;
    if (!sessionExpired || entries.length === 0) clearSavedDraft();
    else saveRecoveryDraft(entries);
  }, [clearSavedDraft, entries, saveRecoveryDraft, sessionExpired]);

  function recoverCollection() {
    if (!sessionExpired && collectionIssue === "unconfirmed") {
      onReviewSync();
      return;
    }
    if (!sessionExpired) {
      void useCollectionStore.getState().initialize(accountId);
      return;
    }
    if (entries.length === 0 || saveRecoveryDraft(entries)) showSignIn();
  }

  async function addToCollection() {
    if (!canOutput || !collectionReady || outputInFlight.current || !accountIsCurrent()) return;
    outputInFlight.current = true;
    setSelected(null);
    setSaving(true);
    setError("");
    const quantities: Record<string, number> = {};
    for (const { card, quantity, foil, condition } of rows) {
      const key = collectionCardKey(card.name, card.set, card.collector_number, foil, condition);
      quantities[key] = (quantities[key] ?? 0) + quantity;
    }
    try {
      await useCollectionStore.getState().mergeQuantities(quantities, accountId);
      finishCollectionSave(false);
    } catch (cause) {
      if (cause instanceof PendingCollectionSyncError) finishCollectionSave(true);
      else if (accountIsCurrent()) setError("Couldn't save the batch. Your review is still here.");
    } finally {
      outputInFlight.current = false;
      setSaving(false);
    }
  }

  function finishCollectionSave(pendingSync: boolean) {
    const { expiredAccountId } = useAuthStore.getState();
    if (!accountIsCurrent() && expiredAccountId !== accountId) return;
    committed.current = true;
    clearSavedDraft();
    if (!pendingSync) toast.success("Cards added to My Collection.");
    onClose();
  }

  function createDeck() {
    if (!canOutput || outputInFlight.current || !ownsBatch()) return;
    outputInFlight.current = true;
    try {
      const cards: DeckCard[] = [];
      for (const { card, quantity, foil } of rows) {
        const base = scryfallToDeckCard(card);
        for (let i = 0; i < quantity; i++) {
          cards.push({ ...base, identity: { ...base.identity, id: crypto.randomUUID(), foil } });
        }
      }
      const id = useDeckStore.getState().addSavedDeck({
        name: manual ? "Collection draft" : "Scanned cards",
        format: "standard",
        draft: true,
        cards,
        sideboard: [],
      });
      committed.current = true;
      clearSavedDraft();
      navigate(`${ROUTES.DECK_EDITOR}?deck=${encodeURIComponent(id)}`, { replace: true });
    } catch {
      setError("Couldn't create the deck draft. Your review is still here.");
      outputInFlight.current = false;
    }
  }

  const panel = (
    <CollectionScannerPanel
      mode={dockPanel ? "dock" : reviewing ? "inline" : "drawer"}
      open={reviewing ? !dockPanel || panelOpen : drawerOpen}
      entries={entries}
      copies={copies}
      entry={entry}
      saving={saving}
      manual={manual}
      onInspect={setSelected}
      onChoose={(card) => {
        if (outputInFlight.current || !ownsBatch() || !entry) return;
        addPrinting(card, entry);
        if (entry === "manual") setSelected(null);
      }}
      onEdit={(id, edit) =>
        setEntries((previous) =>
          previous.map((item) => (item.id === id && "card" in item ? { ...item, ...edit } : item)),
        )
      }
      onRemove={removeEntry}
      onBack={() => setSelected(null)}
      onClose={closePanel}
      onRestoreFocus={() => {
        if (document.activeElement === document.body) panelTrigger.current?.focus();
      }}
    />
  );
  const scansButton = (
    <Button
      ref={panelTrigger}
      variant="outline"
      size={dockPanel && panelOpen ? "icon" : "default"}
      aria-label={dockPanel && panelOpen ? "Hide scanned cards" : undefined}
      title={dockPanel && panelOpen ? "Hide scanned cards" : undefined}
      aria-expanded={dockPanel ? panelOpen : drawerOpen}
      aria-haspopup={dockPanel ? undefined : "dialog"}
      onClick={() => (panelOpen ? closePanel() : setPanelPreference(true))}
    >
      {dockPanel && panelOpen ? (
        <PanelRightClose aria-hidden="true" />
      ) : (
        <>
          <PanelRightOpen aria-hidden="true" /> Scanned cards
          <span className="text-ui-meta text-muted-foreground tabular-nums">{copies}</span>
        </>
      )}
    </Button>
  );

  return (
    <>
      <header className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-3">
          <DialogClose asChild>
            <Button
              ref={closeButton}
              variant="outline"
              size="icon"
              aria-label="Back to My Collection"
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
          </DialogClose>
          {reviewing && (
            <h1 ref={stageTitle} tabIndex={-1} className="text-xl font-semibold">
              {manual ? "Add cards manually" : "Review scans"}
            </h1>
          )}
        </div>
        {reviewing ? (
          dockPanel && scansButton
        ) : (
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <p role="status" className="sr-only">
              {copies} scanned
            </p>
            {scansButton}
            {copies > 0 && (
              <Button
                variant="primary"
                disabled={
                  capture.finishing ||
                  capture.takingPhoto ||
                  capture.camera === "starting" ||
                  drawerOpen ||
                  leaving
                }
                onClick={() => void finishScanning()}
              >
                Finish scanning
              </Button>
            )}
          </div>
        )}
      </header>
      {reviewing ? (
        <section
          aria-label={manual ? "Add cards manually" : "Review scans"}
          className="@container flex min-h-0 min-w-0 flex-1"
        >
          <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain md:pr-4">
            <CollectionScannerReview
              copies={copies}
              manual={manual}
              pendingCount={pendingCount}
              checkingCount={checkingCount}
              saving={saving}
              canSave={canOutput}
              collectionReady={collectionReady}
              loadingCollection={loadingCollection}
              sessionExpired={sessionExpired}
              collectionIssue={collectionIssue}
              onRecoverCollection={recoverCollection}
              error={error}
              onResume={
                manual && selected === "manual"
                  ? undefined
                  : () => {
                      setError("");
                      if (manual) {
                        setSelected("manual");
                      } else {
                        setSelected(null);
                        setReviewing(false);
                        closeButton.current?.focus();
                      }
                    }
              }
              onCreateDeck={createDeck}
              onSave={() => void addToCollection()}
            >
              {!dockPanel && panel}
            </CollectionScannerReview>
          </div>
          {dockPanel && panel}
        </section>
      ) : (
        <CollectionScannerCamera
          video={capture.video}
          camera={capture.camera}
          cameraAllowed={cameraAllowed}
          captureDisabled={captureDisabled || setPickerOpen}
          photoDisabled={checkingCount >= MAX_CHECKING_PRINTINGS}
          progress={capture.progress}
          busy={capture.takingPhoto}
          finishing={capture.finishing}
          liveStatus={
            waitingForRemoval
              ? "Card queued. Remove it to scan the next."
              : checkingCount >= MAX_CHECKING_PRINTINGS
                ? "Checking printings. Hold the next card in view."
                : copies
                  ? "Ready for the next card."
                  : "Center a card in the guide."
          }
          onRepeat={
            waitingForRemoval
              ? () => {
                  presentation.rearm();
                  setWaitingForRemoval(false);
                }
              : undefined
          }
          error={capture.error ?? scanNotice}
          notice={
            sessionExpired && (
              <CollectionSyncNotice
                title="Sign in again to keep scanning"
                description={error || "Sign in to the same account to continue."}
                action={{ label: "Sign in again", run: recoverCollection }}
              />
            )
          }
          settings={
            <CollectionScannerSettings
              setLock={setLock}
              pickerOpen={setPickerOpen}
              disabled={captureDisabled}
              onSetLock={(set) => {
                presentation.interrupt();
                setSetLock(set);
              }}
              onPickerOpen={setSetPickerOpen}
            />
          }
          onStart={() => {
            setScanNotice(null);
            void capture.startCamera();
          }}
          onLookup={() => {
            setSelected("manual");
            setPanelPreference(true);
          }}
          onStop={stopCapture}
          onCapture={(file) => {
            setScanNotice(null);
            void capture.take("still", file);
          }}
        >
          {panel}
        </CollectionScannerCamera>
      )}
      <Dialog
        open={leaving}
        onOpenChange={(open) => {
          if (!open && blocker.state === "blocked") blocker.reset();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Leave this batch?</DialogTitle>
            <DialogDescription>
              {saving
                ? "Your collection is still saving."
                : "Cards in this session have not been saved."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => blocker.reset?.()}>
              Stay
            </Button>
            <Button
              variant="destructive"
              disabled={saving}
              onClick={() => {
                clearSavedDraft();
                blocker.proceed?.();
              }}
            >
              Discard session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
