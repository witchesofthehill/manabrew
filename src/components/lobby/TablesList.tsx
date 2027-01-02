import { useState } from "react";
import { useMatchmakingStore } from "@/stores/useMatchmakingStore";
import { useServerStore } from "@/stores/useServerStore";
import { RELAY_FEATURE } from "@/types/server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ChooseFormatDialog } from "@/components/lobby/ChooseFormatDialog";
import { FindGameDialog } from "@/components/lobby/FindGameDialog";
import { JoinPasswordDialog } from "@/components/lobby/JoinPasswordDialog";
import { MultiplayerStartPanel } from "@/components/lobby/MultiplayerStartPanel";
import { OpenTableCard } from "@/components/lobby/OpenTableCard";
import { TableRoom } from "@/components/lobby/TableRoom";
import { XmageWaitingPanel } from "@/components/lobby/XmageWaitingPanel";
import { needsFormatChoice } from "@/components/lobby/tables.utils";
import { RefreshCw, Search } from "lucide-react";
import type { GameFormat, RoomInfo } from "@/types/server";
import { USER_FACING_ERROR_MESSAGES } from "@/types/server";
import type { ServerErrorCode } from "@/types/server";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useIsShortScreen, useIsTouch } from "@/hooks/useBreakpoints";
const HIDDEN_ROOM_NAMES = new Set(["free room", "free pod"]);
import type { TableRoomDeckSelection } from "./tableRoom.types";
interface TablesListProps {
  rooms: RoomInfo[];
  currentRoom: RoomInfo | null;
  /** The XMage table the player waits at while this list stays open. */
  waitingRoom: RoomInfo | null;
  roomPassword?: string | null;
  username: string | null;
  onNewGame: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  refreshDisabled: boolean;
  disabled?: boolean;
  onJoinRoom: (roomId: string, password?: string, format?: GameFormat) => Promise<void>;
  onWatchRoom: (roomId: string, password?: string) => Promise<void>;
  onLeaveRoom: () => void;
  onSetReady: (ready: boolean) => void;
  onSetFormat?: (format: GameFormat) => void;
  onSetMaxPlayers?: (maxPlayers: number) => void;
  deckSelection?: TableRoomDeckSelection;
  onStartGame: () => void;
  onStartDraft?: () => void;
  onStartSealed?: () => void;
  startingLimited?: boolean;
  startingGame?: boolean;
  onAddBot?: (seatIndex: number) => void;
  onRemoveBot?: (username: string) => void;
  mySpawnedBots?: string[];
}
export function TablesList({
  rooms,
  currentRoom,
  waitingRoom,
  roomPassword,
  username,
  onNewGame,
  onRefresh,
  refreshing,
  refreshDisabled,
  disabled = false,
  onJoinRoom,
  onWatchRoom,
  onLeaveRoom,
  onSetReady,
  onSetFormat,
  onSetMaxPlayers,
  deckSelection,
  onStartGame,
  onStartDraft,
  onStartSealed,
  startingLimited = false,
  startingGame = false,
  onAddBot,
  onRemoveBot,
  mySpawnedBots = [],
}: TablesListProps) {
  const [findGameOpen, setFindGameOpen] = useState(false);
  const matchmakingSupported = useServerStore((state) =>
    state.relayFeatures.includes(RELAY_FEATURE.Matchmaking),
  );
  const matchmakingIdle = useMatchmakingStore((state) => state.phase === "idle");
  const [joiningRoomId, setJoiningRoomId] = useState<string | null>(null);
  const [passwordRoom, setPasswordRoom] = useState<RoomInfo | null>(null);
  const [formatRoom, setFormatRoom] = useState<RoomInfo | null>(null);
  const [formatAfterJoin, setFormatAfterJoin] = useState(false);
  const [search, setSearch] = useState("");
  const shortScreen = useIsShortScreen();
  const isTouch = useIsTouch();
  const shortTouch = shortScreen && isTouch;
  async function handleJoinRoom(roomId: string, password?: string, format?: GameFormat) {
    if (joiningRoomId) return;
    setJoiningRoomId(roomId);
    try {
      const room = rooms.find((entry) => entry.room_id === roomId);
      if (room?.status === "InGame") await onWatchRoom(roomId, password);
      else await onJoinRoom(roomId, password, format);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const message = USER_FACING_ERROR_MESSAGES[code as ServerErrorCode];
      toast.error(message ?? `Couldn't join the table.`);
    } finally {
      setJoiningRoomId(null);
    }
  }
  function requestJoin(room: RoomInfo) {
    if (room.password_protected) {
      setPasswordRoom(room);
    } else if (needsFormatChoice(room)) {
      setFormatAfterJoin(false);
      setFormatRoom(room);
    } else {
      void handleJoinRoom(room.room_id);
    }
  }
  async function joinThenChooseFormat(room: RoomInfo, password: string) {
    if (room.status === "InGame") {
      await onWatchRoom(room.room_id, password);
      return;
    }
    await onJoinRoom(room.room_id, password);
    if (needsFormatChoice(room)) {
      setFormatAfterJoin(true);
      setFormatRoom(room);
    }
  }
  const formatDialog = (
    <ChooseFormatDialog
      room={formatRoom}
      onClose={() => setFormatRoom(null)}
      onSelect={(room, format) => {
        if (formatAfterJoin) {
          onSetFormat?.(format);
        } else {
          void handleJoinRoom(room.room_id, undefined, format);
        }
      }}
    />
  );
  if (currentRoom) {
    return (
      <>
        <TableRoom
          room={currentRoom}
          roomPassword={roomPassword}
          username={username}
          onLeaveRoom={onLeaveRoom}
          onSetReady={onSetReady}
          onSetFormat={onSetFormat}
          onSetMaxPlayers={onSetMaxPlayers}
          deckSelection={deckSelection}
          onStartGame={onStartGame}
          onStartDraft={onStartDraft}
          onStartSealed={onStartSealed}
          startingLimited={startingLimited}
          startingGame={startingGame}
          onAddBot={onAddBot}
          onRemoveBot={onRemoveBot}
          mySpawnedBots={mySpawnedBots}
        />
        {formatDialog}
      </>
    );
  }
  const trimmedSearch = search.trim().toLowerCase();
  const ordinaryRooms = rooms
    .filter(
      (room) =>
        !HIDDEN_ROOM_NAMES.has(room.room_name.trim().toLowerCase()) ||
        room.players.some((player) => !player.is_bot),
    )
    .filter((room) => !room.official || room.players.length > 0);
  const visibleRooms = ordinaryRooms.filter(
    (room) =>
      !trimmedSearch ||
      room.room_name.toLowerCase().includes(trimmedSearch) ||
      room.host.toLowerCase().includes(trimmedSearch) ||
      room.format.toLowerCase().includes(trimmedSearch) ||
      room.players.some(
        (player) =>
          player.username.toLowerCase().includes(trimmedSearch) ||
          player.selected_deck_name?.toLowerCase().includes(trimmedSearch),
      ),
  );
  const hasTables = ordinaryRooms.length > 0;
  return (
    <div className="flex h-full flex-col">
      <ScrollArea className="flex-1">
        <div
          className={cn(
            "space-y-6 px-4 pb-6 pt-3 sm:px-6 lg:px-8",
            shortTouch && "space-y-3 py-2 sm:py-2",
          )}
        >
          {waitingRoom ? (
            <XmageWaitingPanel room={waitingRoom} />
          ) : (
            <MultiplayerStartPanel
              disabled={disabled}
              searching={!matchmakingIdle}
              onSetUp={onNewGame}
              onFindGame={
                matchmakingSupported && matchmakingIdle ? () => setFindGameOpen(true) : undefined
              }
            />
          )}

          <section className={cn("space-y-3", shortTouch && "space-y-2")}>
            <div>
              <h2
                className={cn(
                  "font-serif text-3xl font-semibold sm:text-4xl",
                  shortTouch && "text-2xl sm:text-2xl",
                )}
              >
                Tables from other players
              </h2>
              <p
                className={cn(
                  "ml-2 mt-2 text-ui-meta text-muted-foreground",
                  shortTouch && "hidden",
                )}
              >
                Join an open table or watch a game in progress.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search tables"
                  placeholder="Search tables…"
                  className="min-h-8 pl-8 text-ui-input touch:min-h-11"
                />
              </div>
              <Button
                variant="outline"
                onClick={onRefresh}
                disabled={refreshDisabled || refreshing}
                title="Refresh tables"
                className="min-h-8 w-8 shrink-0 touch:min-h-11 touch:w-11 touch:min-h-11 touch:min-w-11"
              >
                <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
              </Button>
            </div>

            <p className="ml-2 text-ui-meta text-muted-foreground">
              {visibleRooms.length} {visibleRooms.length === 1 ? `table` : `tables`}
            </p>

            {visibleRooms.length > 0 ? (
              <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))]">
                {visibleRooms.map((room) => (
                  <OpenTableCard
                    key={room.room_id}
                    room={room}
                    currentRoomId={waitingRoom?.room_id ?? null}
                    joining={joiningRoomId === room.room_id}
                    onJoin={requestJoin}
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 py-5 text-center">
                <p className="text-ui-body text-muted-foreground">
                  {hasTables ? "No tables match your search." : "No player tables are active."}
                </p>
                {!hasTables && !waitingRoom && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onNewGame}
                    disabled={disabled || !matchmakingIdle}
                  >
                    Create a table
                  </Button>
                )}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>

      <FindGameDialog open={findGameOpen} onOpenChange={setFindGameOpen} disabled={disabled} />
      <JoinPasswordDialog
        room={passwordRoom}
        onClose={() => setPasswordRoom(null)}
        onJoin={(room, password) => joinThenChooseFormat(room, password)}
      />

      {formatDialog}
    </div>
  );
}
