import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormatDropdown } from "@/components/FormatDropdown";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DEFAULT_IMPORT_NAME } from "@/lib/constants";
import { GAME_FORMATS } from "@/lib/formats";
import { cn } from "@/lib/utils";
import {
  deckImportEntryZone,
  isDetectedCommander,
  parseDeckListText,
  parseDeckListTextReview,
  suggestedDeckName,
  type ParsedDeckEntry,
} from "@/lib/deckImport";
import type { DeckFormat } from "@/protocol/deck";
import type { CardDto } from "@/protocol/game";
import { DeckTextInput } from "./DeckTextInput";
import type { DeckTextEditorHandle } from "./DeckTextEditor";

interface DeckTextWorkspaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode?: "create" | "add" | "edit";
  initialText?: string;
  collection?: {
    sources: ReactNode;
    onPasteSpreadsheet: (text: string) => boolean;
    review: ReactNode;
    notice: (text: string) => ReactNode;
    replace: boolean;
    disabled: boolean;
  };
  onPreviewCard?: (card: CardDto | null) => void;
  onTextDirtyChange?: (dirty: boolean) => void;
  onImport: (
    entries: ParsedDeckEntry[],
    name: string,
    formatId: DeckFormat | undefined,
    onProgress: (fraction: number) => void,
    source: "text" | "clipboard",
    text?: string,
  ) => Promise<boolean | void>;
}
interface DeckListRow {
  entry: ParsedDeckEntry;
  delta: number;
}
function deckListChanges(before: ParsedDeckEntry[], after: ParsedDeckEntry[]): DeckListRow[] {
  const rows = new Map<string, DeckListRow>();
  const tally = (entry: ParsedDeckEntry, delta: number) => {
    const key = `${deckImportEntryZone(entry)}::${entry.name.toLowerCase()}::${entry.setCode ?? ""}::${entry.collectorNumber?.toLowerCase() ?? ""}::${entry.foil === true}`;
    const row = rows.get(key);
    if (row) row.delta += delta;
    else rows.set(key, { entry, delta });
  };
  for (const entry of before) tally(entry, -entry.count);
  for (const entry of after) tally(entry, entry.count);
  return [...rows.values()].filter((row) => row.delta !== 0);
}
const GUIDE_STEPS = [
  `Open your deck on Moxfield.`,
  `Click the ••• menu, then Export.`,
  `Choose "Copy Plain Text" and copy it to your clipboard.`,
];
const IMPORT_FORMATS = [
  { id: "", name: "Auto-detect" },
  ...GAME_FORMATS.filter((format) => format.id !== "oathbreaker" && !format.deckFormat),
];
export function DeckTextWorkspace({
  open,
  onOpenChange,
  onImport,
  mode = "create",
  initialText = "",
  collection,
  onPreviewCard,
  onTextDirtyChange,
}: DeckTextWorkspaceProps) {
  const editor = useRef<DeckTextEditorHandle>(null);
  const restoreEditorFocus = useRef(false);
  const normalizedInitialText = useMemo(() => initialText.replace(/\r\n?/g, "\n"), [initialText]);
  const [text, setText] = useState(normalizedInitialText);
  const [source, setSource] = useState<"text" | "clipboard">("text");
  const [customName, setCustomName] = useState<string | null>(null);
  const [formatId, setFormatId] = useState<DeckFormat | "">("");
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const close = useCallback(() => {
    setText("");
    setSource("text");
    setCustomName(null);
    setFormatId("");
    setImporting(false);
    setProgress(0);
    setReviewing(false);
    onOpenChange(false);
  }, [onOpenChange]);
  const parsed = useMemo(() => parseDeckListTextReview(text, open), [open, text]);
  const { entries, unrecognizedLines } = parsed;
  const name = customName ?? suggestedDeckName(entries);
  const mainCount = entries.reduce(
    (s, e) => (e.side || e.maybe || isDetectedCommander(e) ? s : s + e.count),
    0,
  );
  const sideCount = entries.reduce(
    (s, e) => (e.side && !isDetectedCommander(e) ? s + e.count : s),
    0,
  );
  const maybeCount = entries.reduce(
    (s, e) => (e.maybe && !isDetectedCommander(e) ? s + e.count : s),
    0,
  );
  const commanderCount = entries.reduce((s, e) => (isDetectedCommander(e) ? s + e.count : s), 0);
  const totalCount = mainCount + sideCount + maybeCount + commanderCount;
  const dirty = text.trim().length > 0;
  const valid =
    mode === "edit"
      ? unrecognizedLines.length === 0 && (entries.length > 0 || parsed.hasSections || !dirty)
      : entries.length > 0;
  const initialEntries = useMemo(() => parseDeckListText(initialText), [initialText]);
  const reviewRows = useMemo(
    () =>
      mode === "edit"
        ? deckListChanges(initialEntries, entries)
        : entries.map((entry) => ({ entry, delta: entry.count })),
    [mode, initialEntries, entries],
  );
  const addedCount = reviewRows.reduce((s, row) => (row.delta > 0 ? s + row.delta : s), 0);
  const removedCount = reviewRows.reduce((s, row) => (row.delta < 0 ? s - row.delta : s), 0);
  const recordClipboard = useCallback(() => setSource("clipboard"), []);
  const updateText = useCallback((next: string) => setText(next.replace(/\r\n?/g, "\n")), []);
  const textChanged = text !== normalizedInitialText;
  useLayoutEffect(() => {
    if (open && mode === "edit") onTextDirtyChange?.(textChanged);
  }, [open, mode, textChanged, onTextDirtyChange]);
  useLayoutEffect(() => {
    if (!open || reviewing || !restoreEditorFocus.current) return;
    restoreEditorFocus.current = false;
    editor.current?.focus();
  }, [open, reviewing]);

  const pasteFromClipboard = useCallback(async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip.trim()) {
        setText(clip.replace(/\r\n?/g, "\n"));
        recordClipboard();
        editor.current?.focus();
      }
    } catch {
      toast.error(`Couldn't read the clipboard. Paste manually instead.`);
    }
  }, [recordClipboard]);
  const confirmDisabled = !valid || reviewRows.length === 0 || collection?.disabled;
  const handleImportClick = useCallback(async () => {
    if (confirmDisabled || importing) return;
    setImporting(true);
    setProgress(0);
    try {
      const applied = await onImport(
        entries,
        name,
        formatId || undefined,
        setProgress,
        source,
        text,
      );
      if (applied !== false) close();
      else setImporting(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `Import failed`);
      setImporting(false);
    }
  }, [confirmDisabled, importing, entries, name, formatId, onImport, close, source, text]);
  const copy = collection
    ? {
        title: "Import collection",
        busy: "Importing cards…",
        hint: "Paste a card list or spreadsheet rows, or choose a CSV or TSV file.",
        review: "Review import",
        confirm: collection.replace ? "Replace collection" : "Confirm import",
      }
    : {
        create: {
          title: `Import a deck`,
          busy: `Building "${name.trim() || DEFAULT_IMPORT_NAME}"…`,
          hint: null,
          review: `Review import`,
          confirm: `Confirm import`,
        },
        add: {
          title: `Add cards from a list`,
          busy: `Adding cards to this deck\u2026`,
          hint: `Paste a deck list to merge its cards into this deck.`,
          review: `Review addition`,
          confirm: `Confirm addition`,
        },
        edit: {
          title: `Edit deck as text`,
          busy: `Updating this deck\u2026`,
          hint: null,
          review: `Review changes`,
          confirm: `Apply changes`,
        },
      }[mode];
  const description = importing ? copy.busy : copy.hint;
  const notice = importing ? null : collection?.notice(text);
  const content = (
    <>
      {importing ? (
        <div className={cn("space-y-3 py-10", mode === "edit" && "min-h-0 flex-1 overflow-auto")}>
          <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
          <div className="text-center text-ui-meta font-medium tabular-nums">
            {Math.round(progress * 100)}%
          </div>
        </div>
      ) : reviewing ? (
        <>
          <div className={cn("space-y-3", mode === "edit" && "min-h-0 flex-1 overflow-auto")}>
            <div className="flex items-center justify-between">
              <Button
                variant="ghost"
                size="sm"
                className="touch:min-w-11 touch:min-h-11 gap-1"
                autoFocus
                onClick={() => {
                  restoreEditorFocus.current = true;
                  setReviewing(false);
                }}
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Edit list
              </Button>
              <span className="text-ui-meta text-muted-foreground">
                {mode === "edit"
                  ? `${addedCount} added · ${removedCount} removed`
                  : `${totalCount} cards · ${entries.length} entries`}
              </span>
            </div>
            {mode === "edit" && entries.length === 0 && removedCount > 0 && (
              <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-ui-body text-warning">
                This clears the command zone, main deck, sideboard, and maybeboard. Other
                supplementary zones stay unchanged.
              </p>
            )}
            {reviewRows.length === 0 ? (
              <p className="rounded-lg border px-3 py-6 text-center text-ui-body text-muted-foreground">
                The list matches the current deck.
              </p>
            ) : (
              <div className="max-h-[45dvh] overflow-auto rounded-lg border">
                <table className="w-full text-ui-label">
                  <thead className="sticky top-0 bg-background text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">
                        {mode === "edit" ? `Change` : `Qty`}
                      </th>
                      <th className="px-3 py-2 font-medium">Card</th>
                      {!collection && <th className="px-3 py-2 font-medium">Destination</th>}
                      <th className="px-3 py-2 font-medium">Printing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {reviewRows.map(({ entry, delta }, index) => (
                      <tr
                        key={`${entry.name}-${entry.setCode ?? ""}-${entry.collectorNumber ?? ""}-${index}`}
                      >
                        <td
                          className={cn(
                            "px-3 py-2 font-mono",
                            mode === "edit" &&
                              (delta > 0 ? "text-legality-legal" : "text-destructive"),
                          )}
                        >
                          {mode === "edit" ? (delta > 0 ? `+${delta}` : `\u2212${-delta}`) : delta}
                        </td>
                        <td className="px-3 py-2 font-medium">{entry.name}</td>
                        {!collection && (
                          <td className="px-3 py-2 text-muted-foreground">
                            {isDetectedCommander(entry)
                              ? `Command zone`
                              : entry.side
                                ? `Sideboard`
                                : entry.maybe
                                  ? `Maybeboard`
                                  : `Main deck`}
                          </td>
                        )}
                        <td className="px-3 py-2 text-muted-foreground">
                          {entry.setCode
                            ? `${entry.setCode.toUpperCase()}${entry.collectorNumber ? ` #${entry.collectorNumber}` : ""}${entry.foil ? ` · foil` : ""}`
                            : entry.foil
                              ? `Foil · default printing`
                              : `Default printing`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {unrecognizedLines.length > 0 && (
              <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-ui-meta text-warning">
                {unrecognizedLines.length === 1
                  ? `One line was not recognized and will be skipped.`
                  : `${unrecognizedLines.length} lines were not recognized and will be skipped.`}
              </div>
            )}
            <p className="text-ui-body text-muted-foreground">
              {mode === "edit"
                ? `Cards and requested printings must all resolve before changes are applied. Unchanged copies keep their printing, finish, and custom appearance.`
                : `Exact set, collector number, and foil finish are preserved when supplied. Unavailable printings are reported after verification.`}
            </p>
            {collection?.review}
            {notice}
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 border-t pt-2">
            <Button variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button
              variant={collection?.replace ? "destructive" : "primary"}
              size="sm"
              className="touch:min-w-11 touch:min-h-11 gap-1"
              onClick={() => void handleImportClick()}
              disabled={confirmDisabled}
            >
              <Download className="h-3.5 w-3.5" />
              {copy.confirm}
            </Button>
          </div>
        </>
      ) : null}
      {open && (
        <div
          hidden={importing || reviewing}
          className={cn(
            mode === "edit" ? "flex min-h-0 flex-1 flex-col gap-2 overflow-hidden" : "space-y-4",
            (importing || reviewing) && "hidden",
          )}
        >
          <div
            className={cn(
              mode === "edit" ? "flex min-h-0 flex-1 flex-col gap-2 overflow-hidden" : "space-y-4",
            )}
          >
            {collection?.sources}
            {!collection && mode === "create" && (
              <details className="text-ui-meta text-muted-foreground">
                <summary className="cursor-pointer">How to export from Moxfield</summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  {GUIDE_STEPS.map((label) => (
                    <li key={label}>{label}</li>
                  ))}
                </ol>
              </details>
            )}

            {!collection && mode === "create" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
                <div className="space-y-1.5">
                  <label className="touch:min-h-11 text-ui-label font-medium">Deck name</label>
                  <Input
                    value={name}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder={DEFAULT_IMPORT_NAME}
                  />
                </div>
                <div className="space-y-1.5">
                  <span className="block text-ui-label font-medium">Format</span>
                  <FormatDropdown
                    value={formatId}
                    formats={IMPORT_FORMATS}
                    onValueChange={(value) => setFormatId(value as DeckFormat | "")}
                    triggerClassName="min-h-9 w-full justify-start [&>svg:last-child]:ml-auto"
                    triggerLabel="Format"
                  />
                </div>
              </div>
            )}

            <DeckTextInput
              ref={editor}
              text={text}
              syntax={parsed.syntax}
              cardNames={parsed.cardNames}
              issues={unrecognizedLines}
              editing={mode === "edit"}
              workspace={mode === "edit"}
              onPreviewCard={onPreviewCard}
              previewActive={!reviewing && !importing}
              onChange={updateText}
              onNativePaste={recordClipboard}
              onPaste={collection ? undefined : pasteFromClipboard}
            />

            {valid ? (
              <p className="text-ui-meta text-muted-foreground">
                {mode === "edit" && entries.length === 0 ? (
                  "Empty list"
                ) : collection ? (
                  `${totalCount} cards`
                ) : (
                  <>
                    {commanderCount > 0 ? `${commanderCount} command zone · ` : ""}
                    {mainCount} main
                    {mode === "edit" || sideCount > 0 ? ` · ${sideCount} sideboard` : ""}
                    {mode === "edit" || maybeCount > 0 ? ` · ${maybeCount} maybeboard` : ""}
                  </>
                )}
              </p>
            ) : dirty && unrecognizedLines.length === 0 ? (
              <p className="text-ui-meta text-muted-foreground">No recognizable card entries yet</p>
            ) : null}
            {mode === "add" && commanderCount > 0 && (
              <p className="text-ui-body text-muted-foreground">
                Commander entries fill an empty command zone. If it already has a commander, they
                are added to the main deck instead.
              </p>
            )}
            {!reviewing && notice}
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 pt-2 border-t">
            <Button variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                editor.current?.rememberScroll();
                setReviewing(true);
              }}
              disabled={!valid}
              className="touch:min-w-11 touch:min-h-11 gap-1"
            >
              <Download className="h-3.5 w-3.5" />
              {copy.review}
              {valid && mode !== "edit" ? ` ${totalCount} cards` : ""}
            </Button>
          </div>
        </div>
      )}
    </>
  );
  if (mode === "edit") {
    return open ? (
      <section
        data-deck-text-workspace
        aria-label={copy.title}
        className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-hidden border-t p-3"
      >
        {importing && (
          <p role="status" className="text-ui-meta text-muted-foreground">
            {copy.busy}
          </p>
        )}
        {content}
      </section>
    ) : null;
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          if (importing) return;
          close();
          return;
        }
        onOpenChange(next);
      }}
    >
      <DialogContent
        className={cn("grid-cols-[minmax(0,1fr)] max-w-2xl", collection && "@container")}
        {...(!description && { "aria-describedby": undefined })}
        onPasteCapture={(event) => {
          if (!collection || reviewing || importing) return;
          if (!collection.onPasteSpreadsheet(event.clipboardData.getData("text/plain"))) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onEscapeKeyDown={(event) => {
          if (event.isComposing || event.repeat || editor.current?.dismissCompletion()) {
            event.preventDefault();
          }
        }}
        onOpenAutoFocus={(event) => {
          if (!editor.current) return;
          event.preventDefault();
          editor.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
}
