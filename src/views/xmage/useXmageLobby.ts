import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { createSinglePlayerSetup } from "@/game/singlePlayerSetup";
import { xmageApi } from "@/game/runtimeRegistry";
import type { XmageLinkState } from "@/game/xmage/xmageConnection";
import {
  allTableRows,
  describeConnectError,
  joinableTables,
  validateLogin,
  watchableTables,
  type ChatEntry,
  type CreateTableOptions,
  type DeckValidationReport,
  type LobbyTableRow,
  type MatchEndSummary,
  type SideboardOffer,
} from "@/game/xmage/xmageConnectModel";
import type { XmageSeating } from "@/game/xmage/XmageGameApi";
import type { XmageServerCatalog } from "@/game/xmage/xmageSession";
import { useDeckStore } from "@/stores/useDeckStore";
import { useGameStore } from "@/stores/useGameStore";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import {
  DEFAULT_DECK_TYPES,
  DEFAULT_GAME_TYPES,
  makeDefaultCreateOptions,
  type LobbyTab,
  type SeatedTableState,
  type TableFilter,
} from "@/views/xmage/xmagePlay.types";
import { useXmageTableActions } from "@/views/xmage/useXmageTableActions";

export function useXmageLobby() {
  const config = usePreferencesStore((s) => s.xmageConnection);
  const setConfig = usePreferencesStore((s) => s.setXmageConnection);
  const savedDecks = useDeckStore((s) => s.savedDecks);
  const startGame = useGameStore((s) => s.startGame);
  const [deckId, setDeckId] = useState<string>("");
  const [connected, setConnected] = useState(xmageApi.isConnected());
  const [release, setRelease] = useState<string | null>(xmageApi.currentRelease());
  const [catalog, setCatalog] = useState<XmageServerCatalog>({
    gameTypes: [],
    deckTypes: [],
    playerTypes: [],
    roomUsers: [],
    roomChatId: null,
  });
  const [rawTables, setRawTables] = useState<unknown[]>([]);
  const [tab, setTab] = useState<LobbyTab>("tables");
  const [filter, setFilter] = useState<TableFilter>("open");
  const [busy, setBusy] = useState(false);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [seated, setSeated] = useState<SeatedTableState | null>(null);
  const [tableChatId, setTableChatId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [tableChatDraft, setTableChatDraft] = useState("");
  const [swapSelection, setSwapSelection] = useState<number | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [createOpts, setCreateOpts] = useState<CreateTableOptions>(() =>
    makeDefaultCreateOptions(config.username, DEFAULT_GAME_TYPES, DEFAULT_DECK_TYPES),
  );
  const [validation, setValidation] = useState<DeckValidationReport | null>(null);
  const [linkState, setLinkState] = useState<XmageLinkState | null>(null);
  const [sideboard, setSideboard] = useState<SideboardOffer | null>(() =>
    xmageApi.currentSideboard(),
  );
  const [matchInfo, setMatchInfo] = useState<MatchEndSummary | null>(() =>
    xmageApi.currentMatchInfo(),
  );
  const [error, setError] = useState<string | null>(null);
  const seatedRef = useRef<SeatedTableState | null>(null);
  const selectedDeckRef = useRef(savedDecks[0] ?? null);
  const launchingRef = useRef(false);

  seatedRef.current = seated;

  const selected = savedDecks.find((saved) => saved.id === deckId) ?? savedDecks[0] ?? null;
  selectedDeckRef.current = selected;

  const gameTypes = useMemo(
    () => (catalog.gameTypes.length > 0 ? catalog.gameTypes : DEFAULT_GAME_TYPES),
    [catalog.gameTypes],
  );
  const deckTypes = useMemo(
    () => (catalog.deckTypes.length > 0 ? catalog.deckTypes : DEFAULT_DECK_TYPES),
    [catalog.deckTypes],
  );
  const botTypes = useMemo(
    () =>
      catalog.playerTypes.filter(
        (type) => type.startsWith("COMPUTER_") && type !== "COMPUTER_DRAFT_BOT",
      ),
    [catalog.playerTypes],
  );
  const allRows = useMemo(() => allTableRows(rawTables), [rawTables]);
  const openRows = useMemo(() => joinableTables(rawTables), [rawTables]);
  const runningRows = useMemo(() => watchableTables(rawTables), [rawTables]);
  const seatedRow: LobbyTableRow | null = useMemo(
    () => (seated ? (allRows.find((row) => row.tableId === seated.tableId) ?? null) : null),
    [allRows, seated],
  );

  const launchAttachedGame = useCallback(
    async (seating: Extract<XmageSeating, { kind: "attach" }>) => {
      const deck = selectedDeckRef.current?.deck;
      if (!deck || launchingRef.current) return;
      launchingRef.current = true;
      setBusy(true);
      setError(null);
      xmageApi.setSeating(seating);
      try {
        await startGame(
          "match",
          deck,
          deck.format ?? "standard",
          deck.commanders?.[0]?.identity.name,
          [deck],
          "Forge",
          undefined,
          createSinglePlayerSetup({
            deck,
            opponentDecks: [deck],
            formatId: deck.format ?? "standard",
            commanderName: deck.commanders?.[0]?.identity.name,
            engine: "Forge",
            runtimeKind: "xmage",
          }),
        );
      } catch (e) {
        const message = describeConnectError(e);
        setError(message);
        toast.error(message);
      } finally {
        launchingRef.current = false;
        setBusy(false);
      }
    },
    [startGame],
  );

  const refreshTables = useCallback(async () => {
    try {
      const tables = await xmageApi.listTables();
      if (Array.isArray(tables)) setRawTables(tables);
    } catch (e) {
      setError(describeConnectError(e));
    }
  }, []);

  const refreshCatalog = useCallback(async () => {
    try {
      const next = await xmageApi.loadCatalog();
      setCatalog(next);
      setCreateOpts((prev) => ({
        ...prev,
        gameType: next.gameTypes.includes(prev.gameType)
          ? prev.gameType
          : (next.gameTypes[0] ?? prev.gameType),
        deckType: next.deckTypes.includes(prev.deckType)
          ? prev.deckType
          : next.deckTypes.includes("Constructed - Freeform")
            ? "Constructed - Freeform"
            : (next.deckTypes[0] ?? prev.deckType),
      }));
      if (next.roomChatId) {
        await xmageApi.joinChat(next.roomChatId).catch(() => undefined);
      }
    } catch (e) {
      setError(describeConnectError(e));
    }
  }, []);

  useEffect(() => {
    if (!connected) return;
    void refreshTables();
    void refreshCatalog();
    const unsubLobby = xmageApi.onLobby((frame) => {
      if (Array.isArray(frame.tables)) {
        setRawTables(frame.tables);
        const current = seatedRef.current;
        if (current) {
          const exists = frame.tables.some(
            (entry) => (entry as { tableId?: string })?.tableId === current.tableId,
          );
          if (!exists) {
            setSeated(null);
            setTableChatId(null);
            setError("The table you were waiting at was removed.");
          }
        }
      }
      if (Array.isArray(frame.users)) {
        const names = frame.users
          .map((entry) =>
            typeof entry === "string"
              ? entry
              : String(
                  (entry as { name?: string; userName?: string })?.name ??
                    (entry as { userName?: string })?.userName ??
                    "",
                ),
          )
          .filter(Boolean);
        setCatalog((prev) => ({ ...prev, roomUsers: names }));
      }
    });
    const unsubChat = xmageApi.onChat((entry) => {
      setChatMessages((prev) => [...prev.slice(-199), entry]);
    });
    const unsubStart = xmageApi.onGameStarted(({ gameId }) => {
      const current = seatedRef.current;
      if (current) {
        setSeated(null);
        setTableChatId(null);
        void launchAttachedGame({ kind: "attach", tableId: current.tableId, gameId });
      }
    });
    const unsubSideboard = xmageApi.onSideboard((offer) => setSideboard(offer));
    const unsubMatch = xmageApi.onMatchInfo((summary) => setMatchInfo(summary));
    const unsubLink = xmageApi.onLink((state) => {
      setLinkState(state);
      if (state === "restored") toast.success("Reconnected to XMage server.");
    });
    const unsubNotice = xmageApi.onNotice((kind, message) => {
      if (kind === "error") toast.error(message);
      else toast.info(message);
    });
    const unsubDisconnect = xmageApi.onDisconnect(() => {
      setConnected(false);
      setSeated(null);
      setTableChatId(null);
      setError("Disconnected from the XMage server.");
    });
    const onPageHide = () => xmageApi.notifyLeaving();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      unsubLobby();
      unsubChat();
      unsubStart();
      unsubSideboard();
      unsubMatch();
      unsubLink();
      unsubNotice();
      unsubDisconnect();
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [connected, launchAttachedGame, refreshCatalog, refreshTables]);

  async function connect() {
    const problem = validateLogin(config, window.location.protocol);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await xmageApi.connect(config);
      setRelease(session.xmageRelease);
      setCreateOpts((prev) => ({
        ...prev,
        name: prev.name.trim() || `${config.username.trim()}'s table`,
      }));
      setConnected(true);
    } catch (e) {
      setError(describeConnectError(e));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    await xmageApi.disconnect();
    setConnected(false);
    setRawTables([]);
    setRelease(null);
    setSeated(null);
    setTableChatId(null);
    setChatMessages([]);
    setValidation(null);
    setSideboard(null);
    setMatchInfo(null);
    setLinkState(null);
  }

  const actions = useXmageTableActions({
    selected,
    busy,
    setBusy,
    setError,
    createOpts,
    passwords,
    seated,
    setSeated,
    tableChatId,
    setTableChatId,
    swapSelection,
    setSwapSelection,
    chatDraft,
    setChatDraft,
    tableChatDraft,
    setTableChatDraft,
    catalog,
    sideboard,
    setSideboard,
    setValidation,
    refreshTables,
    launchAttachedGame,
  });

  const roomChatEntries = chatMessages.filter(
    (entry) => !catalog.roomChatId || !entry.chatId || entry.chatId === catalog.roomChatId,
  );
  const tableChatEntries = tableChatId
    ? chatMessages.filter((entry) => entry.chatId === tableChatId)
    : [];

  return {
    config,
    setConfig,
    savedDecks,
    selected,
    setDeckId,
    connected,
    release,
    catalog,
    tab,
    setTab,
    filter,
    setFilter,
    busy,
    passwords,
    setPasswords,
    seated,
    seatedRow,
    tableChatId,
    chatDraft,
    setChatDraft,
    tableChatDraft,
    setTableChatDraft,
    swapSelection,
    showAdvanced,
    setShowAdvanced,
    createOpts,
    setCreateOpts,
    validation,
    setValidation,
    linkState,
    sideboard,
    setSideboard,
    matchInfo,
    setMatchInfo,
    error,
    gameTypes,
    deckTypes,
    botTypes,
    allRows,
    openRows,
    runningRows,
    roomChatEntries,
    tableChatEntries,
    connect,
    disconnect,
    refreshTables,
    ...actions,
  };
}
