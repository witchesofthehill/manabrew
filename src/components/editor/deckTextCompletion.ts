import {
  autocompletion,
  insertCompletionText,
  pickedCompletion,
  selectedCompletion,
} from "@codemirror/autocomplete";
import type {
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
} from "@codemirror/autocomplete";
import { StateEffect } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";
import { EditorView, tooltips, ViewPlugin } from "@codemirror/view";
import type { ViewUpdate } from "@codemirror/view";
import { scryfallCardKey } from "@/api/scryfall";
import { matchesIdentifier } from "@/api/scryfallBatch";
import { deckListCardAtLine, deckListCardNameRange } from "@/lib/deckImport";
import type { ParsedDeckEntry } from "@/lib/deckImport";
import { deckCardToPreviewDto, scryfallToDeckCard } from "@/lib/scryfall.utils";
import { TOUCH_CAPABLE_QUERY } from "@/lib/responsive";
import { loadScryfallImage } from "@/lib/scryfallImageSource";
import { cardKey, useScryfallStore } from "@/stores/useScryfallStore";
import type { ScryfallCard } from "@/types/scryfall";
import type { CardDto } from "@/protocol/game";

export const deckTextPreviewActive = StateEffect.define<boolean>();

type PreviewTarget = Pick<ParsedDeckEntry, "name" | "setCode" | "collectorNumber" | "foil">;
type DeckCompletion = Completion & { preview?: PreviewTarget };

export function createDeckSetIcon(document: Document, url: string) {
  const image = document.createElement("img");
  image.alt = "";
  image.draggable = false;
  image.crossOrigin = "anonymous";
  image.className =
    "pointer-events-none me-1 inline-block size-[1em] object-contain align-[-0.15em] brightness-0 dark:invert";
  image.src = url;
  return image;
}

function deckTextPreviewTarget(state: EditorState): PreviewTarget | null {
  const completion: DeckCompletion | null = selectedCompletion(state);
  if (completion) return completion.preview ?? { name: completion.label };
  const line = state.doc.lineAt(state.selection.main.head);
  return deckListCardAtLine(line.text)?.entry ?? null;
}

async function resolveDeckTextPreview(target: PreviewTarget, signal: AbortSignal) {
  const store = useScryfallStore.getState();
  const info =
    target.setCode && !target.collectorNumber
      ? (await store.fetchCardCollection([target], signal)).get(
          scryfallCardKey(target.name, target.setCode),
        )
      : (await store.getCard(target)).info;
  if (
    signal.aborted ||
    !info ||
    !matchesIdentifier(info, { name: target.name, set: target.setCode }) ||
    (target.setCode &&
      target.collectorNumber &&
      !matchesIdentifier(info, {
        set: target.setCode,
        collector_number: target.collectorNumber,
      }))
  ) {
    return null;
  }
  const card = scryfallToDeckCard(info);
  card.identity.foil = target.foil;
  return deckCardToPreviewDto(card);
}

function cursorPreview(onPreviewCard: (card: CardDto | null) => void) {
  return ViewPlugin.fromClass(
    class {
      active = false;
      targetKey: string | null = null;
      timer: number | undefined;
      controller: AbortController | undefined;

      update(update: ViewUpdate) {
        for (const transaction of update.transactions) {
          for (const effect of transaction.effects) {
            if (effect.is(deckTextPreviewActive)) this.active = effect.value;
          }
        }
        this.sync(update.view);
      }

      sync(view: EditorView) {
        const target = this.active ? deckTextPreviewTarget(view.state) : null;
        const key = target
          ? JSON.stringify([target.name, target.setCode, target.collectorNumber, target.foil])
          : null;
        if (key === this.targetKey) return;
        this.targetKey = key;
        this.clear();
        if (!target) return;
        const controller = new AbortController();
        this.controller = controller;
        this.timer = window.setTimeout(() => {
          void resolveDeckTextPreview(target, controller.signal)
            .then((card) => {
              if (!controller.signal.aborted) onPreviewCard(card);
            })
            .catch(() => {
              if (!controller.signal.aborted) onPreviewCard(null);
            });
        }, 150);
      }

      clear() {
        window.clearTimeout(this.timer);
        this.controller?.abort();
        onPreviewCard(null);
      }

      destroy() {
        this.clear();
      }
    },
  );
}

function previewCard(target: PreviewTarget) {
  const dom = document.createElement("div");
  dom.className = "cm-deck-card-preview";
  dom.textContent = "Loading preview…";

  let active = true;
  async function load() {
    try {
      const { uris } = await useScryfallStore.getState().getCard(target);
      if (!active) return;
      const src = await loadScryfallImage(uris.small);
      if (!active) return;
      const image = document.createElement("img");
      image.alt = "";
      image.src = src;
      await image.decode();
      if (active) dom.replaceChildren(image);
    } catch {
      if (active) dom.textContent = "Preview unavailable";
    }
  }
  const timer = window.setTimeout(() => void load(), 150);
  return {
    dom,
    destroy() {
      active = false;
      window.clearTimeout(timer);
    },
  };
}

const setQueryPattern = /^[^()[\]#^]*$/;
const collectorQueryPattern = /^[^\s()[\]#^]*$/;
const setSuffixPattern = /^\)(?:\s+(?!(?:\*F\*|F)(?:\s|$))([^\s()[\]#^]+))?/i;

interface PrintingQuery {
  name: string;
  from: number;
  to: number;
  setCode?: string;
  collectorNumber?: string;
}

function printingQuery(line: string, cursor: number): PrintingQuery | null {
  if (cursor === 0) return null;
  const open = line.lastIndexOf("(", cursor - 1);
  if (open < 1 || !/\s/.test(line[open - 1])) return null;
  const close = line.indexOf(")", open + 1);
  const card = deckListCardAtLine(line.slice(0, open));
  if (!card || line.slice(card.to, open).trim()) return null;
  const collectorNumber = close < 0 ? undefined : setSuffixPattern.exec(line.slice(close))?.[1];
  if (close >= 0 && cursor > close) {
    const setCode = line.slice(open + 1, close).toLowerCase();
    const spacing = /^[ \t]+/.exec(line.slice(close + 1));
    if (!/^[a-z0-9]{2,6}$/.test(setCode) || !spacing || cursor === close + 1) return null;
    const start = close + 1 + spacing[0].length;
    const from = collectorNumber ? start : Math.min(start, cursor);
    const to = from + (collectorNumber?.length ?? 0);
    return cursor >= from && cursor <= to ? { name: card.entry.name, from, to, setCode } : null;
  }
  const to = close < 0 ? cursor : close;
  if (!setQueryPattern.test(line.slice(open + 1, to))) return null;
  return {
    name: card.entry.name,
    from: open + 1,
    to,
    collectorNumber: collectorNumber?.toLowerCase(),
  };
}

async function completePrinting(
  context: CompletionContext,
  offset: number,
  query: PrintingQuery,
  workspace: boolean,
): Promise<CompletionResult | null> {
  const controller = new AbortController();
  context.addEventListener("abort", () => controller.abort(), { onDocChange: false });
  const lookup = { name: query.name };
  const printings = await useScryfallStore
    .getState()
    .getPrintings([lookup], undefined, controller.signal)
    .catch(() => null);
  if (context.aborted || context.view?.hasFocus === false || !printings) return null;

  const byPrinting = new Map<string, ScryfallCard>();
  for (const print of printings.get(cardKey(lookup)) ?? []) {
    if (query.setCode && print.set !== query.setCode) continue;
    const number = print.collector_number.toLowerCase();
    const key = query.setCode ? number : print.set;
    if (!byPrinting.has(key) || number === query.collectorNumber) byPrinting.set(key, print);
  }

  const options: DeckCompletion[] = [];
  for (const print of byPrinting.values()) {
    const code = print.set.toUpperCase();
    const preview = {
      name: print.name,
      setCode: print.set,
      collectorNumber: print.collector_number,
    };
    options.push({
      label: query.setCode ? preview.collectorNumber : `${code} · ${print.set_name}`,
      type: query.setCode ? undefined : "set",
      apply(view, completion, from, to) {
        const { state } = view;
        const suffix = query.setCode
          ? null
          : setSuffixPattern.exec(state.sliceDoc(to, state.doc.lineAt(to).to));
        const insert = query.setCode
          ? preview.collectorNumber + (/\S/.test(state.sliceDoc(to, to + 1)) ? " " : "")
          : `${code}) ${preview.collectorNumber}`;
        view.dispatch({
          ...insertCompletionText(state, insert, from, to + (suffix?.[0].length ?? 0)),
          annotations: pickedCompletion.of(completion),
        });
      },
      preview,
      info: workspace ? undefined : () => previewCard(preview),
    });
  }
  return options.length
    ? {
        from: offset + query.from,
        to: offset + query.to,
        options,
        validFor: query.setCode ? collectorQueryPattern : setQueryPattern,
      }
    : null;
}

function deckListCompletion(workspace: boolean): CompletionSource {
  return async (context) => {
    if (!context.state.selection.main.empty || context.view?.composing) return null;
    const line = context.state.doc.lineAt(context.pos);
    const cursor = context.pos - line.from;
    const printing = printingQuery(line.text, cursor);
    if (printing) return completePrinting(context, line.from, printing, workspace);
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
      options: names
        .slice(0, 8)
        .map((label) =>
          workspace ? { label } : { label, info: () => previewCard({ name: label }) },
        ),
    };
  };
}

const completionTheme = EditorView.theme({
  ".cm-tooltip.cm-tooltip-autocomplete": {
    "--deck-completion-preview-width": "min(7.5rem, 25vw, calc(var(--visual-viewport-height) / 4))",
    display: "flex",
    background: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-md)",
    overflow: "hidden",
    "& > ul": {
      fontFamily: "var(--font-sans)",
      fontSize: "var(--text-ui-label)",
      minWidth: "0",
      maxWidth:
        "min(28rem, calc(var(--visual-viewport-width) - var(--safe-area-inset-left) - var(--safe-area-inset-right) - var(--deck-completion-preview-width) - 5rem))",
      maxHeight: "12rem",
      padding: "0.25rem",
    },
    "& > ul > li": {
      padding: "0.375rem 0.5rem",
      borderRadius: "var(--radius-sm)",
      lineHeight: "1.4",
      whiteSpace: "normal",
      overflowWrap: "anywhere",
    },
    "& > ul > li[aria-selected]": {
      background: "var(--accent)",
      color: "var(--accent-foreground)",
    },
    "& > .cm-completionInfo": {
      position: "static",
      flex: "none",
      display: "flex",
      alignItems: "center",
      width: "var(--deck-completion-preview-width)",
      padding: "0.25rem",
      border: "none",
      borderInlineStart: "1px solid var(--border)",
      background: "var(--muted)",
      pointerEvents: "none",
    },
    "& .cm-deck-card-preview": {
      display: "grid",
      placeItems: "center",
      width: "100%",
      aspectRatio: "5 / 7",
      maxHeight: "100%",
      overflow: "hidden",
      fontSize: "var(--text-ui-meta)",
      color: "var(--muted-foreground)",
      textAlign: "center",
      "& > img": {
        width: "100%",
        height: "100%",
        minHeight: "0",
        objectFit: "contain",
      },
    },
  },
  "@media (hover: hover)": {
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li:not([aria-selected]):hover": {
      background: "var(--muted)",
    },
  },
  [`@media ${TOUCH_CAPABLE_QUERY}`]: {
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
      alignContent: "center",
      minHeight: "max(2.75rem, 44px)",
    },
  },
});

export function deckTextCompletion(
  parent: HTMLElement | null,
  workspace = false,
  onPreviewCard?: (card: CardDto | null) => void,
) {
  return [
    autocompletion({
      override: [deckListCompletion(workspace)],
      activateOnTypingDelay: 250,
      icons: false,
      addToOptions: [
        {
          position: 20,
          render(completion: DeckCompletion, _state, view) {
            if (completion.type !== "set") return null;
            const set = useScryfallStore
              .getState()
              .sets.find(({ code }) => code === completion.preview?.setCode);
            return set?.icon_svg_uri
              ? createDeckSetIcon(view.dom.ownerDocument, set.icon_svg_uri)
              : null;
          },
        },
      ],
      tooltipClass: () => "shadow-md",
      positionInfo: () => ({}),
    }),
    completionTheme,
    workspace && onPreviewCard ? cursorPreview(onPreviewCard) : [],
    tooltips({
      parent: parent ?? undefined,
      position: "absolute",
      tooltipSpace: parent ? () => parent.getBoundingClientRect() : undefined,
    }),
  ];
}
