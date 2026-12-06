import type { Completion, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { StateField } from "@codemirror/state";
import type { Range } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";

const colors = "w u b r g c m white blue black red green colorless multicolor";
const formats =
  "standard future historic timeless gladiator pioneer modern legacy pauper vintage penny commander oathbreaker standardbrawl brawl competitivebrawl alchemy paupercommander duel oldschool premodern predh tlr";
const rarities = "common uncommon rare special mythic bonus";
const games = "paper mtgo arena";
const languages = "any en es fr de it pt ja ko ru zhs zht he la grc ar sa ph qya";
const properties =
  "alchemy atypical brawler commander companion default dfc digital duelcommander etched fetchland flip foil frenchvanilla full funny gamechanger glossy hires historic hybrid manland mdfc meld meldpart meldresult modal nonfoil oathbreaker outlaw partner party permanent phyrexian promo reprint reserved shockland spell split spotlight transform universesbeyond unique vanilla";
type QueryFilter = readonly [keys: string, description: string, example: string, values?: string];

const scryfallQueryFilters: readonly QueryFilter[] = [
  ["name", "Card name", 'name:"lightning bolt"'],
  ["color c identity id", "Color and color identity", "c:u id<=bant", colors],
  [
    "type t",
    "Card type, supertype, or subtype",
    "t:legendary t:elf",
    "artifact battle creature enchantment instant land planeswalker sorcery basic legendary snow",
  ],
  [
    "oracle o fulloracle fo",
    "Rules text; full Oracle includes reminder text",
    'o:"~ enters tapped" fo:draw',
  ],
  ["mana m devotion", "Mana cost and devotion", "m:{2/G}"],
  ["manavalue mv cmc", "Mana value", "mv<=3 mv:odd", "even odd"],
  ["produces", "Mana the card can produce", "produces=wu", "w u b r g c"],
  ["power pow toughness tou loyalty loy pt powtou defense def", "Card stats", "pow>tou"],
  ["is not", "Card or printing properties", "is:commander not:reprint", properties],
  ["has", "Presence of a card feature", "has:watermark", "indicator watermark"],
  [
    "keyword kw",
    "Keyword ability",
    "kw:flying",
    "deathtouch defender flying haste hexproof lifelink menace reach trample vigilance ward",
  ],
  ["rarity r", "Printing rarity", "r>=rare", rarities],
  [
    "set s edition e block b group g number cn",
    "Set, block, release group, or collector number",
    "s:war cn>50",
  ],
  [
    "settype st",
    "Set type",
    "st:commander",
    "core expansion draftinnovation masters funny commander promo token",
  ],
  ["format f banned restricted", "Format legality", "f:commander banned:legacy", formats],
  ["game", "Game where a printing is available", "game:paper", games],
  ["lang language", "Printing language", "lang:ja", languages],
  [
    "in",
    "Any printing in a set, set type, rarity, language, or game",
    "in:lea",
    `${rarities} ${games} ${languages}`,
  ],
  [
    "new",
    "A printing's first appearance with a feature",
    "new:art",
    "art artist flavor frame language rarity",
  ],
  ["year date", "Release year, date, or set-relative date", "date>=ori", "now today"],
  ["border", "Border color or treatment", "border:borderless", "black white silver borderless"],
  [
    "frame",
    "Frame era or effect",
    "frame:1997",
    "1993 1997 2003 2015 future legendary colorshifted tombstone enchantment",
  ],
  ["stamp", "Security stamp shape", "stamp:acorn", "oval acorn triangle arena"],
  [
    "artist a artists illustrations flavor ft watermark wm",
    "Artist, art count, flavor text, or watermark",
    'a:"vincent proce"',
  ],
  [
    "art atag arttag function otag oracletag",
    "Art and function tags from Scryfall Tagger",
    "art:squirrel function:removal",
  ],
  [
    "usd eur tix edhrec edhrecrank prints sets paperprints papersets",
    "Price, EDHREC rank, or printing and set counts",
    "usd<1 edhrec<=100 paperprints=1",
  ],
  ["cheapest", "Lowest-priced printing", "cheapest:usd", "usd eur tix"],
  ["include", "Include cards normally hidden from search", "include:extras", "extras"],
  ["cube", "Cards in a cube", "cube:vintage"],
  ["unique", "Group results by card, printing, or art", "unique:prints", "cards prints art"],
  ["direction", "Sort direction", "direction:asc", "asc desc"],
  ["display", "Results layout on Scryfall", "display:checklist", "grid checklist full text"],
  [
    "order sort",
    "Sort field",
    "order:released",
    "artist cmc color edhrec eur imageupdated name penny power rarity released review set spoiled tix toughness usd",
  ],
  [
    "prefer",
    "Prefer certain printings",
    "prefer:newest",
    "oldest newest usd-low usd-high tix-low tix-high eur-low eur-high promo default atypical universesbeyond ub notuniversesbeyond notub",
  ],
];

const queryBasics = [
  ['!"Light up the Stage"', "Use ! for an exact name and quotes for a phrase."],
  ["c:u t:instant", "Separate terms with spaces to require all of them."],
  [
    "(t:elf or t:goblin) -is:digital",
    "Use or for alternatives, parentheses to group them, and - to exclude a term.",
  ],
  [
    "mv>=3 pow!=tou",
    "Use : for a filter, or compare with =, !=, <, <=, >, and >= on fields that support them.",
  ],
  ['o:"~ enters tapped"', "Use ~ in rules text to stand for the card's own name."],
  [
    String.raw`o:/\bdraw\b/`,
    String.raw`Use /…/ for a regex in name, type, Oracle text, or flavor text. Escape a slash as \/.`,
  ],
  ["++ / @@", "Shorthand for unique:prints and unique:art, respectively."],
] as const;

export function searchScryfallQueryReference(query: string) {
  const term = query.trim().toLowerCase();
  if (!term) return { basics: queryBasics, filters: scryfallQueryFilters };

  const terms = term.replace(/(^|\s)([a-z][\w-]*:)(?=\S)/g, "$1$2 ").split(/\s+/);
  return {
    basics: queryBasics.filter(([example, description]) => {
      const text = `${example} ${description}`.toLowerCase();
      return terms.every((part) => text.includes(part));
    }),
    filters: scryfallQueryFilters.filter(([keys, description, example, values = ""]) => {
      const text = `${keys} ${description} ${example} ${values}`.toLowerCase();
      return terms.every((part) =>
        /^[a-z][\w-]*:$/.test(part)
          ? keys.split(" ").includes(part.slice(0, -1))
          : text.includes(part),
      );
    }),
  };
}

const valuesByFilter = new Map<string, Completion[]>();
const fieldOptions = scryfallQueryFilters.flatMap(([names, , , values]) => {
  const options = values?.split(" ").map((label) => ({ label })) ?? [];
  return names.split(" ").map((name) => {
    valuesByFilter.set(name, options);
    return { label: `${name}:` };
  });
});
const keyOptions = [...fieldOptions, { label: "or", apply: "or " }];
const existingOperatorOptions = fieldOptions.map(({ label }) => ({
  label,
  apply: label.slice(0, -1),
}));

const queryToken =
  /(-?)([a-z][\w-]*)(:|[<>]=?|!?=)("(?:\\[\s\S]|[^"\\])*"?|\/(?:\\[\s\S]|[^/\\])*\/?|[^\s()]*)|[!-]?"(?:\\[\s\S]|[^"\\])*"?|[()]|[^\s()]+/gi;
export const scryfallQueryMarkStyles = {
  field: { color: "var(--secondary)", fontWeight: "600" },
  operator: { color: "var(--muted-foreground)" },
  value: { fontStyle: "italic" },
} as const;

type QueryMark = keyof typeof scryfallQueryMarkStyles;

export function visitScryfallQueryMarks(
  text: string,
  mark: (from: number, to: number, kind: QueryMark) => void,
) {
  for (const match of text.matchAll(queryToken)) {
    const [token, negation, key, operator, value] = match;
    const start = match.index;
    const end = start + token.length;
    if (key && valuesByFilter.has(key.toLowerCase())) {
      const keyStart = start + negation.length;
      const operatorStart = keyStart + key.length;
      const valueStart = operatorStart + operator.length;
      if (negation) mark(start, keyStart, "operator");
      mark(keyStart, operatorStart, "field");
      mark(operatorStart, valueStart, "operator");
      if (value) mark(valueStart, end, "value");
    } else if (/^(?:or|[()]|\+\+|@@)$/i.test(token)) {
      mark(start, end, "operator");
    } else {
      const prefixed = /^[!-]/.test(token);
      if (prefixed) mark(start, start + 1, "operator");
      if (token[prefixed ? 1 : 0] === '"') {
        mark(start + Number(prefixed), end, "value");
      }
    }
  }
}

const queryMarks = {
  field: Decoration.mark({ class: "cm-scryfall-field" }),
  operator: Decoration.mark({ class: "cm-scryfall-operator" }),
  value: Decoration.mark({ class: "cm-scryfall-value" }),
};

function markQuery(text: string): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  visitScryfallQueryMarks(text, (from, to, kind) => ranges.push(queryMarks[kind].range(from, to)));
  return Decoration.set(ranges);
}

export const scryfallQueryHighlighting = StateField.define<DecorationSet>({
  create: (state) => markQuery(state.doc.toString()),
  update: (marks, transaction) =>
    transaction.docChanged ? markQuery(transaction.newDoc.toString()) : marks,
  provide: (field) => EditorView.decorations.from(field),
});

function completePrefix(
  text: string,
  from: number,
  to: number,
  pos: number,
  candidates: readonly Completion[],
): CompletionResult | null {
  const prefix = text.slice(from, pos).toLowerCase();
  const options = candidates.filter(({ label }) => label.startsWith(prefix) && label !== prefix);
  return options.length ? { from, to, options, filter: false } : null;
}

export const scryfallQueryCompletion: CompletionSource = ({ state, pos, explicit }) => {
  const text = state.doc.toString();
  for (const match of text.matchAll(queryToken)) {
    const [token, negation, key, operator, value] = match;
    const start = match.index;
    const end = start + token.length;
    if (start > pos) break;
    if (end < pos || token === "(" || token === ")") continue;
    if (key) {
      const keyStart = start + negation.length;
      const keyEnd = keyStart + key.length;
      const valueStart = keyEnd + operator.length;
      if (explicit && pos >= keyStart && pos <= keyEnd) {
        return completePrefix(text, keyStart, keyEnd, pos, existingOperatorOptions);
      }
      const options = valuesByFilter.get(key.toLowerCase());
      if (pos < valueStart || !options?.length || !/^[\w-]*$/.test(value)) return null;
      return completePrefix(text, valueStart, end, pos, options);
    }
    if (!/^-?[a-z]*$/i.test(token)) return null;
    const negated = token.startsWith("-");
    const from = start + Number(negated);
    if (pos < from || (!explicit && (pos - from < 2 || token.toLowerCase() === "or"))) return null;
    return completePrefix(text, from, end, pos, negated ? fieldOptions : keyOptions);
  }
  return explicit ? completePrefix(text, pos, pos, pos, keyOptions) : null;
};
