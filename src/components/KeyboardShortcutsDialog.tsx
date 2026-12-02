import { useMemo, useState } from "react";
import { Search } from "lucide-react";

import { ScryfallSyntaxCheatSheet } from "@/components/editor/ScryfallSyntaxCheatSheet";
import { Modal } from "@/components/game/modals/Modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KEYBINDINGS, formatCombo } from "@/lib/keybindings";
import { useKeybindingsStore, resolveCombo } from "@/stores/useKeybindingsStore";
export function KeyboardShortcutsDialog({
  scryfall,
  onClose,
}: {
  scryfall: boolean;
  onClose: () => void;
}) {
  const overrides = useKeybindingsStore((s) => s.overrides);
  const [showSyntax, setShowSyntax] = useState(scryfall);
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return KEYBINDINGS;
    return KEYBINDINGS.filter(
      (binding) =>
        binding.label.toLowerCase().includes(term) || binding.category.toLowerCase().includes(term),
    );
  }, [query]);
  const categories = [...new Set(filtered.map((binding) => binding.category))];
  const title = scryfall ? "Search help" : "Keyboard shortcuts";

  return (
    <Modal onClose={onClose} maxWidth={scryfall ? "max-w-xl" : "max-w-lg"}>
      <Modal.Header onClose={onClose}>
        <h2 className="text-ui-body font-semibold">{title}</h2>
      </Modal.Header>
      {scryfall && (
        <div
          role="group"
          aria-label="Search help sections"
          className="flex flex-wrap gap-2 border-b px-4 py-2"
        >
          <Button
            variant={showSyntax ? "selected" : "ghost"}
            size="sm"
            aria-pressed={showSyntax}
            onClick={() => setShowSyntax(true)}
          >
            Scryfall syntax
          </Button>
          <Button
            variant={showSyntax ? "ghost" : "selected"}
            size="sm"
            aria-pressed={!showSyntax}
            onClick={() => setShowSyntax(false)}
          >
            Keyboard shortcuts
          </Button>
        </div>
      )}
      {showSyntax ? (
        <ScryfallSyntaxCheatSheet />
      ) : (
        <Modal.Body key="shortcuts" className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus={!scryfall}
              data-autofocus={!scryfall || undefined}
              aria-label="Search shortcuts"
              value={query}
              className="pl-9"
              placeholder={`Search shortcuts\u2026`}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="max-h-[60dvh] space-y-4 overflow-y-auto pr-1">
            {categories.map((category) => (
              <div key={category} className="space-y-1.5">
                <h3 className="text-ui-meta font-semibold uppercase tracking-wide text-muted-foreground">
                  {category}
                </h3>
                <div className="space-y-1">
                  {filtered
                    .filter((b) => b.category === category)
                    .map((b) => {
                      const combo = resolveCombo(b.id, overrides);
                      return (
                        <div
                          key={b.id}
                          className="flex flex-wrap items-center justify-between gap-3 text-ui-label"
                        >
                          <span>{b.label}</span>
                          <kbd className="rounded border bg-muted px-1.5 py-0.5 text-ui-meta">
                            {combo ? formatCombo(combo) : "—"}
                          </kbd>
                        </div>
                      );
                    })}
                </div>
              </div>
            ))}
            {filtered.length === 0 && (
              <p className="py-8 text-center text-ui-body text-muted-foreground">
                No shortcuts match “{query}”.
              </p>
            )}
          </div>
        </Modal.Body>
      )}
      <Modal.Footer>
        {!showSyntax && (
          <p className="mr-auto text-ui-meta text-muted-foreground">
            Customize these in Preferences → Shortcuts.
          </p>
        )}
        <Modal.Close onClose={onClose} variant="ghost">
          Close
        </Modal.Close>
      </Modal.Footer>
    </Modal>
  );
}
