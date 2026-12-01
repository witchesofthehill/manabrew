import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useBeforeUnload, useBlocker, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isFeatureEnabled } from "@/featureFlags";
import { useIsDesktop } from "@/hooks/useBreakpoints";
import { collectionCardKey } from "@/lib/collection";
import { ROUTES } from "@/lib/constants";
import { scryfallToDeckCard } from "@/lib/scryfall.utils";
import { getPlatformType } from "@/platform";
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
import { resolveScan } from "./collectionScannerResolve";
import { useCollectionScannerCapture } from "./useCollectionScannerCapture";

export default function CollectionScanner({ accountId }: { accountId: string }) {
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
  const web = getPlatformType() === "web";
  const cameraAllowed =
    (web || isFeatureEnabled("collectionScannerNativeCamera")) &&
    !!navigator.mediaDevices?.getUserMedia;
  const continuousAllowed = web && isFeatureEnabled("collectionScannerContinuous");
  const desktop = useIsDesktop();
  const [continuous, setContinuous] = useState(continuousAllowed);
  const [restoredEntries] = useState<ScannerEntry[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(draftKey) ?? "[]") as ScannerEntry[];
    } catch {
      return [];
    }
  });
  const [entries, setEntries] = useState(restoredEntries);
  const [reviewing, setReviewing] = useState(restoredEntries.length > 0);
  const [panelPreference, setPanelPreference] = useState<boolean | null>(null);
  const panelOpen = panelPreference ?? desktop;
  const [selected, setSelected] = useState<number | "manual" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [setLock, setSetLock] = useState("");
  const [setPickerOpen, setSetPickerOpen] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [presentation] = useState(() => new CardPresentation());
  const panelTrigger = useRef<HTMLButtonElement>(null);
  const stageTitle = useRef<HTMLHeadingElement>(null);
  const nextId = useRef(restoredEntries.reduce((max, entry) => Math.max(max, entry.id), 0));
  const outputInFlight = useRef(false);
  const committed = useRef(false);
  const draftSavedForSignIn = useRef(false);
  const accountIsCurrent = () => useAuthStore.getState().account?.id === accountId;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      entries.length > 0 &&
      !committed.current &&
      !(draftSavedForSignIn.current && signingIn) &&
      (accountIsCurrent() || useAuthStore.getState().expiredAccountId === accountId) &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  const leaving = blocker.state === "blocked";
  useBeforeUnload((event) => {
    if (entries.length && !committed.current && !(draftSavedForSignIn.current && signingIn)) {
      event.preventDefault();
    }
  });

  const drawerOpen = panelOpen && !desktop && !reviewing && !leaving && !setPickerOpen;
  const captureOverlayOpen = drawerOpen || setPickerOpen;
  useEffect(() => {
    if (captureOverlayOpen) presentation.interrupt();
  }, [captureOverlayOpen, presentation]);

  function closePanel() {
    setPanelPreference(false);
    setSelected(null);
    if (desktop) panelTrigger.current?.focus();
  }

  const capture = useCollectionScannerCapture({
    continuous: continuousAllowed && continuous,
    paused: reviewing || captureOverlayOpen || leaving || sessionExpired,
    set: setLock,
    onInterrupt: () => presentation.interrupt(),
    onFrame: async (frame, mode, ocr, current, fromPhoto) => {
      if (mode === "live" && !presentation.observe(frame)) return;
      const result = await resolveScan(frame, ocr, setLock, current);
      if (!current() || !accountIsCurrent()) return;
      if (!fromPhoto && frame.presence === "present") presentation.latch();
      if ("card" in result) {
        setScanNotice(null);
        addPrinting(result.card, null);
      } else if (
        frame.presence === "present" ||
        result.candidates.length ||
        result.footerPrinting
      ) {
        const entry = { id: ++nextId.current, review: result };
        setEntries((previous) => [...previous, entry]);
        setScanNotice(null);
      } else {
        setScanNotice("No card found. Keep all four corners in view.");
      }
    },
  });
  const captureDisabled =
    sessionExpired ||
    capture.takingPhoto ||
    capture.progress !== null ||
    capture.camera === "starting" ||
    drawerOpen ||
    leaving;
  const stopCapture = capture.stop;
  useEffect(() => {
    if (leaving || sessionExpired) stopCapture();
  }, [leaving, sessionExpired, stopCapture]);

  function addPrinting(card: ScryfallCard, target: ScannerEntry | "manual" | null) {
    const existing = target && target !== "manual" ? target : null;
    const previousPrinting = existing && "card" in existing ? existing : undefined;
    const row = {
      id: existing?.id ?? ++nextId.current,
      card,
      quantity: previousPrinting?.quantity ?? 1,
      foil: card.foil && (!card.nonfoil || previousPrinting?.foil === true),
    };
    setEntries((previous) =>
      existing ? previous.map((entry) => (entry.id === row.id ? row : entry)) : [...previous, row],
    );
  }

  const entry = selected === "manual" ? selected : entries.find((item) => item.id === selected);
  const rows = reviewing ? entries.filter((item) => "card" in item) : [];
  const pendingCount = reviewing ? entries.length - rows.length : 0;
  const copies = entries.reduce((sum, item) => sum + ("card" in item ? item.quantity : 1), 0);
  const canOutput = reviewing && copies > 0 && pendingCount === 0 && !saving;

  function finishScanning() {
    stopCapture();
    setSelected(null);
    setPanelPreference(null);
    stageTitle.current?.focus();
    setReviewing(true);
  }

  function removeEntry(id: number) {
    setEntries((previous) => previous.filter((entry) => entry.id !== id));
    setSelected(null);
    setError("");
  }

  function recoverCollection() {
    if (!sessionExpired) {
      void useCollectionStore.getState().initialize(accountId);
      return;
    }
    try {
      if (entries.length > 0) sessionStorage.setItem(draftKey, JSON.stringify(entries));
      draftSavedForSignIn.current = true;
    } catch {
      setError(
        "Couldn’t keep this batch through sign-in. Keep this review open or create a deck draft.",
      );
      return;
    }
    showSignIn();
  }

  function clearSavedDraft() {
    try {
      sessionStorage.removeItem(draftKey);
    } catch {
      return;
    }
  }

  async function addToCollection() {
    if (!canOutput || !collectionReady || outputInFlight.current || !accountIsCurrent()) return;
    outputInFlight.current = true;
    setSelected(null);
    setSaving(true);
    setError("");
    const quantities: Record<string, number> = {};
    for (const { card, quantity, foil } of rows) {
      const key = collectionCardKey(card.name, card.set, card.collector_number, foil);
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
    if (!pendingSync) toast.success("Scanned cards added to My Collection.");
    navigate(ROUTES.MY_COLLECTION, { replace: true });
  }

  function createDeck() {
    if (!canOutput || outputInFlight.current || (!accountIsCurrent() && !sessionExpired)) return;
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
        name: "Scanned cards",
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
      mode={desktop ? "dock" : reviewing ? "inline" : "drawer"}
      open={desktop ? panelOpen : reviewing || drawerOpen}
      entries={entries}
      copies={copies}
      entry={entry}
      saving={saving}
      onInspect={setSelected}
      onChoose={(card) => {
        if (outputInFlight.current || !accountIsCurrent() || !entry) return;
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

  return (
    <section aria-label="Card scanner" className="@container flex min-h-0 min-w-0 flex-1">
      <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain md:pr-4">
        <div className="mb-4 flex min-h-10 flex-wrap items-center justify-between gap-2">
          <h1 ref={stageTitle} tabIndex={-1} className="text-xl font-semibold">
            {reviewing ? "Review scans" : "Capture cards"}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {(desktop || !reviewing) && (
              <Button
                ref={panelTrigger}
                variant="outline"
                size={desktop && panelOpen ? "icon" : "default"}
                aria-label={desktop && panelOpen ? "Hide scanned cards" : undefined}
                title={desktop && panelOpen ? "Hide scanned cards" : undefined}
                aria-expanded={desktop ? panelOpen : drawerOpen}
                aria-haspopup={desktop ? undefined : "dialog"}
                onClick={() => (panelOpen ? closePanel() : setPanelPreference(true))}
              >
                {desktop && panelOpen ? (
                  <PanelRightClose aria-hidden="true" />
                ) : (
                  <>
                    <PanelRightOpen aria-hidden="true" /> Scanned cards
                    <span className="text-ui-meta text-muted-foreground tabular-nums">
                      {copies}
                    </span>
                  </>
                )}
              </Button>
            )}
            {!reviewing && copies > 0 && (
              <Button variant="primary" disabled={capture.takingPhoto} onClick={finishScanning}>
                Finish scanning
              </Button>
            )}
          </div>
        </div>
        {sessionExpired && !reviewing && (
          <CollectionSyncNotice
            title="Sign in again to keep scanning"
            description={error || "Sign in to the same account to continue."}
            action={{ label: "Sign in again", run: recoverCollection }}
            className="mb-4"
          />
        )}
        {!reviewing && (
          <p role="status" className="sr-only">
            {copies} scanned
          </p>
        )}
        {reviewing ? (
          <CollectionScannerReview
            copies={copies}
            pendingCount={pendingCount}
            saving={saving}
            canSave={canOutput}
            collectionReady={collectionReady}
            loadingCollection={loadingCollection}
            sessionExpired={sessionExpired}
            collectionIssue={collectionIssue}
            onRecoverCollection={recoverCollection}
            error={error}
            onResume={() => {
              setError("");
              setSelected(null);
              setReviewing(false);
              stageTitle.current?.focus();
            }}
            onCreateDeck={createDeck}
            onSave={() => void addToCollection()}
          >
            {!desktop && panel}
          </CollectionScannerReview>
        ) : (
          <div className="grid max-w-2xl gap-4">
            <CollectionScannerCamera
              video={capture.video}
              camera={capture.camera}
              cameraAllowed={cameraAllowed}
              continuous={continuous}
              captureDisabled={captureDisabled || setPickerOpen}
              progress={capture.progress}
              busy={capture.takingPhoto}
              error={capture.error ?? scanNotice}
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
            />
            <CollectionScannerSettings
              continuous={continuousAllowed && cameraAllowed ? continuous : undefined}
              setLock={setLock}
              pickerOpen={setPickerOpen}
              disabled={captureDisabled}
              onSetLock={(set) => {
                presentation.interrupt();
                setSetLock(set);
              }}
              onContinuous={(enabled) => {
                presentation.interrupt();
                setContinuous(enabled);
              }}
              onPickerOpen={setSetPickerOpen}
            />
          </div>
        )}
      </div>
      {(desktop || !reviewing) && panel}
      <Dialog
        open={leaving}
        onOpenChange={(open) => {
          if (!open && blocker.state === "blocked") blocker.reset();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Leave the scan session?</DialogTitle>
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
    </section>
  );
}
