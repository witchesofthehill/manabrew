import { create } from "zustand";
import { devtools } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";
import {
  autocompleteCardNames,
  fetchCardsBySet,
  fetchCardByFuzzyName,
  fetchCardCollection,
  fetchImageBlobData,
  fetchPrintsByOracleIds,
  fetchImageElement,
  fetchSets,
  getCardById,
  getCardByName,
  getCardBySetAndNumber,
  getLocalizedCardPrinting,
  getRulings,
  searchCards,
  scryfallCardKey,
} from "@/api/scryfall";
import { CardNotFoundError } from "@/api/scryfallBatch";
import { canUseCardAssetWorker, decodeCardBlobOffThread } from "@/lib/cardAssetWorker";
import { waitForInteractionQuiet } from "@/lib/interactionQuiet";
import { getPlatformType } from "@/platform";
import { clearScryfallImageCache } from "@/lib/scryfallImageSource";
import type {
  ScryfallCard,
  ScryfallImageUris,
  ScryfallRulingsResponse,
  ScryfallListResponse,
  ScryfallSet,
} from "@/types/scryfall";
import type { DeckCard } from "@/protocol/deck";
import { CanvasSource, ImageSource, Texture } from "pixi.js";
import { CARD_RADIUS, CARD_W } from "@/components/game/game.constants";
import { useEffect, useState } from "react";
import { frontFaceName, scryfallToDeckCard } from "@/lib/scryfall.utils";
import { cardFaceImageUris, localizedDeckCardImageUris } from "@/lib/cardImage";
import { DEFAULT_SCRYFALL_LANGUAGE, type ScryfallLanguage } from "@/i18n/locales";
import {
  localizedCardDetailsCache,
  localizedCardDetailsKey,
  type LocalizedCardDetails,
} from "@/lib/localizedCardDetails";
import { shouldLocalizeScryfallSearchResults } from "@/lib/scryfallSearch";
import { installedCardRecord } from "@/lib/cardGlintAssetCache";

export interface ScryfallCardLookup {
  id?: string;
  name?: string;
  setCode?: string;
  collectorNumber?: string;
  cardNumber?: string;
}

export interface LocalizedCardLookup {
  oracleId?: string;
  name?: string;
  setCode: string;
  collectorNumber: string;
}

type CardEntry = {
  info: ScryfallCard;
  imageInfo?: ScryfallCard;
  imageResolved?: boolean;
  texture: Texture;
  uris: ScryfallImageUris;
};

type CardTextureVariant = "full" | "art";

interface TokenArchive {
  schemaVersion: number;
  cardTokenScripts?: Record<string, string[]>;
  tokenScriptPrintIds?: Record<string, string[]>;
  tokens: DeckCard[];
}

interface TokenArchiveIndex {
  tokens: DeckCard[];
  byId: Map<string, DeckCard>;
  byOracleId: Map<string, DeckCard[]>;
  byTokenScript: Map<string, DeckCard[]>;
  tokenScriptsById: Map<string, string[]>;
  byExactSetAndNumber: Map<string, DeckCard>;
  bySetAndNumber: Map<string, DeckCard>;
  byName: Map<string, DeckCard>;
  cardTokenScripts: Record<string, string[]>;
}

export interface ScryfallEntry {
  card?: CardEntry;
  pendingPromise?: Promise<CardEntry>;
}

interface ScryfallState {
  locale: ScryfallLanguage;
  setLocale: (locale: ScryfallLanguage) => void;
  _fetchCardLookup: (lookup: ScryfallCardLookup) => Promise<CardEntry>;
  cards: Record<string, ScryfallEntry>;
  sets: ScryfallSet[];
  hydratedSets: Record<string, true>;
  getCard: (lookup: ScryfallCardLookup) => Promise<CardEntry>;
  getCardTexture: (
    card: DeckCard,
    variant?: CardTextureVariant,
    faceIndex?: 0 | 1,
  ) => Promise<Texture>;
  updatePrinting: (card: ScryfallCard) => CardEntry;
  invalidateCard: (name: string) => void;
  clearImageCaches: () => void;
  getRulings: (card: {
    rulings_uri: string;
    oracle_id?: string;
  }) => Promise<ScryfallRulingsResponse>;
  getPrintings: (
    lookups: ScryfallCardLookup[],
    onProgress?: (completed: number, total: number) => void,
    signal?: AbortSignal,
  ) => Promise<Map<string, ScryfallCard[]>>;
  fetchCardCollection: (
    cards: { name: string; setCode?: string; collectorNumber?: string }[],
    signal?: AbortSignal,
  ) => Promise<Map<string, ScryfallCard>>;
  getLocalizedCardDetails: (
    cards: LocalizedCardLookup[],
    locale?: ScryfallLanguage,
  ) => Promise<Map<string, LocalizedCardDetails | null>>;
  setActiveLocalizedCards: (cards: LocalizedCardLookup[], locale?: ScryfallLanguage) => void;
  fetchCardByFuzzyName: (name: string) => Promise<ScryfallCard>;
  autocompleteCardNames: (query: string, signal: AbortSignal) => Promise<string[]>;
  searchCards: (
    query: string,
    page?: number,
    order?: string,
    dir?: string,
    offlineNameQuery?: string,
    preservePrinting?: boolean,
  ) => Promise<ScryfallListResponse>;
  fetchCardsBySet: (setCode: string) => Promise<ScryfallCard[]>;
  fetchSets: () => Promise<ScryfallSet[]>;

  prefetchSet: (setCode: string) => Promise<void>;
}

export function cardKey(lookup: ScryfallCardLookup): string {
  const set = lookup.setCode?.toLowerCase();
  const cn = (lookup.collectorNumber ?? lookup.cardNumber)?.toLowerCase();
  if (set && cn) return `set:${set}::cn:${cn}`;
  if (lookup.name) return `name:${lookup.name.toLowerCase()}`;
  if (lookup.id) return `id:${lookup.id}`;
  throw new Error("cardKey requires setCode+collectorNumber, name, or id");
}

function mirrorCardKeys(entry: ScryfallEntry): string[] {
  const info = entry.card?.info;
  if (!info) return [];
  const keys: string[] = info.id ? [cardKey({ id: info.id })] : [];
  if (info.set && info.collector_number) {
    keys.push(cardKey({ setCode: info.set, collectorNumber: info.collector_number }));
  }
  const isToken = info.layout?.includes("token");
  if (!isToken && info.name) {
    keys.push(cardKey({ name: info.name }));
    for (const face of info.card_faces ?? []) {
      if (face.name) keys.push(cardKey({ name: face.name }));
    }
  }
  return keys;
}

export function peekCardEntry(
  bucket: Record<string, ScryfallEntry>,
  lookup: ScryfallCardLookup,
): CardEntry | null {
  try {
    const entry = bucket[cardKey(lookup)]?.card ?? null;
    if (!entry) return null;
    if (entry.info.image_status === "placeholder" && !entry.imageResolved) return null;
    return entry;
  } catch {
    return null;
  }
}

export function peekCard(
  bucket: Record<string, ScryfallEntry>,
  lookup: ScryfallCardLookup,
): ScryfallCard | null {
  try {
    return bucket[cardKey(lookup)]?.card?.info ?? null;
  } catch {
    return null;
  }
}

type LocalizedPrintingFallback = "same-printing" | "any-printing";

async function localizeScryfallCard(
  card: ScryfallCard,
  language: ScryfallLanguage,
  fallback: LocalizedPrintingFallback,
): Promise<ScryfallCard> {
  const matchingPrinting = await getLocalizedCardPrinting(card, language);
  if (
    matchingPrinting.lang === language ||
    language === DEFAULT_SCRYFALL_LANGUAGE ||
    fallback === "same-printing"
  ) {
    return matchingPrinting;
  }

  try {
    const localized = await fetchPrintsByOracleIds(
      [card.oracle_id],
      undefined,
      undefined,
      language,
    );
    return localized.get(card.oracle_id)?.[0] ?? card;
  } catch {
    return card;
  }
}

async function fetchScryfallCard(
  lookup: ScryfallCardLookup,
  language: ScryfallLanguage,
): Promise<ScryfallCard> {
  let card: ScryfallCard;
  let fallback: LocalizedPrintingFallback = "any-printing";
  if (lookup.id) {
    card = await getCardById(lookup.id);
    fallback = "same-printing";
  } else {
    const cn = lookup.collectorNumber ?? lookup.cardNumber;
    if (lookup.setCode && cn) {
      try {
        card = await getCardBySetAndNumber(lookup.setCode, cn);
        fallback = "same-printing";
      } catch (error) {
        if (!lookup.name || !(error instanceof CardNotFoundError)) throw error;
        card = await getCardByName(lookup.name);
      }
    } else {
      if (!lookup.name) {
        throw new Error("Scryfall lookup requires a name or id");
      }
      if (lookup.setCode) {
        try {
          card = await getCardByName(lookup.name, lookup.setCode);
          fallback = "same-printing";
        } catch {
          card = await getCardByName(lookup.name);
        }
      } else {
        card = await getCardByName(lookup.name);
      }
    }
  }

  return localizeScryfallCard(card, language, fallback);
}

async function localizeScryfallCards(
  cards: ScryfallCard[],
  language: ScryfallLanguage,
  preservePrinting: (card: ScryfallCard, index: number) => boolean,
  signal?: AbortSignal,
): Promise<ScryfallCard[]> {
  if (language === DEFAULT_SCRYFALL_LANGUAGE || cards.length === 0) return cards;
  try {
    const localized = await fetchPrintsByOracleIds(
      cards.map((card) => card.oracle_id),
      undefined,
      signal,
      language,
    );
    return cards.map((card, index) => {
      const candidates = localized.get(card.oracle_id) ?? [];
      const matchingPrinting = candidates.find(
        (candidate) =>
          candidate.set === card.set && candidate.collector_number === card.collector_number,
      );
      return matchingPrinting ?? (preservePrinting(card, index) ? card : candidates[0]) ?? card;
    });
  } catch {
    return cards;
  }
}

function normalizeTokenId(id: string): string {
  return id.startsWith("token:") ? id.slice("token:".length) : id;
}

function forgeTokenSetCode(setCode: string): string | null {
  const normalized = setCode.toLowerCase();
  return normalized.startsWith("t") && normalized.length > 1 ? normalized.slice(1) : null;
}

let tokenArchivePromise: Promise<TokenArchiveIndex> | null = null;
let loadedTokenArchive: TokenArchiveIndex | null = null;
const printingsByOracleId = new Map<string, ScryfallCard[]>();

async function loadTokenArchive(): Promise<TokenArchiveIndex> {
  tokenArchivePromise ??= fetch("/token_archive.json")
    .then((response) => {
      if (!response.ok) throw new Error(`Failed to load token archive: ${response.status}`);
      return response.json() as Promise<TokenArchive>;
    })
    .then((archive) => {
      const tokens = archive.tokens.map((t) => ({
        ...t,
        imageLanguage: t.imageLanguage ?? DEFAULT_SCRYFALL_LANGUAGE,
        identity: { ...t.identity, name: frontFaceName(t.identity.name) },
      }));
      const byId = new Map<string, DeckCard>();
      const byOracleId = new Map<string, DeckCard[]>();
      const byTokenScript = new Map<string, DeckCard[]>();
      const tokenScriptsById = new Map<string, string[]>();
      const byExactSetAndNumber = new Map<string, DeckCard>();
      const bySetAndNumber = new Map<string, DeckCard>();
      const byName = new Map<string, DeckCard>();
      for (const token of tokens) {
        const { id, oracleId, setCode, cardNumber, name } = token.identity;
        byId.set(id, token);
        byId.set(normalizeTokenId(id), token);
        if (oracleId) {
          const prints = byOracleId.get(oracleId) ?? [];
          if (
            token.imageLanguage === DEFAULT_SCRYFALL_LANGUAGE &&
            prints[0]?.imageLanguage !== DEFAULT_SCRYFALL_LANGUAGE
          ) {
            prints.unshift(token);
          } else {
            prints.push(token);
          }
          byOracleId.set(oracleId, prints);
        }
        const exactKey = cardKey({ setCode, collectorNumber: cardNumber });
        if (
          !byExactSetAndNumber.has(exactKey) ||
          token.imageLanguage === DEFAULT_SCRYFALL_LANGUAGE
        ) {
          byExactSetAndNumber.set(exactKey, token);
          bySetAndNumber.set(exactKey, token);
        }
        const forgeSetCode = forgeTokenSetCode(setCode);
        if (forgeSetCode) {
          const forgeKey = cardKey({ setCode: forgeSetCode, collectorNumber: cardNumber });
          if (!bySetAndNumber.has(forgeKey)) bySetAndNumber.set(forgeKey, token);
        }
        const lower = name.toLowerCase();
        const named = byName.get(lower);
        if (
          !named ||
          (named.imageLanguage !== DEFAULT_SCRYFALL_LANGUAGE &&
            token.imageLanguage === DEFAULT_SCRYFALL_LANGUAGE)
        ) {
          byName.set(lower, token);
          byName.set(`${lower} token`, token);
        }
      }
      for (const [tokenScript, ids] of Object.entries(archive.tokenScriptPrintIds ?? {})) {
        const prints = ids.flatMap((id) => {
          const token = byId.get(id);
          const scripts = tokenScriptsById.get(id) ?? [];
          scripts.push(tokenScript);
          tokenScriptsById.set(id, scripts);
          tokenScriptsById.set(`token:${id}`, scripts);
          return token ? [{ ...token, identity: { ...token.identity, tokenScript } }] : [];
        });
        const englishIndex = prints.findIndex(
          (print) => print.imageLanguage === DEFAULT_SCRYFALL_LANGUAGE,
        );
        if (englishIndex > 0) prints.unshift(...prints.splice(englishIndex, 1));
        if (prints.length > 0) byTokenScript.set(tokenScript, prints);
      }
      const index = {
        tokens,
        byId,
        byOracleId,
        byTokenScript,
        tokenScriptsById,
        byExactSetAndNumber,
        bySetAndNumber,
        byName,
        cardTokenScripts: archive.cardTokenScripts ?? {},
      };
      loadedTokenArchive = index;
      return index;
    });
  return tokenArchivePromise;
}

export async function prefetchTokenArchive() {
  return loadTokenArchive().then(() => undefined);
}

export function peekAllArchivedTokens(): DeckCard[] {
  if (!loadedTokenArchive) return [];
  const byName = new Map<string, DeckCard>();
  for (const token of loadedTokenArchive.tokens) {
    const key = token.identity.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, loadedTokenArchive.byName.get(key) ?? token);
  }
  return [...byName.values()].sort((a, b) => a.identity.name.localeCompare(b.identity.name));
}

export function peekArchivedToken(
  lookup: {
    id?: string;
    oracleId?: string;
    tokenScript?: string;
    name?: string;
    setCode?: string;
    cardNumber?: string;
  } = {},
): DeckCard | null {
  if (!loadedTokenArchive) return null;
  if (lookup.id) {
    const hit = loadedTokenArchive.byId.get(lookup.id);
    if (hit) return hit;
  }
  if (lookup.oracleId) {
    const hit = loadedTokenArchive.byOracleId.get(lookup.oracleId)?.[0];
    if (hit) return hit;
  }
  if (lookup.tokenScript) {
    const hit = loadedTokenArchive.byTokenScript.get(lookup.tokenScript)?.[0];
    if (hit) return hit;
  }
  if (lookup.setCode && lookup.cardNumber) {
    const hit = loadedTokenArchive.bySetAndNumber.get(
      cardKey({ setCode: lookup.setCode, collectorNumber: lookup.cardNumber }),
    );
    if (hit) return hit;
  }
  if (lookup.name) {
    return loadedTokenArchive.byName.get(lookup.name.toLowerCase()) ?? null;
  }
  return null;
}

export function tokenIdentityKey(token: DeckCard): string {
  if (token.identity.tokenScript) return `script:${token.identity.tokenScript}`;
  const archived =
    peekArchivedToken({ id: token.identity.id }) ??
    peekArchivedToken({
      setCode: token.identity.setCode,
      cardNumber: token.identity.cardNumber,
    });
  const oracleId = token.identity.oracleId ?? archived?.identity.oracleId;
  const tokenScript = archived
    ? loadedTokenArchive?.tokenScriptsById.get(archived.identity.id)?.[0]
    : undefined;
  if (tokenScript) return `script:${tokenScript}`;
  return oracleId ? `oracle:${oracleId}` : `name:${token.identity.name.toLowerCase()}`;
}

export function resolveTokenCustomizationScript(token: DeckCard): string | undefined {
  if (token.identity.tokenScript) return token.identity.tokenScript;
  const archived =
    loadedTokenArchive?.byId.get(token.identity.id) ??
    loadedTokenArchive?.byExactSetAndNumber.get(
      cardKey({ setCode: token.identity.setCode, collectorNumber: token.identity.cardNumber }),
    );
  const scripts =
    loadedTokenArchive?.tokenScriptsById.get(token.identity.id) ??
    (archived ? loadedTokenArchive?.tokenScriptsById.get(archived.identity.id) : undefined);
  return scripts?.length === 1 ? scripts[0] : undefined;
}

export function getCardTokenScripts(cardName: string): string[] {
  return loadedTokenArchive?.cardTokenScripts[frontFaceName(cardName).toLowerCase()] ?? [];
}

async function lookupArchivedToken(lookup: ScryfallCardLookup): Promise<DeckCard | null> {
  if (!lookup.id && !(lookup.setCode && lookup.collectorNumber)) return null;
  let archive: TokenArchiveIndex;
  try {
    archive = await loadTokenArchive();
  } catch {
    return null;
  }
  return lookup.id
    ? (archive.byId.get(lookup.id) ?? null)
    : (archive.byExactSetAndNumber.get(cardKey(lookup)) ?? null);
}

function localizedArchivedToken(token: DeckCard, locale: ScryfallLanguage): DeckCard {
  if (token.imageLanguage === locale) return token;
  const prints = loadedTokenArchive?.byOracleId.get(token.identity.oracleId ?? "");
  return (
    prints?.find(
      (candidate) =>
        candidate.imageLanguage === locale &&
        candidate.identity.setCode === token.identity.setCode &&
        candidate.identity.cardNumber === token.identity.cardNumber,
    ) ??
    prints?.find((candidate) => candidate.imageLanguage === locale) ??
    token
  );
}

function tokenToScryfallCard(token: DeckCard): ScryfallCard {
  const { id, oracleId, name, setCode, cardNumber } = token.identity;
  const scryfallId = normalizeTokenId(id);
  const typeLine = [...token.supertypes, ...token.types].join(" ");
  const subtypeLine = token.subtypes.length > 0 ? ` — ${token.subtypes.join(" ")}` : "";
  return {
    id: scryfallId,
    oracle_id: oracleId ?? scryfallId,
    name,
    lang: token.imageLanguage ?? DEFAULT_SCRYFALL_LANGUAGE,
    released_at: "",
    uri: "",
    scryfall_uri: "",
    layout: token.layout ?? "token",
    highres_image: true,
    image_status: "highres_scan",
    image_uris: token.uris,
    card_faces: token.backFace
      ? [
          {
            name,
            type_line: `${typeLine}${subtypeLine}`,
            oracle_text: token.text,
            mana_cost: token.manaCost,
            power: token.power,
            toughness: token.toughness,
            image_uris: token.uris,
          },
          {
            name: token.backFace.name,
            type_line: token.backFace.typeLine,
            oracle_text: token.backFace.oracleText,
            mana_cost: token.backFace.manaCost,
            power: token.backFace.power,
            toughness: token.backFace.toughness,
            image_uris: token.backFace.uris,
          },
        ]
      : undefined,
    mana_cost: token.manaCost,
    cmc: token.cmc,
    type_line: `${typeLine}${subtypeLine}`,
    oracle_text: token.text,
    power: token.power,
    toughness: token.toughness,
    colors: token.color ? token.color.split("") : [],
    color_identity: token.colorIdentity,
    keywords: token.keywords ?? [],
    legalities: {},
    games: ["paper"],
    reserved: false,
    foil: false,
    nonfoil: true,
    finishes: ["nonfoil"],
    oversized: false,
    promo: false,
    reprint: false,
    variation: false,
    set_id: "",
    set: setCode,
    set_name: setCode.toUpperCase(),
    set_type: "token",
    set_uri: "",
    set_search_uri: "",
    scryfall_set_uri: "",
    rulings_uri: "",
    prints_search_uri: "",
    collector_number: cardNumber,
    digital: false,
    rarity: "common",
    card_back_id: "",
    artist: "",
    artist_ids: [],
    illustration_id: "",
    border_color: "black",
    frame: "",
    full_art: false,
    textless: false,
    booster: false,
    story_spotlight: false,
    prices: {},
    related_uris: {},
    purchase_uris: {},
  };
}

export async function getArchivedTokenPrints(token: DeckCard): Promise<ScryfallCard[]> {
  const archive = await loadTokenArchive();
  if (token.identity.tokenScript) {
    return (archive.byTokenScript.get(token.identity.tokenScript) ?? []).map(tokenToScryfallCard);
  }
  const archived =
    archive.byId.get(token.identity.id) ??
    archive.bySetAndNumber.get(
      cardKey({
        setCode: token.identity.setCode,
        collectorNumber: token.identity.cardNumber,
      }),
    );
  const oracleId = token.identity.oracleId ?? archived?.identity.oracleId;
  if (oracleId) {
    return (archive.byOracleId.get(oracleId) ?? []).map(tokenToScryfallCard);
  }
  const lowerName = token.identity.name.toLowerCase();
  return archive.tokens
    .filter((candidate) => candidate.identity.name.toLowerCase() === lowerName)
    .map(tokenToScryfallCard);
}

export const chooseImageUrisForCard = (
  info: ScryfallCard,
  { frontOnly }: { frontOnly: boolean },
): ScryfallImageUris | null => {
  if (info.image_uris) {
    return info.image_uris;
  }
  if (info.card_faces) {
    for (const f of info.card_faces) {
      if (f.name && f.image_uris && (!frontOnly || f.image_uris.small.includes("/front/"))) {
        return f.image_uris;
      }
    }
  }
  return null;
};

let roundingCanvas: HTMLCanvasElement | null = null;
let roundingCtx: CanvasRenderingContext2D | null = null;

const createTextureFromImage = async (
  img: HTMLImageElement,
  rounded: boolean,
): Promise<Texture> => {
  if (rounded && typeof document !== "undefined") {
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width > 0 && height > 0) {
      const radius = (CARD_RADIUS / CARD_W) * Math.min(width, height);
      if (typeof createImageBitmap === "function") {
        if (!roundingCanvas) {
          roundingCanvas = document.createElement("canvas");
          roundingCtx = roundingCanvas.getContext("2d");
        }
        if (roundingCtx) {
          if (roundingCanvas.width !== width || roundingCanvas.height !== height) {
            roundingCanvas.width = width;
            roundingCanvas.height = height;
          } else {
            roundingCtx.clearRect(0, 0, width, height);
          }
          roundingCtx.save();
          roundingCtx.beginPath();
          roundingCtx.roundRect(0, 0, width, height, radius);
          roundingCtx.clip();
          roundingCtx.drawImage(img, 0, 0, width, height);
          roundingCtx.restore();
          const bitmap = await createImageBitmap(roundingCanvas).catch(() => null);
          if (bitmap) {
            const source = new ImageSource({ resource: bitmap });
            source.once("destroy", () => bitmap.close());
            return new Texture({ source });
          }
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.beginPath();
        ctx.roundRect(0, 0, width, height, radius);
        ctx.clip();
        ctx.drawImage(img, 0, 0, width, height);
        return new Texture({
          source: new CanvasSource({ resource: canvas, autoDensity: false, resolution: 1 }),
        });
      }
    }
  }
  const source = new ImageSource({ resource: img });
  return new Texture({ source });
};

const MAX_TEXTURE_CACHE_ENTRIES = 640;
const textureCache = new Map<string, Texture>();
const pendingTexturePromises = new Map<string, Promise<Texture>>();
let textureCacheGeneration = 0;
const SET_TEXTURE_PREFETCH_BATCH_SIZE = 6;
const pendingSetPrefetches = new Map<string, Promise<void>>();
let setTexturePrefetchQueue = Promise.resolve();
let setPrefetchGeneration = 0;

const getCachedTexture = (url: string): Texture | undefined => {
  const texture = textureCache.get(url);
  if (!texture || texture.destroyed || texture.source.destroyed) {
    if (texture) textureCache.delete(url);
    return undefined;
  }
  textureCache.delete(url);
  textureCache.set(url, texture);
  return texture;
};

const cacheTexture = (url: string, texture: Texture): void => {
  textureCache.delete(url);
  textureCache.set(url, texture);
  while (textureCache.size > MAX_TEXTURE_CACHE_ENTRIES) {
    const oldestKey = textureCache.keys().next().value;
    if (oldestKey === undefined) break;
    textureCache.delete(oldestKey);
  }
};

const pickTextureUrl = (
  u: ScryfallImageUris | undefined,
  variant: CardTextureVariant,
): string | undefined =>
  variant === "art"
    ? u?.art_crop || u?.border_crop || u?.normal || u?.large
    : u?.border_crop || u?.normal || u?.large;

export function peekCardTexture(
  deckCard: DeckCard,
  variant: "full" | "art" = "full",
  faceIndex = 0,
): Texture | undefined {
  const state = useScryfallStore.getState();
  const deckUrl =
    state.locale === DEFAULT_SCRYFALL_LANGUAGE &&
    deckCard.imageLanguage === DEFAULT_SCRYFALL_LANGUAGE
      ? pickTextureUrl(localizedDeckCardImageUris(deckCard, state.locale, faceIndex), variant)
      : undefined;
  if (deckUrl) {
    const cached = getCachedTexture(deckUrl);
    if (cached) return cached;
  }
  const entry = peekCardEntry(state.cards, {
    name: deckCard.identity.name,
    setCode: deckCard.identity.setCode || undefined,
    collectorNumber: deckCard.identity.cardNumber || undefined,
  });
  if (!entry) return undefined;
  const entryUrl =
    pickTextureUrl(
      localizedDeckCardImageUris(deckCard, state.locale, faceIndex, entry.info, entry.imageInfo),
      variant,
    ) ??
    pickTextureUrl(cardFaceImageUris(entry.info, entry.uris, faceIndex, entry.imageInfo), variant);
  return entryUrl ? getCachedTexture(entryUrl) : undefined;
}

const pendingImagePrintings = new Map<string, Promise<ScryfallCard | undefined>>();
const FAILED_LOOKUP_RETRY_MS = 30_000;
const failedLookups = new Map<string, { at: number; error: unknown }>();
const pendingLocalizedCardDetails = new Map<string, Promise<LocalizedCardDetails | null>>();

async function fetchPrintsByOracleIdsOrEmpty(
  oracleIds: string[],
  locale: ScryfallLanguage,
): Promise<Map<string, ScryfallCard[]>> {
  const results = new Map<string, ScryfallCard[]>();
  for (let offset = 0; offset < oracleIds.length; offset += 20) {
    const batch = oracleIds.slice(offset, offset + 20);
    try {
      const page = await fetchPrintsByOracleIds(batch, undefined, undefined, locale);
      for (const [oracleId, cards] of page) {
        results.set(oracleId, [...(results.get(oracleId) ?? []), ...cards]);
      }
    } catch (error) {
      if (!(error instanceof Error && /HTTP 404\b/.test(error.message))) throw error;
    }
  }
  return results;
}

function localizedDetailsFromCard(
  card: ScryfallCard,
  locale: ScryfallLanguage,
): LocalizedCardDetails {
  const usePrintedFields = locale !== "en";
  return {
    name: (usePrintedFields ? card.printed_name : undefined) ?? card.name,
    typeLine: (usePrintedFields ? card.printed_type_line : undefined) ?? card.type_line,
    text: (usePrintedFields ? card.printed_text : undefined) ?? card.oracle_text ?? "",
    imageUris: card.image_uris,
    faces: card.card_faces?.map((face) => ({
      name: (usePrintedFields ? face.printed_name : undefined) ?? face.name,
      typeLine: (usePrintedFields ? face.printed_type_line : undefined) ?? face.type_line ?? "",
      text: (usePrintedFields ? face.printed_text : undefined) ?? face.oracle_text ?? "",
      imageUris: face.image_uris,
    })),
  };
}

async function fetchLocalizedCardDetails(
  lookups: LocalizedCardLookup[],
  locale: ScryfallLanguage,
): Promise<Map<string, LocalizedCardDetails | null>> {
  const unique = [
    ...new Map(
      lookups.map((lookup) => [
        localizedCardDetailsKey(locale, lookup.setCode, lookup.collectorNumber),
        lookup,
      ]),
    ).values(),
  ];
  const result = new Map<string, LocalizedCardDetails | null>();
  const missing: LocalizedCardLookup[] = [];
  const pending: Promise<void>[] = [];

  for (const lookup of unique) {
    const key = localizedCardDetailsKey(locale, lookup.setCode, lookup.collectorNumber);
    if (localizedCardDetailsCache.has(locale, lookup.setCode, lookup.collectorNumber)) {
      result.set(
        key,
        localizedCardDetailsCache.get(locale, lookup.setCode, lookup.collectorNumber) ?? null,
      );
      continue;
    }
    const existing = pendingLocalizedCardDetails.get(key);
    if (existing) {
      pending.push(existing.then((details) => void result.set(key, details)));
    } else {
      missing.push(lookup);
    }
  }

  if (missing.length > 0) {
    const request = (async () => {
      const withoutOracleId = missing.filter((lookup) => !lookup.oracleId);
      const exactCards = withoutOracleId.length
        ? await fetchCardCollection(
            withoutOracleId.map((lookup) => ({
              name: lookup.name ?? "",
              setCode: lookup.setCode,
              collectorNumber: lookup.collectorNumber,
            })),
          )
        : new Map<string, ScryfallCard>();
      const resolved = await Promise.all(
        missing.map(async (lookup) => {
          if (lookup.oracleId) return { lookup, oracleId: lookup.oracleId };
          const card = [...exactCards.values()].find(
            (candidate) =>
              candidate.set.toLowerCase() === lookup.setCode.toLowerCase() &&
              candidate.collector_number.toLowerCase() === lookup.collectorNumber.toLowerCase(),
          );
          if (!card) throw new Error("Unable to resolve localized card printing");
          return { lookup, oracleId: card.oracle_id };
        }),
      );
      const byOracleId = await fetchPrintsByOracleIdsOrEmpty(
        [...new Set(resolved.map((entry) => entry.oracleId))],
        locale,
      );
      const untranslated =
        locale === "en"
          ? []
          : [
              ...new Set(
                resolved
                  .filter((entry) => (byOracleId.get(entry.oracleId) ?? []).length === 0)
                  .map((entry) => entry.oracleId),
              ),
            ];
      const englishByOracleId = untranslated.length
        ? await fetchPrintsByOracleIdsOrEmpty(untranslated, "en")
        : new Map<string, ScryfallCard[]>();
      const details = new Map<string, LocalizedCardDetails | null>();
      for (const { lookup, oracleId } of resolved) {
        const candidates = byOracleId.get(oracleId) ?? [];
        const localizedPrinting =
          candidates.find(
            (candidate) =>
              candidate.set.toLowerCase() === lookup.setCode.toLowerCase() &&
              candidate.collector_number.toLowerCase() === lookup.collectorNumber.toLowerCase(),
          ) ?? candidates[0];
        const englishCandidates = englishByOracleId.get(oracleId) ?? [];
        const printing =
          localizedPrinting ??
          englishCandidates.find(
            (candidate) =>
              candidate.set.toLowerCase() === lookup.setCode.toLowerCase() &&
              candidate.collector_number.toLowerCase() === lookup.collectorNumber.toLowerCase(),
          ) ??
          englishCandidates[0];
        details.set(
          localizedCardDetailsKey(locale, lookup.setCode, lookup.collectorNumber),
          printing ? localizedDetailsFromCard(printing, localizedPrinting ? locale : "en") : null,
        );
      }
      return details;
    })();

    const requestedKeys = missing.map((lookup) =>
      localizedCardDetailsKey(locale, lookup.setCode, lookup.collectorNumber),
    );
    for (const key of requestedKeys) {
      const pendingResult = request.then((details) => details.get(key) ?? null);
      pendingLocalizedCardDetails.set(key, pendingResult);
      pending.push(
        pendingResult.then(
          (details) => {
            const lookup = missing.find(
              (candidate) =>
                localizedCardDetailsKey(locale, candidate.setCode, candidate.collectorNumber) ===
                key,
            )!;
            localizedCardDetailsCache.set(locale, lookup.setCode, lookup.collectorNumber, details);
            result.set(key, details);
          },
          () => {
            result.set(key, null);
          },
        ),
      );
      void pendingResult.then(
        () => {
          if (pendingLocalizedCardDetails.get(key) === pendingResult)
            pendingLocalizedCardDetails.delete(key);
        },
        () => {
          if (pendingLocalizedCardDetails.get(key) === pendingResult)
            pendingLocalizedCardDetails.delete(key);
        },
      );
    }
  }

  await Promise.all(pending);
  return result;
}

async function imagePrintingFor(card: ScryfallCard): Promise<ScryfallCard | undefined> {
  const key = `${card.set}:${card.collector_number}`;
  const existing = pendingImagePrintings.get(key);
  if (existing) return existing;
  const pending = getCardBySetAndNumber(card.set, card.collector_number).then((printing) =>
    printing.lang === DEFAULT_SCRYFALL_LANGUAGE && printing.oracle_id === card.oracle_id
      ? printing
      : undefined,
  );
  pendingImagePrintings.set(key, pending);
  try {
    return await pending;
  } finally {
    pendingImagePrintings.delete(key);
  }
}
export const useScryfallStore = create<ScryfallState>()(
  devtools(
    immer((set, get) => ({
      locale: DEFAULT_SCRYFALL_LANGUAGE,
      setLocale: (locale) => {
        if (get().locale === locale) return;
        printingsByOracleId.clear();
        setPrefetchGeneration += 1;
        pendingSetPrefetches.clear();
        failedLookups.clear();
        set((state) => {
          state.locale = locale;
          state.cards = {};
          state.hydratedSets = {};
        });
      },
      cards: {},
      sets: [],
      hydratedSets: {},
      _fetchCardLookup: async (lookup) => {
        const key = cardKey(lookup);
        const locale = get().locale;
        const installed = await installedCardRecord(lookup, locale);
        const archivedToken = installed ? null : await lookupArchivedToken(lookup);
        const card =
          installed?.info ??
          (archivedToken
            ? tokenToScryfallCard(localizedArchivedToken(archivedToken, locale))
            : await fetchScryfallCard(lookup, locale));
        if (get().locale !== locale) return get()._fetchCardLookup(lookup);

        let imageInfo: ScryfallCard | undefined = installed?.imageInfo;
        let imageResolved = installed?.imageResolved ?? card.image_status !== "placeholder";
        if (!imageResolved) {
          try {
            imageInfo = await imagePrintingFor(card);
            imageResolved = true;
          } catch {
            imageResolved = false;
          }
        }
        if (get().locale !== locale) return get()._fetchCardLookup(lookup);
        const uris =
          (imageInfo && imageInfo.image_status !== "placeholder"
            ? chooseImageUrisForCard(imageInfo, { frontOnly: true })
            : null) ?? chooseImageUrisForCard(card, { frontOnly: true });
        if (!uris) {
          throw new Error("Couldn't find a texture url for: " + JSON.stringify(lookup));
        }

        const entry: ScryfallEntry = {
          card: {
            info: card,
            imageInfo,
            imageResolved,
            texture: Texture.EMPTY,
            uris,
          },
        };
        const newId = entry.card?.info?.id;
        set((state) => {
          state.cards[key] = entry;
          for (const k of mirrorCardKeys(entry)) {
            const existingId = state.cards[k]?.card?.info?.id;
            if (existingId == null || existingId === newId) state.cards[k] = entry;
          }
        });
        return entry.card!;
      },
      getCard: async (lookup) => {
        const key = cardKey(lookup);
        const existing = get().cards[key];
        if (existing?.card) {
          const card = existing.card;
          if (card.info.image_status !== "placeholder" || card.imageResolved) return card;
          const locale = get().locale;
          let imageInfo: ScryfallCard | undefined;
          try {
            imageInfo = await imagePrintingFor(card.info);
          } catch {
            if (get().locale !== locale) return get().getCard(lookup);
            return card;
          }
          if (get().locale !== locale) return get().getCard(lookup);
          set((state) => {
            for (const entry of Object.values(state.cards)) {
              if (entry.card?.info.id !== card.info.id) continue;
              entry.card.imageInfo = imageInfo;
              entry.card.imageResolved = true;
              if (imageInfo && imageInfo.image_status !== "placeholder") {
                entry.card.uris =
                  chooseImageUrisForCard(imageInfo, { frontOnly: true }) ?? entry.card.uris;
              }
            }
          });
          return get().cards[key]?.card ?? card;
        }
        if (existing?.pendingPromise) return existing.pendingPromise;
        const failed = failedLookups.get(key);
        if (failed && performance.now() - failed.at < FAILED_LOOKUP_RETRY_MS) throw failed.error;

        const { _fetchCardLookup } = get();
        const pendingPromise = _fetchCardLookup(lookup);
        set((state) => {
          state.cards[key] = { pendingPromise };
        });
        try {
          const card = await pendingPromise;
          failedLookups.delete(key);
          return card;
        } catch (error) {
          failedLookups.set(key, { at: performance.now(), error });
          set((state) => {
            if (state.cards[key]?.pendingPromise === pendingPromise) delete state.cards[key];
          });
          throw error;
        }
      },
      getCardTexture: async (deckCard, variant = "full", faceIndex = 0) => {
        const loadTextureUrl = (targetUrl: string): Promise<Texture> => {
          const cached = getCachedTexture(targetUrl);
          if (cached) return Promise.resolve(cached);
          const pending = pendingTexturePromises.get(targetUrl);
          if (pending) return pending;

          const generation = textureCacheGeneration;
          const promise = (async () => {
            let texture: Texture | null = null;
            if (
              getPlatformType() !== "tauri" &&
              canUseCardAssetWorker() &&
              typeof fetchImageBlobData === "function"
            ) {
              const blob = await fetchImageBlobData(targetUrl);
              const bitmap = await decodeCardBlobOffThread(
                blob,
                variant === "full",
                CARD_RADIUS / CARD_W,
              );
              if (bitmap) {
                const source = new ImageSource({ resource: bitmap });
                source.once("destroy", () => bitmap.close());
                texture = new Texture({ source });
              }
            }
            if (!texture) {
              const htmlImage = await fetchImageElement(targetUrl);
              if (typeof htmlImage.decode === "function") await htmlImage.decode().catch(() => {});
              texture = await createTextureFromImage(htmlImage, variant === "full");
            }
            if (generation === textureCacheGeneration) cacheTexture(targetUrl, texture);
            return texture;
          })();
          const clearPending = () => {
            if (pendingTexturePromises.get(targetUrl) === promise) {
              pendingTexturePromises.delete(targetUrl);
            }
          };
          pendingTexturePromises.set(targetUrl, promise);
          void promise.then(clearPending, clearPending);
          return promise;
        };

        const deckUrl =
          get().locale === DEFAULT_SCRYFALL_LANGUAGE &&
          deckCard.imageLanguage === DEFAULT_SCRYFALL_LANGUAGE
            ? pickTextureUrl(localizedDeckCardImageUris(deckCard, get().locale, faceIndex), variant)
            : undefined;

        if (deckUrl) {
          try {
            return await loadTextureUrl(deckUrl);
          } catch (deckError) {
            const entry = await get()
              .getCard({
                name: deckCard.identity.name,
                setCode: deckCard.identity.setCode || undefined,
                collectorNumber: deckCard.identity.cardNumber || undefined,
              })
              .catch(() => null);
            const freshUrl = entry
              ? pickTextureUrl(
                  cardFaceImageUris(entry.info, entry.uris, faceIndex, entry.imageInfo),
                  variant,
                )
              : undefined;
            if (freshUrl && freshUrl !== deckUrl) {
              return loadTextureUrl(freshUrl);
            }
            throw deckError;
          }
        }

        const entry = await get().getCard({
          name: deckCard.identity.name,
          setCode: deckCard.identity.setCode || undefined,
          collectorNumber: deckCard.identity.cardNumber || undefined,
        });
        const localizedDeckUrl = pickTextureUrl(
          localizedDeckCardImageUris(
            deckCard,
            get().locale,
            faceIndex,
            entry.info,
            entry.imageInfo,
          ),
          variant,
        );
        const scryfallUrl = pickTextureUrl(
          cardFaceImageUris(entry.info, entry.uris, faceIndex, entry.imageInfo),
          variant,
        );
        if (localizedDeckUrl) {
          try {
            return await loadTextureUrl(localizedDeckUrl);
          } catch (deckError) {
            if (scryfallUrl && scryfallUrl !== localizedDeckUrl) {
              return loadTextureUrl(scryfallUrl);
            }
            throw deckError;
          }
        }
        if (!scryfallUrl) return Texture.EMPTY;
        return loadTextureUrl(scryfallUrl);
      },
      getRulings: async (c) => getRulings(c.rulings_uri, c.oracle_id),
      getPrintings: async (lookups, onProgress, signal) => {
        const locale = get().locale;
        const cards = await Promise.all(lookups.map((lookup) => get().getCard(lookup)));
        const oracleIds = [...new Set(cards.map((entry) => entry.info.oracle_id))];
        const cacheKey = (oracleId: string) => `${locale}:${oracleId}`;
        const missing = oracleIds.filter((id) => !printingsByOracleId.has(cacheKey(id)));
        if (missing.length > 0) {
          let localized = new Map<string, ScryfallCard[]>();
          try {
            localized = await fetchPrintsByOracleIds(missing, onProgress, signal, locale);
          } catch (error) {
            if (locale === DEFAULT_SCRYFALL_LANGUAGE) throw error;
          }
          const withoutLocalizedPrints = missing.filter((id) => !localized.has(id));
          const english =
            locale !== DEFAULT_SCRYFALL_LANGUAGE && withoutLocalizedPrints.length > 0
              ? await fetchPrintsByOracleIds(
                  withoutLocalizedPrints,
                  undefined,
                  signal,
                  DEFAULT_SCRYFALL_LANGUAGE,
                )
              : new Map<string, ScryfallCard[]>();
          for (const oracleId of missing) {
            printingsByOracleId.set(
              cacheKey(oracleId),
              localized.get(oracleId) ?? english.get(oracleId) ?? [],
            );
          }
        } else {
          onProgress?.(1, 1);
        }
        if (get().locale !== locale) return get().getPrintings(lookups, onProgress, signal);
        return new Map(
          cards.map((entry, index) => [
            cardKey(lookups[index]),
            printingsByOracleId.get(cacheKey(entry.info.oracle_id)) ?? [],
          ]),
        );
      },
      fetchCardCollection: async (cards, signal) => {
        const locale = get().locale;
        const fetched = await fetchCardCollection(cards, signal);
        const entries = [...fetched.entries()];
        const requestedPrintingKeys = new Set(
          cards
            .filter((lookup) => lookup.setCode)
            .map((lookup) => scryfallCardKey(lookup.name, lookup.setCode, lookup.collectorNumber)),
        );
        const localized = await localizeScryfallCards(
          entries.map(([, card]) => card),
          locale,
          (_card, index) => requestedPrintingKeys.has(entries[index][0]),
          signal,
        );
        if (get().locale !== locale) return get().fetchCardCollection(cards, signal);
        return new Map(entries.map(([key], index) => [key, localized[index]]));
      },
      getLocalizedCardDetails: async (cards, locale = get().locale) => {
        return fetchLocalizedCardDetails(cards, locale);
      },
      setActiveLocalizedCards: (cards, locale = get().locale) => {
        localizedCardDetailsCache.setProtectedKeys(
          cards.map((card) => localizedCardDetailsKey(locale, card.setCode, card.collectorNumber)),
        );
      },
      fetchCardByFuzzyName: async (name) => {
        const locale = get().locale;
        const card = await fetchCardByFuzzyName(name);
        const localized = await localizeScryfallCard(card, locale, "any-printing");
        return get().locale === locale ? localized : get().fetchCardByFuzzyName(name);
      },
      autocompleteCardNames: (query, signal) => autocompleteCardNames(query, signal),
      searchCards: async (query, page, order, dir, offlineNameQuery, preservePrinting = false) => {
        const locale = get().locale;
        const response = await searchCards(query, page, order, dir, offlineNameQuery);
        if (!shouldLocalizeScryfallSearchResults(query)) return response;
        const localized = await localizeScryfallCards(
          response.data,
          locale,
          () => preservePrinting,
        );
        if (get().locale !== locale) {
          return get().searchCards(query, page, order, dir, offlineNameQuery, preservePrinting);
        }
        set((state) => {
          for (const card of localized) {
            const uris = chooseImageUrisForCard(card, { frontOnly: true });
            if (!uris) continue;
            const wrapper: ScryfallEntry = {
              card: { info: card, texture: Texture.EMPTY, uris },
            };
            for (const k of mirrorCardKeys(wrapper)) state.cards[k] ??= wrapper;
          }
        });
        return { ...response, data: localized };
      },
      fetchCardsBySet: async (setCode) => {
        const locale = get().locale;
        const cards = await fetchCardsBySet(setCode);
        const localized = await localizeScryfallCards(cards, locale, () => true);
        return get().locale === locale ? localized : get().fetchCardsBySet(setCode);
      },
      fetchSets,
      prefetchSet: async (setCode) => {
        const code = setCode.toLowerCase();
        const locale = get().locale;
        const generation = setPrefetchGeneration;
        const key = `${locale}:${code}`;
        const existing = pendingSetPrefetches.get(key);
        if (existing) return existing;
        const pending = (async () => {
          if (!get().hydratedSets[code]) {
            const cards = await get().fetchCardsBySet(code);
            if (generation !== setPrefetchGeneration) return;
            set((state) => {
              for (const card of cards) {
                const uris = chooseImageUrisForCard(card, { frontOnly: true });
                if (!uris) continue;
                const exactKey = cardKey({
                  setCode: card.set,
                  collectorNumber: card.collector_number,
                });
                const cached = get().cards[exactKey];
                const wrapper: ScryfallEntry = cached?.card
                  ? cached
                  : { card: { info: card, texture: Texture.EMPTY, uris } };
                for (const k of mirrorCardKeys(wrapper)) {
                  const existingId = state.cards[k]?.card?.info.id;
                  if (existingId == null || existingId === wrapper.card?.info.id) {
                    state.cards[k] = wrapper;
                  }
                }
              }
              state.hydratedSets[code] = true;
            });
          }
          if (typeof Image === "undefined" || generation !== setPrefetchGeneration) return;
          const cards = [
            ...new Map(
              Object.values(get().cards).flatMap((entry) =>
                entry.card?.info.set.toLowerCase() === code
                  ? [[entry.card.info.id, entry.card.info] as const]
                  : [],
              ),
            ).values(),
          ];
          for (let offset = 0; offset < cards.length; offset += SET_TEXTURE_PREFETCH_BATCH_SIZE) {
            const batch = cards.slice(offset, offset + SET_TEXTURE_PREFETCH_BATCH_SIZE);
            const warming = setTexturePrefetchQueue.then(async () => {
              if (generation !== setPrefetchGeneration) return;
              const results = await Promise.allSettled(
                batch.map(async (card) => {
                  const entry = await get().getCard({
                    setCode: card.set,
                    collectorNumber: card.collector_number,
                  });
                  if (generation !== setPrefetchGeneration) return;
                  await get().getCardTexture(
                    scryfallToDeckCard({
                      ...entry.info,
                      image_uris: entry.info.image_uris ?? entry.uris,
                    }),
                    "full",
                    0,
                  );
                }),
              );
              const failed = results.find((result) => result.status === "rejected");
              if (failed?.status === "rejected") throw failed.reason;
            });
            setTexturePrefetchQueue = warming.then(
              () => undefined,
              () => undefined,
            );
            await warming;
            if (generation !== setPrefetchGeneration) return;
          }
        })();
        pendingSetPrefetches.set(key, pending);
        try {
          await pending;
        } finally {
          if (pendingSetPrefetches.get(key) === pending) pendingSetPrefetches.delete(key);
        }
      },
      updatePrinting: (print) => {
        const setCnKey = cardKey({
          setCode: print.set,
          collectorNumber: print.collector_number,
        });
        const token = print.layout.includes("token");
        const uris = chooseImageUrisForCard(print, { frontOnly: true });
        if (!uris) {
          throw new Error("Couldnt find uris for printing: " + setCnKey);
        }
        const lowerName = print.name.toLowerCase();
        set((state) => {
          if (!token) {
            for (const k of Object.keys(state.cards)) {
              if (state.cards[k].card?.info.name?.toLowerCase() === lowerName) {
                delete state.cards[k];
              }
            }
          }
          const wrapper: ScryfallEntry = {
            card: { info: print, texture: Texture.EMPTY, uris },
          };
          for (const k of mirrorCardKeys(wrapper)) state.cards[k] = wrapper;
        });
        return get().cards[setCnKey].card!;
      },
      invalidateCard: (name) => {
        const lowerName = name.toLowerCase();
        set((state) => {
          for (const k of Object.keys(state.cards)) {
            if (state.cards[k].card?.info.name?.toLowerCase() === lowerName) {
              delete state.cards[k];
            }
          }
        });
      },
      clearImageCaches: () => {
        textureCacheGeneration += 1;
        for (const tex of textureCache.values()) tex.destroy(true);
        textureCache.clear();
        pendingTexturePromises.clear();
        clearScryfallImageCache();
      },
      init: async () => {
        const sets = await fetchSets();
        set((state) => {
          state.sets = sets;
        });
      },
    })),
    { name: "scryfall", enabled: import.meta.env.DEV },
  ),
);

export const useCard = (lookup: ScryfallCardLookup | null | undefined) => {
  const getCard = useScryfallStore((s) => s.getCard);
  const name = lookup?.name;
  const id = lookup?.id;
  const setCode = lookup?.setCode;
  const collectorNumber = lookup?.collectorNumber ?? lookup?.cardNumber;
  const hasLookup = Boolean(id) || Boolean(name) || Boolean(setCode && collectorNumber);
  const key = hasLookup ? cardKey({ id, name, setCode, collectorNumber }) : null;
  const cached = useScryfallStore((s) => (key ? (s.cards[key]?.card ?? null) : null));

  useEffect(() => {
    if (
      !hasLookup ||
      (cached && (cached.info.image_status !== "placeholder" || cached.imageResolved))
    )
      return;
    void getCard({ id, name, setCode, collectorNumber }).catch(() => undefined);
  }, [getCard, id, name, setCode, collectorNumber, cached, key, hasLookup]);
  return cached;
};
export const useCardRulings = (card: { rulings_uri?: string; oracle_id?: string }) => {
  const getRulings = useScryfallStore((s) => s.getRulings);
  const rulingsUri = card.rulings_uri;
  const oracleId = card.oracle_id;
  const [out, setOut] = useState<ScryfallRulingsResponse | null>(null);
  useEffect(() => {
    if (!rulingsUri) return;
    let active = true;
    void getRulings({ rulings_uri: rulingsUri, oracle_id: oracleId }).then(
      (rulings) => {
        if (active) setOut(rulings);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [getRulings, rulingsUri, oracleId]);
  if (!rulingsUri) return EMPTY_RULINGS;
  return out;
};

const EMPTY_RULINGS: ScryfallRulingsResponse = { object: "list", has_more: false, data: [] };

export interface PrefetchCardsOptions {
  concurrency?: number;
  waitForQuiet?: boolean;
  isCancelled?: () => boolean;
}

export async function prefetchCards(
  cards: DeckCard[],
  variant: CardTextureVariant = "full",
  onSettled?: () => void,
  options?: PrefetchCardsOptions,
): Promise<void> {
  const state = useScryfallStore.getState();
  const uniqueGroups = new Map<string, { card: DeckCard; count: number }>();
  for (const card of cards) {
    const key = `${card.identity.name}|${card.identity.setCode.toLowerCase()}|${card.identity.cardNumber}`;
    const existing = uniqueGroups.get(key);
    if (existing) existing.count += 1;
    else uniqueGroups.set(key, { card, count: 1 });
  }
  const items = [...uniqueGroups.values()];
  if (items.length === 0) return;

  const notify = (count: number) => {
    if (!onSettled) return;
    for (let i = 0; i < count; i++) onSettled();
  };

  const concurrency = options?.concurrency;
  const waitForQuiet = options?.waitForQuiet === true;
  const isCancelled = options?.isCancelled;
  if (!concurrency && !waitForQuiet) {
    await Promise.all(
      items.map(({ card, count }) =>
        state
          .getCardTexture(card, variant)
          .catch((err) => {
            console.warn(`[scryfall] ${variant} prefetch failed for ${card.identity.name}:`, err);
          })
          .finally(() => notify(count)),
      ),
    );
    return;
  }

  const limit = Math.max(1, concurrency ?? 2);
  let cursor = 0;
  const lane = async (): Promise<void> => {
    while (cursor < items.length) {
      if (isCancelled?.()) return;
      if (waitForQuiet) {
        await waitForInteractionQuiet();
        if (isCancelled?.()) return;
      }
      const next = items[cursor++];
      if (!next) return;
      await state
        .getCardTexture(next.card, variant)
        .catch((err) => {
          console.warn(
            `[scryfall] ${variant} prefetch failed for ${next.card.identity.name}:`,
            err,
          );
        })
        .finally(() => notify(next.count));
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

export function useSetLookup(): Map<string, ScryfallSet> {
  const sets = useScryfallStore((s) => s.sets);
  if (!sets) return new Map();
  return new Map(sets.map((s) => [s.code, s]));
}
