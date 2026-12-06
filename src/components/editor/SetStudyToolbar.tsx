import { Button } from "@/components/ui/button";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { useState } from "react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SetStudyPicker } from "@/components/editor/SetStudyPicker";
import { CardSizeSlider } from "@/components/editor/CardSizeSlider";
import { ScryfallImg } from "@/components/ScryfallImg";
import { manaSymbolUrl } from "@/api/scryfall";
import type { ManaCode } from "@/types/scryfall";

interface SetStudyToolbarProps {
  showResultControls: boolean;
  filtersToggle: ReactNode;
  setCode: string;
  onSetChange: (code: string) => void;
  colors: ReadonlyArray<{ id: string; title: string }>;
  activeColors: Set<string>;
  onColorToggle: (color: string) => void;
  onClearColors: () => void;
  rarities: Set<string>;
  onRaritiesChange: (rarities: Set<string>) => void;
  sort: string;
  onSortChange: (sort: string) => void;
  sortOptions: ReadonlyArray<{ id: string; label: string }>;
  cardSize: number;
  onCardSizeChange: (size: number) => void;
  grid: boolean;
  onReset: () => void;
  children: ReactNode;
}

const RARITY_GROUPS = [
  { label: "All rarities", values: [] },
  { label: "Commons & uncommons", values: ["common", "uncommon"] },
  { label: "Rares & mythics", values: ["rare", "mythic"] },
];

export function SetStudyToolbar({
  showResultControls,
  filtersToggle,
  setCode,
  onSetChange,
  colors,
  activeColors,
  onColorToggle,
  onClearColors,
  rarities,
  onRaritiesChange,
  sort,
  onSortChange,
  sortOptions,
  cardSize,
  onCardSizeChange,
  grid,
  onReset,
  children,
}: SetStudyToolbarProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      {showResultControls && (
        <div className="flex min-h-9 max-w-full flex-wrap items-center justify-center gap-2 touch:min-h-11 @4xl/card-search:col-start-1 @4xl/card-search:row-start-1 @4xl/card-search:justify-end">
          <SetStudyPicker
            value={setCode}
            onChange={onSetChange}
            className="min-h-8 w-auto max-w-40 px-3 sm:w-auto"
          />
          <label className="touch:min-h-11 flex items-center gap-2 text-ui-label text-muted-foreground">
            Sort
            <AppSelect
              value={sort || "cmc"}
              onValueChange={onSortChange}
              className="min-h-8 w-28 rounded-md border bg-background px-2 text-ui-label text-foreground touch:min-h-11"
            >
              {sortOptions.map(({ id, label }) => (
                <AppSelectOption key={id} value={id}>
                  {label}
                </AppSelectOption>
              ))}
            </AppSelect>
          </label>
        </div>
      )}
      <div
        className={cn(
          "flex min-h-9 max-w-full flex-wrap items-center justify-center gap-2 touch:min-h-11",
          showResultControls &&
            "@4xl/card-search:col-start-3 @4xl/card-search:row-start-1 @4xl/card-search:justify-start",
        )}
      >
        {filtersToggle}
        {showResultControls && grid && (
          <CardSizeSlider value={cardSize} onChange={onCardSizeChange} />
        )}
        {showResultControls && children}
      </div>
      {setCode && (
        <div className="col-span-full w-full space-y-2">
          <Button
            variant={expanded ? "selected" : "outline"}
            size="sm"
            className="touch:min-w-11 touch:min-h-11 sm:hidden"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
          >
            {expanded ? "Hide study filters" : "Study filters"}
            {(activeColors.size > 0 || rarities.size > 0) && " · Active"}
          </Button>
          <div className={cn("space-y-3", !expanded && "hidden sm:block")}>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                variant={activeColors.size === 0 ? "selected" : "outline"}
                size="sm"
                onClick={onClearColors}
              >
                All colors
              </Button>
              {colors.map(({ id, title }) => (
                <Button
                  key={id}
                  variant={activeColors.has(id) ? "selected" : "outline"}
                  size="icon-sm"
                  title={title}
                  aria-label={title}
                  aria-pressed={activeColors.has(id)}
                  onClick={() => onColorToggle(id)}
                >
                  {id === "M" ? (
                    <span className="text-ui-label">M</span>
                  ) : (
                    <ScryfallImg src={manaSymbolUrl(id as ManaCode)} alt="" className="h-4 w-4" />
                  )}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {RARITY_GROUPS.map(({ label, values }) => (
                <Button
                  key={label}
                  variant={
                    rarities.size === values.length && values.every((value) => rarities.has(value))
                      ? "selected"
                      : "outline"
                  }
                  size="sm"
                  onClick={() => onRaritiesChange(new Set(values))}
                >
                  {label}
                </Button>
              ))}
              <Button variant="ghost" size="sm" onClick={onReset}>
                Reset filters
              </Button>
              <Button variant="ghost" size="sm" onClick={() => onSetChange("")}>
                All sets
              </Button>
            </div>
          </div>
          <p className="hidden text-ui-meta text-muted-foreground sm:block">
            Tap a card to read it. Set listings can include cards outside draft boosters.
          </p>
        </div>
      )}
    </>
  );
}
