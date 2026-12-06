import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, LibraryBig } from "lucide-react";
import { Fragment, useId, useMemo } from "react";
import { Button } from "@/components/ui/button";

type SummaryRow = { name: string; setCode?: string; foil?: boolean; quantity: number };

function summarizeCollection(rows: readonly SummaryRow[]) {
  const names = new Set<string>();
  const sets = new Set<string>();
  let cards = 0;
  let foilCards = 0;
  let nonfoilCards = 0;
  for (const { name, setCode, foil, quantity } of rows) {
    if (quantity <= 0) continue;
    names.add(name);
    if (setCode) sets.add(setCode);
    cards += quantity;
    if (foil === true) foilCards += quantity;
    if (foil === false) nonfoilCards += quantity;
  }
  return { cards, names: names.size, sets: sets.size, foilCards, nonfoilCards };
}

export function CollectionSummary({ rows }: { rows: readonly SummaryRow[] }) {
  const titleId = useId();
  const { cards, names, sets, foilCards, nonfoilCards } = useMemo(
    () => summarizeCollection(rows),
    [rows],
  );
  const unknownFinish = cards - foilCards - nonfoilCards;
  const breakdown: [string, number][] = [
    ["Unique card names", names],
    ["Sets represented", sets],
    ["Foil copies", foilCards],
    ["Non-foil copies", nonfoilCards],
  ];
  if (unknownFinish > 0) breakdown.push(["Finish not recorded", unknownFinish]);

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="sm" className="shrink-0 tabular-nums">
          <LibraryBig aria-hidden="true" />
          {cards.toLocaleString()} {cards === 1 ? "card" : "cards"}
          <ChevronDown aria-hidden="true" className="size-3 text-muted-foreground" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={12}
          aria-labelledby={titleId}
          className="z-50 w-60 max-h-[var(--radix-popover-content-available-height)] max-w-[var(--radix-popover-content-available-width)] overflow-auto rounded-md border bg-popover p-3 text-popover-foreground shadow-md"
        >
          <h2 id={titleId} className="mb-2 text-ui-label font-semibold">
            Collection breakdown
          </h2>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-ui-label">
            {breakdown.map(([label, value]) => (
              <Fragment key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right tabular-nums">{value.toLocaleString()}</dd>
              </Fragment>
            ))}
          </dl>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
