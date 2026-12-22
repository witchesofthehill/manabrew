import { readFileSync } from "node:fs";
import type { XmageGameView } from "./xmageProjection";

export interface RecordedEvent {
  seq: number;
  method: string;
  objectId: string | null;
  data: { gameView?: XmageGameView; message?: string; question?: string; [key: string]: unknown };
}

export interface RecordedResponse {
  afterSeq: number;
  action: string;
  args: { gameId?: string; value?: unknown };
}

export interface RecordedCallbacks {
  opening: RecordedEvent[];
  events: RecordedEvent[];
  responses: RecordedResponse[];
}

export function loadCallbacks(name: string): RecordedCallbacks {
  return JSON.parse(
    readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), "utf8"),
  ) as RecordedCallbacks;
}

export function loadGameView(name: string): XmageGameView {
  const fixture = JSON.parse(
    readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), "utf8"),
  ) as {
    gameView: XmageGameView;
  };
  return fixture.gameView;
}

export function lastViewOf(name: string, method?: string): XmageGameView {
  const all = loadCallbacks(name);
  const withView = [...all.opening, ...all.events].filter(
    (event) => event.data.gameView && (!method || event.method === method),
  );
  const view = withView[withView.length - 1]?.data.gameView;
  if (!view) throw new Error(`no game view in fixture ${name}`);
  return view;
}

export function viewAtMessage(name: string, message: string): XmageGameView {
  const all = loadCallbacks(name);
  const event = [...all.opening, ...all.events].find(
    (e) => e.data.gameView && String(e.data.message ?? "").includes(message),
  );
  if (!event?.data.gameView) throw new Error(`no ${message} view in fixture ${name}`);
  return event.data.gameView;
}
