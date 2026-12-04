import { Link, useLocation, useNavigate } from "react-router-dom";
import { Bot, Loader2, Save, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSharedDeck } from "@/hooks/useSharedDeck";
import { useDeckStore } from "@/stores/useDeckStore";
import { useGameStore } from "@/stores/useGameStore";
import { ROUTES } from "@/lib/constants";
import { MANABREW_DECK_CODE_ZONES } from "@/lib/deckCodeAdapter";
import { getFormat } from "@/lib/formats";
import type { SelectedDeck } from "@/components/lobby/deckSelection.types";

const ZONE_NAMES = {
  cards: "Main deck",
  commanders: "Command zone",
  sideboard: "Sideboard",
  companion: "Companion",
  attractions: "Attractions",
  contraptions: "Contraptions",
  schemes: "Schemes",
  planes: "Planes",
  maybeboard: "Maybeboard",
  tokens: "Tokens",
};

export default function SharedDeck() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const code = params.get("d");
  const roomId = params.get("room");
  const { deck, error, retry } = useSharedDeck(code);
  const isGameActive = useGameStore((state) => state.isGameActive);
  const selected: SelectedDeck | undefined = deck
    ? {
        id: "shared-deck",
        sourceId: "shared-deck",
        name: deck.name,
        source: "snapshot",
        sourceDeck: deck,
        formatId: deck.format,
        commanderName: deck.commanders?.[0]?.identity.name,
      }
    : undefined;
  return (
    <div className="space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {!code || error ? (
        <div className="space-y-4 text-ui-body">
          <p role="alert">{error ?? "This link does not contain a deck."}</p>
          {code && (
            <Button variant="primary" onClick={retry}>
              Try again
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link to={ROUTES.PLAY}>Go to Play</Link>
          </Button>
        </div>
      ) : !deck ? (
        <p className="flex items-center gap-2 text-ui-body" role="status">
          <Loader2 className="size-4 animate-spin" /> Loading shared deck…
        </p>
      ) : (
        <>
          <div className="space-y-3">
            <h1 className="break-words font-display text-3xl font-bold">{deck.name}</h1>
            <p className="text-ui-body text-muted-foreground">
              {getFormat(deck.format!)?.name} · {deck.cards.length + (deck.commanders?.length ?? 0)}{" "}
              cards
            </p>
            <p className="text-ui-body">Play with this deck without creating an account.</p>
            {isGameActive ? (
              <Button variant="primary" asChild>
                <Link to={ROUTES.PLAY}>Return to your current game</Link>
              </Button>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="primary">
                  <Link to={{ pathname: ROUTES.LOBBY, search: location.search }}>
                    <Users />
                    {roomId ? "Continue to table" : "Multiplayer"}
                  </Link>
                </Button>
                <Button asChild variant="secondary">
                  <Link to={ROUTES.PLAY_OFFLINE_CONSTRUCTED} state={{ preSelectedDeck: selected }}>
                    <Bot />
                    Singleplayer
                  </Link>
                </Button>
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
          </div>
          <div className="grid items-start gap-6 md:grid-cols-2 xl:grid-cols-3">
            {MANABREW_DECK_CODE_ZONES.map((zone) => {
              const cards =
                zone === "companion"
                  ? deck.companion
                    ? [deck.companion]
                    : []
                  : (deck[zone] ?? []);
              if (!cards.length) return null;
              const entries = new Map<string, { name: string; printing: string; count: number }>();
              for (const card of cards) {
                const printing = `${card.identity.setCode.toUpperCase()} #${card.identity.cardNumber}`;
                const entry = entries.get(printing);
                if (entry) entry.count++;
                else entries.set(printing, { name: card.identity.name, printing, count: 1 });
              }
              return (
                <section key={zone} className="rounded-lg border bg-card p-4">
                  <h2 className="mb-3 text-ui-label font-semibold">
                    {ZONE_NAMES[zone]} · {cards.length}
                  </h2>
                  <ul className="space-y-2 text-ui-body">
                    {[...entries.values()].map((entry) => (
                      <li
                        key={entry.printing}
                        className="flex items-baseline justify-between gap-3"
                      >
                        <span>
                          {entry.count} {entry.name}
                        </span>
                        <span className="shrink-0 text-ui-meta text-muted-foreground">
                          {entry.printing}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
