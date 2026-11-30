import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Ref } from "react";
import { CircleAlert, ClipboardPaste, TriangleAlert } from "lucide-react";
import { canonicalCardName, CardNotFoundError } from "@/api/scryfallBatch";
import { Button } from "@/components/ui/button";
import type { DeckListCardName, DeckListIssue, DeckListSpan } from "@/lib/deckImport";
import { cn } from "@/lib/utils";
import { peekCard, useScryfallStore } from "@/stores/useScryfallStore";
import type { CardDto } from "@/protocol/game";
import type { DeckTextEditorHandle } from "./DeckTextEditor";

const DeckTextEditor = lazy(() => import("./DeckTextEditor"));

interface DeckTextInputProps {
  ref: Ref<DeckTextEditorHandle>;
  text: string;
  syntax: readonly DeckListSpan[] | undefined;
  cardNames: readonly DeckListCardName[];
  issues: readonly DeckListIssue[];
  editing: boolean;
  workspace?: boolean;
  onPreviewCard?: (card: CardDto | null) => void;
  previewActive?: boolean;
  onChange: (text: string) => void;
  onNativePaste: () => void;
  onPaste: () => void;
}

export function DeckTextInput({
  ref,
  text,
  syntax,
  cardNames,
  issues,
  editing,
  workspace = false,
  onPreviewCard,
  previewActive = true,
  onChange,
  onNativePaste,
  onPaste,
}: DeckTextInputProps) {
  const fallbackInput = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<DeckTextEditorHandle>(null);
  const [editorReady, setEditorReady] = useState(false);
  const searchRequested = useRef(false);
  const [missingNames, setMissingNames] = useState<ReadonlySet<string>>(() => new Set());
  const unknownCards = useMemo(
    () => cardNames.filter(({ name }) => missingNames.has(canonicalCardName(name))),
    [cardNames, missingNames],
  );
  const labelId = useId();
  const issuesId = useId();
  const hasIssues = issues.length > 0;
  const diagnostics = [...issues, ...unknownCards].sort((a, b) => a.line - b.line);
  const unknownSummary =
    unknownCards.length === 1 ? "1 unknown card name" : `${unknownCards.length} unknown card names`;

  useEffect(() => {
    if (cardNames.length === 0) return;
    let active = true;
    function report(key: string, missing: boolean) {
      if (!active) return;
      setMissingNames((previous) => {
        if (previous.has(key) === missing) return previous;
        const next = new Set(previous);
        if (missing) next.add(key);
        else next.delete(key);
        return next;
      });
    }
    const timer = window.setTimeout(() => {
      const { cards, getCard } = useScryfallStore.getState();
      const names = new Map(cardNames.map(({ name }) => [canonicalCardName(name), name]));
      for (const [key, name] of names) {
        if (peekCard(cards, { name })) report(key, false);
        else
          void getCard({ name }).then(
            () => report(key, false),
            (error: unknown) => {
              if (error instanceof CardNotFoundError) report(key, true);
            },
          );
      }
    }, 600);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [cardNames]);

  useLayoutEffect(() => {
    if (!editorReady || !searchRequested.current) return;
    searchRequested.current = false;
    editor.current?.openSearch();
  }, [editorReady]);

  function openSearch() {
    if (editor.current) editor.current.openSearch();
    else searchRequested.current = true;
  }

  useImperativeHandle(
    ref,
    () => ({
      focus(issue) {
        if (editor.current) editor.current.focus(issue);
        else if (fallbackInput.current) {
          if (issue) fallbackInput.current.setSelectionRange(issue.from, issue.from);
          fallbackInput.current.focus({ preventScroll: true });
        }
      },
      rememberScroll() {
        editor.current?.rememberScroll();
      },
      dismissCompletion() {
        return editor.current?.dismissCompletion() ?? false;
      },
      openSearch,
    }),
    [],
  );
  return (
    <div className={cn("min-w-0", workspace ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-2")}>
      <div className={cn("flex items-center justify-between gap-2", workspace && "sr-only")}>
        <span id={labelId} className="text-ui-label font-semibold">
          Deck list
        </span>
        {!workspace && (
          <Button
            variant="ghost"
            size="sm"
            className="touch:min-w-11 touch:min-h-11 min-h-6 gap-1.5 px-2"
            onClick={onPaste}
          >
            <ClipboardPaste className="size-3.5" /> Paste
          </Button>
        )}
      </div>
      <div
        className={cn(
          "overflow-hidden rounded-md border border-input bg-card font-mono text-ui-input text-card-foreground focus-within:ring-1 focus-within:ring-ring focus:outline-none",
          workspace
            ? "min-h-0 flex-1"
            : "h-[clamp(9rem,calc(var(--visual-viewport-height)*0.36),17rem)]",
        )}
      >
        {!editorReady && (
          <textarea
            ref={fallbackInput}
            autoFocus={workspace && previewActive}
            className="block size-full resize-none bg-transparent px-2 py-1 outline-none"
            aria-labelledby={labelId}
            aria-describedby={issuesId}
            aria-invalid={editing && hasIssues}
            value={text}
            placeholder={"4 Lightning Bolt\n2 Counterspell"}
            onChange={(event) => onChange(event.target.value)}
            onPaste={onNativePaste}
            onKeyDown={(event) => {
              if (
                !workspace ||
                event.nativeEvent.isComposing ||
                !(event.metaKey || event.ctrlKey) ||
                event.altKey ||
                event.shiftKey ||
                event.key.toLowerCase() !== "f"
              )
                return;
              event.preventDefault();
              openSearch();
            }}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        )}
        <Suspense fallback={null}>
          <DeckTextEditor
            ref={editor}
            fallbackInput={fallbackInput}
            setReady={setEditorReady}
            labelId={labelId}
            issuesId={issuesId}
            text={text}
            syntax={syntax}
            issues={issues}
            unknownCards={unknownCards}
            blocking={editing}
            workspace={workspace}
            onPreviewCard={onPreviewCard}
            previewActive={previewActive}
            onChange={onChange}
            onPaste={onNativePaste}
          />
        </Suspense>
      </div>
      <div className="sr-only" aria-live="polite">
        {unknownCards.length > 0 ? unknownSummary : ""}
      </div>
      <div id={issuesId} className="space-y-1" hidden={diagnostics.length === 0}>
        {hasIssues && (
          <div
            className={cn(
              "flex items-center gap-1.5 text-ui-label font-semibold",
              editing ? "text-destructive" : "text-warning",
            )}
            aria-live="polite"
          >
            {editing ? (
              <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
            ) : (
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
            )}
            {issues.length === 1 ? "1 unrecognized line" : `${issues.length} unrecognized lines`}
            {editing ? " to fix before review" : " will be skipped"}
          </div>
        )}
        {unknownCards.length > 0 && (
          <div className="flex items-center gap-1.5 text-ui-label font-semibold text-warning">
            <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
            {unknownSummary}
          </div>
        )}
        {diagnostics.length > 0 && (
          <ul className="max-h-24 overflow-y-auto">
            {diagnostics.map((issue) => (
              <li key={issue.line}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="touch:min-h-11 h-auto min-h-7 justify-start whitespace-normal px-2 py-1 text-left"
                  onClick={() => editor.current?.focus(issue)}
                >
                  Line {issue.line}:{" "}
                  {"name" in issue
                    ? `No exact match for "${issue.name}".`
                    : issue.problem === "quantity"
                      ? "Use a positive whole number for the quantity."
                      : "Enter a quantity followed by a card name."}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
