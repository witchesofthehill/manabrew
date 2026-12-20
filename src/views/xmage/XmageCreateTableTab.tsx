import { AppSelect, AppSelectOption } from "@/components/ui/AppSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  defaultSeatCountForGameType,
  type CreateTableOptions,
} from "@/game/xmage/xmageConnectModel";
import { XmageCreateAdvancedOptions } from "@/views/xmage/XmageCreateAdvancedOptions";
import { SKILL_LEVELS, TIME_LIMITS } from "@/views/xmage/xmagePlay.types";

interface XmageCreateTableTabProps {
  createOpts: CreateTableOptions;
  gameTypes: string[];
  deckTypes: string[];
  botTypes: string[];
  showAdvanced: boolean;
  busy: boolean;
  hasSelectedDeck: boolean;
  isSeated: boolean;
  onChange: (next: CreateTableOptions) => void;
  onToggleAdvanced: () => void;
  onCreateAndSit: () => void;
}

export function XmageCreateTableTab({
  createOpts,
  gameTypes,
  deckTypes,
  botTypes,
  showAdvanced,
  busy,
  hasSelectedDeck,
  isSeated,
  onChange,
  onToggleAdvanced,
  onCreateAndSit,
}: XmageCreateTableTabProps) {
  function updateSeatType(index: number, value: string) {
    const next = [...createOpts.playerTypes];
    next[index] = value;
    onChange({ ...createOpts, playerTypes: next });
  }

  function updateGameType(nextType: string) {
    const seatCount = defaultSeatCountForGameType(nextType);
    const seats = [...createOpts.playerTypes];
    while (seats.length < seatCount) seats.push("HUMAN");
    onChange({ ...createOpts, gameType: nextType, playerTypes: seats.slice(0, seatCount) });
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border p-4 text-ui-body">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1">
          Table name
          <Input
            value={createOpts.name}
            onChange={(e) => onChange({ ...createOpts, name: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1">
          Password (optional)
          <Input
            type="password"
            autoComplete="off"
            value={createOpts.password}
            onChange={(e) => onChange({ ...createOpts, password: e.target.value })}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span>Game type</span>
          <AppSelect
            aria-label="Game type"
            className="w-full"
            value={createOpts.gameType}
            onValueChange={updateGameType}
          >
            {gameTypes.map((type) => (
              <AppSelectOption key={type} value={type}>
                {type}
              </AppSelectOption>
            ))}
          </AppSelect>
        </div>
        <div className="flex flex-col gap-1">
          <span>Deck type</span>
          <AppSelect
            aria-label="Deck type"
            className="w-full"
            value={createOpts.deckType}
            onValueChange={(value) => onChange({ ...createOpts, deckType: value })}
          >
            {deckTypes.map((type) => (
              <AppSelectOption key={type} value={type}>
                {type}
              </AppSelectOption>
            ))}
          </AppSelect>
        </div>
        <div className="flex flex-col gap-1">
          <span>Match format</span>
          <AppSelect
            aria-label="Match format"
            className="w-full"
            value={createOpts.winsNeeded}
            onValueChange={(value) => onChange({ ...createOpts, winsNeeded: Number(value) })}
          >
            <AppSelectOption value={1}>Best of 1 (1 win)</AppSelectOption>
            <AppSelectOption value={2}>Best of 3 (2 wins)</AppSelectOption>
            <AppSelectOption value={3}>Best of 5 (3 wins)</AppSelectOption>
          </AppSelect>
        </div>
        <div className="flex flex-col gap-1">
          <span>Time limit</span>
          <AppSelect
            aria-label="Time limit"
            className="w-full"
            value={createOpts.timeLimit}
            onValueChange={(value) => onChange({ ...createOpts, timeLimit: value })}
          >
            {TIME_LIMITS.map((limit) => (
              <AppSelectOption key={limit} value={limit}>
                {limit}
              </AppSelectOption>
            ))}
          </AppSelect>
        </div>
        <div className="flex flex-col gap-1">
          <span>Skill level</span>
          <AppSelect
            aria-label="Skill level"
            className="w-full"
            value={createOpts.skillLevel}
            onValueChange={(value) => onChange({ ...createOpts, skillLevel: value })}
          >
            {SKILL_LEVELS.map((level) => (
              <AppSelectOption key={level} value={level}>
                {level}
              </AppSelectOption>
            ))}
          </AppSelect>
        </div>
        <div className="flex flex-wrap items-center gap-4 pt-5">
          <label className="flex items-center gap-2">
            <Checkbox
              checked={createOpts.spectatorsAllowed}
              onCheckedChange={(checked) =>
                onChange({ ...createOpts, spectatorsAllowed: checked === true })
              }
            />
            Allow spectators
          </label>
          <label className="flex items-center gap-2">
            <Checkbox
              checked={createOpts.rollbackTurnsAllowed}
              onCheckedChange={(checked) =>
                onChange({ ...createOpts, rollbackTurnsAllowed: checked === true })
              }
            />
            Allow rollbacks
          </label>
          <label className="flex items-center gap-2">
            <Checkbox
              checked={createOpts.rated}
              onCheckedChange={(checked) => onChange({ ...createOpts, rated: checked === true })}
            />
            Rated
          </label>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="font-medium">Seats ({createOpts.playerTypes.length})</span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={createOpts.playerTypes.length <= 2}
              onClick={() =>
                onChange({
                  ...createOpts,
                  playerTypes: createOpts.playerTypes.slice(0, -1),
                })
              }
            >
              Remove seat
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={createOpts.playerTypes.length >= 8}
              onClick={() =>
                onChange({
                  ...createOpts,
                  playerTypes: [...createOpts.playerTypes, "HUMAN"],
                })
              }
            >
              Add seat
            </Button>
          </div>
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          {createOpts.playerTypes.map((type, idx) => (
            <div key={`seat-${idx}`} className="flex items-center gap-2">
              <span className="w-16">Seat {idx + 1}</span>
              <AppSelect
                aria-label={`Seat ${idx + 1}`}
                className="flex-1"
                value={type}
                disabled={idx === 0}
                onValueChange={(value) => updateSeatType(idx, value)}
              >
                <AppSelectOption value="HUMAN">HUMAN</AppSelectOption>
                {botTypes.map((bot) => (
                  <AppSelectOption key={bot} value={bot}>
                    {bot}
                  </AppSelectOption>
                ))}
              </AppSelect>
            </div>
          ))}
        </div>
      </div>

      <Button variant="outline" size="sm" className="self-start" onClick={onToggleAdvanced}>
        {showAdvanced ? "Hide advanced options" : "Show advanced options"}
      </Button>

      {showAdvanced && <XmageCreateAdvancedOptions createOpts={createOpts} onChange={onChange} />}

      <Button
        variant="selected"
        disabled={busy || !hasSelectedDeck || isSeated}
        onClick={onCreateAndSit}
      >
        Create table
      </Button>
    </div>
  );
}
