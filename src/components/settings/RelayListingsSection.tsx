import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { fetchRelayListings, relayDirectoryOrigin } from "@/api/relayDirectory";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import type { Listing } from "@/protocol";
import { cn } from "@/lib/utils";

function listingReach(listing: Listing): string {
  return listing.connection === "direct" ? `${listing.address}:${listing.port}` : `relay`;
}

export function RelayListingsSection() {
  const host = usePreferencesStore((s) => s.serverHost);
  const port = usePreferencesStore((s) => s.serverPort);
  const [listings, setListings] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [forge, manabrew] = await Promise.all([
        fetchRelayListings(host, port, "forge"),
        fetchRelayListings(host, port, "manabrew"),
      ]);
      setListings([...forge, ...manabrew]);
      setError(null);
      setFetchedAt(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [host, port]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">Relay listings</h2>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          Refresh
        </Button>
        <span className="text-ui-meta text-muted-foreground">
          {relayDirectoryOrigin(host, port)}
        </span>
        {fetchedAt && (
          <span className="text-ui-meta text-muted-foreground">
            {listings.length} listed at {fetchedAt.toLocaleTimeString()}
          </span>
        )}
        {error && <span className="text-ui-meta text-destructive">{error}</span>}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Client</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Format</TableHead>
            <TableHead>Players</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Reach</TableHead>
            <TableHead>Version</TableHead>
            <TableHead>Updated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {listings.length === 0 && !error && (
            <TableRow>
              <TableCell colSpan={8} className="text-muted-foreground">
                {loading ? `Loading…` : `No listings.`}
              </TableCell>
            </TableRow>
          )}
          {listings.map((listing) => (
            <TableRow key={listing.id}>
              <TableCell>
                <Badge variant="secondary">{listing.client}</Badge>
              </TableCell>
              <TableCell className="max-w-56 truncate" title={listing.description || undefined}>
                {listing.name}
              </TableCell>
              <TableCell>{listing.format}</TableCell>
              <TableCell className="font-mono">
                {listing.players}/{listing.capacity}
              </TableCell>
              <TableCell>{listing.status}</TableCell>
              <TableCell className="font-mono">{listingReach(listing)}</TableCell>
              <TableCell className="font-mono">{listing.version}</TableCell>
              <TableCell className="text-muted-foreground">
                {new Date(listing.updatedAt).toLocaleTimeString()}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
