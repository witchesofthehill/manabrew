import { useMemo, useState } from "react";
import { ChevronRight, ExternalLink, Layers, Plus, Sparkles, Trophy } from "lucide-react";
import { toast } from "sonner";
import type { SpellbookCombo, SpellbookComboCard } from "@/api/commanderSpellbook";
import { ScryfallImg } from "@/components/ScryfallImg";
import { DynamicTextRender } from "@/components/game/DynamicTextRender";
import { CARD_GAP } from "@/components/game/game.constants";
import { ManaSymbols } from "@/components/game/ManaSymbols";
import { Button } from "@/components/ui/button";
import { looksLikeCommanderDeck } from "@/lib/formats";
import { normalizeCardName } from "@/lib/gameChangers";
import { frontFaceName, scryfallToDeckCard } from "@/lib/scryfall.utils";
import { cn } from "@/lib/utils";
import { useDeckAnalysisStore } from "@/stores/useDeckAnalysisStore";
import { useDeckStore } from "@/stores/useDeckStore";
import { useCard, useScryfallStore } from "@/stores/useScryfallStore";
import type { Deck, DeckCard } from "@/protocol/deck";
import { executeDeckEdit } from "./deckEditor.history";
import { DeckInsightSection } from "./DeckInsightSection";

const SUGGESTION_LIMIT = 12;
const WIN_PATTERN =
  /win the game|wins the game|lose the game|loses the game|each opponent loses|infinite damage/i;

function isWinCombo(combo: SpellbookCombo): boolean {
  return combo.produces.some((p) => WIN_PATTERN.test(p.feature.name));
}

function outcome(combo: SpellbookCombo): string {
  return combo.produces.map((p) => p.feature.name).join(", ") || "Combo";
}

function comboCardCounts({ cards, commanders }: Deck): Map<string, number> {
  const counts = new Map<string, number>();
  for (const zone of [cards, commanders ?? []]) {
    for (const card of zone) {
      const name = normalizeCardName(card.identity.name);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return counts;
}

function missingComboCard(combo: SpellbookCombo, counts: Map<string, number>): string | undefined {
  let missing: string | undefined;
  for (const { card, quantity } of combo.uses) {
    const deficit = quantity - (counts.get(normalizeCardName(card.name)) ?? 0);
    if (deficit <= 0) continue;
    if (missing || deficit > 1) return;
    missing = card.name;
  }
  return missing;
}

async function lookupComboCard(name: string): Promise<DeckCard> {
  const { info } = await useScryfallStore.getState().getCard({ name: frontFaceName(name) });
  if (normalizeCardName(info.name) !== normalizeCardName(name)) throw new Error("Card not found");
  return scryfallToDeckCard(info);
}

function ComboAddButton({
  combo,
  name,
  compact = false,
}: {
  combo: SpellbookCombo;
  name: string;
  compact?: boolean;
}) {
  const readOnly = useDeckStore((state) => state.isReadOnly);
  const [adding, setAdding] = useState(false);
  if (readOnly) return null;

  async function add() {
    const { editorSessionId } = useDeckStore.getState();
    setAdding(true);
    try {
      const card = await lookupComboCard(name);
      const state = useDeckStore.getState();
      if (
        state.editorSessionId !== editorSessionId ||
        state.isReadOnly ||
        missingComboCard(combo, comboCardCounts(state.currentDeck)) !== name
      ) {
        return;
      }
      const label = `Add ${name}`;
      executeDeckEdit(label, () => state.addToMain(card));
      if (useDeckStore.getState().currentDeck === state.currentDeck) throw new Error("Copy limit");
      toast.success(`Added ${name}`);
    } catch {
      toast.error(`Couldn't add ${name}`);
    } finally {
      setAdding(false);
    }
  }

  return (
    <Button
      variant={compact ? "ghost" : "outline"}
      size={compact ? "icon-sm" : "sm"}
      className={
        compact ? "shrink-0 text-counter-charge" : "max-w-full whitespace-normal text-left"
      }
      aria-label={compact ? `Add ${name}` : `${adding ? "Adding to deck" : "Add to deck"}: ${name}`}
      title={compact ? `Add ${name}` : undefined}
      disabled={adding}
      onClick={() => void add()}
    >
      <Plus aria-hidden="true" />
      {!compact && (adding ? "Adding to deck…" : "Add to deck")}
    </Button>
  );
}

type PreviewCombo = (
  combo: SpellbookCombo,
  suggested: boolean,
  trigger: HTMLButtonElement,
  fromHover?: boolean,
) => void;

function ComboRow({
  combo,
  missing,
  active,
  onPreviewCombo,
}: {
  combo: SpellbookCombo;
  missing?: string;
  active: boolean;
  onPreviewCombo: PreviewCombo;
}) {
  const win = isWinCombo(combo);
  const title = outcome(combo);
  const cards = combo.uses
    .filter(({ card }) => card.name !== missing)
    .map(({ card }) => card.name)
    .join(" + ");
  return (
    <li
      className={cn(
        "flex min-w-0 items-center rounded-md border pr-1 transition-colors",
        active
          ? "border-selection-border bg-selection text-selection-foreground"
          : "border-transparent bg-muted/25 hover:bg-counter-charge/10",
      )}
    >
      <button
        type="button"
        aria-pressed={active}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring touch:min-h-11"
        onPointerMove={(event) => {
          // Resizing the dock can fire pointer-enter without moving the mouse.
          if (event.pointerType === "mouse" && event.buttons === 0 && !active)
            onPreviewCombo(combo, missing !== undefined, event.currentTarget, true);
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible"))
            onPreviewCombo(combo, missing !== undefined, event.currentTarget);
        }}
        onClick={(event) => onPreviewCombo(combo, missing !== undefined, event.currentTarget)}
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-counter-charge/15 text-counter-charge">
          {win ? (
            <Trophy className="size-3.5" aria-label="Win line" />
          ) : (
            <Sparkles className="size-3.5" aria-hidden="true" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui-label font-semibold" title={title}>
            {title}
          </span>
          <span className="block truncate text-ui-meta text-muted-foreground">
            {missing && <span className="text-warning">Missing {missing}</span>}
            {missing && cards && " · "}
            {cards}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 rounded bg-counter-charge/15 px-1.5 py-0.5 text-ui-meta font-semibold text-counter-charge">
          <Layers className="size-3" aria-hidden="true" />
          <span aria-label={`${combo.uses.length} cards`}>{combo.uses.length}</span>
        </span>
        <ChevronRight className="size-3.5 shrink-0 text-counter-charge" aria-hidden="true" />
      </button>
      {missing && <ComboAddButton combo={combo} name={missing} compact />}
    </li>
  );
}

export function CombosPanel({
  onPreviewCombo,
  previewComboId,
}: {
  onPreviewCombo: PreviewCombo;
  previewComboId?: string;
}) {
  const deck = useDeckStore((state) => state.currentDeck);
  const included = useDeckAnalysisStore((state) => state.included);
  const almostIncluded = useDeckAnalysisStore((state) => state.almostIncluded);
  const loading = useDeckAnalysisStore((state) => state.loading);
  const error = useDeckAnalysisStore((state) => state.error);
  const lastSignature = useDeckAnalysisStore((state) => state.lastSignature);
  const sorted = useMemo(
    () => [...included].sort((a, b) => Number(isWinCombo(b)) - Number(isWinCombo(a))),
    [included],
  );
  const suggestions = useMemo(() => {
    if (almostIncluded.length === 0) return [];
    const counts = comboCardCounts(deck);
    return almostIncluded
      .map((combo) => ({ combo, missing: missingComboCard(combo, counts) }))
      .filter(({ missing }) => missing !== undefined)
      .sort((a, b) => (b.combo.popularity ?? 0) - (a.combo.popularity ?? 0))
      .slice(0, SUGGESTION_LIMIT);
  }, [almostIncluded, deck]);
  if (!looksLikeCommanderDeck(deck)) return null;

  const checking = loading || (!lastSignature && !error);
  return (
    <DeckInsightSection
      id="combos"
      label="Combos"
      summary={
        <span className="ml-auto text-ui-meta font-normal text-muted-foreground">
          {included.length > 0 && `${included.length} in deck`}
        </span>
      }
    >
      {sorted.length > 0 && (
        <div className="space-y-2">
          <h3 className="px-2 text-ui-label font-medium text-counter-charge">In your deck</h3>
          <ul className="flex flex-col gap-2">
            {sorted.map((combo) => (
              <ComboRow
                key={combo.id}
                combo={combo}
                active={previewComboId === combo.id}
                onPreviewCombo={onPreviewCombo}
              />
            ))}
          </ul>
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="space-y-2">
          <h3 className="px-2 text-ui-label font-medium text-muted-foreground">One card away</h3>
          <ul className="flex flex-col gap-2">
            {suggestions.map(({ combo, missing }) => (
              <ComboRow
                key={combo.id}
                combo={combo}
                missing={missing}
                active={previewComboId === combo.id}
                onPreviewCombo={onPreviewCombo}
              />
            ))}
          </ul>
        </div>
      )}
      {sorted.length === 0 && suggestions.length === 0 && (
        <p className="px-2 text-ui-body text-muted-foreground" role="status">
          {checking
            ? "Checking for combos…"
            : !lastSignature
              ? "Combo analysis unavailable."
              : "No combos found."}
        </p>
      )}
    </DeckInsightSection>
  );
}

function lines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function ComboCardThumbnail({
  card,
  image,
  quantity,
  width,
  missingFrom,
}: {
  card: SpellbookComboCard;
  image?: string;
  quantity: number;
  width: number;
  missingFrom?: SpellbookCombo;
}) {
  const cached = useCard(image ? null : { name: frontFaceName(card.name) });
  const src =
    image ||
    (cached && normalizeCardName(cached.info.name) === normalizeCardName(card.name)
      ? cached.uris.normal
      : undefined);
  return (
    <li className="max-w-full shrink-0" style={{ width }}>
      <div className="grid aspect-[5/7] w-full place-items-center overflow-hidden rounded-md border bg-muted">
        {src ? (
          <ScryfallImg src={src} alt="" className="size-full object-contain" draggable={false} />
        ) : (
          <span className="text-ui-meta text-muted-foreground">No image</span>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-ui-meta font-medium">
        <span className="min-w-0 break-words">
          {quantity > 1 && <span className="text-muted-foreground">{quantity}× </span>}
          {card.name}
        </span>
        {missingFrom && (
          <span className="rounded-full bg-warning/10 px-2 py-0.5 font-semibold text-warning">
            Missing
          </span>
        )}
      </div>
      {missingFrom && (
        <div className="mt-2">
          <ComboAddButton combo={missingFrom} name={card.name} />
        </div>
      )}
    </li>
  );
}

export function ComboPreview({
  combo,
  suggested,
  cardWidth,
}: {
  combo: SpellbookCombo;
  suggested: boolean;
  cardWidth: number;
}) {
  const deck = useDeckStore((state) => state.currentDeck);
  const missing = suggested ? missingComboCard(combo, comboCardCounts(deck)) : undefined;
  const outcomes = combo.produces.length
    ? combo.produces.map(({ feature }) => feature.name)
    : ["Combo"];
  const prerequisites = lines(`${combo.notablePrerequisites}\n${combo.easyPrerequisites}`);
  const steps = lines(combo.description);

  return (
    <section
      aria-labelledby="deck-combo-heading"
      tabIndex={0}
      className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-2 pr-1 [scrollbar-gutter:stable] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      <div className="space-y-2">
        <h2 id="deck-combo-heading" className="flex items-center gap-2 text-ui-body font-semibold">
          <Sparkles className="size-4 shrink-0 text-selection-border" aria-hidden="true" />
          Combo outcomes
        </h2>
        <ul className="flex flex-wrap gap-2">
          {outcomes.map((name, index) => (
            <li
              key={index}
              className="max-w-full rounded-full border border-selection-border/40 bg-selection px-3 py-1 text-ui-label font-semibold text-selection-foreground wrap-break-word"
            >
              {name}
            </li>
          ))}
        </ul>
      </div>
      <ul className="flex flex-wrap" style={{ gap: CARD_GAP }} aria-label="Combo cards">
        {combo.uses.map(({ card, quantity }) => {
          const name = normalizeCardName(card.name);
          const matches = (entry: DeckCard) => normalizeCardName(entry.identity.name) === name;
          const printing = deck.commanders?.find(matches) ?? deck.cards.find(matches);
          return (
            <ComboCardThumbnail
              key={card.name}
              card={card}
              quantity={quantity}
              width={cardWidth}
              image={printing?.uris?.normal || card.imageUriFrontNormal || undefined}
              missingFrom={card.name === missing ? combo : undefined}
            />
          );
        })}
      </ul>
      {(prerequisites.length > 0 || combo.manaNeeded || steps.length > 0) && (
        <div className="divide-y divide-border rounded-lg border bg-card text-card-foreground">
          {(prerequisites.length > 0 || combo.manaNeeded) && (
            <div className="space-y-2 bg-muted/30 p-4">
              <h3 className="text-ui-label font-semibold">Before you start</h3>
              {combo.manaNeeded && (
                <p className="text-ui-body">
                  <span className="font-semibold">Mana needed:</span>{" "}
                  <ManaSymbols
                    cost={combo.manaNeeded}
                    size="em"
                    className="mx-0 align-[-0.125em]"
                  />
                </p>
              )}
              {prerequisites.length > 0 && (
                <ul className="max-w-prose list-disc space-y-1 pl-5 text-ui-body">
                  {prerequisites.map((line, index) => (
                    <li key={index}>
                      <DynamicTextRender text={line} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {steps.length > 0 && (
            <div className="space-y-3 p-4">
              <h3 className="text-ui-label font-semibold">Steps</h3>
              <ol className="max-w-prose list-decimal space-y-2.5 pl-6 text-ui-body marker:font-bold marker:text-selection-border">
                {steps.map((line, index) => (
                  <li key={index} className="pl-1">
                    <DynamicTextRender text={line} />
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
      <a
        href={`https://commanderspellbook.com/combo/${encodeURIComponent(combo.id)}/`}
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-center gap-1.5 rounded-sm text-ui-label text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-current focus-visible:outline-2 focus-visible:outline-ring"
      >
        Commander Spellbook
        <ExternalLink className="size-3.5" aria-hidden="true" />
      </a>
    </section>
  );
}
