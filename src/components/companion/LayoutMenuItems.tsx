import { Check, Move } from "lucide-react";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useCompanionStore } from "@/stores/useCompanionStore";
import {
  COMPANION_LAYOUT_LABELS,
  COMPANION_LAYOUT_OPTIONS,
} from "@/stores/useCompanionStore.constants";
import type { CompanionSession } from "@/stores/useCompanionStore.types";
import { LayoutIcon } from "./LayoutIcon";

export function LayoutMenuItems({
  session,
  onArrangeSeats,
}: {
  session: CompanionSession;
  onArrangeSeats: () => void;
}) {
  const setLayout = useCompanionStore((state) => state.setLayout);
  const setFitSeats = useCompanionStore((state) => state.setFitSeats);
  const layouts = COMPANION_LAYOUT_OPTIONS[session.players.length] ?? ["free" as const];
  return (
    <>
      {layouts.map((layout) => (
        <DropdownMenuItem
          key={layout}
          onSelect={() => setLayout(layout)}
          className={cn(session.layout === layout && "bg-accent")}
        >
          <LayoutIcon layout={layout} className="size-5" />
          {COMPANION_LAYOUT_LABELS[layout]}
          {session.layout === layout && <Check className="ml-auto" aria-label="Selected" />}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem
        checked={session.fitSeats ?? session.layout !== "free"}
        onCheckedChange={setFitSeats}
        onSelect={(event) => event.preventDefault()}
      >
        Fill available space
      </DropdownMenuCheckboxItem>
      {session.layout === "free" && (
        <DropdownMenuItem onSelect={onArrangeSeats}>
          <Move /> Arrange seats
        </DropdownMenuItem>
      )}
    </>
  );
}
