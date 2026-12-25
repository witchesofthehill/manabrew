import {
  AlertTriangle,
  CheckCircle2,
  CircleAlert,
  CircleDollarSign,
  LibraryBig,
  Wrench,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const CHECK_TONE = {
  healthy: "text-legality-legal",
  warning: "text-warning",
  error: "text-destructive",
  neutral: "text-muted-foreground",
} as const;

interface DeckStatusSummaryProps {
  paper: boolean;
  legalityErrors: number;
  unsupportedCards: number;
  collectionGaps: number;
  budgetTracked: boolean;
  onNavigate: (target: "validation" | "unsupported" | "collection" | "budget") => void;
}
export function DeckStatusSummary({
  paper,
  legalityErrors,
  unsupportedCards,
  collectionGaps,
  budgetTracked,
  onNavigate,
}: DeckStatusSummaryProps) {
  const severity = legalityErrors > 0 ? "error" : unsupportedCards > 0 ? "warning" : "healthy";
  const StatusIcon =
    severity === "error" ? CircleAlert : severity === "warning" ? AlertTriangle : CheckCircle2;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="shrink-0" title="Deck checks">
          <span className={cn("inline-flex items-center gap-1.5", CHECK_TONE[severity])}>
            <StatusIcon className="size-3.5" aria-hidden="true" />
            {paper && <span className="text-ui-meta text-foreground">Paper</span>}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
        <StatusItem
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
          label="Format legality"
          value={
            legalityErrors > 0
              ? `${legalityErrors} ${legalityErrors === 1 ? "error" : "errors"}`
              : "Legal"
          }
          tone={legalityErrors > 0 ? "error" : "healthy"}
          onSelect={() => onNavigate("validation")}
        />
        <StatusItem
          icon={<Wrench className="h-3.5 w-3.5" />}
          label="Engine support"
          value={unsupportedCards > 0 ? `${unsupportedCards} unsupported` : "None flagged"}
          tone={unsupportedCards > 0 ? "warning" : "healthy"}
          onSelect={() => onNavigate(unsupportedCards > 0 ? "unsupported" : "validation")}
        />
        <StatusItem
          icon={<LibraryBig className="h-3.5 w-3.5" />}
          label="Collection"
          value={collectionGaps > 0 ? `${collectionGaps} gaps` : "Complete"}
          tone={collectionGaps > 0 ? "warning" : "healthy"}
          onSelect={() => onNavigate("collection")}
        />
        {paper && (
          <StatusItem
            icon={<LibraryBig className="h-3.5 w-3.5" />}
            label="Paper copies"
            value="Review assignments"
            tone="neutral"
            onSelect={() => onNavigate("collection")}
          />
        )}
        <StatusItem
          icon={<CircleDollarSign className="h-3.5 w-3.5" />}
          label="Budget"
          value={budgetTracked ? "Tracked" : "Not set"}
          tone={budgetTracked ? "healthy" : "neutral"}
          onSelect={() => onNavigate("budget")}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function StatusItem({
  icon,
  label,
  value,
  tone,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  tone: keyof typeof CHECK_TONE;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      className="flex-wrap gap-2 text-ui-label touch:min-h-11 touch:min-w-11"
      onSelect={onSelect}
    >
      <span className={CHECK_TONE[tone]} aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0 flex-1">{label}</span>
      <span className={cn("text-ui-meta", CHECK_TONE[tone])}>{value}</span>
    </DropdownMenuItem>
  );
}
