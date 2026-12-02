import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";

export function CardBrowseDock({
  id,
  dockRef,
  paneRef,
  open,
  visible,
  children,
}: {
  id?: string;
  dockRef: Ref<HTMLDivElement>;
  paneRef: Ref<HTMLElement>;
  open: boolean;
  visible: boolean;
  children: ReactNode;
}) {
  return (
    <div
      ref={dockRef}
      className={cn(
        "col-start-1 row-start-1 min-h-0 min-w-full xl:@deck-browse-dock/deck-panes:col-start-2 xl:@deck-browse-dock/deck-panes:w-max xl:@deck-browse-dock/deck-panes:min-w-0 xl:@deck-browse-dock/deck-panes:max-w-(--deck-browse-width) xl:@deck-browse-dock/deck-panes:overflow-clip",
        !visible && "hidden",
      )}
    >
      <aside
        id={id}
        ref={paneRef}
        inert={!open}
        aria-label="Browse cards"
        className="h-full min-h-0 w-full min-w-0 overflow-hidden xl:@deck-browse-dock/deck-panes:w-(--deck-browse-width) xl:@deck-browse-dock/deck-panes:border-l"
      >
        {children}
      </aside>
    </div>
  );
}
