import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { CollectionSyncNotice } from "./CollectionSyncNotice";

export function CollectionScannerReview({
  children,
  copies,
  manual,
  pendingCount,
  checkingCount,
  saving,
  canSave,
  collectionReady,
  loadingCollection,
  sessionExpired,
  collectionIssue,
  onRecoverCollection,
  error,
  onResume,
  onCreateDeck,
  onSave,
}: {
  children?: ReactNode;
  copies: number;
  manual: boolean;
  pendingCount: number;
  checkingCount: number;
  saving: boolean;
  canSave: boolean;
  collectionReady: boolean;
  loadingCollection: boolean;
  sessionExpired: boolean;
  collectionIssue: "load" | "storage" | "unconfirmed" | null;
  onRecoverCollection: () => void;
  error: string;
  onResume?: () => void;
  onCreateDeck: () => void;
  onSave: () => void;
}) {
  return (
    <div className="grid max-w-2xl gap-3">
      {checkingCount > 0 && (
        <p role="status" className="text-ui-meta text-muted-foreground">
          {checkingCount === 1 ? "Checking 1 printing…" : `Checking ${checkingCount} printings…`}
        </p>
      )}
      {pendingCount > 0 && (
        <p className="text-ui-meta text-muted-foreground">
          {pendingCount === 1 ? "Check 1 printing" : `Check ${pendingCount} printings`} before
          saving.
        </p>
      )}
      {children}
      <CollectionSyncNotice
        title={
          sessionExpired
            ? "Sign in again to add this batch"
            : collectionIssue === "load"
              ? "Couldn’t load your collection"
              : collectionIssue === "storage"
                ? "Couldn’t prepare your device collection"
                : collectionIssue === "unconfirmed"
                  ? "Review sync before adding this batch"
                  : !collectionReady
                    ? "Loading your collection…"
                    : error || undefined
        }
        description={
          error && !collectionReady
            ? error
            : sessionExpired
              ? "This batch is still here. Sign in to the same account to save it."
              : collectionIssue
                ? "Your review is still here. You can still create a deck draft."
                : undefined
        }
        action={
          sessionExpired || collectionIssue
            ? {
                label: sessionExpired
                  ? "Sign in again"
                  : collectionIssue === "unconfirmed"
                    ? "Review sync"
                    : "Try again",
                run: onRecoverCollection,
              }
            : undefined
        }
        busy={!sessionExpired && loadingCollection}
      />
      <div className="flex flex-wrap items-center gap-2">
        {onResume && (
          <Button
            variant="ghost"
            disabled={saving || (sessionExpired && !manual)}
            onClick={onResume}
          >
            {manual ? "Find card" : "Scan more"}
          </Button>
        )}
        {(!manual || copies > 0) && (
          <>
            <Button variant="outline" disabled={!canSave} onClick={onCreateDeck}>
              Create deck draft
            </Button>
            <Button variant="primary" disabled={!canSave || !collectionReady} onClick={onSave}>
              {saving ? "Saving…" : `Add ${copies} to collection`}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
