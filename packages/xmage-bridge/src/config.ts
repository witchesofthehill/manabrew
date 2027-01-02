export interface BridgeConfig {
  relayUrl: string;
  relayPassword: string;
  proxyUrl: string;
  xmageHost: string;
  xmagePort: number;
  maxRooms: number;
  maxPlayers: number;
}

export function readConfig(env: Record<string, string | undefined>): BridgeConfig {
  if (!env.RELAY_URL) throw new Error("RELAY_URL is required, for example wss://relay.example");
  return {
    relayUrl: env.RELAY_URL,
    relayPassword: env.RELAY_PASSWORD ?? "",
    proxyUrl: env.PROXY_URL ?? "ws://127.0.0.1:8787",
    xmageHost: env.XMAGE_HOST ?? "beta.xmage.today",
    xmagePort: integer(env, "XMAGE_PORT", 17171, 65535),
    maxRooms: integer(env, "MAX_ROOMS", 20, 20),
    maxPlayers: integer(env, "MAX_PLAYERS", 100, 1000),
  };
}

function integer(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  max: number,
): number {
  const value = Number(env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`${name} must be a whole number from 1 to ${max}`);
  }
  return value;
}
