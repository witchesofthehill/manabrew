import { ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  commanderBracketLink,
  type CommanderBracketReport as Report,
} from "@/api/commanderBracket";
import { EDITOR_SUBTLE_BLOCK_CLASS } from "./deckEditor.styles";

export function CommanderBracketReport({ report }: { report: Report }) {
  const link = commanderBracketLink(report.deep_link);
  const attributionUrl =
    commanderBracketLink(report.attribution?.url) ?? "https://commanderbracket.app/?ref=manabrew";
  const confidence = report.classification_confidence;
  const borderline =
    report.deck_bracket != null && confidence?.borderline_bracket != null
      ? [report.deck_bracket, confidence.borderline_bracket].sort().join("/")
      : null;

  return (
    <div className={cn("space-y-2", EDITOR_SUBTLE_BLOCK_CLASS)}>
      <span className="text-ui-label font-semibold uppercase tracking-wider text-muted-foreground/70">
        Commander Bracket
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {report.deck_bracket != null && (
          <span className="text-ui-meta font-semibold rounded bg-primary/15 text-primary px-1.5 py-0.5 tabular-nums">
            {report.deck_bracket}
            {report.bracket_name ? ` · ${report.bracket_name}` : ""}
          </span>
        )}
        {borderline && (
          <span
            className="text-ui-meta rounded bg-warning/15 text-warning px-1.5 py-0.5 tabular-nums"
            title={confidence?.reason}
          >
            Borderline {borderline}
          </span>
        )}
        {report.estimated_win_turn != null && (
          <span className="text-ui-meta text-muted-foreground tabular-nums">
            Wins around turn {report.estimated_win_turn}
          </span>
        )}
      </div>
      {report.bracket_reason && (
        <p className="text-ui-body text-muted-foreground">{report.bracket_reason}</p>
      )}
      {report.bracket_narrative && (
        <p className="text-ui-body text-muted-foreground/80">{report.bracket_narrative}</p>
      )}
      {report.why_this_bracket_factors && report.why_this_bracket_factors.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-ui-body">
          {report.why_this_bracket_factors.map((factor) => (
            <div key={factor.key} className="contents">
              <dt className="text-muted-foreground/70">{factor.label}</dt>
              <dd className="text-muted-foreground" title={factor.detail}>
                {factor.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {link && (
          <Button size="sm" variant="outline" asChild>
            <a href={link} target="_blank" rel="noreferrer noopener">
              Full analysis
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </Button>
        )}
        <a
          href={attributionUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="text-ui-meta text-muted-foreground/70 hover:underline"
        >
          {report.attribution?.label ?? "Powered by Commander Bracket"}
        </a>
      </div>
    </div>
  );
}
