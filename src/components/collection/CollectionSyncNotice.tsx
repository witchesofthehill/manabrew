import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CollectionSyncNotice({
  title,
  description,
  action,
  busy = false,
  className,
}: {
  title?: string;
  description?: string;
  action?: { label: string; run: () => void };
  busy?: boolean;
  className?: string;
}) {
  const [focused, setFocused] = useState(false);
  const visible = !!title || focused;
  return (
    <div
      className={cn(
        visible
          ? "flex flex-col items-start gap-3 rounded-lg border bg-muted/25 p-4 sm:flex-row sm:items-center sm:justify-between"
          : "sr-only",
        visible && className,
      )}
    >
      <div role="status" className="min-w-0 space-y-0.5">
        {(title || focused) && (
          <p className="text-ui-label font-semibold">{title ?? "Collection is up to date"}</p>
        )}
        {description && <p className="text-ui-body text-muted-foreground">{description}</p>}
      </div>
      {(action || focused) && (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          aria-disabled={busy || !action}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onClick={() => {
            if (!busy) action?.run();
          }}
        >
          {busy && (
            <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          )}
          {busy ? "Trying again…" : (action?.label ?? "Done")}
        </Button>
      )}
    </div>
  );
}
