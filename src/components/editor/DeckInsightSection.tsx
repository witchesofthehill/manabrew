import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

type InsightSection = "overview" | "mana" | "bracket" | "combos" | "collection" | "budget";

export function DeckInsightSection({
  id,
  label,
  summary,
  bodyClassName,
  children,
}: {
  id: InsightSection;
  label: string;
  summary?: ReactNode;
  bodyClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const bodyId = `deck-insight-section-${id}`;
  return (
    <section
      data-editor-insight={id}
      className="scroll-mt-14 border-b border-border/30 py-4 last:border-b-0"
    >
      <button
        type="button"
        className="flex min-h-9 touch:min-h-11 touch:min-w-11 w-full items-center gap-2 text-left text-ui-label font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            !open && "-rotate-90",
          )}
        />
        {label}
        {summary}
      </button>
      {open && (
        <div id={bodyId} className={cn("mt-2 space-y-4", bodyClassName)}>
          {children}
        </div>
      )}
    </section>
  );
}
