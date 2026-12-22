import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { XMAGE_MAX_USERNAME_LENGTH } from "@/game/xmage/xmageConnection";
import type { XmageConnectConfig } from "@/game/xmage/xmageConnectModel";

interface XmageConnectCardProps {
  config: XmageConnectConfig;
  busy: boolean;
  onConfigChange: (next: XmageConnectConfig) => void;
  onConnect: () => void;
}

export function XmageConnectCard({
  config,
  busy,
  onConfigChange,
  onConnect,
}: XmageConnectCardProps) {
  return (
    <div className="flex flex-col gap-3 rounded-md border p-4">
      <label className="flex flex-col gap-1 text-ui-body">
        Proxy address
        <Input
          value={config.proxyUrl}
          placeholder="wss://proxy.example"
          onChange={(e) => onConfigChange({ ...config, proxyUrl: e.target.value })}
        />
      </label>
      <div className="flex gap-2">
        <label className="flex flex-1 flex-col gap-1 text-ui-body">
          XMage server
          <Input
            value={config.host}
            onChange={(e) => onConfigChange({ ...config, host: e.target.value })}
          />
        </label>
        <label className="flex w-28 flex-col gap-1 text-ui-body">
          Port
          <Input
            inputMode="numeric"
            value={String(config.port)}
            onChange={(e) => onConfigChange({ ...config, port: Number(e.target.value) || 0 })}
          />
        </label>
      </div>
      <div className="flex gap-2">
        <label className="flex flex-1 flex-col gap-1 text-ui-body">
          User name
          <Input
            value={config.username}
            maxLength={XMAGE_MAX_USERNAME_LENGTH}
            onChange={(e) => onConfigChange({ ...config, username: e.target.value })}
          />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-ui-body">
          Password (optional)
          <Input
            type="password"
            autoComplete="off"
            value={config.password ?? ""}
            onChange={(e) => onConfigChange({ ...config, password: e.target.value })}
          />
        </label>
      </div>
      <Button variant="selected" disabled={busy} onClick={onConnect}>
        {busy ? "Connecting..." : "Connect"}
      </Button>
    </div>
  );
}
