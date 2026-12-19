import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isFeatureEnabled } from "@/featureFlags";
import { createSinglePlayerSetup } from "@/game/singlePlayerSetup";
import { xmageApi } from "@/game/runtimeRegistry";
import { XMAGE_MAX_USERNAME_LENGTH, type XmageLinkState } from "@/game/xmage/xmageConnection";
import {
  allTableRows,
  defaultSeatCountForGameType,
  describeConnectError,
  joinableTables,
  validateCreateTable,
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
import { ROUTES } from "@/lib/constants";
import { useDeckStore } from "@/stores/useDeckStore";
import { useGameStore } from "@/stores/useGameStore";
import { usePreferencesStore } from "@/stores/usePreferencesStore";

type LobbyTab = "tables" | "create" | "chat";
type TableFilter = "open" | "running" | "all";

interface SeatedTableState {
  tableId: string;
  name: string;
  gameType: string;
  deckType: string;
  owner: boolean;
}

const DEFAULT_GAME_TYPES = ["Two Player Duel", "Commander Free For All", "Free For All", "Brawl"];

const DEFAULT_DECK_TYPES = [
  "Constructed - Freeform",
  "Constructed - Standard",
  "Constructed - Modern",
  "Constructed - Pioneer",
  "Constructed - Legacy",
  "Constructed - Vintage",
  "Constructed - Pauper",
  "Constructed - Commander",
];

const TIME_LIMITS = ["NONE", "MIN__15", "MIN__25", "MIN__30", "MIN__45", "MIN__60"];
const SKILL_LEVELS = ["CASUAL", "BEGINNER", "SERIOUS"];

function makeDefaultCreateOptions(
  username: string,
  gameTypes: string[],
  deckTypes: string[],
): CreateTableOptions {
  return {
    name: `${username || "manabrew"}'s table`,
    gameType: gameTypes[0] ?? "Two Player Duel",
    deckType: deckTypes.includes("Constructed - Freeform")
      ? "Constructed - Freeform"
      : (deckTypes[0] ?? "Constructed - Freeform"),
    winsNeeded: 1,
    playerTypes: ["HUMAN", "HUMAN"],
    password: "",
    spectatorsAllowed: true,
    rollbackTurnsAllowed: true,
    rated: false,
    skillLevel: "CASUAL",
    timeLimit: "NONE",
    bufferTime: "NONE",
    botSkill: 2,
  };
}

export default function XmagePlay() {
  const enabled = usePreferencesStore((s) => s.xmageRuntimeEnabled);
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

  if (!isFeatureEnabled("xmageRuntime") || !enabled) return <Navigate to={ROUTES.PLAY} replace />;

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

  async function checkDeck() {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      const report = await xmageApi.validateDeckForTable(
        selected.deck,
        createOpts.deckType,
        createOpts.gameType,
      );
      setValidation(report);
    } catch (e) {
      setError(describeConnectError(e));
    } finally {
      setBusy(false);
    }
  }

  async function playAi() {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    xmageApi.setSeating({ kind: "ai" });
    try {
      const deck = selected.deck;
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
      setBusy(false);
    }
  }

  async function openTableChat(tableId: string) {
    const id = await xmageApi.getTableChatId(tableId).catch(() => null);
    if (id) {
      await xmageApi.joinChat(id).catch(() => undefined);
      setTableChatId(id);
    }
  }

  async function createAndSit() {
    if (!selected || busy) return;
    const problem = validateCreateTable(createOpts);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    let createdId: string | null = null;
    try {
      const created = await xmageApi.createTable(createOpts);
      createdId = created.tableId;
      await xmageApi.joinTable({
        tableId: createdId,
        gameType: createOpts.gameType,
        deckType: createOpts.deckType,
        deck: selected.deck,
        playerType: "HUMAN",
        password: createOpts.password,
      });
      const bots = createOpts.playerTypes.filter((type) => type !== "HUMAN");
      for (let i = 0; i < bots.length; i += 1) {
        await xmageApi.joinTable({
          tableId: createdId,
          gameType: createOpts.gameType,
          deckType: createOpts.deckType,
          deck: selected.deck,
          playerType: bots[i],
          playerName: bots.length === 1 ? "Computer" : `Computer ${i + 1}`,
          skill: createOpts.botSkill ?? 2,
          password: createOpts.password,
        });
      }
      setSeated({
        tableId: createdId,
        name: createOpts.name.trim(),
        gameType: createOpts.gameType,
        deckType: createOpts.deckType,
        owner: true,
      });
      setSwapSelection(null);
      await openTableChat(createdId);
      await refreshTables();
    } catch (e) {
      if (createdId) await xmageApi.removeTable(createdId).catch(() => undefined);
      const message = describeConnectError(e);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  async function joinExistingTable(table: LobbyTableRow | (typeof openRows)[number]) {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      await xmageApi.joinTable({
        tableId: table.tableId,
        gameType: table.gameType,
        deckType: table.deckType,
        deck: selected.deck,
        password: table.passworded ? passwords[table.tableId] : "",
      });
      setSeated({
        tableId: table.tableId,
        name: table.name,
        gameType: table.gameType,
        deckType: table.deckType,
        owner: false,
      });
      await openTableChat(table.tableId);
      await refreshTables();
    } catch (e) {
      const message = describeConnectError(e);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  async function watchRunningTable(table: LobbyTableRow) {
    const gameId = table.gameIds[0];
    if (!gameId || busy) return;
    await xmageApi.watchTable(table.tableId).catch(() => undefined);
    await launchAttachedGame({ kind: "attach", tableId: table.tableId, gameId, spectating: true });
  }

  async function leaveOrRemoveSeated(remove: boolean) {
    if (!seated || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (remove) await xmageApi.removeTable(seated.tableId);
      else await xmageApi.leaveTable(seated.tableId);
      if (tableChatId) await xmageApi.leaveChat(tableChatId).catch(() => undefined);
      setSeated(null);
      setTableChatId(null);
      setSwapSelection(null);
      await refreshTables();
    } catch (e) {
      setError(describeConnectError(e));
    } finally {
      setBusy(false);
    }
  }

  async function startSeatedMatch() {
    if (!seated || busy) return;
    setBusy(true);
    setError(null);
    try {
      await xmageApi.startMatch(seated.tableId);
    } catch (e) {
      const message = describeConnectError(e);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSeatSwap(seatNum: number) {
    if (!seated || !seated.owner) return;
    if (swapSelection === null) {
      setSwapSelection(seatNum);
      return;
    }
    if (swapSelection === seatNum) {
      setSwapSelection(null);
      return;
    }
    setBusy(true);
    try {
      await xmageApi.swapSeats(seated.tableId, swapSelection, seatNum);
      setSwapSelection(null);
      await refreshTables();
    } catch (e) {
      setError(describeConnectError(e));
    } finally {
      setBusy(false);
    }
  }

  async function sendRoomChat() {
    const text = chatDraft.trim();
    if (!text || !catalog.roomChatId) return;
    setChatDraft("");
    await xmageApi.sendChatMessage(catalog.roomChatId, text).catch((e) => {
      setError(describeConnectError(e));
    });
  }

  async function sendTableChat() {
    const text = tableChatDraft.trim();
    if (!text || !tableChatId) return;
    setTableChatDraft("");
    await xmageApi.sendChatMessage(tableChatId, text).catch((e) => {
      setError(describeConnectError(e));
    });
  }

  function moveSideboardCard(instanceId: string, from: "main" | "side") {
    setSideboard((current) => {
      if (!current) return null;
      if (from === "main") {
        const card = current.maindeck.find((c) => c.instanceId === instanceId);
        if (!card) return current;
        return {
          ...current,
          maindeck: current.maindeck.filter((c) => c.instanceId !== instanceId),
          sideboard: [...current.sideboard, card],
        };
      }
      const card = current.sideboard.find((c) => c.instanceId === instanceId);
      if (!card) return current;
      return {
        ...current,
        sideboard: current.sideboard.filter((c) => c.instanceId !== instanceId),
        maindeck: [...current.maindeck, card],
      };
    });
  }

  async function submitSideboard() {
    if (!sideboard || busy) return;
    setBusy(true);
    try {
      await xmageApi.submitSideboardDeck(
        sideboard.tableId,
        sideboard.deckName,
        sideboard.maindeck,
        sideboard.sideboard,
      );
      setSideboard(null);
      toast.success("Sideboard submitted.");
    } catch (e) {
      const message = describeConnectError(e);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  function updateSeatType(index: number, value: string) {
    setCreateOpts((prev) => {
      const next = [...prev.playerTypes];
      next[index] = value;
      return { ...prev, playerTypes: next };
    });
  }

  function updateGameType(nextType: string) {
    const seatCount = defaultSeatCountForGameType(nextType);
    setCreateOpts((prev) => {
      const seats = [...prev.playerTypes];
      while (seats.length < seatCount) seats.push("HUMAN");
      return { ...prev, gameType: nextType, playerTypes: seats.slice(0, seatCount) };
    });
  }

  const roomChatEntries = chatMessages.filter(
    (entry) => !catalog.roomChatId || !entry.chatId || entry.chatId === catalog.roomChatId,
  );
  const tableChatEntries = tableChatId
    ? chatMessages.filter((entry) => entry.chatId === tableChatId)
    : [];

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-ui-title">Play on an XMage server</h1>
      <p className="text-ui-body text-muted-foreground">
        Create or join tables, spectate running matches, check deck legality, and play with the
        XMage rules engine through a proxy.
      </p>

      {!connected && (
        <div className="flex flex-col gap-3 rounded-md border p-4">
          <label className="flex flex-col gap-1 text-ui-body">
            Proxy address
            <Input
              value={config.proxyUrl}
              placeholder="wss://proxy.example"
              onChange={(e) => setConfig({ ...config, proxyUrl: e.target.value })}
            />
          </label>
          <div className="flex gap-2">
            <label className="flex flex-1 flex-col gap-1 text-ui-body">
              XMage server
              <Input
                value={config.host}
                onChange={(e) => setConfig({ ...config, host: e.target.value })}
              />
            </label>
            <label className="flex w-28 flex-col gap-1 text-ui-body">
              Port
              <Input
                inputMode="numeric"
                value={String(config.port)}
                onChange={(e) => setConfig({ ...config, port: Number(e.target.value) || 0 })}
              />
            </label>
          </div>
          <div className="flex gap-2">
            <label className="flex flex-1 flex-col gap-1 text-ui-body">
              User name
              <Input
                value={config.username}
                maxLength={XMAGE_MAX_USERNAME_LENGTH}
                onChange={(e) => setConfig({ ...config, username: e.target.value })}
              />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-ui-body">
              Password (optional)
              <Input
                type="password"
                autoComplete="off"
                value={config.password ?? ""}
                onChange={(e) => setConfig({ ...config, password: e.target.value })}
              />
            </label>
          </div>
          <Button variant="selected" disabled={busy} onClick={() => void connect()}>
            {busy ? "Connecting..." : "Connect"}
          </Button>
        </div>
      )}

      {connected && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-ui-body">
            <div className="flex flex-col">
              <span className="font-medium">
                Connected to {config.host}
                {release ? ` (XMage ${release})` : ""}
              </span>
              <span className="text-muted-foreground">
                {catalog.roomUsers.length} users online
                {linkState && linkState !== "restored" ? ` · link ${linkState}` : ""}
              </span>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void refreshTables()}
              >
                Refresh
              </Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void disconnect()}>
                Disconnect
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-ui-body">
              Deck
              <select
                className="h-9 rounded-md border bg-background px-2"
                value={selected?.id ?? ""}
                disabled={busy}
                onChange={(e) => {
                  setDeckId(e.target.value);
                  setValidation(null);
                }}
              >
                {savedDecks.map((saved) => (
                  <option key={saved.id} value={saved.id}>
                    {saved.deck.name}
                  </option>
                ))}
              </select>
            </label>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !selected}
              onClick={() => void checkDeck()}
            >
              Check legality
            </Button>
            <Button
              variant="selected"
              size="sm"
              disabled={busy || !selected || botTypes.length === 0}
              onClick={() => void playAi()}
              title={
                botTypes.length === 0
                  ? "This server offers no AI player types."
                  : "Create and start a quick match against the server AI."
              }
            >
              Quick match vs AI
            </Button>
          </div>

          {savedDecks.length === 0 && (
            <p className="text-ui-body text-muted-foreground">
              Save a deck in the deck editor first.
            </p>
          )}

          {validation && (
            <div className="rounded-md border p-3 text-ui-body">
              <div className="flex items-center justify-between font-medium">
                <span>
                  {!validation.ready
                    ? "Card database is still loading on the proxy."
                    : validation.missing.length === 0 &&
                        validation.mismatches.length === 0 &&
                        validation.formatValid
                      ? "Deck is ready for this XMage server."
                      : "Deck has issues for this server or format."}
                </span>
                <Button variant="outline" size="sm" onClick={() => setValidation(null)}>
                  Dismiss
                </Button>
              </div>
              {validation.missing.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-destructive">
                  {validation.missing.map((item, idx) => (
                    <li key={`miss-${idx}`}>
                      Missing {item.cardName} ({item.setCode}/{item.cardNumber}) · {item.reason}
                    </li>
                  ))}
                </ul>
              )}
              {validation.mismatches.length > 0 && (
                <ul className="mt-2 list-disc pl-5">
                  {validation.mismatches.map((item, idx) => (
                    <li key={`mis-${idx}`}>
                      {item.cardName} resolves to {item.resolvedName} ({item.setCode}/
                      {item.cardNumber})
                    </li>
                  ))}
                </ul>
              )}
              {validation.formatErrors.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-destructive">
                  {validation.formatErrors.map((msg, idx) => (
                    <li key={`fmt-${idx}`}>{msg}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {matchInfo && (
            <div className="flex items-center justify-between rounded-md border p-3 text-ui-body">
              <span>
                Match {matchInfo.matchOver ? "finished" : "in progress"} · {matchInfo.wins}-
                {matchInfo.losses} {matchInfo.matchInfo}
              </span>
              <Button variant="outline" size="sm" onClick={() => setMatchInfo(null)}>
                Close
              </Button>
            </div>
          )}

          {sideboard && (
            <div className="flex flex-col gap-3 rounded-md border p-4 text-ui-body">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">
                  Sideboard — {sideboard.deckName} ({sideboard.timeLeft}s)
                </h2>
                <Button
                  variant="selected"
                  size="sm"
                  disabled={busy}
                  onClick={() => void submitSideboard()}
                >
                  Submit deck
                </Button>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <h3 className="mb-1 font-medium">Maindeck ({sideboard.maindeck.length})</h3>
                  <ul className="max-h-56 overflow-y-auto rounded-md border p-2">
                    {sideboard.maindeck.map((card) => (
                      <li key={card.instanceId}>
                        <button
                          type="button"
                          className="w-full rounded px-2 py-1 text-left hover:bg-muted"
                          onClick={() => moveSideboardCard(card.instanceId, "main")}
                        >
                          {card.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-1 font-medium">Sideboard ({sideboard.sideboard.length})</h3>
                  <ul className="max-h-56 overflow-y-auto rounded-md border p-2">
                    {sideboard.sideboard.map((card) => (
                      <li key={card.instanceId}>
                        <button
                          type="button"
                          className="w-full rounded px-2 py-1 text-left hover:bg-muted"
                          onClick={() => moveSideboardCard(card.instanceId, "side")}
                        >
                          {card.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {seated && (
            <div className="flex flex-col gap-3 rounded-md border p-4 text-ui-body">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{seated.name}</h2>
                  <p className="text-muted-foreground">
                    {seated.gameType} · {seated.deckType}
                  </p>
                </div>
                <div className="flex gap-2">
                  {seated.owner && (
                    <Button
                      variant="selected"
                      size="sm"
                      disabled={busy}
                      onClick={() => void startSeatedMatch()}
                    >
                      Start match
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void leaveOrRemoveSeated(seated.owner)}
                  >
                    {seated.owner ? "Remove table" : "Leave table"}
                  </Button>
                </div>
              </div>
              {seatedRow && (
                <ul className="flex flex-col gap-1">
                  {seatedRow.seatsDetail.map((seat) => (
                    <li
                      key={seat.seatNum}
                      className="flex items-center justify-between rounded-md border px-3 py-2"
                    >
                      <span>
                        Seat {seat.seatNum + 1}: {seat.playerName || "(open)"} · {seat.playerType}
                      </span>
                      {seated.owner && (
                        <Button
                          variant={swapSelection === seat.seatNum ? "selected" : "outline"}
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleSeatSwap(seat.seatNum)}
                        >
                          {swapSelection === seat.seatNum ? "Pick seat" : "Swap"}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {tableChatId && (
                <div className="flex flex-col gap-2">
                  <div className="max-h-36 overflow-y-auto rounded-md border p-2">
                    {tableChatEntries.length === 0 && (
                      <p className="text-muted-foreground">No messages in this table yet.</p>
                    )}
                    {tableChatEntries.map((entry, idx) => (
                      <div key={`tc-${idx}`}>
                        <span className="font-medium">{entry.username || "Server"}: </span>
                        <span>{entry.message}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={tableChatDraft}
                      placeholder="Message table..."
                      onChange={(e) => setTableChatDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void sendTableChat();
                      }}
                    />
                    <Button variant="outline" size="sm" onClick={() => void sendTableChat()}>
                      Send
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <Button
              variant={tab === "tables" ? "selected" : "outline"}
              size="sm"
              onClick={() => setTab("tables")}
            >
              Tables ({openRows.length} open / {runningRows.length} live)
            </Button>
            <Button
              variant={tab === "create" ? "selected" : "outline"}
              size="sm"
              onClick={() => setTab("create")}
            >
              Create table
            </Button>
            <Button
              variant={tab === "chat" ? "selected" : "outline"}
              size="sm"
              onClick={() => setTab("chat")}
            >
              Room chat ({catalog.roomUsers.length})
            </Button>
          </div>

          {tab === "tables" && (
            <div className="flex flex-col gap-3">
              <div className="flex gap-2">
                <Button
                  variant={filter === "open" ? "selected" : "outline"}
                  size="sm"
                  onClick={() => setFilter("open")}
                >
                  Open
                </Button>
                <Button
                  variant={filter === "running" ? "selected" : "outline"}
                  size="sm"
                  onClick={() => setFilter("running")}
                >
                  Running
                </Button>
                <Button
                  variant={filter === "all" ? "selected" : "outline"}
                  size="sm"
                  onClick={() => setFilter("all")}
                >
                  All
                </Button>
              </div>
              {(() => {
                const list =
                  filter === "open"
                    ? allRows.filter((row) => openRows.some((open) => open.tableId === row.tableId))
                    : filter === "running"
                      ? runningRows
                      : allRows;
                if (list.length === 0) {
                  return (
                    <p className="text-ui-body text-muted-foreground">
                      No matching tables right now. Create one or refresh in a moment.
                    </p>
                  );
                }
                return (
                  <ul className="flex flex-col gap-2">
                    {list.map((table) => {
                      const canJoin = openRows.some((open) => open.tableId === table.tableId);
                      const canWatch =
                        table.tableState === "DUELING" &&
                        table.spectatorsAllowed &&
                        table.gameIds.length > 0;
                      return (
                        <li
                          key={table.tableId}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-ui-body"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium">
                              {table.name} · {table.host}
                            </div>
                            <div className="truncate text-muted-foreground">
                              {table.gameType} · {table.deckType} · seats {table.seats} ·{" "}
                              {table.tableState}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {canJoin && table.passworded && (
                              <input
                                type="password"
                                aria-label={`Password for ${table.name}`}
                                placeholder="Password"
                                autoComplete="off"
                                value={passwords[table.tableId] ?? ""}
                                onChange={(e) =>
                                  setPasswords((current) => ({
                                    ...current,
                                    [table.tableId]: e.target.value,
                                  }))
                                }
                                className="w-32 rounded-md border bg-transparent px-2 py-1 text-ui-body"
                              />
                            )}
                            {canJoin && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={
                                  busy ||
                                  !selected ||
                                  Boolean(seated) ||
                                  (table.passworded && !passwords[table.tableId])
                                }
                                onClick={() => void joinExistingTable(table)}
                              >
                                Join
                              </Button>
                            )}
                            {canWatch && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={busy || !selected}
                                onClick={() => void watchRunningTable(table)}
                              >
                                Watch
                              </Button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                );
              })()}
            </div>
          )}

          {tab === "create" && (
            <div className="flex flex-col gap-3 rounded-md border p-4 text-ui-body">
              <div className="grid gap-3 md:grid-cols-2">
                <label className="flex flex-col gap-1">
                  Table name
                  <Input
                    value={createOpts.name}
                    onChange={(e) => setCreateOpts({ ...createOpts, name: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Password (optional)
                  <Input
                    type="password"
                    autoComplete="off"
                    value={createOpts.password}
                    onChange={(e) => setCreateOpts({ ...createOpts, password: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Game type
                  <select
                    className="h-9 rounded-md border bg-background px-2"
                    value={createOpts.gameType}
                    onChange={(e) => updateGameType(e.target.value)}
                  >
                    {gameTypes.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  Deck type
                  <select
                    className="h-9 rounded-md border bg-background px-2"
                    value={createOpts.deckType}
                    onChange={(e) => setCreateOpts({ ...createOpts, deckType: e.target.value })}
                  >
                    {deckTypes.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  Match format
                  <select
                    className="h-9 rounded-md border bg-background px-2"
                    value={createOpts.winsNeeded}
                    onChange={(e) =>
                      setCreateOpts({ ...createOpts, winsNeeded: Number(e.target.value) })
                    }
                  >
                    <option value={1}>Best of 1 (1 win)</option>
                    <option value={2}>Best of 3 (2 wins)</option>
                    <option value={3}>Best of 5 (3 wins)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  Time limit
                  <select
                    className="h-9 rounded-md border bg-background px-2"
                    value={createOpts.timeLimit}
                    onChange={(e) => setCreateOpts({ ...createOpts, timeLimit: e.target.value })}
                  >
                    {TIME_LIMITS.map((limit) => (
                      <option key={limit} value={limit}>
                        {limit}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  Skill level
                  <select
                    className="h-9 rounded-md border bg-background px-2"
                    value={createOpts.skillLevel}
                    onChange={(e) => setCreateOpts({ ...createOpts, skillLevel: e.target.value })}
                  >
                    {SKILL_LEVELS.map((level) => (
                      <option key={level} value={level}>
                        {level}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap items-center gap-4 pt-5">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={createOpts.spectatorsAllowed}
                      onChange={(e) =>
                        setCreateOpts({ ...createOpts, spectatorsAllowed: e.target.checked })
                      }
                    />
                    Allow spectators
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={createOpts.rollbackTurnsAllowed}
                      onChange={(e) =>
                        setCreateOpts({ ...createOpts, rollbackTurnsAllowed: e.target.checked })
                      }
                    />
                    Allow rollbacks
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={createOpts.rated}
                      onChange={(e) => setCreateOpts({ ...createOpts, rated: e.target.checked })}
                    />
                    Rated
                  </label>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Seats ({createOpts.playerTypes.length})</span>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={createOpts.playerTypes.length <= 2}
                      onClick={() =>
                        setCreateOpts((prev) => ({
                          ...prev,
                          playerTypes: prev.playerTypes.slice(0, -1),
                        }))
                      }
                    >
                      Remove seat
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={createOpts.playerTypes.length >= 8}
                      onClick={() =>
                        setCreateOpts((prev) => ({
                          ...prev,
                          playerTypes: [...prev.playerTypes, "HUMAN"],
                        }))
                      }
                    >
                      Add seat
                    </Button>
                  </div>
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  {createOpts.playerTypes.map((type, idx) => (
                    <label key={`seat-${idx}`} className="flex items-center gap-2">
                      <span className="w-16">Seat {idx + 1}</span>
                      <select
                        className="h-9 flex-1 rounded-md border bg-background px-2"
                        value={type}
                        disabled={idx === 0}
                        onChange={(e) => updateSeatType(idx, e.target.value)}
                      >
                        <option value="HUMAN">HUMAN</option>
                        {botTypes.map((bot) => (
                          <option key={bot} value={bot}>
                            {bot}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>

              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => setShowAdvanced((current) => !current)}
              >
                {showAdvanced ? "Hide advanced options" : "Show advanced options"}
              </Button>

              {showAdvanced && (
                <div className="grid gap-3 rounded-md border p-3 md:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    Free mulligans
                    <Input
                      inputMode="numeric"
                      value={String(createOpts.freeMulligans ?? 0)}
                      onChange={(e) =>
                        setCreateOpts({ ...createOpts, freeMulligans: Number(e.target.value) || 0 })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    AI skill (1–10)
                    <Input
                      inputMode="numeric"
                      value={String(createOpts.botSkill ?? 2)}
                      onChange={(e) =>
                        setCreateOpts({
                          ...createOpts,
                          botSkill: Math.max(1, Math.min(10, Number(e.target.value) || 2)),
                        })
                      }
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={createOpts.customStartLifeEnabled === true}
                      onChange={(e) =>
                        setCreateOpts({
                          ...createOpts,
                          customStartLifeEnabled: e.target.checked,
                          customStartLife: createOpts.customStartLife ?? 20,
                        })
                      }
                    />
                    Custom starting life
                  </label>
                  {createOpts.customStartLifeEnabled && (
                    <Input
                      inputMode="numeric"
                      value={String(createOpts.customStartLife ?? 20)}
                      onChange={(e) =>
                        setCreateOpts({
                          ...createOpts,
                          customStartLife: Number(e.target.value) || 20,
                        })
                      }
                    />
                  )}
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={createOpts.customStartHandSizeEnabled === true}
                      onChange={(e) =>
                        setCreateOpts({
                          ...createOpts,
                          customStartHandSizeEnabled: e.target.checked,
                          customStartHandSize: createOpts.customStartHandSize ?? 7,
                        })
                      }
                    />
                    Custom starting hand size
                  </label>
                  {createOpts.customStartHandSizeEnabled && (
                    <Input
                      inputMode="numeric"
                      value={String(createOpts.customStartHandSize ?? 7)}
                      onChange={(e) =>
                        setCreateOpts({
                          ...createOpts,
                          customStartHandSize: Number(e.target.value) || 7,
                        })
                      }
                    />
                  )}
                </div>
              )}

              <Button
                variant="selected"
                disabled={busy || !selected || Boolean(seated)}
                onClick={() => void createAndSit()}
              >
                Create table
              </Button>
            </div>
          )}

          {tab === "chat" && (
            <div className="grid gap-3 md:grid-cols-3 text-ui-body">
              <div className="flex flex-col gap-2 md:col-span-2">
                <div className="max-h-64 overflow-y-auto rounded-md border p-2">
                  {roomChatEntries.length === 0 && (
                    <p className="text-muted-foreground">No messages yet.</p>
                  )}
                  {roomChatEntries.map((entry, idx) => (
                    <div key={`rc-${idx}`}>
                      <span className="font-medium">{entry.username || "Server"}: </span>
                      <span>{entry.message}</span>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Input
                    value={chatDraft}
                    disabled={!catalog.roomChatId}
                    placeholder="Message room..."
                    onChange={(e) => setChatDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void sendRoomChat();
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!catalog.roomChatId}
                    onClick={() => void sendRoomChat()}
                  >
                    Send
                  </Button>
                </div>
              </div>
              <div className="rounded-md border p-2">
                <h3 className="mb-1 font-medium">Users ({catalog.roomUsers.length})</h3>
                <ul className="max-h-64 overflow-y-auto">
                  {catalog.roomUsers.map((user) => (
                    <li key={user} className="truncate py-0.5">
                      {user}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </>
      )}

      {error && (
        <p role="alert" className="text-ui-body text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
