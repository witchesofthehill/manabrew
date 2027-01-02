import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { deleteReplay, listReplays, type ReplaySummary } from "@/game/replayStorage";
import { ROUTES } from "@/lib/constants";
import { stripUsernameTag } from "@/lib/username";

function resultLabel(replay: ReplaySummary): string {
  if (!replay.gameOver) return "Not finished";
  if (replay.winnerId === null) return "Draw";
  return replay.winnerId === replay.playerSlot ? "Won" : "Lost";
}

export default function Replays() {
  const [replays, setReplays] = useState<ReplaySummary[] | null>(null);
  const report = (error: unknown) =>
    toast.error(error instanceof Error ? error.message : String(error));
  useEffect(() => {
    listReplays().then(setReplays).catch(report);
  }, []);
  const remove = (id: string) =>
    deleteReplay(id)
      .then(() => setReplays((current) => current?.filter((replay) => replay.id !== id) ?? null))
      .catch(report);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 py-8">
      <h1 className="text-2xl font-bold">Replays</h1>
      <p className="text-ui-body text-muted-foreground">
        Your last 20 games stay on this device. Older games are removed.
      </p>
      {replays?.length === 0 && (
        <p className="text-ui-body text-muted-foreground">Play a game and it appears here.</p>
      )}
      <ul className="space-y-2">
        {replays?.map((replay) => (
          <li key={replay.id} className="flex items-center gap-3 rounded-lg border bg-card p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-ui-label font-semibold">
                {replay.players.map((player) => stripUsernameTag(player.name)).join(" vs ")}
              </p>
              <p className="text-ui-meta text-muted-foreground">
                {`${resultLabel(replay)} · turn ${replay.turn} · ${new Date(replay.startedAt).toLocaleString()}`}
              </p>
            </div>
            <Button asChild variant="secondary" size="sm">
              <Link to={`${ROUTES.REPLAYS}/${replay.id}`}>Watch</Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Delete replay"
              onClick={() => void remove(replay.id)}
            >
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
