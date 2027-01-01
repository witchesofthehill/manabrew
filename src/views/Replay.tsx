import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { ReplayControls } from "@/components/game/ReplayControls";
import { loadReplay, type LoadedReplay } from "@/game/replayStorage";
import { ROUTES } from "@/lib/constants";
import { useGameStore } from "@/stores/useGameStore";
import Game from "./Game";

export default function Replay() {
  const { replayId } = useParams();
  const navigate = useNavigate();
  const atEnd = (useLocation().state as { atEnd?: boolean } | null)?.atEnd === true;
  const openReplayId = useGameStore((state) => state.replayId);
  const [replay, setReplay] = useState<LoadedReplay | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!replayId) return;
    let cancelled = false;
    loadReplay(replayId)
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded?.frames.length) throw new Error("This replay is not on this device.");
        const store = useGameStore.getState();
        if (store.isGameActive) throw new Error("Finish your current game first.");
        store.openReplay(loaded);
        setIndex(atEnd ? loaded.frames.length - 1 : 0);
        setReplay(loaded);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : String(failure));
      });
    return () => {
      cancelled = true;
      useGameStore.getState().closeReplay();
    };
  }, [replayId, atEnd]);

  useEffect(() => {
    if (replay) useGameStore.getState().showReplayFrame(replay.frames[index]!);
  }, [replay, index]);

  if (error) {
    return (
      <p className="p-8 text-center text-ui-body text-muted-foreground" role="alert">
        {error}
      </p>
    );
  }
  if (!replay) return null;
  if (openReplayId !== replay.summary.id) return <Navigate to={ROUTES.REPLAYS} replace />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <Game key={replay.summary.id} exitTo={ROUTES.REPLAYS} />
      </div>
      <ReplayControls
        frames={replay.frames}
        index={index}
        onIndexChange={setIndex}
        onClose={() => navigate(ROUTES.REPLAYS, { replace: true })}
      />
    </div>
  );
}
