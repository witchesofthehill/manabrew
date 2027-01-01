import { readFileSync } from "node:fs";
import type { XmageCard, XmageGameView } from "./xmageProjection.ts";

export interface RecordedEvent {
  method: string;
  data: { gameView?: XmageGameView; message?: string; question?: string; [key: string]: unknown };
}

function load(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), "utf8"));
}

export function loadEvents(name: string): RecordedEvent[] {
  return load(name) as RecordedEvent[];
}

export function loadGameView(name: string): XmageGameView {
  return load(name) as XmageGameView;
}

export function loadCard(name: string): XmageCard {
  return load(name) as XmageCard;
}

export function lastViewOf(name: string, method?: string): XmageGameView {
  const views = loadEvents(name).flatMap((event) =>
    event.data.gameView && (!method || event.method === method) ? [event.data.gameView] : [],
  );
  const view = views[views.length - 1];
  if (!view) throw new Error(`no game view in fixture ${name}`);
  return view;
}
