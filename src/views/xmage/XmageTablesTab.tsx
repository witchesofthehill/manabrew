import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { LobbyTableRow } from "@/game/xmage/xmageConnectModel";
import type { TableFilter } from "@/views/xmage/xmagePlay.types";

interface XmageTablesTabProps {
  filter: TableFilter;
  allRows: LobbyTableRow[];
  openRows: Array<{ tableId: string }>;
  runningRows: LobbyTableRow[];
  passwords: Record<string, string>;
  busy: boolean;
  hasSelectedDeck: boolean;
  isSeated: boolean;
  onFilterChange: (filter: TableFilter) => void;
  onPasswordChange: (tableId: string, password: string) => void;
  onJoinTable: (table: LobbyTableRow) => void;
  onWatchTable: (table: LobbyTableRow) => void;
}

export function XmageTablesTab({
  filter,
  allRows,
  openRows,
  runningRows,
  passwords,
  busy,
  hasSelectedDeck,
  isSeated,
  onFilterChange,
  onPasswordChange,
  onJoinTable,
  onWatchTable,
}: XmageTablesTabProps) {
  const list =
    filter === "open"
      ? allRows.filter((row) => openRows.some((open) => open.tableId === row.tableId))
      : filter === "running"
        ? runningRows
        : allRows;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Button
          variant={filter === "open" ? "selected" : "outline"}
          size="sm"
          onClick={() => onFilterChange("open")}
        >
          Open
        </Button>
        <Button
          variant={filter === "running" ? "selected" : "outline"}
          size="sm"
          onClick={() => onFilterChange("running")}
        >
          Running
        </Button>
        <Button
          variant={filter === "all" ? "selected" : "outline"}
          size="sm"
          onClick={() => onFilterChange("all")}
        >
          All
        </Button>
      </div>
      {list.length === 0 ? (
        <p className="text-ui-body text-muted-foreground">
          No matching tables right now. Create one or refresh in a moment.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((table) => {
            const canJoin = openRows.some((open) => open.tableId === table.tableId);
            const canWatch =
              table.tableState === "DUELING" && table.spectatorsAllowed && table.gameIds.length > 0;
            return (
              <li
                key={table.tableId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-ui-body"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {table.name} · {table.host}
                  </div>
                  <div className="truncate text-muted-foreground">
                    {table.gameType} · {table.deckType} · seats {table.seats} · {table.tableState}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {canJoin && table.passworded && (
                    <Input
                      type="password"
                      aria-label={`Password for ${table.name}`}
                      placeholder="Password"
                      autoComplete="off"
                      value={passwords[table.tableId] ?? ""}
                      onChange={(e) => onPasswordChange(table.tableId, e.target.value)}
                      className="w-32"
                    />
                  )}
                  {canJoin && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={
                        busy ||
                        !hasSelectedDeck ||
                        isSeated ||
                        (table.passworded && !passwords[table.tableId])
                      }
                      onClick={() => onJoinTable(table)}
                    >
                      Join
                    </Button>
                  )}
                  {canWatch && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || !hasSelectedDeck}
                      onClick={() => onWatchTable(table)}
                    >
                      Watch
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
