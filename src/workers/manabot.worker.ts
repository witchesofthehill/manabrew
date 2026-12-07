/**
 * One Manabot seat at a Forge wasm table.
 *
 * The engine writes every state and prompt for this seat into a
 * SharedArrayBuffer and blocks until the reader acknowledges it. Reading from
 * the main thread meant one animation frame per message, times three seats,
 * on every state change; here `Atomics.wait` wakes the moment the engine
 * writes. One worker per seat keeps the wait blocking and simple: the engine
 * talks to one seat at a time, but not always the same one.
 *
 * Frames go to the wasm bot as the bytes the engine wrote, and the answer
 * comes back as the bytes the engine reads, so no JSON is parsed here.
 */

import init, { WasmManabot } from "../wasm/wasm";
import { paceAiLabDecision } from "./aiLabPlayback";
import {
  SAB_SIZE,
  SIGNAL_PROMPT_READY,
  SIGNAL_PROMPT_ACKNOWLEDGED,
  SIGNAL_PROMPT_PART,
  SIGNAL_RESPONSE_READY,
} from "@forge-wasm/seat.js";

const HEADER_BYTES = 8;

interface SeatCommand {
  buffer: SharedArrayBuffer;
  playerSlot: string;
  /** Mirror local spectator state snapshots to the UI; the bot still owns the SAB reader. */
  mirrorState?: boolean;
  /** Present only for watch-only AI Lab games. */
  pauseControl?: SharedArrayBuffer;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function reportFailure(error: unknown): void {
  self.postMessage({
    type: "error",
    name: error instanceof Error ? error.name.slice(0, 80) : "Error",
    message: error instanceof Error ? error.message.slice(0, 1024) : "Bot worker failed",
    stack: error instanceof Error ? error.stack?.slice(0, 8192) : undefined,
  });
}

function takeFrame(signal: Int32Array, data: Uint8Array): string {
  let json = "";
  for (;;) {
    let current = Atomics.load(signal, 0);
    while (current !== SIGNAL_PROMPT_READY && current !== SIGNAL_PROMPT_PART) {
      Atomics.wait(signal, 0, current);
      current = Atomics.load(signal, 0);
    }
    const length = Atomics.load(signal, 1);
    // A copy: TextDecoder refuses a view on shared memory.
    json += decoder.decode(data.slice(0, length), { stream: current === SIGNAL_PROMPT_PART });
    Atomics.store(signal, 0, SIGNAL_PROMPT_ACKNOWLEDGED);
    Atomics.notify(signal, 0);
    if (current === SIGNAL_PROMPT_READY) return json;
  }
}

function writeFrame(signal: Int32Array, data: Uint8Array, json: string): void {
  const bytes = encoder.encode(json);
  if (bytes.length > data.length) {
    throw new Error("Manabot response exceeds the shared buffer capacity.");
  }
  data.set(bytes, 0);
  Atomics.store(signal, 1, bytes.length);
  Atomics.store(signal, 0, SIGNAL_RESPONSE_READY);
  Atomics.notify(signal, 0);
}

/** The frame's `kind`, without parsing the rest; a state frame is a whole board. */
function frameKind(json: string): string {
  const match = /^\{"kind":"([a-zA-Z]+)"/.exec(json);
  return match ? match[1] : "";
}

function play(
  buffer: SharedArrayBuffer,
  playerSlot: string,
  mirrorState: boolean,
  pauseControl?: SharedArrayBuffer,
): never {
  const signal = new Int32Array(buffer, 0, 2);
  const data = new Uint8Array(buffer, HEADER_BYTES);
  const agent = new WasmManabot();
  // The engine broadcasts a state to every seat after each change, while a
  // prompt reaches this seat only on its own decisions. Hold the newest
  // state and hand it over when a prompt arrives, so the bot parses one
  // board per decision rather than one per change.
  let pendingState: string | null = null;

  for (;;) {
    const json = takeFrame(signal, data);
    const kind = frameKind(json);
    if (kind === "state") {
      pendingState = json;
      if (mirrorState) self.postMessage({ type: "state", playerSlot, json });
      continue;
    }
    if (kind !== "prompt") continue;
    try {
      if (pendingState !== null) {
        agent.observe_frame(pendingState);
        pendingState = null;
      }
      const response = agent.answer_frame(json);
      if (response) {
        paceAiLabDecision(pauseControl);
        writeFrame(signal, data, response);
      }
    } catch (error) {
      console.error(`[Manabot] Failed to answer ${playerSlot}:`, error);
      reportFailure(error);
    }
  }
}

self.onmessage = async (event: MessageEvent<SeatCommand>) => {
  const { buffer, playerSlot, mirrorState = false, pauseControl } = event.data;
  if (!(buffer instanceof SharedArrayBuffer) || buffer.byteLength !== SAB_SIZE) {
    console.error(
      `[Manabot] ${playerSlot}: seat buffer is not a ${SAB_SIZE}-byte SharedArrayBuffer`,
    );
    reportFailure(new Error("Bot seat buffer is invalid"));
    return;
  }
  try {
    await init();
  } catch (error) {
    reportFailure(error);
    throw error;
  }
  // Never returns: the seat lives until the bridge terminates this worker.
  play(buffer, playerSlot, mirrorState, pauseControl);
};
