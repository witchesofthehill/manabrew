import {
  fetchArchidektDeck,
  fetchArchidektResult,
  parseArchidektUrl,
  type ArchidektDeck,
  type ArchidektSearchResult,
  type RequestOptions,
} from "./archidekt";
import { fetchMoxfieldDeck, fetchMoxfieldResult, parseMoxfieldUrl } from "./moxfield";
import { BASIC_LAND_NAMES, formatRequiresCommander } from "./formats";
import { resolveDeckName } from "./deckName";
import type { DeckCard, DeckFormat } from "@/protocol/deck";
import type { EditorDeck } from "@/types/manabrew";

export type DeckSource = "archidekt" | "moxfield";

export function inferImportedFormat(cardNames: string[]): DeckFormat {
  if (cardNames.length < 90) return "standard";
  const counts = new Map<string, number>();
  for (const name of cardNames) {
    if (BASIC_LAND_NAMES.has(name)) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.values()].every((n) => n === 1) ? "commander" : "standard";
}

export interface ParsedDeckUrl {
  source: DeckSource;
  id: string;
}

export function parseDeckUrl(input: string): ParsedDeckUrl | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const mox = parseMoxfieldUrl(trimmed);
  if (mox) return { source: "moxfield", id: mox };
  const arc = parseArchidektUrl(trimmed);
  if (arc) return { source: "archidekt", id: arc };
  return null;
}

export interface ParsedDeckEntry {
  name: string;
  count: number;
  side: boolean;
  maybe: boolean;
  commander: boolean;
  companion?: boolean;
  commanderCandidate?: boolean;
  setCode?: string;
  collectorNumber?: string;
  foil?: boolean;
}

export function isDetectedCommander(entry: ParsedDeckEntry): boolean {
  return entry.commander || entry.commanderCandidate === true;
}

export function suggestedDeckName(entries: ParsedDeckEntry[]): string {
  return entries
    .filter(isDetectedCommander)
    .map((entry) => entry.name)
    .join(" / ");
}

const SIDEBOARD_LINE_REGEX = /^(side\s*board|side)\s*:?$/i;
const MAYBEBOARD_LINE_REGEX = /^(maybe\s*board|maybe|considering)\s*:?$/i;
const COMMANDER_LINE_REGEX = /^(commanders?|command(?:\s+zone)?)\s*:?$/i;
const COMPANION_LINE_REGEX = /^companion\s*:?$/i;
const MAIN_SECTION_LINE_REGEX = /^(main\s*(?:board|deck)?|deck)\s*:?$/i;
const DECK_LINE_REGEX = /^(\d+)(x?)\s+(.+)$/i;
const SET_SUFFIX_REGEX = /\s+\(([A-Za-z0-9]{2,6})\)(?:\s+(\S+))?(?:\s+(\*F\*|F))?$/i;
// Archidekt text exports decorate lines with `[Category]` and `^Label,#hex^`
// suffixes; the category is also how they mark the commander.
const LABEL_SUFFIX_REGEX = /\s+\^[^^]*\^$/;
const CATEGORY_SUFFIX_REGEX = /\s+\[([^\]]*)\]$/;
// Deckstats: `//Main` section headers, `[DKM#4] Card` set prefixes, and
// ` #!Commander` (or ` # comment`) line trailers.
const DECKSTATS_SET_PREFIX_REGEX = /^\[([^#\]]*)(?:#[^\]]*)?\]\s+/;
const COMMENT_SUFFIX_REGEX = /\s+#(.*)$/;
const FOIL_SUFFIX_REGEX = /\s+(\*F\*)$/i;
const BRACKETED_LINE_REGEX = /^\[([^\]]+)\]\s*:?$/;
const COMMENT_PREFIX_REGEX = /^\/\/\s*/;
// Headerless exports put the commander in an isolated first or trailing block.
// Only trust that shape for commander-sized lists.
const HEADERLESS_COMMANDER_MIN_MAIN = 90;

export function parseDeckListText(text: string): ParsedDeckEntry[] {
  return parseDeckListTextReview(text).entries;
}

export interface DeckListSpan {
  kind: "section" | "quantity" | "printing" | "foil" | "annotation";
  from: number;
  to: number;
  setCode?: string;
}

export interface DeckListIssue {
  line: number;
  from: number;
  to: number;
  problem: "entry" | "quantity";
}

export interface DeckListCardName {
  name: string;
  line: number;
  from: number;
  to: number;
}

type DeckListSection = "main" | "side" | "maybe" | "commander" | "companion";

export function parseDeckListTextReview(text: string, includeSyntax = false) {
  let section: DeckListSection = "main";
  let explicitCommandZone = false;
  let sawHeader = false;
  let block = 0;
  let offset = 0;
  let lineNumber = 0;
  const blockOf: number[] = [];
  const entries: ParsedDeckEntry[] = [];
  const unrecognizedLines: DeckListIssue[] = [];
  const syntax: DeckListSpan[] | undefined = includeSyntax ? [] : undefined;
  const cardNames: DeckListCardName[] = [];
  for (const sourceLine of text.split("\n")) {
    lineNumber += 1;
    const textFromStart = sourceLine.trimStart();
    const from = offset + sourceLine.length - textFromStart.length;
    offset += sourceLine.length + 1;
    const rawLine = textFromStart.trimEnd();
    if (!rawLine) {
      if (blockOf.length > 0 && blockOf[blockOf.length - 1] === block) block += 1;
      // Some exports separate the commander or companion from the main deck with a blank line.
      if ((section === "commander" && !explicitCommandZone) || section === "companion") {
        section = "main";
      }
      continue;
    }
    const comment = COMMENT_PREFIX_REGEX.exec(rawLine);
    const uncommented = comment ? rawLine.slice(comment[0].length) : rawLine;
    const bracketed = BRACKETED_LINE_REGEX.exec(uncommented);
    const line = bracketed?.[1] ?? uncommented;
    let header: DeckListSection | undefined;
    if (SIDEBOARD_LINE_REGEX.test(line)) header = "side";
    else if (MAYBEBOARD_LINE_REGEX.test(line)) header = "maybe";
    else if (COMMANDER_LINE_REGEX.test(line)) header = "commander";
    else if (COMPANION_LINE_REGEX.test(line)) header = "companion";
    else if (MAIN_SECTION_LINE_REGEX.test(line)) header = "main";
    if (header) {
      section = header;
      explicitCommandZone = header === "commander" && /^command\s+zone\s*:?$/i.test(line);
      sawHeader = true;
    }
    if (header || comment) {
      syntax?.push({ kind: header ? "section" : "annotation", from, to: from + rawLine.length });
      continue;
    }

    const nameRange = includeSyntax ? { from: 0, to: 0 } : undefined;
    const entry = parseDeckEntry(line, section, from + (bracketed ? 1 : 0), syntax, nameRange);
    if (typeof entry === "string") {
      unrecognizedLines.push({
        line: lineNumber,
        from,
        to: from + rawLine.length,
        problem: entry,
      });
      continue;
    }
    if (nameRange) cardNames.push({ name: entry.name, line: lineNumber, ...nameRange });
    blockOf.push(block);
    entries.push(entry);
  }
  markHeaderlessCommanderBlock(entries, blockOf, sawHeader);
  return { entries, unrecognizedLines, hasSections: sawHeader, syntax, cardNames };
}

export function deckListCardAtLine(source: string) {
  const line = source.trim();
  const bracketed = BRACKETED_LINE_REGEX.exec(line);
  const from = source.length - source.trimStart().length + (bracketed ? 1 : 0);
  const range = { from: 0, to: 0 };
  const entry = parseDeckEntry(bracketed?.[1] ?? line, "main", from, undefined, range);
  return typeof entry === "string" ? null : { entry, ...range };
}

export function deckListCardNameRange(source: string, cursor: number) {
  const card = deckListCardAtLine(source);
  return card && cursor > card.from && cursor <= card.to ? { from: card.from, to: card.to } : null;
}

function parseDeckEntry(
  line: string,
  section: DeckListSection,
  from: number,
  syntax: DeckListSpan[] | undefined,
  nameRange?: { from: number; to: number },
): ParsedDeckEntry | DeckListIssue["problem"] {
  const match = DECK_LINE_REGEX.exec(line);
  if (!match) return "entry";
  const count = Number(match[1]);
  if (!Number.isSafeInteger(count) || count <= 0) return "quantity";

  const body = match[3].trimStart();
  const bodyFrom = from + line.length - body.length;
  let rest = body.trimEnd();
  const comment = COMMENT_SUFFIX_REGEX.exec(rest);
  if (comment) rest = rest.slice(0, comment.index);
  const prefix = DECKSTATS_SET_PREFIX_REGEX.exec(rest);
  const restFrom = bodyFrom + (prefix?.[0].length ?? 0);
  if (prefix) rest = rest.slice(prefix[0].length);
  const label = LABEL_SUFFIX_REGEX.exec(rest);
  if (label) rest = rest.slice(0, label.index);
  const category = CATEGORY_SUFFIX_REGEX.exec(rest);
  if (category) rest = rest.slice(0, category.index);
  rest = rest.trimEnd();
  const foilSuffix = FOIL_SUFFIX_REGEX.exec(rest);
  if (foilSuffix) rest = rest.slice(0, foilSuffix.index);
  const printing = SET_SUFFIX_REGEX.exec(rest);
  const name = (printing ? rest.slice(0, printing.index) : rest).trim();
  if (!name) return "entry";
  if (nameRange) {
    nameRange.from = restFrom;
    nameRange.to = restFrom + name.length;
  }

  if (syntax) {
    syntax.push({ kind: "quantity", from, to: from + match[1].length + match[2].length });
    if (prefix) appendDeckSpan(syntax, "printing", bodyFrom, prefix);
    if (printing) appendDeckSpan(syntax, "printing", restFrom, printing, printing[3]);
    if (printing?.[3]) {
      const to = restFrom + printing.index + printing[0].length;
      syntax.push({ kind: "foil", from: to - printing[3].length, to });
    }
    if (foilSuffix) appendDeckSpan(syntax, "foil", restFrom, foilSuffix);
    if (category) appendDeckSpan(syntax, "annotation", restFrom, category);
    if (label) appendDeckSpan(syntax, "annotation", restFrom, label);
    if (comment) appendDeckSpan(syntax, "annotation", bodyFrom, comment);
  }

  const categories = (category?.[1] ?? "").toLowerCase().split(",");
  const inCategory = (prefix: string) =>
    categories.some((value) => value.trimStart().startsWith(prefix));
  return {
    count,
    name,
    side: section === "side" || inCategory("sideboard"),
    companion: section === "companion",
    maybe: section === "maybe" || inCategory("maybeboard") || inCategory("considering"),
    commander:
      section === "commander" ||
      inCategory("commander") ||
      /^!?\s*commander/i.test(comment?.[1].trim() ?? ""),
    setCode: printing?.[1]?.toLowerCase(),
    collectorNumber: printing?.[2],
    foil: foilSuffix || printing?.[3] ? true : undefined,
  };
}

function appendDeckSpan(
  syntax: DeckListSpan[],
  kind: DeckListSpan["kind"],
  from: number,
  match: RegExpExecArray,
  omitSuffix = "",
) {
  const token = match[0];
  const start = from + match.index;
  const span: DeckListSpan = {
    kind,
    from: start + token.length - token.trimStart().length,
    to: start + token.slice(0, token.length - omitSuffix.length).trimEnd().length,
  };
  if (kind === "printing" && match[1]) span.setCode = match[1].toLowerCase();
  syntax.push(span);
}

function markHeaderlessCommanderBlock(
  entries: ParsedDeckEntry[],
  blockOf: number[],
  sawHeader: boolean,
): void {
  if (sawHeader || entries.some((e) => e.commander || e.side || e.maybe)) return;
  const lastBlock = blockOf.at(-1);
  if (lastBlock === undefined) return;
  if (lastBlock === 0) {
    const total = entries.reduce((sum, entry) => sum + entry.count, 0);
    if (total === 100 && entries[0]?.count === 1) entries[0].commanderCandidate = true;
    return;
  }
  for (const candidateBlock of [lastBlock, 0]) {
    const candidate = entries.filter((_, index) => blockOf[index] === candidateBlock);
    const mainCount = entries.reduce(
      (sum, entry, index) => (blockOf[index] === candidateBlock ? sum : sum + entry.count),
      0,
    );
    if (
      candidate.length >= 1 &&
      candidate.length <= 2 &&
      candidate.every((entry) => entry.count === 1) &&
      mainCount >= HEADERLESS_COMMANDER_MIN_MAIN
    ) {
      for (const entry of candidate) entry.commander = true;
      return;
    }
  }
}

export interface ResolvedDeckImportSections {
  cards: DeckCard[];
  sideboard: DeckCard[];
  maybeboard: DeckCard[];
  commanders: DeckCard[];
  companion?: DeckCard;
}

export function mergeDeckImportIntoDeck(
  deck: EditorDeck,
  sections: ResolvedDeckImportSections,
): EditorDeck {
  if (sections.companion && deck.companion) {
    throw new Error("This deck already has a companion. Remove it before adding another.");
  }
  const hasCommanders = (deck.commanders?.length ?? 0) > 0;
  const importsCommanders = sections.commanders.length > 0;
  const format =
    importsCommanders && !formatRequiresCommander(deck.format) ? "commander" : deck.format;
  const keepsImportedCommanders = formatRequiresCommander(format) && !hasCommanders;
  const commanders = keepsImportedCommanders ? sections.commanders : (deck.commanders ?? []);
  const importedMain = keepsImportedCommanders
    ? sections.cards
    : [...sections.cards, ...sections.commanders];
  return {
    ...deck,
    name: resolveDeckName(deck.name, commanders),
    format,
    cards: [...deck.cards, ...importedMain],
    sideboard: [...deck.sideboard, ...sections.sideboard],
    maybeboard: [...(deck.maybeboard ?? []), ...sections.maybeboard],
    commanders,
    companion: sections.companion ?? deck.companion,
  };
}

export function replaceDeckSectionsWithImport(
  deck: EditorDeck,
  sections: ResolvedDeckImportSections,
): EditorDeck {
  const importsCommanders = sections.commanders.length > 0;
  const format =
    importsCommanders && !formatRequiresCommander(deck.format) ? "commander" : deck.format;
  const keepsCommanders = formatRequiresCommander(format);
  const commanders = keepsCommanders ? sections.commanders : [];
  return {
    ...deck,
    name: resolveDeckName(deck.name, commanders),
    format,
    cards: keepsCommanders ? sections.cards : [...sections.cards, ...sections.commanders],
    sideboard: sections.sideboard,
    maybeboard: sections.maybeboard,
    commanders,
    companion: sections.companion ?? deck.companion,
  };
}

export function deckImportEntryZone(entry: ParsedDeckEntry): DeckListSection {
  if (entry.companion) return "companion";
  if (isDetectedCommander(entry)) return "commander";
  if (entry.side) return "side";
  if (entry.maybe) return "maybe";
  return "main";
}

export async function fetchDeckBySource(
  source: DeckSource,
  id: string,
  opts: RequestOptions = {},
): Promise<ArchidektDeck> {
  switch (source) {
    case "archidekt":
      return fetchArchidektDeck(id, opts);
    case "moxfield":
      return fetchMoxfieldDeck(id, opts);
  }
}

export async function fetchResultBySource(
  source: DeckSource,
  id: string,
  opts: RequestOptions = {},
): Promise<ArchidektSearchResult> {
  switch (source) {
    case "archidekt":
      return fetchArchidektResult(id, opts);
    case "moxfield":
      return fetchMoxfieldResult(id, opts);
  }
}
