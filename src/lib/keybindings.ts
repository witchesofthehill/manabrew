export interface KeyCombo {
  key: string;
  mod?: boolean;
  meta?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}
export interface KeybindingDef {
  id: string;
  label: string;
  category: string;
  defaultCombo: KeyCombo;
  defaultCode?: string;
  allowInEditable?: boolean | string;
}

const virtualTextInputOwners = new Set<object>();

export function setVirtualTextInputActive(owner: object, active: boolean): void {
  if (active) virtualTextInputOwners.add(owner);
  else virtualTextInputOwners.delete(owner);
}

export function hasActiveVirtualTextInput(): boolean {
  return virtualTextInputOwners.size > 0;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function defineKeybindings<const T extends readonly KeybindingDef[]>(
  definitions: T,
): readonly (T[number] & KeybindingDef)[] {
  return definitions;
}

export const SCRYFALL_QUERY_EDITOR = "[data-scryfall-query-editor]";

export const KEYBINDINGS = defineKeybindings([
  {
    id: "nav-prev-page",
    label: `Previous page`,
    category: "Navigation",
    defaultCombo: { key: "arrowup", alt: true },
  },
  {
    id: "nav-next-page",
    label: `Next page`,
    category: "Navigation",
    defaultCombo: { key: "arrowdown", alt: true },
  },
  {
    id: "go-back",
    label: `Go back in My Decks`,
    category: "Navigation",
    defaultCombo: { key: "arrowleft", alt: true },
  },
  {
    id: "deck-editor-focus-filter",
    label: `Focus Filter deck`,
    category: "Deck editor",
    defaultCombo: { key: "f", mod: true },
  },
  {
    id: "deck-editor-toggle-search",
    label: `Toggle Browse cards`,
    category: "Card search",
    defaultCombo: { key: "s", alt: true },
  },
  {
    id: "deck-editor-toggle-preview",
    label: `Toggle preview panel`,
    category: "Card search",
    defaultCombo: { key: "p", alt: true },
  },
  {
    id: "deck-editor-save",
    label: `Save deck`,
    category: "Deck editor",
    defaultCombo: { key: "s", mod: true },
  },
  {
    id: "deck-editor-export",
    label: `Export deck`,
    category: "Deck editor",
    defaultCombo: { key: "e", mod: true },
  },
  {
    id: "deck-editor-undo",
    label: `Undo deck edit`,
    category: "Deck editor",
    defaultCombo: { key: "z", mod: true },
  },
  {
    id: "deck-editor-redo",
    label: `Redo deck edit`,
    category: "Deck editor",
    defaultCombo: { key: "z", mod: true, shift: true },
  },
  {
    id: "deck-editor-command-palette",
    label: `Open deck command palette`,
    category: "Deck editor",
    defaultCombo: { key: "p", mod: true, shift: true },
    allowInEditable: true,
  },
  {
    id: "deck-editor-collapse-sections",
    label: `Collapse all deck sections`,
    category: "Deck editor",
    defaultCombo: { key: "-", alt: true, shift: true },
    defaultCode: "Minus",
  },
  {
    id: "deck-editor-expand-sections",
    label: `Expand all deck sections`,
    category: "Deck editor",
    defaultCombo: { key: "=", alt: true, shift: true },
    defaultCode: "Equal",
  },
  {
    id: "deck-editor-next-section",
    label: `Jump to next editor section`,
    category: "Deck editor",
    defaultCombo: { key: "3", alt: true },
  },
  {
    id: "deck-editor-tag-selection",
    label: `Tag selected cards`,
    category: "Deck editor",
    defaultCombo: { key: "t" },
  },
  {
    id: "deck-editor-select-all",
    label: `Select all deck cards`,
    category: "Deck editor",
    defaultCombo: { key: "a", mod: true },
  },
  {
    id: "deck-editor-copy-selection",
    label: `Copy selected cards`,
    category: "Deck editor",
    defaultCombo: { key: "c", mod: true },
  },
  {
    id: "deck-editor-paste-cards",
    label: `Paste cards into deck`,
    category: "Deck editor",
    defaultCombo: { key: "v", mod: true },
  },
  {
    id: "deck-editor-remove-selection",
    label: `Remove selected cards`,
    category: "Deck editor",
    defaultCombo: { key: "delete" },
  },
  {
    id: "deck-editor-move-main",
    label: `Move selected cards to main deck`,
    category: "Deck editor",
    defaultCombo: { key: "m" },
  },
  {
    id: "deck-editor-move-side",
    label: `Move selected cards to sideboard`,
    category: "Deck editor",
    defaultCombo: { key: "s" },
  },
  {
    id: "deck-editor-move-maybe",
    label: `Move selected cards to maybeboard`,
    category: "Deck editor",
    defaultCombo: { key: "b" },
  },
  {
    id: "deck-editor-remove-one-selection",
    label: `Remove one copy of selected cards`,
    category: "Deck editor",
    defaultCombo: { key: "-" },
  },
  {
    id: "deck-editor-add-one-selection",
    label: `Add one copy of selected cards`,
    category: "Deck editor",
    defaultCombo: { key: "=" },
  },
  {
    id: "open-settings",
    label: `Open preferences / board settings`,
    category: "Navigation",
    defaultCombo: { key: ",", mod: true },
  },
  {
    id: "show-shortcuts",
    label: `Show keyboard shortcuts`,
    category: "Help",
    defaultCombo: { key: "?", shift: true },
    allowInEditable: SCRYFALL_QUERY_EDITOR,
  },
  {
    id: "card-search-focus",
    label: `Focus search`,
    category: "Card search",
    defaultCombo: { key: "/" },
  },
  {
    id: "flip-card",
    label: `Flip double-faced card (preview / hand)`,
    category: "Game",
    defaultCombo: { key: "f" },
  },
  {
    id: "toggle-card-view",
    label: `Toggle card rules / printed view`,
    category: "Game",
    defaultCombo: { key: "r" },
  },
  {
    id: "toggle-ignore-card",
    label: `Ignore / restore hovered card for autopass`,
    category: "Game",
    defaultCombo: { key: "d" },
  },
  {
    id: "preview-prev-action",
    label: `Previous preview action`,
    category: "Game",
    defaultCombo: { key: "arrowup" },
  },
  {
    id: "preview-next-action",
    label: `Next preview action`,
    category: "Game",
    defaultCombo: { key: "arrowdown" },
  },
  {
    id: "preview-activate-action",
    label: `Activate focused preview action`,
    category: "Game",
    defaultCombo: { key: "enter" },
  },
  {
    id: "preview-dismiss",
    label: `Close card preview`,
    category: "Game",
    defaultCombo: { key: "escape" },
  },
  {
    id: "pass-priority",
    label: `Pass priority / confirm`,
    category: "Battlefield",
    defaultCombo: { key: " " },
  },
  {
    id: "pass-end-of-turn",
    label: `Pass until end of turn / resolve stack`,
    category: "Battlefield",
    defaultCombo: { key: " ", shift: true },
  },
  {
    id: "toggle-stack",
    label: `Collapse / expand the stack`,
    category: "Battlefield",
    defaultCombo: { key: "s", mod: true },
  },
  {
    id: "open-graveyard",
    label: "Open your graveyard",
    category: "Battlefield",
    defaultCombo: { key: "g" },
  },
  {
    id: "open-exile",
    label: "Open your exile",
    category: "Battlefield",
    defaultCombo: { key: "x" },
  },
  {
    id: "toggle-combat-breakdown",
    label: "Toggle combat breakdown",
    category: "Battlefield",
    defaultCombo: { key: "c" },
  },
  {
    id: "toggle-priority-mode",
    label: `Toggle autopass / full control`,
    category: "Battlefield",
    defaultCombo: { key: "tab" },
  },
  {
    id: "cycle-hand-order",
    label: `Cycle hand order`,
    category: "Battlefield",
    defaultCombo: { key: "h", shift: true },
  },
  {
    id: "focus-next-field",
    label: `Focus next opponent field`,
    category: "Battlefield",
    defaultCombo: { key: "]" },
  },
  {
    id: "focus-prev-field",
    label: `Focus previous opponent field`,
    category: "Battlefield",
    defaultCombo: { key: "[" },
  },
  ...(import.meta.env.DEV
    ? [
        {
          id: "toggle-dev-panel",
          label: `Toggle the dev panel`,
          category: "Battlefield",
          defaultCombo: { key: "d", mod: true, shift: true },
          allowInEditable: true,
        } satisfies KeybindingDef,
      ]
    : []),
  {
    id: "toggle-fullscreen",
    label: `Toggle fullscreen`,
    category: "Battlefield",
    defaultCombo: { key: "f", mod: true },
  },
]);

export type KeybindingId = (typeof KEYBINDINGS)[number]["id"];

export const IS_APPLE =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
export function normalizeCombo(c: KeyCombo): KeyCombo {
  if (!c.mod) return c;
  return IS_APPLE ? { ...c, mod: undefined, meta: true } : { ...c, mod: undefined, ctrl: true };
}
export function comboFromEvent(e: KeyboardEvent): KeyCombo | null {
  // Derive the key from the physical `code` so it stays stable when Option/Alt
  // produces a different character on macOS (Option+P → "π").
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) {
    key = e.code.slice(3).toLowerCase();
  } else if (/^Digit[0-9]$/.test(e.code)) {
    key = e.code.slice(5);
  } else {
    key = e.key.toLowerCase();
  }
  if (key === "control" || key === "meta" || key === "alt" || key === "shift") return null;
  return { key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey };
}
export function combosMatch(a: KeyCombo, b: KeyCombo): boolean {
  const na = normalizeCombo(a);
  const nb = normalizeCombo(b);
  return (
    na.key === nb.key &&
    !!na.meta === !!nb.meta &&
    !!na.ctrl === !!nb.ctrl &&
    !!na.alt === !!nb.alt &&
    !!na.shift === !!nb.shift
  );
}
const KEY_LABELS: Record<string, string> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  get " "() {
    return `Space`;
  },
  escape: `Esc`,
  enter: "↵",
};
function keyLabel(key: string): string {
  if (KEY_LABELS[key]) return KEY_LABELS[key];
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}
const KEY_SYMBOLS: Record<string, string> = {
  " ": "␣",
  enter: "↵",
  tab: "⇥",
  escape: "⎋",
};
export function comboSymbols(combo: KeyCombo): string {
  const c = normalizeCombo(combo);
  const parts: string[] = [];
  if (c.ctrl) parts.push("⌃");
  if (c.alt) parts.push("⌥");
  if (c.shift) parts.push("⇧");
  if (c.meta) parts.push("⌘");
  parts.push(KEY_SYMBOLS[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key));
  return parts.join("");
}
export function formatCombo(combo: KeyCombo): string {
  const c = normalizeCombo(combo);
  const mods: string[] = [];
  if (c.ctrl) mods.push(IS_APPLE ? "⌃" : "Ctrl");
  if (c.alt) mods.push(IS_APPLE ? "⌥" : "Alt");
  if (c.shift) mods.push(IS_APPLE ? "⇧" : "Shift");
  if (c.meta) mods.push(IS_APPLE ? "⌘" : "Super");
  return [...mods, keyLabel(c.key)].join(IS_APPLE ? " " : "+");
}
