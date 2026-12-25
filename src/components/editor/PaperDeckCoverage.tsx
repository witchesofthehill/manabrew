import { useMemo, useState } from "react";
import type { PaperAssignment, PaperZone } from "@/api/hubTypes";
import { Button } from "@/components/ui/button";
import { parseCollectionCardKey } from "@/lib/collection";
import { paperRequirements, paperZoneLabels, printingCaption } from "@/lib/paperDecks";
import { cn } from "@/lib/utils";
import { paperReady, useCollectionStore } from "@/stores/useCollectionStore";
import { useDeckStore } from "@/stores/useDeckStore";
import { PaperBulkAssignmentReview } from "./PaperBulkAssignmentReview";
import { usePaperDeck } from "./usePaperDeck";

interface CoverageRow {
  name: string;
  zone: PaperZone;
  required: number;
  assigned: number;
  printings: PaperAssignment[];
}

export function PaperDeckCoverage({ deckId }: { deckId: string }) {
  const { cards, sideboard, commanders, companion } = useDeckStore((state) => state.currentDeck);
  const assignments = useCollectionStore((state) => state.assignments);
  const ready = useCollectionStore(paperReady);
  const { openCard } = usePaperDeck();
  const [reviewing, setReviewing] = useState(false);
  const requirements = useMemo(
    () => paperRequirements({ cards, sideboard, commanders, companion }),
    [cards, sideboard, commanders, companion],
  );
  const rows = useMemo(() => {
    const grouped = new Map<string, CoverageRow>();
    for (const requirement of requirements) {
      grouped.set(JSON.stringify([requirement.name.trim().toLowerCase(), requirement.zone]), {
        name: requirement.name,
        zone: requirement.zone,
        required: requirement.cards.length,
        assigned: 0,
        printings: [],
      });
    }
    for (const assignment of assignments) {
      if (assignment.deckId !== deckId) continue;
      const name = parseCollectionCardKey(assignment.cardKey).name;
      const rowKey = JSON.stringify([name.trim().toLowerCase(), assignment.zone]);
      let row = grouped.get(rowKey);
      if (!row) {
        row = { name, zone: assignment.zone, required: 0, assigned: 0, printings: [] };
        grouped.set(rowKey, row);
      }
      row.assigned += assignment.quantity;
      row.printings.push(assignment);
    }
    return [...grouped.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.zone.localeCompare(b.zone),
    );
  }, [assignments, deckId, requirements]);
  const rowsByName = useMemo(() => {
    const grouped = new Map<string, CoverageRow[]>();
    for (const row of rows) {
      const name = row.name.trim().toLowerCase();
      const entries = grouped.get(name);
      if (entries) entries.push(row);
      else grouped.set(name, [row]);
    }
    return grouped;
  }, [rows]);
  const required = rows.reduce((total, row) => total + row.required, 0);
  const covered = rows.reduce((total, row) => total + Math.min(row.required, row.assigned), 0);
  const excess = rows.reduce((total, row) => total + Math.max(0, row.assigned - row.required), 0);
  return (
    <div className="mt-4 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-ui-label font-semibold">Physical copies</h4>
          <p className="text-ui-meta text-muted-foreground" aria-live="polite">
            {covered}/{required} assigned to this deck{excess > 0 && ` · ${excess} to review`}
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!ready || reviewing || covered === required}
          onClick={() => setReviewing(true)}
        >
          Review bulk assignment
        </Button>
      </div>
      {!ready && (
        <p className="mt-2 text-ui-meta text-muted-foreground" role="status">
          Physical assignments need a synced account collection. Resolve collection sync before
          making changes.
        </p>
      )}
      {reviewing && (
        <PaperBulkAssignmentReview
          deckId={deckId}
          requirements={requirements}
          onClose={() => setReviewing(false)}
        />
      )}
      <ul className="mt-2 divide-y">
        {rows.map((row) => {
          const otherZones = rowsByName
            .get(row.name.trim().toLowerCase())!
            .filter((other) => other.zone !== row.zone);
          const inOtherZones = otherZones.filter((other) => other.assigned > 0);
          const review = row.assigned > row.required;
          const wrongZone = row.required === 0 && otherZones.some((other) => other.required > 0);
          return (
            <li
              key={JSON.stringify([row.name, row.zone])}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <div className="min-w-0 flex-1 basis-48">
                <p className="break-words text-ui-label">
                  {row.name}{" "}
                  <span className="text-ui-meta text-muted-foreground">
                    · {paperZoneLabels[row.zone]}
                  </span>
                </p>
                <p
                  className={cn("text-ui-meta", review ? "text-warning" : "text-muted-foreground")}
                >
                  {row.assigned}/{row.required} assigned
                  {row.required === 0
                    ? wrongZone
                      ? " · Different zone"
                      : " · No longer in list"
                    : review
                      ? ` · ${row.assigned - row.required} excess`
                      : row.assigned < row.required
                        ? ` · need ${row.required - row.assigned}`
                        : " · covered"}
                </p>
                {row.printings.length > 0 && (
                  <p className="break-words text-ui-meta text-muted-foreground">
                    {row.printings
                      .map(
                        (assignment) =>
                          `${assignment.quantity} × ${printingCaption(assignment.cardKey)}`,
                      )
                      .join("; ")}
                  </p>
                )}
                {row.required > row.assigned && inOtherZones.length > 0 && (
                  <p className="text-ui-meta text-warning">
                    Assigned in{" "}
                    {inOtherZones
                      .map((other) => `${paperZoneLabels[other.zone]} (${other.assigned})`)
                      .join(", ")}
                    . Review before assigning more.
                  </p>
                )}
              </div>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={!ready}
                aria-label={`Review physical copies of ${row.name} in ${paperZoneLabels[row.zone]}`}
                onClick={() => openCard(row.name, row.zone)}
              >
                {review
                  ? "Review copies"
                  : row.assigned < row.required
                    ? "Assign copies"
                    : "Manage copies"}
              </Button>
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && (
        <p className="mt-2 text-ui-meta text-muted-foreground">
          Add cards to this deck to assign physical copies.
        </p>
      )}
    </div>
  );
}
