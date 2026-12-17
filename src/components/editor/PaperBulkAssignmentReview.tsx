import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { collectionCardKey } from "@/lib/collection";
import { paperZoneLabels, printingCaption, type PaperRequirement } from "@/lib/paperDecks";
import { paperReady, useCollectionStore } from "@/stores/useCollectionStore";
import {
  buildPaperProposal,
  paperProposalChanges,
  type PaperProposalRow,
} from "./paperDeckCoverage.utils";

export function PaperBulkAssignmentReview({
  deckId,
  requirements,
  onClose,
}: {
  deckId: string;
  requirements: PaperRequirement[];
  onClose: () => void;
}) {
  const ready = useCollectionStore(paperReady);
  const version = useCollectionStore((state) => state.version);
  const quantities = useCollectionStore((state) => state.quantities);
  const assignments = useCollectionStore((state) => state.assignments);
  const accountId = useCollectionStore((state) => state.accountId);
  const saveAssignments = useCollectionStore((state) => state.saveAssignments);
  function captureProposal() {
    return {
      ...buildPaperProposal(requirements, deckId, quantities, assignments),
      requirements,
      version,
      quantities,
      assignments,
      accountId,
    };
  }
  const [proposal, setProposal] = useState(captureProposal);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const stale =
    proposal.version !== version ||
    proposal.quantities !== quantities ||
    proposal.assignments !== assignments ||
    proposal.requirements !== requirements ||
    proposal.accountId !== accountId;
  const used = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of proposal.rows) {
      if (row.selected && row.cardKey) counts.set(row.cardKey, (counts.get(row.cardKey) ?? 0) + 1);
    }
    return counts;
  }, [proposal.rows]);
  const selected = proposal.rows.filter((row) => row.selected && row.cardKey).length;
  const overassigned = [...used].some(([key, count]) => count > (proposal.available.get(key) ?? 0));
  function updateRow(index: number, patch: Partial<PaperProposalRow>) {
    setProposal((current) => ({
      ...current,
      rows: current.rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)),
    }));
    setError(undefined);
  }
  async function save() {
    const current = useCollectionStore.getState();
    if (
      !paperReady(current) ||
      stale ||
      overassigned ||
      selected === 0 ||
      current.version !== proposal.version ||
      current.accountId !== proposal.accountId ||
      current.quantities !== proposal.quantities ||
      current.assignments !== proposal.assignments ||
      !current.paperDeckIds.includes(deckId)
    ) {
      setError("Your collection changed. Refresh the proposal before assigning copies.");
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      await saveAssignments(
        paperProposalChanges(proposal.rows, deckId, proposal.assignments),
        proposal.version,
      );
      toast.success(`Assigned ${selected} physical ${selected === 1 ? "copy" : "copies"}.`);
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not assign these copies. Review your collection and try again.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="mt-3 space-y-3 border-t pt-3" aria-label="Review physical assignments">
      <div>
        <h5 className="text-ui-label font-semibold">Review proposed assignments</h5>
        <p className="text-ui-meta text-muted-foreground">
          Exact printings get first choice across all zones. Only unassigned copies are offered.
          Assigning copies updates the deck printings. Save the deck to keep the changes.
        </p>
      </div>
      {stale && (
        <div className="flex flex-wrap items-center gap-2" role="status">
          <p className="text-ui-meta text-warning">
            The deck or collection changed. Refresh to review current copies.
          </p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!ready || saving}
            onClick={() => {
              setProposal(captureProposal());
              setError(undefined);
            }}
          >
            Refresh proposal
          </Button>
        </div>
      )}
      <div className="max-h-96 space-y-2 overflow-y-auto">
        {proposal.rows.map((row, index) => {
          const options = proposal.alternatives.get(row.name.trim().toLowerCase()) ?? [];
          const free = (proposal.available.get(row.cardKey) ?? 0) - (used.get(row.cardKey) ?? 0);
          return (
            <div key={index} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
              <Checkbox
                checked={row.selected}
                disabled={saving || stale || !ready || !row.cardKey || (!row.selected && free <= 0)}
                aria-label={`Assign copy ${index + 1} of ${row.name} to ${paperZoneLabels[row.zone]}`}
                onCheckedChange={(checked) => updateRow(index, { selected: checked === true })}
              />
              <div className="min-w-0 flex-1 basis-44">
                <p className="break-words text-ui-label">
                  {row.name}{" "}
                  <span className="text-ui-meta text-muted-foreground">
                    · {paperZoneLabels[row.zone]}
                  </span>
                </p>
                <p className="break-words text-ui-meta text-muted-foreground">
                  Preferred{" "}
                  {printingCaption(
                    collectionCardKey(
                      row.name,
                      row.card.identity.setCode,
                      row.card.identity.cardNumber,
                      row.card.identity.foil ?? false,
                    ),
                  )}
                </p>
              </div>
              {options.length > 0 ? (
                <AppSelect
                  className="h-auto min-h-9 max-w-full touch:min-h-11 whitespace-normal text-ui-meta"
                  value={row.cardKey}
                  disabled={saving || stale || !ready}
                  aria-label={`Printing for copy ${index + 1} of ${row.name} in ${paperZoneLabels[row.zone]}`}
                  onValueChange={(cardKey) => updateRow(index, { cardKey, selected: true })}
                >
                  {!row.cardKey && (
                    <AppSelectOption value="" disabled>
                      Choose a printing
                    </AppSelectOption>
                  )}
                  {options.map((key) => {
                    const remaining =
                      (proposal.available.get(key) ?? 0) -
                      (used.get(key) ?? 0) +
                      (row.selected && row.cardKey === key ? 1 : 0);
                    return (
                      <AppSelectOption key={key} value={key} disabled={remaining <= 0}>
                        {printingCaption(key)} · {remaining} available
                      </AppSelectOption>
                    );
                  })}
                </AppSelect>
              ) : (
                <p className="text-ui-meta text-muted-foreground">No unassigned copies</p>
              )}
            </div>
          );
        })}
        {proposal.rows.length === 0 && (
          <p className="text-ui-meta text-muted-foreground">
            Every card in the deck already has an assigned copy.
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-ui-meta text-destructive">
          {error}
        </p>
      )}
      {overassigned && (
        <p role="alert" className="text-ui-meta text-warning">
          A printing has more selected copies than are available. Choose another printing or
          deselect copies.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ui-meta text-muted-foreground" aria-live="polite">
          {selected} selected · {proposal.rows.length - selected} still missing
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="xs" variant="ghost" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            size="xs"
            variant="primary"
            disabled={!ready || saving || stale || overassigned || selected === 0}
            onClick={() => void save()}
          >
            {saving ? "Assigning…" : `Assign ${selected} ${selected === 1 ? "copy" : "copies"}`}
          </Button>
        </div>
      </div>
    </div>
  );
}
