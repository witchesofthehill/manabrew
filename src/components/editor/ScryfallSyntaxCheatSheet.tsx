import { useState, type ReactNode } from "react";
import { ExternalLink, Search } from "lucide-react";
import { toast } from "sonner";
import { Modal } from "@/components/game/modals/Modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { openExternal } from "@/lib/openExternal";
import {
  scryfallQueryMarkStyles,
  searchScryfallQueryReference,
  visitScryfallQueryMarks,
} from "./scryfallQuerySyntax";

function QueryExample({ query }: { query: string }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  visitScryfallQueryMarks(query, (from, to, kind) => {
    if (cursor < from) parts.push(query.slice(cursor, from));
    parts.push(
      <span key={from} style={scryfallQueryMarkStyles[kind]}>
        {query.slice(from, to)}
      </span>,
    );
    cursor = to;
  });
  if (cursor < query.length) parts.push(query.slice(cursor));

  return (
    <code className="block rounded-sm border border-border bg-muted px-2 py-1 font-mono text-ui-label whitespace-pre-wrap wrap-anywhere">
      {parts}
    </code>
  );
}

export function ScryfallSyntaxCheatSheet() {
  const [query, setQuery] = useState("");
  const { basics, filters } = searchScryfallQueryReference(query);
  const count = basics.length + filters.length;
  const searching = query.trim() !== "";

  return (
    <>
      <div className="shrink-0 border-b px-4 py-2">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="Search Scryfall syntax"
            data-autofocus
            placeholder="Search syntax, aliases, or examples…"
            className="bg-background pl-9"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>
      <Modal.Body className="space-y-4">
        <p role="status" className={count ? "sr-only" : "text-ui-label text-muted-foreground"}>
          {searching &&
            (count
              ? `${count} ${count === 1 ? "entry" : "entries"} found.`
              : "No matching syntax. Try a filter name like color or an alias like mv:.")}
        </p>
        {!searching && (
          <div className="space-y-2 text-ui-label text-muted-foreground">
            <p>
              Press <kbd className="font-mono text-foreground">Ctrl+Space</kbd> in the query editor
              to see suggestions. Use the arrow keys to select one and Enter to insert it.
            </p>
            <p>
              If the help shortcut intercepts a question mark in your query, paste the character or
              change Show keyboard shortcuts in Preferences.
            </p>
          </div>
        )}
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0 text-left whitespace-normal underline"
          onClick={() => {
            void openExternal("https://scryfall.com/docs/syntax").catch(() =>
              toast.error("Couldn't open the Scryfall search reference."),
            );
          }}
        >
          Full Scryfall search reference
          <ExternalLink aria-hidden="true" />
        </Button>
        {basics.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-ui-label font-semibold">Query syntax</h3>
            <dl className="divide-y divide-border text-ui-label">
              {basics.map(([example, description]) => (
                <div key={example} className="space-y-1.5 py-2">
                  <dt>
                    <QueryExample query={example} />
                  </dt>
                  <dd className="text-muted-foreground">{description}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {filters.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-ui-label font-semibold">Filters and aliases</h3>
            <p className="text-ui-meta text-muted-foreground">
              Manabrew has its own controls for layout, sorting, and grouping results.
            </p>
            <dl className="divide-y divide-border text-ui-label">
              {filters.map(([keys, description, example]) => (
                <div key={keys} className="space-y-1.5 py-2">
                  <dt className="wrap-anywhere font-mono" style={scryfallQueryMarkStyles.field}>
                    {keys.replaceAll(" ", ", ")}
                  </dt>
                  <dd className="space-y-1.5">
                    <p className="text-muted-foreground">{description}</p>
                    <QueryExample query={example} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </Modal.Body>
    </>
  );
}
