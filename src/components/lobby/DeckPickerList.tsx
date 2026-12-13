import { useRef, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";

interface DeckPickerListProps {
  search: string;
  onSearchChange: (search: string) => void;
  sections: { id: string; label: string }[];
  children: ReactNode;
}

export function DeckPickerList({
  search,
  onSearchChange,
  sections,
  children,
}: DeckPickerListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <div className="shrink-0 bg-background px-4 pb-2 pt-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            aria-label="Filter decks"
            placeholder="Filter decks..."
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            className="min-h-9 w-full rounded-md border bg-background pl-9 pr-3 text-ui-input focus:outline-none focus:ring-1 focus:ring-primary touch:min-h-11 touch:min-w-11"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </div>
        <nav aria-label="Deck sections" className="mt-1 flex flex-wrap gap-1">
          {sections.map((section) => (
            <Button
              key={section.id}
              type="button"
              variant="ghost"
              size="sm"
              aria-controls={section.id}
              onClick={() => {
                const target = document.getElementById(section.id);
                const viewport = scrollRef.current;
                if (!target || !viewport) return;
                target.focus({ preventScroll: true });
                viewport.scrollTop +=
                  target.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
              }}
            >
              {section.label}
            </Button>
          ))}
        </nav>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {children}
      </div>
    </>
  );
}
