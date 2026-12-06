import type { ReactNode } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

type PanelSectionProps = { children: ReactNode; standalone?: boolean };

export function CardBrowsePanel({ children }: { children: ReactNode }) {
  return <div className="flex flex-col h-full w-full">{children}</div>;
}

function Toolbar({ children, standalone, className }: PanelSectionProps & { className?: string }) {
  return (
    <div
      className={cn(
        "max-h-[60%] shrink-0 space-y-3 overflow-y-auto border-b py-3",
        standalone ? "px-4 sm:px-6 lg:px-8" : "px-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

function Body({ children, standalone }: PanelSectionProps) {
  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className={cn("py-3", standalone ? "px-4 sm:px-6 lg:px-8" : "px-3")}>{children}</div>
    </ScrollArea>
  );
}

CardBrowsePanel.Toolbar = Toolbar;
CardBrowsePanel.Body = Body;
