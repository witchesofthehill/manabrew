import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import type { XmageLinkState } from "@/game/xmage/xmageConnection";
import type { SavedDeck } from "@/stores/useDeckStore";

interface XmageLobbyHeaderProps {
  host: string;
  release: string | null;
  roomUserCount: number;
  linkState: XmageLinkState | null;
  busy: boolean;
  savedDecks: SavedDeck[];
  selectedDeckId: string;
  hasSelectedDeck: boolean;
  hasBotTypes: boolean;
  onRefresh: () => void;
  onDisconnect: () => void;
  onSelectDeck: (id: string) => void;
  onCheckDeck: () => void;
  onPlayAi: () => void;
}

export function XmageLobbyHeader({
  host,
  release,
  roomUserCount,
  linkState,
  busy,
  savedDecks,
  selectedDeckId,
  hasSelectedDeck,
  hasBotTypes,
  onRefresh,
  onDisconnect,
  onSelectDeck,
  onCheckDeck,
  onPlayAi,
}: XmageLobbyHeaderProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-ui-body">
        <div className="flex flex-col">
          <span className="font-medium">
            Connected to {host}
            {release ? ` (XMage ${release})` : ""}
          </span>
          <span className="text-muted-foreground">
            {roomUserCount} users online
            {linkState && linkState !== "restored" ? ` · link ${linkState}` : ""}
          </span>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={onRefresh}>
            Refresh
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={onDisconnect}>
            Disconnect
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
        <div className="flex min-w-48 flex-1 flex-col gap-1 text-ui-body">
          <span>Deck</span>
          <AppSelect
            aria-label="Deck"
            className="w-full"
            value={selectedDeckId}
            disabled={busy || savedDecks.length === 0}
            onValueChange={onSelectDeck}
          >
            {savedDecks.map((saved) => (
              <AppSelectOption key={saved.id} value={saved.id}>
                {saved.deck.name}
              </AppSelectOption>
            ))}
          </AppSelect>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !hasSelectedDeck}
          onClick={onCheckDeck}
        >
          Check legality
        </Button>
        <Button
          variant="selected"
          size="sm"
          disabled={busy || !hasSelectedDeck || !hasBotTypes}
          onClick={onPlayAi}
          title={
            !hasBotTypes
              ? "This server offers no AI player types."
              : "Create and start a quick match against the server AI."
          }
        >
          Quick match vs AI
        </Button>
      </div>

      {savedDecks.length === 0 && (
        <p className="text-ui-body text-muted-foreground">Save a deck in the deck editor first.</p>
      )}
    </>
  );
}
