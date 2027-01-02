import type { GameViewDto } from "@/protocol/game";
import type { GameState } from "@/stores/gameStore.types";
import { diffReplayValue } from "@/lib/replayCodec";
import {
  pruneReplays,
  saveReplayChunk,
  type ReplaySummary,
  type ReplayView,
} from "@/game/replayStorage";

interface ReplayRecording {
  summary: ReplaySummary;
  previous: ReplayView | null;
  sequence: number;
  lines: string[];
  savedLines: number;
  stored: boolean;
  saving: Promise<void>;
  failed: boolean;
}

let recording: ReplayRecording | null = null;
let finishing: Promise<void> = Promise.resolve();

function toReplayView(view: GameViewDto): ReplayView {
  const {
    checkpoints: _checkpoints,
    decisionHistory: _decisionHistory,
    restoreVote: _restoreVote,
    snapshotRecording: _snapshotRecording,
    ...replayView
  } = view;
  return replayView;
}

function save(target: ReplayRecording): Promise<void> {
  if (target.failed || target.lines.length === target.savedLines) return target.saving;
  const summary = { ...target.summary, updatedAt: Date.now() };
  const { sequence } = target;
  const text = target.lines.join("\n");
  const first = !target.stored;
  target.stored = true;
  target.savedLines = target.lines.length;
  target.saving = target.saving
    .then(async () => {
      if (target.failed) return;
      await saveReplayChunk(summary, sequence, text);
      if (first) await pruneReplays();
    })
    .catch((error: unknown) => {
      target.failed = true;
      console.warn("[replay] recording stopped:", error);
    });
  return target.saving;
}

function saveWhenHidden() {
  if (document.hidden && recording) void save(recording);
}

function begin(id: string, view: GameViewDto, state: GameState): ReplayRecording {
  void finishReplayRecording();
  document.addEventListener("visibilitychange", saveWhenHidden);
  return {
    summary: {
      id,
      version: 1,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      engine: state.activeEngine,
      format: state.gameConfig?.formatId ?? null,
      playerSlot: state.myPlayerSlot,
      players: view.players.map((player) => ({ id: player.id, name: player.name })),
      turn: view.turn,
      gameOver: false,
      winnerId: null,
      decks: state.gameDecks,
    },
    previous: null,
    // A reload resumes the same game id: later chunks must sort after earlier ones.
    sequence: Date.now(),
    lines: [],
    savedLines: 0,
    stored: false,
    saving: Promise.resolve(),
    failed: false,
  };
}

function record(view: GameViewDto, state: GameState): void {
  const id = state.gameInstanceId;
  if (
    !id ||
    !state.isGameActive ||
    state.replayId ||
    state.isSpectator ||
    state.gamePurpose === "manual"
  )
    return;
  if (!view.players?.length) return;
  if (recording?.summary.id !== id) recording = begin(id, view, state);
  const target = recording;
  if (target.failed) return;
  const next = toReplayView(view);
  const newTurn = target.previous !== null && target.previous.turn !== next.turn;
  if (newTurn) {
    void save(target);
    target.sequence += 1;
    target.lines = [];
    target.savedLines = 0;
  }
  const patch =
    target.previous === null || newTurn
      ? ([0, next] as const)
      : diffReplayValue(target.previous, next);
  if (!patch) return;
  target.lines.push(JSON.stringify(patch));
  target.previous = next;
  target.summary.playerSlot = state.myPlayerSlot;
  target.summary.decks = state.gameDecks;
  target.summary.turn = next.turn;
  target.summary.gameOver = next.gameOver;
  target.summary.winnerId = next.winnerId;
  if (next.gameOver) void save(target);
}

export function recordReplayState(view: GameViewDto, state: GameState): void {
  try {
    record(view, state);
  } catch (error) {
    if (recording) recording.failed = true;
    console.warn("[replay] recording stopped:", error);
  }
}

export function hasReplayRecording(id: string | null): boolean {
  return id !== null && recording?.summary.id === id && !recording.failed;
}

export function finishReplayRecording(): Promise<void> {
  const target = recording;
  if (!target) return finishing;
  recording = null;
  document.removeEventListener("visibilitychange", saveWhenHidden);
  finishing = save(target);
  return finishing;
}
