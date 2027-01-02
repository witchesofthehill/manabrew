import { useCallback, useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { isCollectionRecognitionAvailable, isFeatureEnabled } from "@/featureFlags";
import { useServerStore } from "@/stores/useServerStore";
import { useChatStore } from "@/stores/useChatStore";
import { useRoomInvites } from "@/hooks/useRoomInvites";
import { useMatchmakingWatcher } from "@/hooks/useMatchmakingWatcher";
import { useXmageTableWatcher } from "@/hooks/useXmageTableWatcher";
import { useGameStore } from "@/stores/useGameStore";
import { useClientAnalytics } from "@/hooks/useClientAnalytics";
import { cn } from "@/lib/utils";
import { isWaitingForXmage } from "@/lib/xmageTable";
import { useGameSessionResume } from "@/hooks/useGameSessionResume";
import { useLimitedSessionRecovery } from "@/hooks/useLimitedSessionRecovery";
import { useKeybindings } from "@/hooks/useKeybindings";
import { KeyboardShortcutsDialog } from "@/components/KeyboardShortcutsDialog";
import { ScryfallSearchHelpContext } from "@/components/editor/scryfallSearchHelpContext";
import { RoomInviteOverlay } from "@/components/lobby/RoomInviteOverlay";
import { IronsmithUnsupportedDeckModal } from "@/components/IronsmithUnsupportedDeckModal";
import { GuestNameConflictModal } from "@/components/GuestNameConflictModal";
import { useAuthStore } from "@/stores/useAuthStore";
import { BreweryBackdrop } from "@/components/BreweryBackdrop";
import { TermsNotice } from "@/components/TermsNotice";
import { StatusBanner } from "./StatusBanner";
import { TopBar } from "./TopBar";
import { TopBarOverrideContext, type TopBarOverride } from "./TopBarOverride";
import { getTopBarNav, isNavDestinationActive } from "./navDestinations";
import { useStatusBanner } from "@/hooks/useStatusBanner";
import { useDesktopUpdater } from "@/hooks/useDesktopUpdater";
import { useEngineHostCloseGuard } from "@/hooks/useEngineHostCloseGuard";
import { useLocalDeckAccountSync } from "@/hooks/useLocalDeckAccountSync";
import { useDeckBracketWarmup } from "@/hooks/useDeckBracketWarmup";
import { useSoundPreferencesRuntime } from "@/hooks/useSoundPreferencesRuntime";
import { ROUTES } from "@/lib/constants";
import { flushPublishedDeckPlayReports } from "@/lib/deckPlayEvidence";
import { flushEngineStatsReports } from "@/lib/engineStatsReport";
import { flushOfflinePlayRecords } from "@/lib/offlinePlayRecord";

export function AppShell() {
  const accountsEnabled = isFeatureEnabled("accounts");
  const signedIn = useAuthStore((state) => state.status === "signedIn");
  const deckHubEnabled = isFeatureEnabled("deckHub");
  const [helpDialog, setHelpDialog] = useState<"shortcuts" | "scryfall" | null>(null);
  const openScryfallHelp = useCallback(() => setHelpDialog("scryfall"), []);
  const [topBarOverride, setTopBarOverride] = useState<TopBarOverride | null>(null);
  const setupListeners = useServerStore((s) => s.setupListeners);
  const location = useLocation();
  const navigate = useNavigate();
  const isGameActive = useGameStore((s) => s.isGameActive);
  const waitingForXmage = useGameStore(isWaitingForXmage);
  const pathname =
    location.pathname.length > 1 ? location.pathname.replace(/\/+$/, "") : location.pathname;
  // The board renders under /play; a live game on any other route must keep
  // the nav chrome, or there is no way back to the table.
  // Players waiting for an XMage match have no board yet and can look around.
  const isGameRoute =
    pathname.startsWith(ROUTES.GAME) ||
    (isGameActive && !waitingForXmage && pathname.startsWith(ROUTES.PLAY));
  const isCompanionRoute = pathname.startsWith(ROUTES.COMPANION);
  const isLimitedTableRoute =
    pathname.startsWith(ROUTES.DRAFT) ||
    pathname.startsWith(ROUTES.SEALED) ||
    pathname.startsWith(ROUTES.WINSTON) ||
    pathname.startsWith(ROUTES.GAUNTLET);
  const isImmersiveRoute = isGameRoute || isCompanionRoute || isLimitedTableRoute;
  const isPlayHome = pathname === ROUTES.PLAY;
  const scannerOpen =
    pathname === ROUTES.MY_COLLECTION &&
    new URLSearchParams(location.search).get("tab") === "scan" &&
    isCollectionRecognitionAvailable();
  const usesSubtleBackdrop =
    pathname.startsWith(ROUTES.SEARCH) ||
    pathname.startsWith(ROUTES.DECK_EDITOR) ||
    pathname.startsWith(ROUTES.MY_COLLECTION) ||
    pathname.startsWith(ROUTES.HUB) ||
    pathname.startsWith(ROUTES.DESIGN_SYSTEM) ||
    pathname === "/play/shared" ||
    pathname === "/card-mock";
  const activeTopBarOverride =
    topBarOverride?.locationKey === location.key &&
    topBarOverride.pathname === location.pathname &&
    topBarOverride.search === location.search
      ? topBarOverride
      : undefined;
  const hideNavChrome = isGameRoute || activeTopBarOverride?.hidden;

  // Register Tauri event listeners at app level so they're always active.
  useEffect(() => {
    const cleanup = setupListeners();
    return cleanup;
  }, [setupListeners]);

  useEffect(() => useChatStore.getState().setupListeners(), []);
  useRoomInvites();
  useMatchmakingWatcher();
  useXmageTableWatcher(
    isGameRoute,
    pathname.startsWith(ROUTES.PLAY) && pathname !== "/play/shared",
  );
  useClientAnalytics();

  useEffect(() => {
    if (accountsEnabled) void useAuthStore.getState().hydrate();
  }, [accountsEnabled]);

  useEffect(() => {
    if (!deckHubEnabled) return;
    const flush = () => void flushPublishedDeckPlayReports();
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [deckHubEnabled]);

  useEffect(() => {
    const flush = () => {
      void flushEngineStatsReports();
      void flushOfflinePlayRecords();
    };
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, []);

  useLimitedSessionRecovery();
  useGameSessionResume();
  useStatusBanner();
  useDesktopUpdater();
  useEngineHostCloseGuard();
  useLocalDeckAccountSync();
  useDeckBracketWarmup(!isGameActive);
  useSoundPreferencesRuntime();

  function goToAdjacentPage(delta: number) {
    if (hideNavChrome || activeTopBarOverride?.navigationDisabled) return false;
    const destinations = getTopBarNav(signedIn);
    const current = destinations.findIndex(({ to }) => isNavDestinationActive(to, pathname));
    const next =
      current === -1
        ? delta > 0
          ? 0
          : destinations.length - 1
        : (current + delta + destinations.length) % destinations.length;
    navigate(destinations[next].to);
  }

  useKeybindings({
    "nav-prev-page": () => goToAdjacentPage(-1),
    "nav-next-page": () => goToAdjacentPage(1),
    "open-settings": () => {
      // Where the chrome is hidden (the board), leave the shortcut to the
      // view, which opens its own settings.
      if (hideNavChrome || activeTopBarOverride?.navigationDisabled) return false;
      navigate(ROUTES.SETTINGS);
    },
    "show-shortcuts": () => {
      if (scannerOpen) return false;
      setHelpDialog((current) => (current ? null : "shortcuts"));
    },
  });

  return (
    <TopBarOverrideContext.Provider value={setTopBarOverride}>
      <div className="h-[100dvh] overflow-hidden flex flex-col">
        <StatusBanner />
        {helpDialog && !scannerOpen && (
          <KeyboardShortcutsDialog
            scryfall={helpDialog === "scryfall"}
            onClose={() => setHelpDialog(null)}
          />
        )}
        <IronsmithUnsupportedDeckModal />
        {accountsEnabled && <GuestNameConflictModal />}
        <RoomInviteOverlay />
        {!hideNavChrome && <TopBar override={activeTopBarOverride} />}
        <main
          className={cn(
            "relative isolate flex-1 min-h-0 overflow-auto",
            !isImmersiveRoute &&
              "pb-[var(--safe-area-inset-bottom)] pl-[var(--safe-area-inset-left)] pr-[var(--safe-area-inset-right)]",
            isImmersiveRoute && "!p-0 !overflow-hidden",
          )}
        >
          {!isImmersiveRoute && (
            <BreweryBackdrop
              variant={isPlayHome ? "hero" : usesSubtleBackdrop ? "subtle" : "ambient"}
              className="-z-10"
            />
          )}
          {/* Play cancels in-flight launches on unmount, so keep the outlet stable here. */}
          <ScryfallSearchHelpContext.Provider value={openScryfallHelp}>
            <Outlet />
          </ScryfallSearchHelpContext.Provider>
        </main>
        {!isImmersiveRoute && <TermsNotice />}
      </div>
    </TopBarOverrideContext.Provider>
  );
}
