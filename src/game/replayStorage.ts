import type { Deck } from "@/protocol/deck";
import type { GameViewDto } from "@/protocol/game";
import { decodeReplayChunk } from "@/lib/replayCodec";

const DATABASE = "manabrew-replays";
const VERSION = 1;
const REPLAYS = "replays";
const CHUNKS = "chunks";
const KEPT_REPLAYS = 20;

export type ReplayView = Omit<
  GameViewDto,
  "checkpoints" | "decisionHistory" | "restoreVote" | "snapshotRecording"
>;

export interface ReplaySummary {
  id: string;
  version: 1;
  startedAt: number;
  updatedAt: number;
  engine: string | null;
  format: string | null;
  playerSlot: string | null;
  players: { id: string; name: string }[];
  turn: number;
  gameOver: boolean;
  winnerId: string | null;
  decks: Record<string, Deck>;
}

export interface ReplayChunk {
  replayId: string;
  sequence: number;
  data: Uint8Array;
}

export interface LoadedReplay {
  summary: ReplaySummary;
  frames: ReplayView[];
}

let database: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(REPLAYS, { keyPath: "id" });
      request.result.createObjectStore(CHUNKS, { keyPath: ["replayId", "sequence"] });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        database = null;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      database = null;
      reject(new Error(`Replays could not be opened: ${request.error?.message}`));
    };
  });
  return database;
}

async function transaction<T>(
  mode: IDBTransactionMode,
  action: (replays: IDBObjectStore, chunks: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([REPLAYS, CHUNKS], mode);
    const request = action(tx.objectStore(REPLAYS), tx.objectStore(CHUNKS));
    tx.oncomplete = () => resolve(request?.result as T);
    tx.onabort = () => reject(new Error(`Replay storage failed: ${tx.error?.message}`));
  });
}

function chunkRange(replayId: string): IDBKeyRange {
  return IDBKeyRange.bound([replayId, 0], [replayId, Infinity]);
}

async function transform(
  data: BlobPart,
  stream: CompressionStream | DecompressionStream,
): Promise<Response> {
  return new Response(new Blob([data]).stream().pipeThrough(stream));
}

export async function saveReplayChunk(
  summary: ReplaySummary,
  sequence: number,
  text: string,
): Promise<void> {
  const compressed = await transform(text, new CompressionStream("gzip"));
  const data = new Uint8Array(await compressed.arrayBuffer());
  await transaction("readwrite", (replays, chunks) => {
    replays.put(summary);
    chunks.put({ replayId: summary.id, sequence, data } satisfies ReplayChunk);
  });
}

export async function listReplays(): Promise<ReplaySummary[]> {
  const replays = await transaction<ReplaySummary[]>("readonly", (store) => store.getAll());
  return replays.sort((left, right) => right.startedAt - left.startedAt);
}

export async function deleteReplay(id: string): Promise<void> {
  await transaction("readwrite", (replays, chunks) => {
    replays.delete(id);
    chunks.delete(chunkRange(id));
  });
}

export async function pruneReplays(): Promise<void> {
  for (const replay of (await listReplays()).slice(KEPT_REPLAYS)) await deleteReplay(replay.id);
}

export async function loadReplay(id: string): Promise<LoadedReplay | null> {
  const summary = await transaction<ReplaySummary | undefined>("readonly", (replays) =>
    replays.get(id),
  );
  if (!summary) return null;
  const chunks = await transaction<ReplayChunk[]>("readonly", (_, store) =>
    store.getAll(chunkRange(id)),
  );
  const frames: ReplayView[] = [];
  for (const chunk of chunks) {
    const text = await transform(
      chunk.data as Uint8Array<ArrayBuffer>,
      new DecompressionStream("gzip"),
    );
    frames.push(...(decodeReplayChunk(await text.text()) as ReplayView[]));
  }
  return { summary, frames };
}
