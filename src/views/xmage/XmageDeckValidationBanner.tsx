import { Button } from "@/components/ui/button";
import type { DeckValidationReport } from "@/game/xmage/xmageConnectModel";

interface XmageDeckValidationBannerProps {
  validation: DeckValidationReport;
  onDismiss: () => void;
}

export function XmageDeckValidationBanner({
  validation,
  onDismiss,
}: XmageDeckValidationBannerProps) {
  return (
    <div className="rounded-md border p-3 text-ui-body">
      <div className="flex items-center justify-between font-medium">
        <span>
          {!validation.ready
            ? "Card database is still loading on the proxy."
            : validation.missing.length === 0 &&
                validation.mismatches.length === 0 &&
                validation.formatValid
              ? "Deck is ready for this XMage server."
              : "Deck has issues for this server or format."}
        </span>
        <Button variant="outline" size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
      {validation.missing.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-destructive">
          {validation.missing.map((item, idx) => (
            <li key={`miss-${idx}`}>
              Missing {item.cardName} ({item.setCode}/{item.cardNumber}) · {item.reason}
            </li>
          ))}
        </ul>
      )}
      {validation.mismatches.length > 0 && (
        <ul className="mt-2 list-disc pl-5">
          {validation.mismatches.map((item, idx) => (
            <li key={`mis-${idx}`}>
              {item.cardName} resolves to {item.resolvedName} ({item.setCode}/{item.cardNumber})
            </li>
          ))}
        </ul>
      )}
      {validation.formatErrors.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-destructive">
          {validation.formatErrors.map((msg, idx) => (
            <li key={`fmt-${idx}`}>{msg}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
