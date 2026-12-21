import { ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  COMMANDER_BRACKET_HOME,
  commanderBracketLink,
  type CommanderBracketFactor,
  type CommanderBracketReport as Report,
} from "@/api/commanderBracket";
import { EDITOR_SUBTLE_BLOCK_CLASS } from "./deckEditor.styles";

function factorText(factor: CommanderBracketFactor): string {
  if (typeof factor === "string") return factor;
  return [factor.label, factor.detail].filter(Boolean).join(": ");
}

function floorText(floor: Report["floor_summary"]): string | undefined {
  return typeof floor === "string" ? floor : floor?.headline;
}

export function CommanderBracketReport({ report }: { report: Report }) {
  const link = commanderBracketLink(report.deep_link);
  const floor = floorText(report.floor_summary);
  const facts = [
    ["Bracket", report.bracket],
    ["Estimated win turn", report.estimated_win_turn],
    ["Bracket fit", report.bracket_fit],
    ["Confidence", report.classification_confidence],
  ].filter((fact): fact is [string, string | number] => fact[1] != null && fact[1] !== "");

  return (
    <div className={cn("space-y-2", EDITOR_SUBTLE_BLOCK_CLASS)}>
      <span className="text-ui-label font-semibold uppercase tracking-wider text-muted-foreground/70">
        Commander Bracket
      </span>
      {facts.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-ui-body">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground/70">{label}</dt>
              <dd className="text-muted-foreground tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {report.reason && <p className="text-ui-body text-muted-foreground">{report.reason}</p>}
      {report.narrative && (
        <p className="text-ui-body text-muted-foreground/80">{report.narrative}</p>
      )}
      {report.why_this_bracket_factors && report.why_this_bracket_factors.length > 0 && (
        <ul className="space-y-1">
          {report.why_this_bracket_factors.map((factor, i) => (
            <li key={i} className="text-ui-body text-muted-foreground/80 flex items-start gap-1.5">
              <span className="shrink-0 mt-0.5">&#x2022;</span>
              <span>{factorText(factor)}</span>
            </li>
          ))}
        </ul>
      )}
      {floor && <p className="text-ui-body text-muted-foreground/80">{floor}</p>}
      {report.tutor_tier_summary && (
        <p className="text-ui-body text-muted-foreground/80">{report.tutor_tier_summary}</p>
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
          href={COMMANDER_BRACKET_HOME}
          target="_blank"
          rel="noreferrer noopener"
          className="text-ui-meta text-muted-foreground/70 hover:underline"
        >
          Powered by Commander Bracket
        </a>
      </div>
    </div>
  );
}
