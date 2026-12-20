import type { SideboardOffer } from "@/game/xmage/xmageConnectModel";

export function moveSideboardCard(
  current: SideboardOffer | null,
  instanceId: string,
  from: "main" | "side",
): SideboardOffer | null {
  if (!current) return null;
  if (from === "main") {
    const card = current.maindeck.find((c) => c.instanceId === instanceId);
    if (!card) return current;
    return {
      ...current,
      maindeck: current.maindeck.filter((c) => c.instanceId !== instanceId),
      sideboard: [...current.sideboard, card],
    };
  }
  const card = current.sideboard.find((c) => c.instanceId === instanceId);
  if (!card) return current;
  return {
    ...current,
    sideboard: current.sideboard.filter((c) => c.instanceId !== instanceId),
    maindeck: [...current.maindeck, card],
  };
}
