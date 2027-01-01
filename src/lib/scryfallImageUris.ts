import type { ScryfallImageUris } from "@/types/scryfall";

const CDN = "https://cards.scryfall.io/";

// Scryfall stops serving these JPEGs on 2027-01-01. Saved decks, presets and the
// token archive still hold their urls. Keep in sync with WEBP_VARIANTS in
// manabrew-art-cache.
const WEBP_VARIANTS: Record<string, string> = {
  small: "thumb",
  normal: "grid",
  large: "display",
  png: "display",
  art_crop: "art",
  border_crop: "crop",
};

const JPEG_VARIANTS: Record<string, string> = {
  thumb: "small",
  grid: "normal",
  display: "large",
  art: "art_crop",
  crop: "border_crop",
};

function swapVariant(
  url: string,
  variants: Record<string, string>,
  from: RegExp,
  extension: string,
): string {
  if (!url.startsWith(CDN)) return url;
  const path = url.slice(CDN.length);
  const slash = path.indexOf("/");
  const variant = variants[path.slice(0, slash)];
  return variant ? `${CDN}${variant}${path.slice(slash).replace(from, extension)}` : url;
}

export function currentScryfallImageUrl(url: string): string {
  return swapVariant(url, WEBP_VARIANTS, /\.(?:jpg|png)(?=$|[?#])/, ".webp");
}

export function legacyScryfallImageUrl(url: string): string {
  return swapVariant(url, JPEG_VARIANTS, /\.webp(?=$|[?#])/, ".jpg");
}

type ApiImageUris = Partial<
  ScryfallImageUris & Record<"thumb" | "grid" | "display" | "art" | "crop", string>
>;

interface ApiCard {
  image_uris?: ApiImageUris;
  card_faces?: { image_uris?: ApiImageUris }[];
}

function toImageUris(uris: ApiImageUris): ScryfallImageUris {
  return {
    small: uris.thumb ?? uris.small ?? "",
    normal: uris.grid ?? uris.normal ?? "",
    large: uris.display ?? uris.large ?? "",
    png: uris.display ?? uris.png ?? "",
    art_crop: uris.art ?? uris.art_crop ?? "",
    border_crop: uris.crop ?? uris.border_crop ?? "",
  };
}

/** Maps Scryfall's WebP image keys onto the keys the app and saved decks use. */
export function withImageUris<T>(body: T): T {
  if (!body || typeof body !== "object") return body;
  const { data } = body as { data?: unknown };
  for (const card of (Array.isArray(data) ? data : [body]) as ApiCard[]) {
    if (!card || typeof card !== "object") continue;
    if (card.image_uris) card.image_uris = toImageUris(card.image_uris);
    for (const face of card.card_faces ?? [])
      if (face.image_uris) face.image_uris = toImageUris(face.image_uris);
  }
  return body;
}
