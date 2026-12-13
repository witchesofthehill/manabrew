import { getCardIdentity } from "@/lib/formats";
import type { Rulebreaker } from "@/lib/rulebreakers/rulebreaker";
import type { DeckCard } from "@/protocol/deck";

function chosenColorCommander(name: string): Rulebreaker {
  return {
    name,
    rule: `If ${name} is your commander, choose a color before the game begins. ${name} is the chosen color.`,
    apply: (legality) => {
      const outsideColors = (card: DeckCard) =>
        getCardIdentity(card).filter((color) => !legality.commanderIdentity.has(color));
      return [...new Set(legality.offIdentityCards.flatMap(outsideColors))]
        .map((chosen) => ({
          ...legality,
          commanderIdentity: new Set([...legality.commanderIdentity, chosen]),
          offIdentityCards: legality.offIdentityCards.filter((card) =>
            outsideColors(card).some((color) => color !== chosen),
          ),
        }))
        .reduce(
          (best, next) =>
            next.offIdentityCards.length < best.offIdentityCards.length ? next : best,
          legality,
        );
    },
  };
}

export const claraOswald = chosenColorCommander("Clara Oswald");
export const facelessOne = chosenColorCommander("Faceless One");
export const prismaticPiper = chosenColorCommander("The Prismatic Piper");
