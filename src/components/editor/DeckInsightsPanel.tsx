import type { ComponentProps, MouseEvent } from "react";
import type { DeckCard } from "@/protocol/deck";
import type { EditorDeck } from "@/types/manabrew";
import { CombosPanel } from "./CombosPanel";
import { DeckBracketPanel } from "./DeckBracketPanel";
import { DeckBudgetPanel } from "./DeckBudgetPanel";
import { DeckCollectionPanel } from "./DeckCollectionPanel";
import { DeckHealthPanel } from "./DeckHealthPanel";
import { DeckInsightSection } from "./DeckInsightSection";
import { DeckGoalsPanel } from "./DeckGoalsPanel";
import { DeckIntentPanel } from "./DeckIntentPanel";
import { DeckStats } from "./DeckStats";
import { ManaProbabilityPanel } from "./ManaProbabilityPanel";
export function DeckInsightsPanel({
  deck,
  unsupportedNames,
  validationErrors,
  activeBucket,
  onBucketClick,
  onShowUnsupported,
  onOpenSearch,
  cardSize,
  onCardHover,
  onCardLeave,
  onOptimizeOwnedPrintings,
  previewComboId,
  onPreviewCombo,
}: {
  deck: EditorDeck;
  unsupportedNames: Set<string>;
  validationErrors: string[];
  activeBucket: number | null;
  onBucketClick: (bucket: number | null) => void;
  onShowUnsupported: () => void;
  onOpenSearch?: () => void;
  cardSize: number;
  onCardHover?: (card: DeckCard, event: MouseEvent) => void;
  onCardLeave?: () => void;
  onOptimizeOwnedPrintings?: () => void;
  previewComboId?: string;
  onPreviewCombo: ComponentProps<typeof CombosPanel>["onPreviewCombo"];
}) {
  return (
    <section
      aria-label={`Deck insights`}
      className="min-w-0 overflow-hidden rounded-2xl bg-muted/10 px-4 sm:px-5"
    >
      <DeckInsightSection id="mana" label="Mana">
        <DeckStats cards={deck.cards} activeBucket={activeBucket} onBucketClick={onBucketClick} />
        <ManaProbabilityPanel deck={deck} />
      </DeckInsightSection>
      <DeckInsightSection id="overview" label="Overview">
        <DeckHealthPanel
          deck={deck}
          unsupportedNames={unsupportedNames}
          validationErrors={validationErrors}
          onShowUnsupported={onShowUnsupported}
          onOpenSearch={onOpenSearch}
        />
        <DeckIntentPanel deck={deck} />
        <DeckGoalsPanel />
      </DeckInsightSection>
      <DeckBracketPanel />
      <CombosPanel previewComboId={previewComboId} onPreviewCombo={onPreviewCombo} />
      <DeckInsightSection id="budget" label="Budget">
        <DeckBudgetPanel />
      </DeckInsightSection>
      <DeckInsightSection id="collection" label="Collection">
        <DeckCollectionPanel
          cardSize={cardSize}
          onHover={onCardHover}
          onLeave={onCardLeave}
          onOptimizeOwnedPrintings={onOptimizeOwnedPrintings}
        />
      </DeckInsightSection>
    </section>
  );
}
