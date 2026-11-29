import { lazy, Suspense, useId, useImperativeHandle, useRef, useState } from "react";
import type { Ref } from "react";
import { CircleAlert, ClipboardPaste, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DeckListIssue, DeckListSpan } from "@/lib/deckImport";
import { cn } from "@/lib/utils";
import type { DeckTextEditorHandle } from "./DeckTextEditor";

const DeckTextEditor = lazy(() => import("./DeckTextEditor"));

interface DeckTextInputProps {
  ref: Ref<DeckTextEditorHandle>;
  text: string;
  syntax: readonly DeckListSpan[] | undefined;
  issues: readonly DeckListIssue[];
  editing: boolean;
  onChange: (text: string) => void;
  onNativePaste: () => void;
  onPaste: () => void;
}

export function DeckTextInput({
  ref,
  text,
  syntax,
  issues,
  editing,
  onChange,
  onNativePaste,
  onPaste,
}: DeckTextInputProps) {
  const fallbackInput = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<DeckTextEditorHandle>(null);
  const [editorReady, setEditorReady] = useState(false);
  const labelId = useId();
  const issuesId = useId();
  const hasIssues = issues.length > 0;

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
    }),
    [],
  );
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span id={labelId} className="text-ui-label font-semibold">
          Deck list
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="touch:min-w-11 touch:min-h-11 min-h-6 gap-1.5 px-2"
          onClick={onPaste}
        >
          <ClipboardPaste className="size-3.5" /> Paste
        </Button>
      </div>
      <div
        className={cn(
          "overflow-hidden rounded-md border border-input bg-card font-mono text-ui-input text-card-foreground focus-within:ring-1 focus-within:ring-ring focus:outline-none",
          editing
            ? "h-[clamp(10rem,calc(var(--visual-viewport-height)*0.48),30rem)]"
            : "h-[clamp(9rem,calc(var(--visual-viewport-height)*0.36),17rem)]",
        )}
      >
        {!editorReady && (
          <textarea
            ref={fallbackInput}
            className="block size-full resize-none bg-transparent px-2 py-1 outline-none"
            aria-labelledby={labelId}
            aria-describedby={issuesId}
            aria-invalid={editing && hasIssues}
            value={text}
            placeholder={"4 Lightning Bolt\n2 Counterspell"}
            onChange={(event) => onChange(event.target.value)}
            onPaste={onNativePaste}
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
            blocking={editing}
            onChange={onChange}
            onPaste={onNativePaste}
          />
        </Suspense>
      </div>
      <div id={issuesId} hidden={!hasIssues}>
        {hasIssues && (
          <div className="space-y-1">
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
            <ul className="max-h-24 overflow-y-auto">
              {issues.map((issue) => (
                <li key={issue.line}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="touch:min-h-11 h-auto min-h-7 justify-start whitespace-normal px-2 py-1 text-left"
                    onClick={() => editor.current?.focus(issue)}
                  >
                    Line {issue.line}:{" "}
                    {issue.problem === "quantity"
                      ? "Use a positive whole number for the quantity."
                      : "Enter a quantity followed by a card name."}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
