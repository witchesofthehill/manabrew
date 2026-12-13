import type {
  CardBackFaceSummary,
  CardPartComponent,
  Deck,
  DeckCard,
  DeckFormat,
} from "@/protocol/deck";
import type { EngineKind } from "@/protocol";
import type { ScryfallImageUris } from "@/types/scryfall";
import { frontFaceName } from "@/lib/scryfall.utils";

interface PresetDeckCardDefinition {
  name: string;
  count: number;
  set: string;
  cardNumber: string;
  manaCost?: string;
  colors?: string[];
  colorIdentity?: string[];
  cmc?: number;
  types?: string[];
  subtypes?: string[];
  supertypes?: string[];
  text?: string;
  uris: ScryfallImageUris;
  layout?: string;
  power?: string;
  toughness?: string;
  backFace?: CardBackFaceSummary;
  allParts?: Array<{ name: string; component: CardPartComponent }>;
}

export interface PresetDeckDefinition {
  id: string;
  label: string;
  desc: string;
  color: string;
  format?: DeckFormat | "historicBrawl";
  commander?: string;
  signatureSpell?: string;
  coverCardName?: string;
  engines?: EngineKind[];
  cards: PresetDeckCardDefinition[];
  sideboard?: PresetDeckCardDefinition[];
}

export type PresetDeck = Deck & { engines?: EngineKind[] };

// A preset without an explicit engines list predates per-engine curation and is
// assumed playable everywhere except Ironsmith, whose card pool is verified
// per deck.
export function presetSupportsEngine(deck: PresetDeck, engine: EngineKind): boolean {
  if (!deck.engines) return engine !== "Ironsmith";
  return deck.engines.includes(engine);
}

export function choosePresetCoverCardName(
  cards: Array<{ name: string; count: number; set?: string }>,
): string | undefined {
  return (
    cards.find((card) => !/^([wburgc]|snow-)?basic land$/i.test(card.name))?.name ??
    cards.find((card) => !/^(plains|island|swamp|mountain|forest|wastes)$/i.test(card.name))
      ?.name ??
    cards[0]?.name
  );
}

export async function loadPresetDeckDefinitions(
  indexUrl = "/preset_decks/index.json",
  deckBaseUrl = "/preset_decks",
): Promise<PresetDeckDefinition[]> {
  const indexResponse = await fetch(indexUrl);
  if (!indexResponse.ok) {
    throw new Error(`Failed to fetch preset deck index: ${indexResponse.status}`);
  }
  const ids = (await indexResponse.json()) as string[];
  const results = await Promise.all(
    ids.map(async (id) => {
      const response = await fetch(`${deckBaseUrl}/${id}.json`);
      if (!response.ok) {
        console.warn(`[PresetDecks] Preset deck '${id}' failed (${response.status})`);
        return null;
      }
      const data = (await response.json()) as Omit<PresetDeckDefinition, "id">;
      return { id, ...data };
    }),
  );
  return results.filter((deck): deck is PresetDeckDefinition => deck !== null);
}

export function expandPresetDeckDefinition(preset: PresetDeckDefinition): PresetDeck {
  let index = 0;
  const cards: DeckCard[] = [];
  const sideboard: DeckCard[] = [];
  let commander: DeckCard | undefined;
  let signatureSpell: DeckCard | undefined;

  const presetCommander = preset.commander ? frontFaceName(preset.commander) : undefined;
  const presetSignatureSpell = preset.signatureSpell
    ? frontFaceName(preset.signatureSpell)
    : undefined;
  const appendCards = (
    entries: PresetDeckCardDefinition[],
    destination: DeckCard[],
    extractCommanders = false,
  ) => {
    for (const entry of entries) {
      const name = frontFaceName(entry.name);
      for (let copy = 0; copy < entry.count; copy += 1) {
        const card: DeckCard = {
          identity: {
            id: `preset:${preset.id}:${index++}:${name}`,
            name,
            setCode: entry.set,
            cardNumber: entry.cardNumber,
            foil: false,
          },
          color: entry.colors ? entry.colors.join("") : "",
          colorIdentity: entry.colorIdentity ?? [],
          manaCost: entry.manaCost ?? "",
          cmc: entry.cmc ?? 0,
          types: entry.types ?? [],
          subtypes: entry.subtypes ?? [],
          supertypes: entry.supertypes ?? [],
          power: entry.power,
          toughness: entry.toughness,
          text: entry.text ?? "",
          uris: entry.uris,
          layout: entry.layout,
          backFace: entry.backFace,
          allParts: entry.allParts,
        };

        if (extractCommanders && !commander && name === presetCommander) {
          commander = card;
        } else if (extractCommanders && !signatureSpell && name === presetSignatureSpell) {
          signatureSpell = card;
        } else {
          destination.push(card);
        }
      }
    }
  };
  appendCards(preset.cards, cards, true);
  appendCards(preset.sideboard ?? [], sideboard);

  if (preset.commander && !commander) {
    throw new Error(`Preset commander missing from cards: ${preset.commander}`);
  }
  if (preset.signatureSpell && !signatureSpell) {
    throw new Error(`Preset signature spell missing from cards: ${preset.signatureSpell}`);
  }
  const commanders = [commander, signatureSpell].filter(
    (card): card is DeckCard => card !== undefined,
  );

  return {
    id: preset.id,
    name: preset.label,
    description: preset.desc,
    color: preset.color,
    format: preset.format === "historicBrawl" ? "brawl" : (preset.format ?? "standard"),
    coverCardName: preset.coverCardName
      ? frontFaceName(preset.coverCardName)
      : (presetCommander ?? choosePresetCoverCardName(preset.cards)),
    cards,
    sideboard,
    commanders: commanders.length > 0 ? commanders : undefined,
    engines: preset.engines,
  };
}

export function expandPresetDeckDefinitions(presets: PresetDeckDefinition[]): PresetDeck[] {
  return presets.map(expandPresetDeckDefinition);
}
