import type { Dispatch, SetStateAction } from "react";
import { toast } from "sonner";
import { createSinglePlayerSetup } from "@/game/singlePlayerSetup";
import { xmageApi } from "@/game/runtimeRegistry";
import {
  describeConnectError,
  validateCreateTable,
  type CreateTableOptions,
  type DeckValidationReport,
  type LobbyTableRow,
  type SideboardOffer,
} from "@/game/xmage/xmageConnectModel";
import type { XmageSeating } from "@/game/xmage/XmageGameApi";
import type { XmageServerCatalog } from "@/game/xmage/xmageSession";
import type { SavedDeck } from "@/stores/useDeckStore";
import { useGameStore } from "@/stores/useGameStore";
import type { SeatedTableState } from "@/views/xmage/xmagePlay.types";

interface UseXmageTableActionsParams {
  selected: SavedDeck | null;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  createOpts: CreateTableOptions;
  passwords: Record<string, string>;
  seated: SeatedTableState | null;
  setSeated: Dispatch<SetStateAction<SeatedTableState | null>>;
  tableChatId: string | null;
  setTableChatId: Dispatch<SetStateAction<string | null>>;
  swapSelection: number | null;
  setSwapSelection: Dispatch<SetStateAction<number | null>>;
  chatDraft: string;
  setChatDraft: Dispatch<SetStateAction<string>>;
  tableChatDraft: string;
  setTableChatDraft: Dispatch<SetStateAction<string>>;
  catalog: XmageServerCatalog;
  sideboard: SideboardOffer | null;
  setSideboard: Dispatch<SetStateAction<SideboardOffer | null>>;
  setValidation: Dispatch<SetStateAction<DeckValidationReport | null>>;
  refreshTables: () => Promise<void>;
  launchAttachedGame: (seating: Extract<XmageSeating, { kind: "attach" }>) => Promise<void>;
}

export function useXmageTableActions({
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
}: UseXmageTableActionsParams) {
  const startGame = useGameStore((s) => s.startGame);

  async function openTableChat(tableId: string) {
    const id = await xmageApi.getTableChatId(tableId).catch(() => null);
    if (id) {
      await xmageApi.joinChat(id).catch(() => undefined);
      setTableChatId(id);
    }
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

  async function joinExistingTable(table: LobbyTableRow) {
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

  return {
    checkDeck,
    playAi,
    createAndSit,
    joinExistingTable,
    watchRunningTable,
    leaveOrRemoveSeated,
    startSeatedMatch,
    handleSeatSwap,
    sendRoomChat,
    sendTableChat,
    submitSideboard,
  };
}
