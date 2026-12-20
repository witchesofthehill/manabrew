import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { CreateTableOptions } from "@/game/xmage/xmageConnectModel";

interface XmageCreateAdvancedOptionsProps {
  createOpts: CreateTableOptions;
  onChange: (next: CreateTableOptions) => void;
}

export function XmageCreateAdvancedOptions({
  createOpts,
  onChange,
}: XmageCreateAdvancedOptionsProps) {
  return (
    <div className="grid gap-3 rounded-md border p-3 md:grid-cols-2">
      <label className="flex flex-col gap-1">
        Free mulligans
        <Input
          inputMode="numeric"
          value={String(createOpts.freeMulligans ?? 0)}
          onChange={(e) => onChange({ ...createOpts, freeMulligans: Number(e.target.value) || 0 })}
        />
      </label>
      <label className="flex flex-col gap-1">
        AI skill (1–10)
        <Input
          inputMode="numeric"
          value={String(createOpts.botSkill ?? 2)}
          onChange={(e) =>
            onChange({
              ...createOpts,
              botSkill: Math.max(1, Math.min(10, Number(e.target.value) || 2)),
            })
          }
        />
      </label>
      <label className="flex items-center gap-2">
        <Checkbox
          checked={createOpts.customStartLifeEnabled === true}
          onCheckedChange={(checked) =>
            onChange({
              ...createOpts,
              customStartLifeEnabled: checked === true,
              customStartLife: createOpts.customStartLife ?? 20,
            })
          }
        />
        Custom starting life
      </label>
      {createOpts.customStartLifeEnabled && (
        <Input
          inputMode="numeric"
          value={String(createOpts.customStartLife ?? 20)}
          onChange={(e) =>
            onChange({
              ...createOpts,
              customStartLife: Number(e.target.value) || 20,
            })
          }
        />
      )}
      <label className="flex items-center gap-2">
        <Checkbox
          checked={createOpts.customStartHandSizeEnabled === true}
          onCheckedChange={(checked) =>
            onChange({
              ...createOpts,
              customStartHandSizeEnabled: checked === true,
              customStartHandSize: createOpts.customStartHandSize ?? 7,
            })
          }
        />
        Custom starting hand size
      </label>
      {createOpts.customStartHandSizeEnabled && (
        <Input
          inputMode="numeric"
          value={String(createOpts.customStartHandSize ?? 7)}
          onChange={(e) =>
            onChange({
              ...createOpts,
              customStartHandSize: Number(e.target.value) || 7,
            })
          }
        />
      )}
    </div>
  );
}
