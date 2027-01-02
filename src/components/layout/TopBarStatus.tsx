import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface TopBarStatusProps {
  id: string;
  title: string;
  label: string;
  /** Shown instead of the label where the bar has little room. */
  shortLabel?: string;
  icon: ReactNode;
  highlighted?: boolean;
  badge?: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}

/** A status button in the top bar that opens a details panel. */
export function TopBarStatus({
  id,
  title,
  label,
  shortLabel,
  icon,
  highlighted = false,
  badge = false,
  open,
  onOpenChange,
  children,
}: TopBarStatusProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) onOpenChange(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      onOpenChange(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <Button
        ref={triggerRef}
        type="button"
        size="sm"
        variant={highlighted ? "primary" : "outline"}
        className="relative tabular-nums"
        onClick={() => onOpenChange(!open)}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
      >
        {icon}
        {shortLabel ? (
          <>
            <span className="2xl:hidden">{shortLabel}</span>
            <span className="hidden 2xl:inline">{label}</span>
          </>
        ) : (
          label
        )}
        {badge && !open && (
          <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-primary" />
        )}
      </Button>
      <div
        id={id}
        role="dialog"
        aria-label={title}
        className={cn(
          "absolute top-full right-0 z-50 w-[22rem] max-w-[calc(100vw-2rem)] pt-2",
          !open && "hidden",
        )}
      >
        <div className="max-h-[70dvh] space-y-4 overflow-y-auto rounded-xl border border-border/70 bg-background/80 p-4 text-popover-foreground shadow-md backdrop-blur-md">
          {children}
        </div>
      </div>
    </div>
  );
}
