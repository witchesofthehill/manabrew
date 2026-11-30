import { closeCompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import type { Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  highlightActiveLine,
  keymap,
  placeholder,
  WidgetType,
} from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";
import { useImperativeHandle, useLayoutEffect, useMemo, useRef } from "react";
import type { Ref, RefObject } from "react";
import type { DeckListCardName, DeckListIssue, DeckListSpan } from "@/lib/deckImport";
import { TOUCH_CAPABLE_QUERY } from "@/lib/responsive";
import { useScryfallStore } from "@/stores/useScryfallStore";
import type { CardDto } from "@/protocol/game";
import { deckTextCompletion, deckTextPreviewActive } from "./deckTextCompletion";

export interface DeckTextEditorHandle {
  focus: (issue?: { from: number }) => void;
  rememberScroll: () => void;
  dismissCompletion: () => boolean;
}

export interface CodeMirrorDeckTextHandle extends DeckTextEditorHandle {
  openSearch: () => void;
}

interface DeckTextEditorProps {
  ref: Ref<CodeMirrorDeckTextHandle>;
  fallbackInput: RefObject<HTMLTextAreaElement | null>;
  setReady: (ready: boolean) => void;
  labelId: string;
  issuesId: string;
  text: string;
  syntax: readonly DeckListSpan[] | undefined;
  issues: readonly DeckListIssue[];
  unknownCards: readonly DeckListCardName[];
  blocking: boolean;
  workspace?: boolean;
  onPreviewCard?: (card: CardDto | null) => void;
  previewActive?: boolean;
  onChange: (text: string) => void;
  onPaste: () => void;
}

const setDeckMarks = StateEffect.define<DecorationSet>();
const deckMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setDeckMarks)) return effect.value;
    }
    return transaction.docChanged ? marks.map(transaction.changes) : marks;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const syntaxMarks = {
  section: Decoration.mark({ class: "cm-deck-section" }),
  quantity: Decoration.mark({ class: "cm-deck-quantity" }),
  printing: Decoration.mark({ class: "cm-deck-printing" }),
  foil: Decoration.mark({ class: "cm-deck-foil" }),
  annotation: Decoration.mark({ class: "cm-deck-annotation" }),
};
const errorMark = Decoration.mark({ class: "cm-deck-error" });
const warningMark = Decoration.mark({ class: "cm-deck-warning" });
const unknownCardMark = Decoration.mark({
  class: "cm-deck-warning",
  attributes: { title: "No exact card name found." },
});

class SetIconWidget extends WidgetType {
  readonly url: string;

  constructor(url: string) {
    super();
    this.url = url;
  }

  eq(other: SetIconWidget) {
    return this.url === other.url;
  }

  toDOM(view: EditorView) {
    const image = view.dom.ownerDocument.createElement("img");
    image.alt = "";
    image.draggable = false;
    image.crossOrigin = "anonymous";
    image.className =
      "pointer-events-none me-1 inline-block size-[1em] object-contain align-[-0.15em] brightness-0 dark:invert";
    image.src = this.url;
    return image;
  }
}

const searchPhrases = EditorState.phrases.of({
  next: "Next",
  previous: "Previous",
  all: "Select all",
  "match case": "Match case",
  regexp: "Regex",
  "by word": "Whole word",
  replace: "Replace",
  "replace all": "Replace all",
  close: "Close find and replace",
});

const deckTheme = EditorView.theme({
  // CodeMirror also applies theme classes to its external tooltip container.
  "&.cm-editor": { height: "100%" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", overflow: "auto" },
  ".cm-content": { padding: "0.5rem 0", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 0.75rem" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--muted) 40%, transparent)" },
  ".cm-deck-section": { color: "var(--secondary)", fontWeight: "700" },
  ".cm-deck-quantity": { color: "var(--brand-accent)", fontWeight: "600" },
  ".cm-deck-printing, .cm-deck-annotation, .cm-placeholder": { color: "var(--muted-foreground)" },
  ".cm-deck-foil": { color: "var(--secondary)", fontStyle: "italic" },
  ".cm-deck-error": {
    textDecoration: "underline wavy var(--destructive)",
    textUnderlineOffset: "0.2em",
  },
  ".cm-deck-warning": {
    textDecoration: "underline wavy var(--warning)",
    textUnderlineOffset: "0.2em",
  },
  ".cm-panels.cm-panels-top": {
    flexShrink: 0,
    maxHeight: "min(100%, max(5.25rem, 65%))",
    overflowY: "auto",
    backgroundColor: "var(--card)",
    color: "var(--card-foreground)",
    borderColor: "var(--border)",
  },
  ".cm-panel.cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.375rem",
    padding: "0.375rem 2.75rem 0.375rem 0.75rem",
    fontFamily: "var(--font-sans)",
    fontSize: "var(--text-ui-label)",
    lineHeight: "var(--text-ui-label--line-height)",
    "& > br": { flexBasis: "100%", height: 0, marginBlockEnd: "-0.375rem" },
    "& .cm-textfield, & .cm-button, & > label": {
      minHeight: "2rem",
      margin: 0,
      borderRadius: "var(--radius-sm)",
      font: "inherit",
    },
    "& .cm-textfield": {
      width: "min(18rem, 100%)",
      border: "1px solid var(--input)",
      background: "var(--background)",
      fontSize: "var(--text-ui-input)",
      padding: "0.25rem 0.625rem",
    },
    "& .cm-textfield::placeholder": { color: "var(--muted-foreground)" },
    "& .cm-button": {
      border: "1px solid transparent",
      background: "transparent",
      padding: "0.25rem 0.5rem",
      fontWeight: 500,
    },
    "& button[name=replace], & button[name=replaceAll]": { borderColor: "var(--border)" },
    "& > label": {
      display: "inline-flex",
      alignItems: "center",
      gap: "0.375rem",
      paddingInline: "0.375rem",
      color: "var(--muted-foreground)",
    },
    "& input[type=checkbox]": { margin: 0, accentColor: "var(--selection-border)" },
    "& .cm-button:hover, & [name=close]:hover, & label:hover": {
      background: "var(--accent)",
      color: "var(--accent-foreground)",
    },
    "& input:focus-visible, & button:focus-visible": {
      outline: "2px solid var(--ring)",
      outlineOffset: "-2px",
    },
    "& [name=close]": {
      top: "0.25rem",
      width: "2rem",
      minHeight: "2rem",
      color: "var(--muted-foreground)",
      fontSize: "1.125rem",
      borderRadius: "var(--radius-sm)",
    },
  },
  ".cm-searchMatch": { backgroundColor: "var(--accent)", color: "var(--accent-foreground)" },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "var(--selection)",
    color: "var(--selection-foreground)",
  },
  [`@media ${TOUCH_CAPABLE_QUERY}`]: {
    ".cm-panel.cm-search": {
      paddingInlineEnd: "3.5rem",
      "& .cm-textfield, & button, & > label": { minHeight: "max(2.75rem, 44px)" },
      "& [name=close]": { width: "max(2.75rem, 44px)" },
    },
  },
});

export default function DeckTextEditor({
  ref,
  fallbackInput,
  setReady,
  labelId,
  issuesId,
  text,
  syntax,
  issues,
  unknownCards,
  blocking,
  workspace = false,
  onPreviewCard,
  previewActive = true,
  onChange,
  onPaste,
}: DeckTextEditorProps) {
  const sets = useScryfallStore((state) => state.sets);
  const setIcons = useMemo(() => new Map(sets.map((set) => [set.code, set.icon_svg_uri])), [sets]);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const documentText = useRef(text);
  const savedScroll = useRef<StateEffect<unknown> | undefined>(undefined);
  const callbacks = useRef({ onChange, onPaste, onPreviewCard });

  useLayoutEffect(() => {
    callbacks.current = { onChange, onPaste, onPreviewCard };
  }, [onChange, onPaste, onPreviewCard]);

  useImperativeHandle(
    ref,
    () => ({
      focus(issue) {
        const view = viewRef.current;
        if (!view) return;
        if (issue) {
          view.dispatch({
            selection: { anchor: issue.from },
            effects: EditorView.scrollIntoView(issue.from, { y: "center" }),
          });
        } else if (savedScroll.current) {
          view.dispatch({ effects: savedScroll.current });
        }
        savedScroll.current = undefined;
        view.focus();
      },
      rememberScroll() {
        savedScroll.current = viewRef.current?.scrollSnapshot();
      },
      dismissCompletion() {
        const view = viewRef.current;
        return view?.hasFocus ? closeCompletion(view) : false;
      },
      openSearch() {
        if (viewRef.current) openSearchPanel(viewRef.current);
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
        deckTheme,
        deckMarks,
        deckTextCompletion(
          host.closest<HTMLElement>('[role="dialog"], [data-deck-text-workspace]'),
          workspace,
          (card) => callbacks.current.onPreviewCard?.(card),
        ),
        highlightActiveLine(),
        EditorView.lineWrapping,
        history(),
        workspace ? [search({ top: true }), keymap.of(searchKeymap), searchPhrases] : [],
        keymap.of([...defaultKeymap, ...historyKeymap]),
        placeholder("4 Lightning Bolt\n2 Counterspell"),
        EditorView.contentAttributes.of({
          "aria-labelledby": labelId,
          "aria-describedby": issuesId,
          autocapitalize: "off",
          autocorrect: "off",
          spellcheck: "false",
        }),
        EditorView.domEventObservers({ paste: () => callbacks.current.onPaste() }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const next = update.state.doc.toString();
          if (next === documentText.current) return;
          documentText.current = next;
          callbacks.current.onChange(next);
        }),
      ],
    });
    viewRef.current = view;
    const fallback = fallbackInput.current;
    if (fallback && host.ownerDocument.activeElement === fallback) {
      const { selectionStart, selectionEnd, selectionDirection } = fallback;
      view.dispatch({
        selection:
          selectionDirection === "backward"
            ? { anchor: selectionEnd, head: selectionStart }
            : { anchor: selectionStart, head: selectionEnd },
      });
      view.focus();
    }
    setReady(true);
    return () => {
      if (fallback?.isConnected && view.hasFocus) fallback.focus({ preventScroll: true });
      viewRef.current = null;
      view.destroy();
    };
  }, [fallbackInput, issuesId, labelId, setReady, workspace]);

  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: deckTextPreviewActive.of(previewActive && !!onPreviewCard),
    });
  }, [onPreviewCard, previewActive]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const replacing = documentText.current !== text;
    documentText.current = text;
    const ranges: Range<Decoration>[] = [];
    for (const span of syntax ?? []) {
      ranges.push(syntaxMarks[span.kind].range(span.from, span.to));
      const icon = span.setCode && setIcons.get(span.setCode);
      if (icon) {
        ranges.push(
          Decoration.widget({ widget: new SetIconWidget(icon), side: 1 }).range(span.from),
        );
      }
    }
    const issueMark = blocking ? errorMark : warningMark;
    for (const issue of issues) ranges.push(issueMark.range(issue.from, issue.to));
    for (const card of unknownCards) ranges.push(unknownCardMark.range(card.from, card.to));
    view.dispatch({
      changes: replacing ? { from: 0, to: view.state.doc.length, insert: text } : undefined,
      selection: replacing ? { anchor: 0 } : undefined,
      scrollIntoView: replacing,
      effects: setDeckMarks.of(Decoration.set(ranges, true)),
    });
    view.contentDOM.setAttribute("aria-invalid", String(blocking && issues.length > 0));
  }, [blocking, issues, setIcons, syntax, text, unknownCards]);

  return <div ref={hostRef} className="h-full" />;
}
