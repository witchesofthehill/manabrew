import { closeCompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { StateEffect, StateField } from "@codemirror/state";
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
import type { DeckListIssue, DeckListSpan } from "@/lib/deckImport";
import { useScryfallStore } from "@/stores/useScryfallStore";
import { deckTextCompletion } from "./deckTextCompletion";

export interface DeckTextEditorHandle {
  focus: (issue?: DeckListIssue) => void;
  rememberScroll: () => void;
  dismissCompletion: () => boolean;
}

interface DeckTextEditorProps {
  ref: Ref<DeckTextEditorHandle>;
  fallbackInput: RefObject<HTMLTextAreaElement | null>;
  setReady: (ready: boolean) => void;
  labelId: string;
  issuesId: string;
  text: string;
  syntax: readonly DeckListSpan[] | undefined;
  issues: readonly DeckListIssue[];
  blocking: boolean;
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

const deckTheme = EditorView.theme({
  "&": { height: "100%" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", overflow: "auto" },
  ".cm-content": { padding: "0.5rem 0", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 0.75rem" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--muted) 40%, transparent)" },
  ".cm-content ::selection": {
    backgroundColor: "var(--selection)",
    color: "var(--selection-foreground)",
  },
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
  blocking,
  onChange,
  onPaste,
}: DeckTextEditorProps) {
  const sets = useScryfallStore((state) => state.sets);
  const setIcons = useMemo(() => new Map(sets.map((set) => [set.code, set.icon_svg_uri])), [sets]);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const documentText = useRef(text);
  const savedScroll = useRef<StateEffect<unknown> | undefined>(undefined);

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
        deckTextCompletion(host.closest<HTMLElement>('[role="dialog"]')),
        highlightActiveLine(),
        EditorView.lineWrapping,
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        placeholder("4 Lightning Bolt\n2 Counterspell"),
        EditorView.contentAttributes.of({
          "aria-labelledby": labelId,
          "aria-describedby": issuesId,
          autocapitalize: "off",
          autocorrect: "off",
          spellcheck: "false",
        }),
        EditorView.domEventObservers({ paste: onPaste }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const next = update.state.doc.toString();
          if (next === documentText.current) return;
          documentText.current = next;
          onChange(next);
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
  }, [fallbackInput, issuesId, labelId, onChange, onPaste, setReady]);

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
    view.dispatch({
      changes: replacing ? { from: 0, to: view.state.doc.length, insert: text } : undefined,
      selection: replacing ? { anchor: 0 } : undefined,
      scrollIntoView: replacing,
      effects: setDeckMarks.of(Decoration.set(ranges, true)),
    });
    view.contentDOM.setAttribute("aria-invalid", String(blocking && issues.length > 0));
  }, [blocking, issues, setIcons, syntax, text]);

  return <div ref={hostRef} className="h-full" />;
}
