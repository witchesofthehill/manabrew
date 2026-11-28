import type { ReactElement, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface DeckPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: ReactElement;
  title: string;
  description: string;
  compact?: boolean;
  selection?: ReactNode;
  confirmLabel: string;
  confirmIcon?: ReactNode;
  canConfirm: boolean;
  onConfirm: () => void;
  children: ReactNode;
}

export function DeckPickerDialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  compact = false,
  selection,
  confirmLabel,
  confirmIcon,
  canConfirm,
  onConfirm,
  children,
}: DeckPickerDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        className="max-w-6xl h-[min(52rem,calc(var(--visual-viewport-height,100dvh)-2rem-var(--safe-area-inset-top)-var(--safe-area-inset-bottom)))] p-0 gap-0 overflow-hidden grid-rows-[auto_minmax(0,1fr)_auto]"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !canConfirm) return;
          const target = event.target as HTMLElement;
          if (
            target.closest(
              "input, button, a, textarea, [contenteditable='true'], [role='combobox'], [role='listbox']",
            )
          )
            return;
          event.preventDefault();
          onConfirm();
        }}
      >
        <div className={cn("px-4 py-3 sm:px-6 sm:py-4 border-b", compact && "py-2 sm:py-2")}>
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
          <DialogDescription
            className={cn("text-ui-body text-muted-foreground mt-0.5", compact && "sr-only")}
          >
            {description}
          </DialogDescription>
        </div>
        {children}
        <div className="max-h-[calc(var(--visual-viewport-height,100dvh)*0.35)] overflow-y-auto px-4 py-2 sm:px-6 sm:py-3 border-t flex flex-wrap items-center justify-between gap-2 bg-muted/10">
          <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-2 text-ui-label">
            {selection ?? (
              <span className="text-muted-foreground italic text-ui-meta">No deck selected</span>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2 shrink-0">
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={onConfirm}
              disabled={!canConfirm}
              className="gap-1.5"
            >
              {confirmIcon}
              {confirmLabel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
