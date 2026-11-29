import { Layers, LayoutGrid, List } from "lucide-react";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { GROUP_BY_OPTIONS, SORT_OPTIONS } from "./deckBuilder.utils";
import type { GroupByMode, SortMode, ViewMode } from "./deckBuilder.utils";

export function DeckViewControls({
  groupBy,
  sortBy,
  viewMode,
  onGroupByChange,
  onSortByChange,
  onViewModeChange,
}: {
  groupBy: GroupByMode;
  sortBy: SortMode;
  viewMode: ViewMode;
  onGroupByChange: (groupBy: GroupByMode) => void;
  onSortByChange: (sortBy: SortMode) => void;
  onViewModeChange: (viewMode: ViewMode) => void;
}) {
  return (
    <>
      <div className="flex shrink-0 rounded-md border" role="group" aria-label="Deck view">
        {(
          [
            ["list", "List", List],
            ["visual", "Grid", LayoutGrid],
            ["stack", "Stacks", Layers],
          ] as const
        ).map(([mode, label, Icon]) => (
          <Button
            key={mode}
            variant={viewMode === mode ? "selected" : "ghost"}
            size="icon-sm"
            className="h-8 w-8 shadow-none"
            aria-label={`${label} view`}
            aria-pressed={viewMode === mode}
            title={`${label} view`}
            onClick={() => onViewModeChange(mode)}
          >
            <Icon className="size-4" />
          </Button>
        ))}
      </div>
      <AppSelect
        value={groupBy}
        onValueChange={(group) => onGroupByChange(group as GroupByMode)}
        prefix="Group"
        aria-label={`Group by: ${GROUP_BY_OPTIONS.find((option) => option.value === groupBy)?.label ?? groupBy}`}
        className="min-h-8 px-2"
      >
        {GROUP_BY_OPTIONS.map(({ value, label }) => (
          <AppSelectOption key={value} value={value}>
            {label}
          </AppSelectOption>
        ))}
      </AppSelect>
      <AppSelect
        value={sortBy}
        onValueChange={(sort) => onSortByChange(sort as SortMode)}
        prefix="Sort"
        aria-label={`Sort by: ${SORT_OPTIONS.find((option) => option.value === sortBy)?.label ?? sortBy}`}
        className="min-h-8 px-2"
      >
        {SORT_OPTIONS.map(({ value, label }) => (
          <AppSelectOption key={value} value={value}>
            {label}
          </AppSelectOption>
        ))}
      </AppSelect>
    </>
  );
}
