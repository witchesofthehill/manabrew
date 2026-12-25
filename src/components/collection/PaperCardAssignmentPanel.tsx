import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { PaperAssignment, PaperZone } from "@/api/hubTypes";
import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseCollectionCardKey } from "@/lib/collection";
import { paperRequirements, paperZoneLabels, printingCaption } from "@/lib/paperDecks";
import { useAccountDecksStore } from "@/stores/useAccountDecksStore";
import { paperReady, useCollectionStore } from "@/stores/useCollectionStore";

function locationId(row: PaperAssignment) {
  return `${row.deckId}:${row.zone}`;
}

export function PaperCardAssignmentPanel({
  cardKey,
  onClose,
  targetDeckId,
  targetZone,
}: {
  cardKey: string;
  onClose: () => void;
  targetDeckId?: string;
  targetZone?: PaperZone;
}) {
  const ready = useCollectionStore(paperReady);
  const ids = useCollectionStore((state) => state.paperDeckIds);
  const assignments = useCollectionStore((state) => state.assignments);
  const quantity = useCollectionStore((state) => state.quantities[cardKey] ?? 0);
  const version = useCollectionStore((state) => state.version);
  const accountId = useCollectionStore((state) => state.accountId);
  const details = useAccountDecksStore((state) =>
    state.accountId === accountId ? state.details : undefined,
  );
  const [snapshot] = useState({ accountId, version });
  const [from, setFrom] = useState("");
  const [target, setTarget] = useState(targetDeckId);
  const [zone, setZone] = useState(targetZone);
  const [copies, setCopies] = useState("1");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const rows = useMemo(
    () => assignments.filter((row) => row.cardKey === cardKey),
    [assignments, cardKey],
  );
  const available = quantity - rows.reduce((total, row) => total + row.quantity, 0);
  const source = rows.find((row) => locationId(row) === from);
  const limit = source?.quantity ?? available;
  const name = parseCollectionCardKey(cardKey).name;
  const decks = useMemo(
    () =>
      ids
        .flatMap((id) => {
          const deck = details?.[id]?.deck;
          if (!deck) return [];
          const zones = paperRequirements(deck).filter((req) => req.name.toLowerCase() === name);
          return [{ id, name: deck.name, zones }];
        })
        .sort(
          (a, b) =>
            Number(!!b.zones.length) - Number(!!a.zones.length) || a.name.localeCompare(b.name),
        ),
    [ids, details, name],
  );
  const deck = decks.find((d) => d.id === (target ?? (ids.length === 1 ? ids[0] : undefined)));
  const destination = zone ?? deck?.zones[0]?.zone ?? "main";
  const existing = rows.find((row) => row.deckId === deck?.id && row.zone === destination);
  const stale = snapshot.accountId !== accountId || snapshot.version !== version;
  const count = Number(copies);
  const valid =
    ready &&
    !saving &&
    !stale &&
    Number.isInteger(count) &&
    count > 0 &&
    count <= limit &&
    (!from || !!source);
  async function save(returning: boolean) {
    if (!valid || (returning ? !source : !deck || (source && source === existing))) return;
    const changes: PaperAssignment[] = [];
    if (source) changes.push({ ...source, quantity: source.quantity - count });
    if (!returning && deck)
      changes.push({
        cardKey,
        deckId: deck.id,
        zone: destination,
        quantity: (existing?.quantity ?? 0) + count,
      });
    setSaving(true);
    setError(undefined);
    try {
      await useCollectionStore.getState().saveAssignments(changes, version);
      toast.success(
        `${returning ? "Returned" : source ? "Moved" : "Assigned"} ${count} ${count === 1 ? "copy" : "copies"} of ${name}.`,
      );
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update these copies.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="space-y-3 text-ui-label">
      <div>
        <p className="font-semibold">{printingCaption(cardKey)}</p>
        <p className="text-muted-foreground">
          {quantity} owned · {available} unassigned
        </p>
        {!targetDeckId && (
          <p className="text-ui-meta text-muted-foreground">
            Open the paper deck to apply assigned printings, then save the deck.
          </p>
        )}
      </div>
      {rows.length > 0 && (
        <ul className="divide-y">
          {rows.map((row) => (
            <li key={locationId(row)} className="flex items-center justify-between gap-2 py-1">
              <span className="min-w-0 break-words">
                {row.quantity} ×{" "}
                {details?.[row.deckId]?.deck.name ?? `Paper deck ${row.deckId.slice(0, 8)}`} ·{" "}
                {paperZoneLabels[row.zone]}
              </span>
              <Button
                type="button"
                size="xs"
                variant={locationId(row) === from ? "outline" : "ghost"}
                aria-pressed={locationId(row) === from}
                disabled={!ready || stale || saving}
                onClick={() => {
                  setFrom(locationId(row) === from ? "" : locationId(row));
                  setCopies("1");
                }}
              >
                {locationId(row) === from ? "Cancel move" : "Move or return"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {ids.length === 0 ? (
        <p>Save a deck to your account and turn on Paper deck in Deck actions.</p>
      ) : stale ? (
        <p role="alert">Your collection changed. Reopen this printing to review its copies.</p>
      ) : !ready && !saving ? (
        <p role="status">Sync your collection before changing assignments.</p>
      ) : (
        limit > 0 && (
          <>
            <p>
              {source
                ? `From ${details?.[source.deckId]?.deck.name ?? "paper deck"} · ${paperZoneLabels[source.zone]}`
                : "From unassigned copies"}
            </p>
            <div className="grid gap-2">
              {decks.length > 0 && (
                <AppSelect
                  label="To"
                  value={deck?.id ?? ""}
                  disabled={saving}
                  onValueChange={(id) => {
                    setTarget(id);
                    setZone(undefined);
                  }}
                >
                  {!deck && (
                    <AppSelectOption value="" disabled>
                      Choose a paper deck
                    </AppSelectOption>
                  )}
                  {decks.map((d) => (
                    <AppSelectOption key={d.id} value={d.id}>
                      {d.name}
                      {d.zones.length ? " · in list" : ""}
                    </AppSelectOption>
                  ))}
                </AppSelect>
              )}
              {deck && (
                <AppSelect
                  label="Zone"
                  value={destination}
                  disabled={saving}
                  onValueChange={(value) => setZone(value as PaperZone)}
                >
                  {Object.entries(paperZoneLabels).map(([key, label]) => (
                    <AppSelectOption key={key} value={key}>
                      {label}
                    </AppSelectOption>
                  ))}
                </AppSelect>
              )}
              {deck && !deck.zones.some((req) => req.zone === destination) && (
                <p className="text-ui-meta text-warning">
                  This card is not in that zone of the saved list. Assigning it does not edit the
                  list.
                </p>
              )}
              {decks.length < ids.length && (
                <p role="status">Some paper deck details are unavailable.</p>
              )}
              <label className="flex items-center gap-2">
                Copies
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={limit}
                  value={copies}
                  className="w-24"
                  disabled={saving}
                  onChange={(event) => setCopies(event.target.value)}
                />{" "}
                of {limit}
              </label>
            </div>
          </>
        )
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
          Close
        </Button>
        {source && (
          <Button type="button" variant="outline" disabled={!valid} onClick={() => void save(true)}>
            Return to collection
          </Button>
        )}
        {deck && limit > 0 && (
          <Button
            type="button"
            variant="primary"
            disabled={!valid || (!!source && source === existing)}
            onClick={() => void save(false)}
          >
            {source ? "Move copies" : "Assign copies"}
          </Button>
        )}
      </div>
    </div>
  );
}
