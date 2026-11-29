import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function CollectionScannerReview({
  children,
  copies,
  pendingCount,
  saving,
  canSave,
  collectionReady,
  loadingCollection,
  onLoadCollection,
  error,
  onResume,
  onCreateDeck,
  onSave,
}: {
  children?: ReactNode;
  copies: number;
  pendingCount: number;
  saving: boolean;
  canSave: boolean;
  collectionReady: boolean;
  loadingCollection: boolean;
  onLoadCollection: () => void;
  error: string;
  onResume: () => void;
  onCreateDeck: () => void;
  onSave: () => void;
}) {
  return (
    <div className="grid max-w-2xl gap-3">
      {pendingCount > 0 && (
        <p className="text-ui-meta text-muted-foreground">
          {pendingCount === 1 ? "Check 1 printing" : `Check ${pendingCount} printings`} before
          saving.
        </p>
      )}
      {children}
      {error && (
        <p role="alert" className="text-ui-body text-destructive">
          {error}
        </p>
      )}
      {!collectionReady && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-ui-meta text-muted-foreground">
            {loadingCollection ? "Loading your collection…" : "Load your collection to add scans."}
          </p>
          {!loadingCollection && (
            <Button variant="outline" size="sm" onClick={onLoadCollection}>
              Retry collection sync
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" disabled={saving} onClick={onResume}>
          Scan more
        </Button>
        <Button variant="outline" disabled={!canSave} onClick={onCreateDeck}>
          Create deck draft
        </Button>
        <Button variant="primary" disabled={!canSave || !collectionReady} onClick={onSave}>
          {saving ? "Saving…" : `Add ${copies} to collection`}
        </Button>
      </div>
    </div>
  );
}
