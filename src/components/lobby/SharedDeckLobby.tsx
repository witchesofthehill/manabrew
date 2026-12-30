import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSharedDeck } from "@/hooks/useSharedDeck";
import { useServerStore } from "@/stores/useServerStore";
import { getFormat } from "@/lib/formats";
import { joinLinkedTable, TABLE_NEEDS_HOST, TABLE_NEEDS_HOST_MESSAGE } from "@/game/reservedTable";
import { seatedPlayers } from "@/components/lobby/tables.utils";
import { noteClientInviteAccepted, trackClientUiAction } from "@/lib/clientAnalyticsFunnel";
import { SERVER_ERROR_CODE, USER_FACING_ERROR_MESSAGES } from "@/types/server";
import type { ServerErrorCode } from "@/types/server";
import type { Deck } from "@/protocol/deck";

interface SharedDeckLobbyProps {
  code: string | null;
  roomId: string | null;
  canSelect: boolean;
  onSelect: (deck: Deck, commanderName?: string) => Promise<void>;
}

export function SharedDeckLobby({ code, roomId, canSelect, onSelect }: SharedDeckLobbyProps) {
  const { deck, error: loadError, retryable, retry } = useSharedDeck(code);
  const location = useLocation();
  const navigate = useNavigate();
  const connected = useServerStore((state) => state.connected);
  const room = useServerStore((state) => state.currentRoom);
  const username = useServerStore((state) => state.username);
  const linkedRoom = useServerStore((state) =>
    roomId ? state.rooms.find((candidate) => candidate.room_id === roomId) : undefined,
  );
  const unavailable = !linkedRoom
    ? undefined
    : linkedRoom.status !== "Lobby"
      ? "The game at this table has already started."
      : seatedPlayers(linkedRoom).length >= linkedRoom.max_players
        ? "This table is full."
        : undefined;
  const ready = code === null || !!deck;
  const [passwordRejected, setPasswordRejected] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [applied, setApplied] = useState<string>();
  const attempted = useRef<string | undefined>(undefined);
  const roomFormat = room ? getFormat(room.format.toLowerCase()) : undefined;
  const formatMatches =
    room?.format === "Any" || (deck && (roomFormat?.deckFormat ?? roomFormat?.id) === deck.format);
  const eligible =
    connected &&
    canSelect &&
    room?.status === "Lobby" &&
    !room.draft_config &&
    !room.sealed_config &&
    (!roomId || room.room_id === roomId) &&
    formatMatches;
  const hasSelection = room?.players.find(
    (player) => player.username === username,
  )?.selected_deck_name;

  async function selectDeck() {
    if (!deck || !room || !eligible || busy) return;
    attempted.current = room.room_id;
    setBusy(true);
    setError(undefined);
    try {
      await onSelect(deck, deck.commanders?.[0]?.identity.name);
      setApplied(room.room_id);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not select the shared deck.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!deck || !room || !eligible || hasSelection || busy || attempted.current === room.room_id)
      return;
    void selectDeck();
  });

  async function join() {
    if (!roomId || !connected || room || busy) return;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomId)) {
      setError("This link has an invalid table ID. Ask for a new link.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      trackClientUiAction("lobby_join");
      await joinLinkedTable(roomId, password || undefined);
      noteClientInviteAccepted(roomId);
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      if (code === SERVER_ERROR_CODE.IncorrectPassword) setPasswordRejected(true);
      setError(
        USER_FACING_ERROR_MESSAGES[code as ServerErrorCode] ??
          (code === TABLE_NEEDS_HOST ? TABLE_NEEDS_HOST_MESSAGE : undefined) ??
          "Could not join this table. It may have closed or already started.",
      );
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    const params = new URLSearchParams(location.search);
    params.delete("d");
    params.delete("room");
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { replace: true, state: location.state },
    );
  }

  if (code === null && room && room.room_id === roomId) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-card px-4 py-3 text-ui-body sm:px-6 lg:px-8">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="break-words font-semibold">
          {code === null ? "You're invited to a table" : (deck?.name ?? "Shared deck")}
        </p>
        {loadError || error ? (
          <p role="alert" className="text-destructive">
            {loadError ?? error}
          </p>
        ) : (
          <p role="status" className="text-muted-foreground">
            {!ready
              ? "Loading deck…"
              : busy
                ? "Preparing your table…"
                : applied === room?.room_id && applied
                  ? "Your shared deck is selected."
                  : !connected
                    ? "Connecting to multiplayer…"
                    : roomId && room && room.room_id !== roomId
                      ? "Leave your current table to join the linked table."
                      : !room && unavailable
                        ? unavailable
                        : room && !eligible
                          ? "This deck cannot be selected at this table. Choose a table with a matching format."
                          : room
                            ? "Use this deck at your table."
                            : roomId
                              ? code === null
                                ? `Join ${linkedRoom?.room_name ?? "the linked table"}, then choose your deck.`
                                : `Join ${linkedRoom?.room_name ?? "the linked table"} with this deck.`
                              : "Choose or create a table below. This deck will be selected when you join."}
          </p>
        )}
      </div>
      {retryable && (
        <Button variant="outline" onClick={retry}>
          Retry loading
        </Button>
      )}
      {ready && roomId && !room && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void join();
          }}
        >
          {(linkedRoom?.password_protected || passwordRejected) && (
            <Input
              type="password"
              autoComplete="off"
              placeholder="Table password"
              aria-label="Table password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
          <Button variant="primary" type="submit" disabled={!connected || busy || !!unavailable}>
            Join table
          </Button>
        </form>
      )}
      {deck && eligible && applied !== room?.room_id && (
        <Button variant="primary" disabled={busy} onClick={() => void selectDeck()}>
          Use shared deck
        </Button>
      )}
      <Button variant="ghost" disabled={busy} onClick={dismiss}>
        Dismiss
      </Button>
    </div>
  );
}
