import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { XmageOverlayPanel, type OverlayPanelTab } from "@/components/game/xmage/XmageOverlayPanel";
import { XmageSideboardModal } from "@/components/game/xmage/XmageSideboardModal";
import { moveSideboardCard } from "@/components/xmage/xmageSideboard.utils";
import { getSelectedGameRuntimeKind, xmageApi } from "@/game/runtimeRegistry";
import type { XmageLinkState } from "@/game/xmage/xmageConnection";
import {
  describeConnectError,
  type ChatEntry,
  type MatchEndSummary,
  type SideboardOffer,
} from "@/game/xmage/xmageConnectModel";
import { useGameStore } from "@/stores/useGameStore";

export function XmageGameOverlay() {
  const isXmage = getSelectedGameRuntimeKind() === "xmage";
  const gameView = useGameStore((s) => s.gameView);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<OverlayPanelTab>("chat");
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [unread, setUnread] = useState(0);
  const [allowHandRequests, setAllowHandRequests] = useState(true);
  const [linkState, setLinkState] = useState<XmageLinkState | null>(null);
  const [sideboard, setSideboard] = useState<SideboardOffer | null>(() =>
    xmageApi.currentSideboard(),
  );
  const [matchInfo, setMatchInfo] = useState<MatchEndSummary | null>(() =>
    xmageApi.currentMatchInfo(),
  );
  const [busy, setBusy] = useState(false);

  const gameId = gameView?.gameId ?? null;
  const spectating = isXmage ? xmageApi.isSpectating() : false;
  const opponents = (gameView?.players ?? []).filter((player) => !player.isHuman);
  const currentTurn = gameView?.turn ?? 0;

  useEffect(() => {
    if (!isXmage || !gameId) return;
    let active = true;
    void xmageApi
      .getGameChatId()
      .then(async (id) => {
        if (!active || !id) return;
        setChatId(id);
        await xmageApi.joinChat(id).catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isXmage, gameId]);

  useEffect(() => {
    if (!isXmage) return;
    const unsubChat = xmageApi.onChat((entry) => {
      setMessages((prev) => [...prev.slice(-249), entry]);
      if (entry.messageType === "TALK") {
        setUnread((count) => (open && tab === "chat" ? 0 : count + 1));
      }
    });
    const unsubSideboard = xmageApi.onSideboard((offer) => setSideboard(offer));
    const unsubMatch = xmageApi.onMatchInfo((summary) => setMatchInfo(summary));
    const unsubLink = xmageApi.onLink((state) => {
      setLinkState(state);
      if (state === "restored") toast.success("Reconnected to XMage server.");
    });
    return () => {
      unsubChat();
      unsubSideboard();
      unsubMatch();
      unsubLink();
    };
  }, [isXmage, open, tab]);

  if (!isXmage) return null;

  const talkMessages = messages.filter(
    (entry) =>
      entry.messageType === "TALK" ||
      entry.messageType === "WHISPER_FROM" ||
      entry.messageType === "WHISPER_TO",
  );
  const logMessages = messages.filter(
    (entry) =>
      entry.messageType === "GAME" ||
      entry.messageType === "STATUS" ||
      entry.messageType === "USER_INFO",
  );

  async function sendChat() {
    const text = draft.trim();
    if (!text || !chatId) return;
    setDraft("");
    await xmageApi.sendChatMessage(chatId, text).catch((error) => {
      toast.error(describeConnectError(error));
    });
  }

  async function runAction(fn: () => Promise<void>, okMessage: string) {
    setBusy(true);
    try {
      await fn();
      toast.info(okMessage);
    } catch (error) {
      toast.error(describeConnectError(error));
    } finally {
      setBusy(false);
    }
  }

  async function submitSideboard() {
    if (!sideboard || busy) return;
    setBusy(true);
    try {
      await xmageApi.submitSideboardDeck(
        sideboard.tableId,
        sideboard.deckName,
        sideboard.maindeck,
        sideboard.sideboard,
      );
      xmageApi.clearSideboard();
      toast.success("Sideboard submitted.");
    } catch (error) {
      toast.error(describeConnectError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="pointer-events-none fixed left-3 top-3 z-40 flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="pointer-events-auto border-border bg-card text-foreground"
          onClick={() => {
            setOpen((prev) => {
              const next = !prev;
              if (next && tab === "chat") setUnread(0);
              return next;
            });
          }}
        >
          XMage{unread > 0 ? ` (${unread})` : ""}
        </Button>
        {spectating && (
          <span className="rounded border border-border bg-card px-2 py-1 text-ui-meta text-foreground">
            Spectating
          </span>
        )}
        {linkState && linkState !== "restored" && (
          <span className="rounded border border-border bg-card px-2 py-1 text-ui-meta text-destructive">
            Link {linkState}
          </span>
        )}
        {matchInfo && !matchInfo.matchOver && (
          <div className="pointer-events-auto flex items-center gap-2 rounded border border-border bg-card px-2 py-1 text-ui-meta text-foreground">
            <span>
              Match {matchInfo.wins}-{matchInfo.losses}
            </span>
            <button type="button" className="underline" onClick={() => xmageApi.clearMatchInfo()}>
              Hide
            </button>
          </div>
        )}
      </div>

      {open && (
        <XmageOverlayPanel
          tab={tab}
          onSelectTab={(nextTab) => {
            setTab(nextTab);
            if (nextTab === "chat") setUnread(0);
          }}
          onClose={() => setOpen(false)}
          talkMessages={talkMessages}
          logMessages={logMessages}
          chatId={chatId}
          draft={draft}
          onDraftChange={setDraft}
          onSendChat={() => void sendChat()}
          spectating={spectating}
          currentTurn={currentTurn}
          busy={busy}
          players={spectating ? (gameView?.players ?? []) : opponents}
          allowHandRequests={allowHandRequests}
          onToggleHandRequests={setAllowHandRequests}
          onRunAction={(fn, msg) => void runAction(fn, msg)}
        />
      )}

      {sideboard && (
        <XmageSideboardModal
          sideboard={sideboard}
          busy={busy}
          onMoveCard={(id, from) => setSideboard((current) => moveSideboardCard(current, id, from))}
          onSubmit={() => void submitSideboard()}
        />
      )}
    </>
  );
}
