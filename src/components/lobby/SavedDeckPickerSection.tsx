import type { ReactNode } from "react";

interface SavedDeckPickerSectionProps {
  headingId: string;
  emptyMessage?: string;
  children: ReactNode;
}

export function SavedDeckPickerSection({
  headingId,
  emptyMessage,
  children,
}: SavedDeckPickerSectionProps) {
  return (
    <div className="p-4 pt-2">
      <h3
        id={headingId}
        tabIndex={-1}
        className="rounded-sm text-ui-label uppercase tracking-wider text-muted-foreground font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        My decks
      </h3>
      <p className="text-ui-meta text-muted-foreground mt-0.5 mb-3">
        Decks you've built in the editor.
      </p>
      {emptyMessage ? (
        <p className="text-ui-meta text-muted-foreground italic">{emptyMessage}</p>
      ) : (
        <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))]">
          {children}
        </div>
      )}
    </div>
  );
}
