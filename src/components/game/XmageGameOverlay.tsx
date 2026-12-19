import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSelectedGameRuntimeKind, xmageApi } from "@/game/runtimeRegistry";
import type { XmageLinkState } from "@/game/xmage/xmageConnection";
import {
  describeConnectError,
  type ChatEntry,
  type MatchEndSummary,
  type SideboardOffer,
} from "@/game/xmage/xmageConnectModel";
import { plainText } from "@/game/xmage/xmagePrompts";
import { useGameStore } from "@/stores/useGameStore";

type PanelTab = "chat" | "log" | "actions";

export function XmageGameOverlay() {
  const isXmage = getSelectedGameRuntimeKind() === "xmage";
  const gameView = useGameStore((s) => s.gameView);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PanelTab>("chat");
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

  function moveCard(instanceId: string, from: "main" | "side") {
    setSideboard((current) => {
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
    });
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
        <aside className="fixed left-3 top-12 z-40 flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-2 rounded-md border border-border bg-card p-3 text-ui-body text-foreground shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1">
              <Button
                variant={tab === "chat" ? "selected" : "outline"}
                size="sm"
                onClick={() => {
                  setTab("chat");
                  setUnread(0);
                }}
              >
                Chat
              </Button>
              <Button
                variant={tab === "log" ? "selected" : "outline"}
                size="sm"
                onClick={() => setTab("log")}
              >
                Log
              </Button>
              <Button
                variant={tab === "actions" ? "selected" : "outline"}
                size="sm"
                onClick={() => setTab("actions")}
              >
                Actions
              </Button>
            </div>
            <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
              Close
            </Button>
          </div>

          {tab === "chat" && (
            <div className="flex flex-col gap-2">
              <div className="max-h-56 min-h-24 overflow-y-auto rounded border border-border bg-background p-2">
                {talkMessages.length === 0 && (
                  <p className="text-muted-foreground">No chat messages yet.</p>
                )}
                {talkMessages.map((entry, idx) => (
                  <div key={`gm-chat-${idx}`} className="break-words py-0.5">
                    <span className="font-medium">{entry.username || "Player"}: </span>
                    <span>{plainText(entry.message)}</span>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  value={draft}
                  disabled={!chatId}
                  placeholder={chatId ? "Message game..." : "Chat unavailable"}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void sendChat();
                  }}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!chatId}
                  onClick={() => void sendChat()}
                >
                  Send
                </Button>
              </div>
            </div>
          )}

          {tab === "log" && (
            <div className="max-h-64 min-h-24 overflow-y-auto rounded border border-border bg-background p-2 text-ui-meta">
              {logMessages.length === 0 && (
                <p className="text-muted-foreground">No game log messages yet.</p>
              )}
              {logMessages.map((entry, idx) => (
                <div key={`gm-log-${idx}`} className="break-words py-0.5">
                  {plainText(entry.message)}
                </div>
              ))}
            </div>
          )}

          {tab === "actions" && (
            <div className="flex flex-col gap-3">
              {!spectating && (
                <div className="flex flex-col gap-1.5">
                  <span className="font-medium">Rollback (Turn {currentTurn})</span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || currentTurn < 1}
                      onClick={() =>
                        void runAction(
                          () => xmageApi.requestRollback(0),
                          "Rollback requested for start of current turn.",
                        )
                      }
                    >
                      Start of turn
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || currentTurn < 2}
                      onClick={() =>
                        void runAction(
                          () => xmageApi.requestRollback(1),
                          "Rollback requested for previous turn.",
                        )
                      }
                    >
                      Previous turn
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <span className="font-medium">Hand visibility</span>
                {(spectating ? (gameView?.players ?? []) : opponents).map((player) => (
                  <Button
                    key={player.id}
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        () => xmageApi.requestHandPermission(player.id),
                        `Asked to see ${player.name}'s hand.`,
                      )
                    }
                  >
                    Ask to see {player.name}&apos;s hand
                  </Button>
                ))}
                {!spectating && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={allowHandRequests ? "selected" : "outline"}
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        const next = !allowHandRequests;
                        setAllowHandRequests(next);
                        void runAction(
                          () => xmageApi.setHandPermissionAllowed(next),
                          next ? "Hand view requests enabled." : "Hand view requests blocked.",
                        );
                      }}
                    >
                      Allow requests: {allowHandRequests ? "On" : "Off"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          () => xmageApi.revokeHandPermissions(),
                          "Revoked hand view permissions.",
                        )
                      }
                    >
                      Revoke all
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>
      )}

      {sideboard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background p-4">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-3 rounded-md border border-border bg-card p-4 text-ui-body text-foreground">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">
                Sideboard — {sideboard.deckName} ({sideboard.timeLeft}s)
              </h2>
              <Button
                variant="selected"
                size="sm"
                disabled={busy}
                onClick={() => void submitSideboard()}
              >
                Submit deck
              </Button>
            </div>
            <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-2">
              <div className="flex min-h-0 flex-col">
                <h3 className="mb-1 font-medium">Maindeck ({sideboard.maindeck.length})</h3>
                <ul className="max-h-80 overflow-y-auto rounded border border-border bg-background p-2">
                  {sideboard.maindeck.map((card) => (
                    <li key={card.instanceId}>
                      <button
                        type="button"
                        className="w-full rounded px-2 py-1 text-left hover:bg-muted"
                        onClick={() => moveCard(card.instanceId, "main")}
                      >
                        {plainText(card.name)}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex min-h-0 flex-col">
                <h3 className="mb-1 font-medium">Sideboard ({sideboard.sideboard.length})</h3>
                <ul className="max-h-80 overflow-y-auto rounded border border-border bg-background p-2">
                  {sideboard.sideboard.map((card) => (
                    <li key={card.instanceId}>
                      <button
                        type="button"
                        className="w-full rounded px-2 py-1 text-left hover:bg-muted"
                        onClick={() => moveCard(card.instanceId, "side")}
                      >
                        {plainText(card.name)}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
