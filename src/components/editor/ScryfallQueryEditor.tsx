import { useContext, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { Ref } from "react";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState, Prec, Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder, tooltips } from "@codemirror/view";
import { HelpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TOUCH_CAPABLE_QUERY } from "@/lib/responsive";
import { cn } from "@/lib/utils";
import {
  scryfallQueryCompletion,
  scryfallQueryHighlighting,
  scryfallQueryMarkStyles,
} from "./scryfallQuerySyntax";
import { ScryfallSearchHelpContext } from "./scryfallSearchHelpContext";

export interface ScryfallQueryEditorHandle {
  readonly element: HTMLElement | undefined;
  focusAndSelect: () => void;
}

interface ScryfallQueryEditorProps {
  ref?: Ref<ScryfallQueryEditorHandle>;
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholderText: string;
  plainText?: boolean;
  className?: string;
}

const queryTheme = EditorView.theme({
  "&.cm-editor": { flex: "1", minWidth: "0", minHeight: "0" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    flex: "1",
    minHeight: "0",
    font: "inherit",
    overflow: "auto",
  },
  ".cm-content": {
    padding: "var(--query-padding-y, 0.375rem) 0",
    caretColor: "var(--foreground)",
  },
  ".cm-line": { padding: "0 1rem 0 var(--query-padding-start, 0.75rem)" },
  ".cm-placeholder": { color: "var(--muted-foreground)" },
  ".cm-scryfall-field": scryfallQueryMarkStyles.field,
  ".cm-scryfall-operator": scryfallQueryMarkStyles.operator,
  ".cm-scryfall-value": scryfallQueryMarkStyles.value,
  ".cm-tooltip.cm-tooltip-autocomplete": {
    zIndex: "40",
    background: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-md)",
    overflow: "hidden",
    "& > ul": {
      fontFamily: "var(--font-sans)",
      fontSize: "var(--text-ui-label)",
      minWidth: "7rem",
      maxHeight: "12rem",
      padding: "0.25rem",
    },
    "& > ul > li": { padding: "0.375rem 0.5rem", borderRadius: "var(--radius-sm)" },
    "& > ul > li[aria-selected]": {
      background: "var(--selection)",
      color: "var(--selection-foreground)",
    },
    "& > ul > li:not([aria-selected]):hover": { background: "var(--muted)" },
  },
  [`@media ${TOUCH_CAPABLE_QUERY}`]: {
    ".cm-content": { paddingBlock: "var(--query-padding-y, 0.625rem)" },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
      alignContent: "center",
      minHeight: "max(2.75rem, 44px)",
    },
  },
});

const completionKeys = Prec.highest(
  keymap.of(completionKeymap.map((binding) => ({ ...binding, stopPropagation: true }))),
);

const plainTextExtensions = [
  EditorState.changeFilter.of((transaction) => transaction.newDoc.lines === 1),
  EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?|\n/g, " ")),
];

export function ScryfallQueryEditor({
  ref,
  value,
  onChange,
  label,
  placeholderText,
  plainText = false,
  className,
}: ScryfallQueryEditorProps) {
  const openHelp = useContext(ScryfallSearchHelpContext);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView>(null);
  const documentText = useRef(value);
  const onChangeRef = useRef(onChange);

  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useImperativeHandle(
    ref,
    () => ({
      get element() {
        return viewRef.current?.contentDOM;
      },
      focusAndSelect() {
        const view = viewRef.current;
        if (!view) return;
        view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
        view.focus();
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      doc: documentText.current,
      extensions: [
        queryTheme,
        plainText
          ? plainTextExtensions
          : [
              scryfallQueryHighlighting,
              autocompletion({
                override: [scryfallQueryCompletion],
                defaultKeymap: false,
                icons: false,
                selectOnOpen: false,
                activateOnCompletion: ({ label, apply }) => !apply && label.endsWith(":"),
                tooltipClass: () => "shadow-md",
              }),
              tooltips({
                parent: host.closest<HTMLElement>("[data-modal-panel]") ?? host.ownerDocument.body,
              }),
              completionKeys,
              EditorView.lineWrapping,
            ],
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        placeholder(placeholderText),
        EditorView.contentAttributes.of({
          "aria-label": label,
          "aria-multiline": plainText ? "false" : "true",
          ...(plainText && { inputmode: "search" }),
          autocapitalize: "off",
          autocorrect: "off",
          spellcheck: "false",
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const next = update.state.doc.toString();
          if (next === documentText.current) return;
          documentText.current = next;
          onChangeRef.current(next);
        }),
      ],
    });
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, [label, placeholderText, plainText]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || value === documentText.current) return;
    documentText.current = value;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      selection: { anchor: 0 },
      annotations: Transaction.addToHistory.of(false),
    });
  }, [value]);

  return (
    <div className="flex min-w-0 items-start gap-1 [--query-min-height:max(2.25rem,var(--ui-control-height))]">
      <div
        ref={hostRef}
        className={cn(
          "flex min-h-(--query-min-height) max-h-[min(calc(8lh+1.5rem),40dvh)] min-w-0 w-full flex-1 flex-col overflow-hidden rounded-md border border-input text-ui-input shadow-sm focus-within:ring-1 focus-within:ring-ring",
          !plainText && "resize-y",
          className,
        )}
      />
      {openHelp && !plainText && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="min-h-(--query-min-height) shrink-0 text-muted-foreground"
          aria-label="Open Scryfall syntax cheat sheet"
          aria-haspopup="dialog"
          title="Scryfall syntax cheat sheet"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            openHelp();
          }}
        >
          <HelpCircle aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
