import { Link, useLocation, useNavigate } from "react-router-dom";
import { Bot, Loader2, Save, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormatBadge } from "@/components/game/FormatBadge";
import { ManaSymbols } from "@/components/game/ManaSymbols";
import { CardThumbnail } from "@/components/editor/deckEditor.primitives";
import { DeckCardBrowser } from "@/components/deck/DeckCardBrowser";
import { useSharedDeck } from "@/hooks/useSharedDeck";
import { useAuthStore } from "@/stores/useAuthStore";
import { useDeckStore } from "@/stores/useDeckStore";
import { useGameStore } from "@/stores/useGameStore";
import { ROUTES } from "@/lib/constants";
import { MANA_LETTERS } from "@/themes/gameTheme";
import type { SelectedDeck } from "@/components/lobby/deckSelection.types";
import type { Deck } from "@/protocol/deck";

function colorCost(deck: Deck) {
  const cards = deck.commanders?.length ? deck.commanders : deck.cards;
  const colors = new Set(cards.flatMap((card) => card.colorIdentity));
  return MANA_LETTERS.filter((color) => colors.has(color))
    .map((color) => `{${color}}`)
    .join("");
}

export default function SharedDeck() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const code = params.get("d");
  const roomId = params.get("room");
  const { deck, error, retryable, retry } = useSharedDeck(code);
  const isGameActive = useGameStore((state) => state.isGameActive);
  const signedIn = useAuthStore((state) => state.status === "signedIn");
  if (!code || error) {
    return (
      <div className="grid h-full place-items-center px-4 text-center sm:px-6 lg:px-8">
        <div className="max-w-md space-y-4">
          <p className="text-ui-body font-medium">This deck link could not be opened</p>
          <p role="alert" className="text-ui-body text-muted-foreground">
            {error ?? "This link does not contain a deck."}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {retryable && (
              <Button variant="outline" onClick={retry}>
                Try again
              </Button>
            )}
            <Button variant="ghost" asChild>
              <Link to={ROUTES.PLAY}>Go to Play</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }
  if (!deck) {
    return (
      <div className="grid h-full place-items-center">
        <p className="flex items-center gap-2 text-ui-meta text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" /> Loading shared deck…
        </p>
      </div>
    );
  }
  const selected: SelectedDeck = {
    id: "shared-deck",
    sourceId: "shared-deck",
    name: deck.name,
    source: "snapshot",
    sourceDeck: deck,
    formatId: deck.format,
    commanderName: deck.commanders?.[0]?.identity.name,
  };
  const commander = deck.commanders?.[0];
  const cardCount = deck.cards.length + (deck.commanders?.length ?? 0) + (deck.companion ? 1 : 0);
  const tokenCount = deck.tokens?.length ?? 0;
  const multiplayer = (
    <Link to={{ pathname: ROUTES.LOBBY, search: location.search }}>
      <Users />
      {roomId ? "Join table" : "Multiplayer"}
    </Link>
  );
  const singleplayer = (
    <Link to={ROUTES.PLAY_OFFLINE_CONSTRUCTED} state={{ preSelectedDeck: selected }}>
      <Bot />
      Singleplayer
    </Link>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          {commander && (
            <div className="hidden w-16 shrink-0 sm:block">
              <CardThumbnail card={commander} imageSize="small" />
            </div>
          )}
          <div className="min-w-0 space-y-1">
            <h1 className="break-words font-display text-2xl font-bold sm:text-3xl">{deck.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-ui-meta text-muted-foreground">
              {deck.format && <FormatBadge formatId={deck.format} />}
              <ManaSymbols cost={colorCost(deck)} size="sm" className="m-0" />
              <span>{cardCount} cards</span>
              {tokenCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{tokenCount === 1 ? "1 token" : `${tokenCount} tokens`}</span>
                </>
              )}
            </div>
            {!signedIn && (
              <p className="text-ui-meta text-muted-foreground">
                Shared with you. Play it now, no account needed.
              </p>
            )}
          </div>
        </div>
        {isGameActive ? (
          <Button variant="primary" asChild>
            <Link to={ROUTES.PLAY}>Return to your current game</Link>
          </Button>
        ) : (
          <div className="flex flex-wrap gap-2">
            {roomId ? (
              <>
                <Button variant="primary" asChild>
                  {multiplayer}
                </Button>
                <Button variant="outline" asChild>
                  {singleplayer}
                </Button>
              </>
            ) : (
              <>
                <Button variant="primary" asChild>
                  {singleplayer}
                </Button>
                <Button variant="outline" asChild>
                  {multiplayer}
                </Button>
              </>
            )}
            <Button
              variant="outline"
              onClick={() => {
                const id = useDeckStore.getState().addSavedDeck(deck);
                navigate(`${ROUTES.DECK_EDITOR}?deck=${encodeURIComponent(id)}`, {
                  state: { deckEditorFromList: true },
                });
              }}
            >
              <Save />
              Save and edit
            </Button>
          </div>
        )}
      </header>
      <DeckCardBrowser deck={deck} />
    </div>
  );
}
