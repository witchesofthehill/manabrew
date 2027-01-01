import { XMAGE_MAX_USERNAME_LENGTH } from "./xmage/xmageConnection.ts";

export function xmageAlias(username: string, attempt: number): string {
  const suffix = `_mb${attempt || ""}`;
  const name = username
    .split("#")[0]
    .normalize("NFD")
    .replace(/[^A-Za-z0-9_]/g, "");
  return `${(name || "player").slice(0, XMAGE_MAX_USERNAME_LENGTH - suffix.length)}${suffix}`;
}
