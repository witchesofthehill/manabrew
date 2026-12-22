import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, FileUp, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { verifyCardPrintings } from "@/api/hub";
import { DeckTextWorkspace } from "@/components/editor/DeckTextWorkspace";
import { notifyCardListImport, resolveCardList } from "@/components/editor/useDeckTextImport";
import { Button } from "@/components/ui/button";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { COLLECTION_CONDITIONS, collectionCardKey } from "@/lib/collection";
import {
  collectionQuantitiesFromCardList,
  collectionQuantitiesFromPreview,
  parseCollectionFile,
  parsePastedCollectionFile,
  previewCollectionImport,
  type CollectionImportMapping,
  type ParsedCollectionFile,
} from "@/lib/collectionImport";
import type { ParsedDeckEntry } from "@/lib/deckImport";
import {
  CollectionReplacementError,
  PendingCollectionSyncError,
} from "@/stores/useCollectionStore";
import { CollectionSyncNotice } from "./CollectionSyncNotice";

const EMPTY_MAPPING: CollectionImportMapping = {
  nameColumn: null,
  quantityColumn: null,
  setColumn: null,
  collectorNumberColumn: null,
  foilColumn: null,
};

interface ImportDraft {
  text: string;
  fileName: string;
  mapping: CollectionImportMapping;
  mode: "merge" | "replace";
}
interface CollectionImportDialogProps {
  accountId: string;
  sessionExpired: boolean;
  canImport: boolean;
  canReplace: boolean;
  collectionVersion: number;
  assignmentNotice?: string;
  recovery?: { label: string; run: () => void };
  recoveryBusy: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImport: (quantities: Record<string, number>, replaceVersion: number | null) => Promise<void>;
}
const SOURCE_LABELS = {
  manabox: `ManaBox`,
  moxfield: `Moxfield`,
  archidekt: `Archidekt`,
  generic: `Custom CSV`,
};
function printingValidationKey(
  name: string,
  setCode: string,
  collectorNumber: string,
  foil?: boolean,
): string {
  return collectionCardKey(name, setCode, collectorNumber, foil);
}
export function CollectionImportDialog({
  accountId,
  sessionExpired,
  canImport,
  canReplace,
  collectionVersion,
  assignmentNotice,
  recovery,
  recoveryBusy,
  open,
  onOpenChange,
  onImport,
}: CollectionImportDialogProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const draftKey = `manabrew-collection-import:${accountId}`;
  const [draft] = useState<ImportDraft | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(draftKey) ?? "null") as ImportDraft | null;
    } catch {
      return null;
    }
  });
  const [restoredOpen, setRestoredOpen] = useState(!!draft);
  const [text, setText] = useState(draft?.text ?? "");
  const [fileName, setFileName] = useState(draft?.fileName ?? "");
  const [parsed, setParsed] = useState(() =>
    draft?.fileName ? parseCollectionFile(draft.text) : null,
  );
  const [mapping, setMapping] = useState(draft?.mapping ?? EMPTY_MAPPING);
  const [mode, setMode] = useState<"merge" | "replace">(draft?.mode ?? "merge");
  const [replaceVersion, setReplaceVersion] = useState<number | null>(null);
  const replacementReady = canReplace && replaceVersion === collectionVersion;
  const [saveError, setSaveError] = useState<string>();
  const [previewFilter, setPreviewFilter] = useState<"all" | "ready" | "skipped">("all");
  const [saving, setSaving] = useState(false);
  const [printingValidation, setPrintingValidation] = useState<Record<string, boolean | "error">>(
    {},
  );
  const [validatingPrintings, setValidatingPrintings] = useState(false);
  const [printingValidationError, setPrintingValidationError] = useState(false);
  const [printingValidationAttempt, setPrintingValidationAttempt] = useState(0);
  const [printingValidationProgress, setPrintingValidationProgress] = useState({
    completed: 0,
    total: 0,
  });
  const preview = useMemo(
    () => (parsed ? previewCollectionImport(parsed, mapping) : []),
    [mapping, parsed],
  );
  const exactRows = useMemo(
    () => preview.filter((row) => row.valid && row.setCode && row.collectorNumber),
    [preview],
  );
  const uniqueExactRows = useMemo(
    () =>
      Array.from(
        new Map(
          exactRows.map((row) => [
            printingValidationKey(row.name, row.setCode!, row.collectorNumber!, row.foil),
            row,
          ]),
        ).entries(),
      ),
    [exactRows],
  );
  useEffect(() => {
    let active = true;
    if (uniqueExactRows.length === 0) {
      setPrintingValidation({});
      setValidatingPrintings(false);
      setPrintingValidationError(false);
      setPrintingValidationProgress({ completed: 0, total: 0 });
      return;
    }
    setPrintingValidation({});
    setValidatingPrintings(true);
    setPrintingValidationError(false);
    setPrintingValidationProgress({ completed: 0, total: uniqueExactRows.length });
    const validate = async () => {
      const verifiedKeys = new Set<string>();
      try {
        await verifyCardPrintings(
          {
            identifiers: uniqueExactRows.map(([, row]) => ({
              name: row.name,
              setCode: row.setCode!,
              collectorNumber: row.collectorNumber!,
              foil: row.foil,
            })),
          },
          (matched, offset, total) => {
            if (!active) return;
            const batch = Object.fromEntries(
              matched.map((isMatch, index) => {
                const key = uniqueExactRows[offset + index][0];
                verifiedKeys.add(key);
                return [key, isMatch];
              }),
            );
            setPrintingValidation((current) => ({ ...current, ...batch }));
            setPrintingValidationProgress({ completed: offset + matched.length, total });
          },
        );
        if (!active) return;
        setPrintingValidationError(false);
      } catch {
        if (!active) return;
        setPrintingValidation((current) => ({
          ...current,
          ...Object.fromEntries(
            uniqueExactRows
              .filter(([key]) => !verifiedKeys.has(key))
              .map(([key]) => [key, "error"]),
          ),
        }));
        setPrintingValidationError(true);
      }
      setValidatingPrintings(false);
    };
    void validate();
    return () => {
      active = false;
    };
  }, [printingValidationAttempt, uniqueExactRows]);
  const validatedPreview = useMemo(
    () =>
      preview.map((row) => {
        if (!row.valid || !row.setCode || !row.collectorNumber) return row;
        const validation =
          printingValidation[
            printingValidationKey(row.name, row.setCode, row.collectorNumber, row.foil)
          ];
        if (validation === true) return row;
        return {
          ...row,
          valid: false,
          reason:
            validation === false
              ? "Printing not found"
              : validation === "error"
                ? "Verification failed"
                : "Checking printing…",
        };
      }),
    [preview, printingValidation],
  );
  const validRows = validatedPreview.filter((row) => row.valid);
  const invalidRows = validatedPreview.length - validRows.length;
  const filteredPreview = validatedPreview.filter((row) => {
    if (previewFilter === "ready") return row.valid;
    if (previewFilter === "skipped") return !row.valid;
    return true;
  });
  const imported = useMemo(
    () => collectionQuantitiesFromPreview(validatedPreview),
    [validatedPreview],
  );
  function loadSpreadsheet(nextText: string, nextFileName: string, parsed?: ParsedCollectionFile) {
    if (!nextText.trim()) return;
    const file = parsed ?? parseCollectionFile(nextText);
    setText(nextText);
    setFileName(nextFileName);
    setParsed(file);
    setMapping(file.mapping);
    setPreviewFilter("all");
    setSaveError(undefined);
  }
  function pasteSpreadsheet(clipboard: string) {
    const file = parsePastedCollectionFile(clipboard);
    if (!file) return false;
    loadSpreadsheet(clipboard, "Pasted spreadsheet", file);
    return true;
  }
  async function importCardList(
    entries: ParsedDeckEntry[],
    onProgress: (fraction: number) => void,
  ) {
    if (!canImport || (mode === "replace" && !replacementReady)) return false;
    const result = await resolveCardList(entries, onProgress, mode === "replace");
    const { quantities, unavailable, count } = collectionQuantitiesFromCardList(result.printings);
    if (!count) throw new Error("No matching paper printings found.");
    for (const name of unavailable) result.notFound.push(name);
    if (mode === "replace" && result.notFound.length > 0) {
      const names = result.notFound.slice(0, 3).join(", ");
      const extra = result.notFound.length > 3 ? ` +${result.notFound.length - 3} more` : "";
      throw new Error(
        `Collection not replaced. Could not find paper printings for: ${names}${extra}`,
      );
    }
    try {
      await onImport(quantities, mode === "replace" ? replaceVersion : null);
    } catch (error) {
      if (error instanceof PendingCollectionSyncError) return;
      if (mode === "replace") setReplaceVersion(null);
      throw error instanceof CollectionReplacementError
        ? error
        : new Error("Couldn’t save this import. Your list is still here.");
    }
    onProgress(1);
    notifyCardListImport(
      `${mode === "replace" ? "Imported" : "Added"} ${count} cards`,
      result,
      "to your collection",
    );
  }
  async function applyImport() {
    if (
      !canImport ||
      (mode === "replace" && !replacementReady) ||
      !Object.keys(imported).length ||
      saving
    )
      return;
    setSaveError(undefined);
    setSaving(true);
    try {
      await onImport(imported, mode === "replace" ? replaceVersion : null);
      toast.success(`Imported ${Object.keys(imported).length} collection entries`);
      resetAndClose();
    } catch (error) {
      if (error instanceof PendingCollectionSyncError) resetAndClose();
      else {
        if (mode === "replace") setReplaceVersion(null);
        setSaveError(
          error instanceof CollectionReplacementError
            ? error.message
            : "Couldn’t save this import. Your list is still here.",
        );
      }
    } finally {
      setSaving(false);
    }
  }
  function resetAndClose() {
    setText("");
    setFileName("");
    setParsed(null);
    setMapping(EMPTY_MAPPING);
    setMode("merge");
    setReplaceVersion(null);
    setPreviewFilter("all");
    setSaveError(undefined);
    setRestoredOpen(false);
    onOpenChange(false);
    try {
      sessionStorage.removeItem(draftKey);
    } catch {
      return;
    }
  }
  function closeDialog() {
    if (!saving) resetAndClose();
  }
  function recoverImport(inputText: string) {
    if (sessionExpired && inputText) {
      try {
        sessionStorage.setItem(
          draftKey,
          JSON.stringify({ text: inputText, fileName, mapping, mode }),
        );
      } catch {
        setSaveError(
          "Couldn’t keep this list through sign-in. Keep a copy before leaving this dialog.",
        );
        return;
      }
    }
    recovery?.run();
  }
  function importNotice(inputText: string) {
    if (recovery) {
      return (
        <CollectionSyncNotice
          title={sessionExpired ? "Sign in again to finish importing" : "Reload your collection"}
          description={saveError ?? "Your import list is still here."}
          action={{ label: recovery.label, run: () => recoverImport(inputText) }}
          busy={recoveryBusy || saving}
        />
      );
    }
    if (!saveError && (mode !== "replace" || replacementReady)) return null;
    return (
      <p role="status" className="rounded-lg border bg-muted/25 p-3 text-ui-body">
        {saveError ??
          (canReplace
            ? "Review the import and select Replace collection again."
            : "Sync pending changes before replacing your collection.")}
      </p>
    );
  }
  const filePicker = (
    <input
      ref={fileInput}
      type="file"
      accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
      className="hidden"
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) void file.text().then((contents) => loadSpreadsheet(contents, file.name));
        event.target.value = "";
      }}
    />
  );
  const importMode = (
    <fieldset className="space-y-2">
      <legend className="text-ui-label font-semibold">Import behavior</legend>
      <div className="grid gap-2 @min-[36rem]:grid-cols-2">
        <ImportMode
          checked={mode === "merge"}
          title="Add to collection"
          description="Add imported quantities to cards you already own."
          onChange={() => setMode("merge")}
          disabled={saving}
        />
        <ImportMode
          checked={mode === "replace" && replacementReady}
          title="Replace collection"
          description="Remove current entries and use only this import."
          disabled={!canReplace || saving}
          onChange={() => {
            setMode("replace");
            setReplaceVersion(collectionVersion);
          }}
        />
      </div>
      {assignmentNotice && <p className="text-ui-meta text-muted-foreground">{assignmentNotice}</p>}
    </fieldset>
  );
  if (!parsed) {
    return (
      <DeckTextWorkspace
        open={open || restoredOpen}
        onOpenChange={(next) => {
          if (next) onOpenChange(true);
          else closeDialog();
        }}
        initialText={text}
        collection={{
          sources: (
            <>
              {filePicker}
              <Button variant="outline" onClick={() => fileInput.current?.click()}>
                <FileUp className="size-4" /> Choose an export file
              </Button>
            </>
          ),
          onPasteSpreadsheet: pasteSpreadsheet,
          review: importMode,
          notice: importNotice,
          replace: mode === "replace",
          disabled: !canImport || (mode === "replace" && !replacementReady),
        }}
        onImport={(entries, _name, _formatId, onProgress) => importCardList(entries, onProgress)}
      />
    );
  }
  return (
    <Dialog
      open={open || restoredOpen}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else closeDialog();
      }}
    >
      <DialogContent className="@container max-w-4xl min-w-0 overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import collection</DialogTitle>
          <DialogDescription>
            Review and customize the columns before saving. Set and collector number preserve each
            exact printing.
          </DialogDescription>
        </DialogHeader>
        {filePicker}
        <div className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 px-4 py-3">
            <div className="min-w-0">
              <p className="break-words text-ui-label font-medium">{fileName}</p>
              <p className="text-ui-meta text-muted-foreground">
                {SOURCE_LABELS[parsed.source]} · {preview.length} rows detected
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => fileInput.current?.click()}
            >
              Choose another file
            </Button>
          </div>
          <div className="grid min-w-0 gap-4 @min-[36rem]:grid-cols-2">
            <ColumnPicker
              label={`Card name`}
              required
              headers={parsed.headers}
              value={mapping.nameColumn}
              onChange={(nameColumn) => setMapping((current) => ({ ...current, nameColumn }))}
            />
            <ColumnPicker
              label={`Set code`}
              headers={parsed.headers}
              value={mapping.setColumn}
              onChange={(setColumn) => setMapping((current) => ({ ...current, setColumn }))}
            />
            <ColumnPicker
              label={`Collector number`}
              headers={parsed.headers}
              value={mapping.collectorNumberColumn}
              onChange={(collectorNumberColumn) =>
                setMapping((current) => ({ ...current, collectorNumberColumn }))
              }
            />
            <ColumnPicker
              label={`Foil`}
              headers={parsed.headers}
              value={mapping.foilColumn}
              onChange={(foilColumn) => setMapping((current) => ({ ...current, foilColumn }))}
            />
            <ColumnPicker
              label={`Quantity`}
              headers={parsed.headers}
              value={mapping.quantityColumn}
              noneLabel={`Use 1 for every row`}
              onChange={(quantityColumn) =>
                setMapping((current) => ({ ...current, quantityColumn }))
              }
            />
            <ColumnPicker
              label="Condition"
              headers={parsed.headers}
              value={mapping.conditionColumn ?? null}
              onChange={(conditionColumn) =>
                setMapping((current) => ({ ...current, conditionColumn }))
              }
            />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-ui-label font-semibold">Import preview</h3>
              <div className="flex flex-wrap items-center gap-3 text-ui-meta">
                {printingValidationError && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="px-2"
                    onClick={() => setPrintingValidationAttempt((attempt) => attempt + 1)}
                  >
                    Retry verification
                  </Button>
                )}
                <span className="flex items-center gap-1 text-legality-legal">
                  <CheckCircle2 className="h-3.5 w-3.5" /> {validRows.length} ready
                </span>
                {invalidRows > 0 && (
                  <span className="flex items-center gap-1 text-destructive">
                    <TriangleAlert className="h-3.5 w-3.5" /> {invalidRows} skipped
                  </span>
                )}
              </div>
            </div>
            {exactRows.length > 0 && (
              <p className="text-ui-meta text-muted-foreground">
                Exact printings are verified with Scryfall before import. Large collections may take
                a while to finish checking.
                {validatingPrintings && printingValidationProgress.total > 0
                  ? ` ${printingValidationProgress.completed.toLocaleString()}/${printingValidationProgress.total.toLocaleString()} checked.`
                  : ""}
              </p>
            )}
            <div className="flex flex-wrap gap-1" aria-label={`Filter import preview`}>
              <Button
                size="xs"
                variant={previewFilter === "all" ? "secondary" : "ghost"}
                className="px-2.5"
                onClick={() => setPreviewFilter("all")}
              >
                All {validatedPreview.length}
              </Button>
              <Button
                size="sm"
                variant={previewFilter === "ready" ? "secondary" : "ghost"}
                className="px-2.5 text-legality-legal"
                onClick={() => setPreviewFilter("ready")}
              >
                Ready {validRows.length}
              </Button>
              <Button
                size="sm"
                variant={previewFilter === "skipped" ? "secondary" : "ghost"}
                className="px-2.5 text-destructive"
                onClick={() => setPreviewFilter("skipped")}
              >
                Skipped {invalidRows}
              </Button>
            </div>
            <div className="max-h-64 min-w-0 overflow-auto rounded-lg border">
              <table className="w-full text-left text-ui-meta">
                <thead className="sticky top-0 bg-background">
                  <tr className="border-b text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Row</th>
                    <th className="px-3 py-2 font-medium">Card name</th>
                    <th className="px-3 py-2 font-medium">Printing</th>
                    <th className="px-3 py-2 font-medium">Finish</th>
                    <th className="px-3 py-2 font-medium">Condition</th>
                    <th className="px-3 py-2 text-right font-medium">Quantity</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPreview.slice(0, 100).map((row) => (
                    <tr key={row.rowNumber} className="border-b last:border-0">
                      <td className="px-3 py-2 text-muted-foreground">{row.rowNumber}</td>
                      <td className="max-w-80 break-words px-3 py-2 text-ui-label">
                        {row.name || "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {row.setCode && row.collectorNumber
                          ? `${row.setCode.toUpperCase()} #${row.collectorNumber}`
                          : `Any printing`}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {row.foil === true ? `Foil` : row.foil === false ? `Non-foil` : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {row.condition ? COLLECTION_CONDITIONS[row.condition] : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        {row.valid ? row.quantity : "—"}
                      </td>
                      <td
                        className={
                          row.valid ? "px-3 py-2 text-legality-legal" : "px-3 py-2 text-destructive"
                        }
                      >
                        {row.valid ? `Ready` : row.reason}
                      </td>
                    </tr>
                  ))}
                  {filteredPreview.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                        {previewFilter === "all"
                          ? `No rows to show.`
                          : previewFilter === "ready"
                            ? `No ready rows to show.`
                            : `No skipped rows to show.`}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {filteredPreview.length > 100 && (
              <p className="text-ui-meta text-muted-foreground">
                Showing the first 100 of {filteredPreview.length} {previewFilter} rows. All valid
                rows will be imported.
              </p>
            )}
          </div>

          {importMode}
        </div>
        {importNotice(text)}
        <DialogFooter>
          <Button variant="ghost" onClick={closeDialog} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant={mode === "replace" ? "destructive" : "primary"}
            onClick={() => void applyImport()}
            disabled={
              saving ||
              !canImport ||
              (mode === "replace" && !replacementReady) ||
              validatingPrintings ||
              mapping.nameColumn === null ||
              validRows.length === 0
            }
          >
            {(saving || validatingPrintings) && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving
              ? `Importing\u2026`
              : validatingPrintings
                ? `Checking printings\u2026`
                : mode === "replace"
                  ? "Replace collection"
                  : `Import ${Object.keys(imported).length} entries`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function ColumnPicker({
  label,
  required = false,
  headers,
  value,
  noneLabel = "Do not import",
  onChange,
}: {
  label: string;
  required?: boolean;
  headers: string[];
  value: number | null;
  noneLabel?: string;
  onChange: (value: number | null) => void;
}) {
  return (
    <label className="block min-w-0 space-y-1.5 text-ui-label font-medium">
      {label} {required && <span className="text-destructive">*</span>}
      <AppSelect
        className="w-full min-w-0"
        value={value ?? ""}
        onValueChange={(selected) => onChange(selected === "" ? null : Number(selected))}
      >
        <AppSelectOption value="">{noneLabel}</AppSelectOption>
        {headers.map((header, index) => (
          <AppSelectOption key={`${header}-${index}`} value={index}>
            {header || `Column ${index + 1}`}
          </AppSelectOption>
        ))}
      </AppSelect>
    </label>
  );
}
function ImportMode({
  checked,
  title,
  description,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  title: string;
  description: string;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex min-w-0 cursor-pointer gap-3 rounded-lg border p-3 has-[:checked]:border-selection-border has-[:checked]:bg-selection touch:min-h-11 touch:min-w-11">
      <input
        type="radio"
        name="collection-import-mode"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      <span className="min-w-0">
        <span className="block text-ui-label font-medium">{title}</span>
        <span className="block text-ui-meta text-muted-foreground">{description}</span>
      </span>
    </label>
  );
}
