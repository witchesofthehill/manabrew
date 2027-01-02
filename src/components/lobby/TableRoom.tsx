import { useState } from "react";
import { boardBackgroundUrl } from "@/pixi/board/boardBackgrounds";
import { LibraryBig, Link, LogOut, Swords } from "lucide-react";
import { OpenTableSeats } from "@/components/lobby/OpenTableSeats";
import {
  seatedPlayers,
  tableController,
  tableStartsAutomatically,
  xmageTableOwner,
} from "@/components/lobby/tables.utils";
import { TableRoomHeader } from "@/components/lobby/TableRoomHeader";
import { InvitePlayersDialog } from "@/components/lobby/InvitePlayersDialog";
import { Button } from "@/components/ui/button";
import { trackClientUiAction } from "@/lib/clientAnalyticsFunnel";
import { tableInviteLink } from "@/lib/deckShareLink";
import { getServerConnectionDefaults } from "@/config/webRuntimeConfig";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import { toast } from "sonner";
import { RELAY_FEATURE, type GameFormat, type RoomInfo } from "@/types/server";
import { useServerStore } from "@/stores/useServerStore";
import type { TableRoomDeckSelection } from "./tableRoom.types";
interface TableRoomProps {
  room: RoomInfo;
  roomPassword?: string | null;
  username: string | null;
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
export function TableRoom({
  room,
  roomPassword,
  username,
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
}: TableRoomProps) {
  const [inviting, setInviting] = useState(false);
  const invitesEnabled = useServerStore((s) => s.relayFeatures.includes(RELAY_FEATURE.RoomInvites));
  const defaults = getServerConnectionDefaults();
  const lanTarget = useServerStore((s) => s.lanTarget);
  const onDefaultRelay = usePreferencesStore(
    (s) => !lanTarget && s.serverHost === defaults.host && s.serverPort === defaults.port,
  );
  const myPlayer = room.players.find((player) => player.username === username);
  const controllerName = tableController(room);
  const autoStart = tableStartsAutomatically(room);
  const seated = seatedPlayers(room);
  const isController = controllerName === username;
  const isLimitedRoom = !!(room.draft_config || room.sealed_config);
  const isBridged = room.engine === "Xmage" || room.engine === "ForgeWeb";
  const xmageOwner = xmageTableOwner(room);
  const startLabel = !xmageOwner
    ? "Start game"
    : room.players.length > 1
      ? "Take seats"
      : "Take seat";
  const needsFormat = room.format === "Any" && !isLimitedRoom;
  const isOpenFormat = room.format === "Any" || isLimitedRoom;
  const minReady = room.draft_config
    ? room.draft_config.fill_with_bots
      ? 1
      : room.max_players
    : isOpenFormat
      ? 1
      : 2;
  const allOtherPlayersReady =
    seated.length >= minReady &&
    room.players
      .filter((player) => player.username !== controllerName)
      .every((player) => player.ready);
  const controllerHasDeck =
    isLimitedRoom ||
    !!room.players.find((player) => player.username === controllerName)?.selected_deck_name;
  const canStart =
    room.status === "Lobby" &&
    !needsFormat &&
    allOtherPlayersReady &&
    controllerHasDeck &&
    room.players.every(
      (player) => player.connected && (isOpenFormat || !!player.selected_deck_name),
    );
  const needsDeck = !isOpenFormat && !myPlayer?.selected_deck_name;
  const readyCount = seated.filter(
    (player) => player.ready || (!autoStart && player.username === controllerName),
  ).length;
  const openSeats = room.max_players - seated.length;
  const requiredPlayers = Math.max(0, minReady - seated.length);
  const modeLabel = room.draft_config
    ? (room.draft_config.cube_name ?? room.draft_config.set_code ?? `Draft`)
    : room.sealed_config
      ? (room.sealed_config.cube_name ?? room.sealed_config.set_code ?? `Sealed`)
      : room.format;
  const canChooseDeck = !isOpenFormat && room.status === "Lobby" && !!deckSelection;
  const canShareLink =
    room.status === "Lobby" && openSeats > 0 && !room.matchmade_bracket && onDefaultRelay;
  const onInvitePlayer =
    room.status === "Lobby" && openSeats > 0 && invitesEnabled
      ? () => setInviting(true)
      : undefined;
  async function copyInviteLink() {
    trackClientUiAction("lobby_invite");
    try {
      await navigator.clipboard.writeText(tableInviteLink(room.room_id));
      toast.success(
        room.password_protected
          ? "Invite link copied. Send the table password too."
          : "Invite link copied",
      );
    } catch {
      toast.error("Could not copy the invite link");
    }
  }
  function renderPrimaryAction() {
    if (room.status !== "Lobby") {
      return (
        <div className="rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-center sm:text-right">
          <p className="text-ui-label font-medium text-primary">Game in progress</p>
          <p className="text-ui-meta text-muted-foreground">Opening the game table...</p>
        </div>
      );
    }
    if (needsFormat) {
      return (
        <div className="rounded-lg border border-border/60 bg-muted/30 px-4 py-2.5 text-center sm:text-right">
          <p className="text-ui-label font-medium">Choose a format</p>
          <p className="text-ui-meta text-muted-foreground">Select a format above to continue.</p>
        </div>
      );
    }
    if (needsDeck) {
      return (
        <Button variant="primary" size="lg" disabled className="w-full sm:w-auto">
          {isController ? startLabel : "Ready up"}
        </Button>
      );
    }
    if (!isController && myPlayer && !myPlayer.ready) {
      return (
        <Button
          variant="primary"
          size="lg"
          onClick={() => onSetReady(true)}
          disabled={deckSelection?.busy}
          className="w-full sm:w-auto"
        >
          Ready up
        </Button>
      );
    }
    if (!isController && myPlayer?.ready) {
      return (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5">
          <div>
            <p className="text-ui-label font-medium text-primary">You're ready</p>
            <p className="text-ui-meta text-muted-foreground">
              {autoStart
                ? "Starting automatically once the table is full and everyone is ready."
                : "Waiting for the host to start."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSetReady(false)}
            disabled={deckSelection?.busy}
            className="rounded-sm text-ui-meta text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:no-underline"
          >
            Unready
          </button>
        </div>
      );
    }
    if (isController && canStart) {
      if (room.draft_config && onStartDraft) {
        return (
          <Button
            variant="primary"
            size="lg"
            onClick={onStartDraft}
            disabled={startingLimited}
            className="w-full sm:w-auto"
          >
            <Swords /> {startingLimited ? `Starting...` : `Start draft`}
          </Button>
        );
      }
      if (room.sealed_config && onStartSealed) {
        return (
          <Button
            variant="primary"
            size="lg"
            onClick={onStartSealed}
            disabled={startingLimited}
            className="w-full sm:w-auto"
          >
            <Swords /> {startingLimited ? `Starting...` : `Start sealed`}
          </Button>
        );
      }
      return (
        <Button
          variant="primary"
          size="lg"
          onClick={onStartGame}
          disabled={startingGame || deckSelection?.busy}
          className="w-full sm:w-auto"
        >
          <Swords /> {startingGame ? (xmageOwner ? "Taking seat..." : "Starting...") : startLabel}
        </Button>
      );
    }
    return (
      <div className="rounded-lg border border-border/60 bg-muted/30 px-4 py-2.5 text-center sm:text-right">
        <p className="text-ui-label font-medium">
          {requiredPlayers > 0 ? `Waiting for ${requiredPlayers} more` : `Waiting for players`}
        </p>
        <p className="text-ui-meta text-muted-foreground">
          {requiredPlayers > 0
            ? `Your table is open for others to join.`
            : `Everyone at the table needs to be ready.`}
        </p>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col px-4 py-3 sm:px-6 lg:px-8">
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-card/85">
        <TableRoomHeader
          room={room}
          roomPassword={roomPassword}
          modeLabel={modeLabel}
          isController={isController}
          isLimitedRoom={isLimitedRoom}
          onSetFormat={isBridged ? undefined : onSetFormat}
          onSetMaxPlayers={isBridged ? undefined : onSetMaxPlayers}
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="flex min-h-64 flex-1 items-center justify-center p-4 [container-type:size] sm:p-6">
            <OpenTableSeats
              players={seated}
              maxPlayers={room.max_players}
              showSeatLabels
              openFormat={isOpenFormat}
              youUsername={username}
              removableBots={isController && room.status === "Lobby" ? mySpawnedBots : []}
              onRemoveBot={deckSelection?.busy ? undefined : onRemoveBot}
              selectedUsername={canChooseDeck ? deckSelection?.selectedUsername : undefined}
              onSelectSeat={
                canChooseDeck && !deckSelection?.busy ? deckSelection?.onSelectSeat : undefined
              }
              onAddBot={
                canChooseDeck && isController && !isBridged && !deckSelection?.busy
                  ? onAddBot
                  : undefined
              }
              onInvitePlayer={onInvitePlayer}
              size="room"
              className="w-[min(100%,160cqh)] max-w-none"
              backgroundUrl={boardBackgroundUrl(room.table_style)}
              centerContent={
                <span className="flex flex-col items-center gap-1">
                  <span className="font-serif text-lg font-semibold text-foreground/90 sm:text-xl">
                    {modeLabel}
                  </span>
                  <span className="text-ui-meta font-medium text-muted-foreground">
                    {readyCount}/{seated.length} ready
                  </span>
                </span>
              }
            />
          </div>
          {canChooseDeck && isController && !isBridged && (
            <p className="px-3 pb-3 text-center text-ui-meta text-muted-foreground">
              Select a bot to choose its deck. Hover or tap + for seat actions.
            </p>
          )}
        </div>
        {xmageOwner && room.status === "Lobby" && (
          <p className="shrink-0 border-t bg-muted/30 px-4 py-3 text-center text-ui-body text-muted-foreground sm:px-6">
            This table is on XMage.{" "}
            <span className="font-medium text-foreground">{xmageOwner} starts the match there</span>
            {room.max_players > 2
              ? ", usually once the seats are full. That can take several minutes."
              : ". That can take a few minutes."}
          </p>
        )}
        <footer className="flex shrink-0 flex-col gap-4 border-t px-4 py-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6">
          {canChooseDeck ? (
            <Button
              variant="outline"
              size="lg"
              onClick={() => username && deckSelection?.onSelectSeat(username)}
              disabled={deckSelection?.busy}
              className="w-full min-w-0 sm:w-auto sm:max-w-sm"
            >
              <LibraryBig />
              <span className="truncate">{myPlayer?.selected_deck_name ?? "Choose deck"}</span>
            </Button>
          ) : (
            <div className="min-w-0 sm:flex-1">
              <span className="block text-ui-meta text-muted-foreground">Your deck</span>
              <span className="block truncate text-ui-label font-medium">
                {isOpenFormat
                  ? "Ready when you are"
                  : (myPlayer?.selected_deck_name ?? "Choose your deck")}
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canShareLink && (
              <Button variant="outline" size="sm" onClick={() => void copyInviteLink()}>
                <Link /> Copy invite link
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={onLeaveRoom}
              className="text-muted-foreground hover:text-destructive"
            >
              <LogOut /> Leave table
            </Button>
            {renderPrimaryAction()}
          </div>
        </footer>
      </section>
      <InvitePlayersDialog open={inviting && !!onInvitePlayer} onClose={() => setInviting(false)} />
    </div>
  );
}
