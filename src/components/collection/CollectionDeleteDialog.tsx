import { useState } from "react";
import { LoaderCircle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CollectionReplacementError } from "@/stores/useCollectionStore";
import { CollectionSyncNotice } from "./CollectionSyncNotice";
interface CollectionDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entryCount: number;
  canDelete: boolean;
  stale: boolean;
  assignedCopies: number;
  affectedDecks: string;
  recovery?: { label: string; run: () => void };
  recoveryBusy: boolean;
  onDelete: () => Promise<void>;
}
export function CollectionDeleteDialog({
  open,
  onOpenChange,
  entryCount,
  canDelete,
  stale,
  assignedCopies,
  affectedDecks,
  recovery,
  recoveryBusy,
  onDelete,
}: CollectionDeleteDialogProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  async function handleDelete() {
    if (deleting || !canDelete || assignedCopies > 0 || error) return;
    setError(undefined);
    setDeleting(true);
    try {
      await onDelete();
    } catch (cause) {
      setError(
        cause instanceof CollectionReplacementError
          ? cause.message
          : "Couldn’t confirm the deletion. Review your collection before trying again.",
      );
      setDeleting(false);
      return;
    }
    setDeleting(false);
    onOpenChange(false);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (deleting) return;
        if (!nextOpen) setError(undefined);
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Delete entire collection?</DialogTitle>
          <DialogDescription>
            {canDelete || deleting
              ? `This will permanently remove all ${entryCount} collection entries from your account. This action cannot be undone.`
              : "Deleting is unavailable until you review the latest account collection."}
          </DialogDescription>
        </DialogHeader>
        {assignedCopies > 0 && (
          <p role="status" className="text-ui-body">
            {assignedCopies} copies are in {affectedDecks}. Return them from Paper decks before
            deleting your collection.
          </p>
        )}
        {error ? (
          <CollectionSyncNotice title={error} action={recovery} busy={recoveryBusy} />
        ) : recovery ? (
          <CollectionSyncNotice
            title="Reconnect to your collection before deleting it"
            action={recovery}
            busy={recoveryBusy}
          />
        ) : stale ? (
          <CollectionSyncNotice title="Your collection changed. Review it before deleting." />
        ) : null}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={deleting}
            onClick={() => {
              setError(undefined);
              onOpenChange(false);
            }}
          >
            {error || stale ? "Back to collection" : "Cancel"}
          </Button>
          <Button
            variant="destructive"
            disabled={deleting || !canDelete || assignedCopies > 0 || !!error}
            onClick={() => void handleDelete()}
          >
            {deleting ? <LoaderCircle className="animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {deleting ? `Deleting\u2026` : `Delete collection`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
