import { autocompletion } from "@codemirror/autocomplete";
import type { CompletionSource } from "@codemirror/autocomplete";
import { EditorView, tooltips } from "@codemirror/view";
import { deckListCardNameRange } from "@/lib/deckImport";
import { TOUCH_CAPABLE_QUERY } from "@/lib/responsive";
import { useScryfallStore } from "@/stores/useScryfallStore";

const completeCardName: CompletionSource = async (context) => {
  if (!context.state.selection.main.empty || context.view?.composing) return null;
  const line = context.state.doc.lineAt(context.pos);
  const cursor = context.pos - line.from;
  const range = deckListCardNameRange(line.text, cursor);
  if (!range) return null;
  const query = line.text.slice(range.from, cursor).trimEnd();
  if (query.length < 3) return null;

  const controller = new AbortController();
  context.addEventListener("abort", () => controller.abort(), { onDocChange: true });
  const names = await useScryfallStore
    .getState()
    .autocompleteCardNames(query, controller.signal)
    .catch(() => []);
  if (context.aborted || context.view?.hasFocus === false || names.length === 0) return null;
  if (!context.explicit && cursor === range.to && names[0] === query) return null;

  return {
    from: line.from + range.from,
    to: line.from + range.to,
    filter: false,
    options: names.slice(0, 8).map((label) => ({ label })),
  };
};

const completionTheme = EditorView.theme({
  ".cm-tooltip.cm-tooltip-autocomplete": {
    background: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
    overflow: "hidden",
    "& > ul": {
      fontFamily: "inherit",
      fontSize: "var(--text-ui-label)",
      minWidth: "0",
      maxWidth: "min(28rem, calc(var(--visual-viewport-width) - 5rem))",
      maxHeight: "12rem",
    },
    "& > ul > li": {
      padding: "0.35rem 0.75rem",
      lineHeight: "1.4",
      whiteSpace: "normal",
      overflowWrap: "anywhere",
    },
    "& > ul > li[aria-selected]": {
      background: "var(--selection)",
      color: "var(--selection-foreground)",
    },
  },
  [`@media ${TOUCH_CAPABLE_QUERY}`]: {
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
      alignContent: "center",
      minHeight: "max(2.75rem, 44px)",
    },
  },
});

export function deckTextCompletion(dialog: HTMLElement | null) {
  return [
    autocompletion({ override: [completeCardName], activateOnTypingDelay: 250, icons: false }),
    completionTheme,
    tooltips({
      parent: dialog ?? undefined,
      position: "absolute",
      tooltipSpace: dialog ? () => dialog.getBoundingClientRect() : undefined,
    }),
  ];
}
