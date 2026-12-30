import { fetchReservedTable } from "@/api/relayDirectory";
import { validateForgeWasm } from "@/game/forgeWasmValidation";
import { forgeWasmNeedsValidation, isForgeWasmHostingEnabled } from "@/lib/forgeWasm";
import { getPlatformType } from "@/platform";
import { isTauriForgeRoomAvailable } from "@/stores/useForgeRoomAvailabilityStore";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import { useServerStore } from "@/stores/useServerStore";
import { SERVER_ERROR_CODE } from "@/types/server";

export const TABLE_NEEDS_HOST = "table_needs_host";
export const TABLE_NEEDS_HOST_MESSAGE =
  "Nobody is hosting this table yet, and this device can't. Try again once someone has opened the link on a computer.";

async function canHostTable(): Promise<boolean> {
  if (getPlatformType() === "tauri") return isTauriForgeRoomAvailable();
  if (!isForgeWasmHostingEnabled()) return false;
  return !forgeWasmNeedsValidation() || (await validateForgeWasm());
}

function errorCode(error: unknown): string {
  return error instanceof Error ? error.message : "";
}

/** Joins the table, or hosts it when it is reserved and nobody does yet. */
export async function joinLinkedTable(roomId: string, password?: string): Promise<void> {
  const { joinRoom, hostReservedTable } = useServerStore.getState();
  try {
    return await joinRoom(roomId, password);
  } catch (error) {
    if (errorCode(error) !== SERVER_ERROR_CODE.RoomNotFound) throw error;
    const { serverHost, serverPort } = usePreferencesStore.getState();
    const table = await fetchReservedTable(serverHost, serverPort, roomId).catch(() => null);
    if (table?.status === "closed" || !table) throw error;
    if (table.status !== "waiting") return joinRoom(roomId, password);
    const hostable = await canHostTable();
    try {
      if (hostable) return await hostReservedTable(table, password);
    } catch (hostError) {
      console.warn("[reserved-table] hosting failed, joining instead", hostError);
    }
    try {
      await joinRoom(roomId, password);
    } catch (joinError) {
      if (hostable || errorCode(joinError) !== SERVER_ERROR_CODE.RoomNotFound) throw joinError;
      throw new Error(TABLE_NEEDS_HOST, { cause: joinError });
    }
  }
}
