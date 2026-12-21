/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SCRYFALL_SYMBOL_BASE?: string;
  readonly VITE_SCRYFALL_ASSET_BASE?: string;
  readonly VITE_HOSTED_AI_ENABLED?: string;
  readonly VITE_COLLECTION_SCANNER_PACK?: string;
  readonly VITE_STATUS_BANNER_URL?: string;
  readonly VITE_RELAY_HOST?: string;
  readonly VITE_RELAY_PORT?: string;
  readonly VITE_RELAY_PASSWORD?: string;
  readonly VITE_FARO_ENABLED?: string;
  readonly VITE_FARO_COLLECTOR_URL?: string;
  readonly VITE_FARO_ENVIRONMENT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// Set by `public/config.js` (rewritten at container start by the web image's
// entrypoint). Runtime relay config takes priority over the build-time
// VITE_RELAY_* default — see `config/knownRelays.ts`.
interface Window {
  __MANABREW_RUNTIME__?: {
    relay?: { host?: string; port?: number; password?: string };
    // Runtime toggle for the Forge "Play vs AI" hosted engine. The published
    // web image ships this off; the deployment's entrypoint sets it from
    // HOSTED_AI_ENABLED. Overrides the build-time VITE_HOSTED_AI_ENABLED.
    hostedAiEnabled?: boolean;
    /** Opt-in per deployment (RELAY entrypoint / config.js) to expose the
     *  dev-only /design-system reference route on a production build. */
    designSystem?: boolean;
    /** Deck hub + auth API origin for this deployment (from HUB_API_URL).
     *  Overrides the build-time VITE_HUB_API_URL / api.manabrew.app default so
     *  a staging web image talks to its own hub, not production's. */
    hubApiUrl?: string;
    /** Public static mirror for browser card art (from CARD_ART_BASE_URL).
     *  Falls back to Scryfall's CDN when the mirror cannot answer. */
    cardArtBaseUrl?: string;
    /** Per-deployment runtime opt-in for compile-time feature flags shipped
     *  dark (from ACCOUNTS etc.) — see `src/featureFlags.ts`. Can only enable,
     *  never disable. */
    featureFlags?: Record<string, boolean | undefined>;
    observability?: { enabled: boolean; collectorUrl?: string; environment?: string };
  };
  // Injected by the Tauri Android shell (MainActivity) — the native window
  // insets, since Android's WebView does not surface them to env(safe-area-*).
  // See platform/androidSafeArea.ts.
  __ANDROID_SAFE_AREA__?: { getInsets(): string };
}

declare const __APP_VERSION__: string;
declare const __APP_BUILD_ID__: string;
declare const __APP_BUILD_TARGET__: string;

// `unplugin-icons` with `compiler: 'raw'` exports the plain SVG string
// as the default import for any `~icons/<set>/<name>` module. Declare
// this here instead of pulling in `unplugin-icons/types/react`, which
// would type the imports as React components and shadow the string
// contract we rely on in `PointerLayer`.
declare module "~icons/*" {
  const svg: string;
  export default svg;
}
