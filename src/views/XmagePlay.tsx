import { Navigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { moveSideboardCard } from "@/components/xmage/xmageSideboard.utils";
import { isFeatureEnabled } from "@/featureFlags";
import { ROUTES } from "@/lib/constants";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import { XmageConnectCard } from "@/views/xmage/XmageConnectCard";
import { XmageCreateTableTab } from "@/views/xmage/XmageCreateTableTab";
import { XmageDeckValidationBanner } from "@/views/xmage/XmageDeckValidationBanner";
import { XmageLobbyHeader } from "@/views/xmage/XmageLobbyHeader";
import { XmagePlaySideboardCard } from "@/views/xmage/XmagePlaySideboardCard";
import { XmageRoomChatTab } from "@/views/xmage/XmageRoomChatTab";
import { XmageSeatedTableCard } from "@/views/xmage/XmageSeatedTableCard";
import { XmageTablesTab } from "@/views/xmage/XmageTablesTab";
import { useXmageLobby } from "@/views/xmage/useXmageLobby";

export default function XmagePlay() {
  const enabled = usePreferencesStore((s) => s.xmageRuntimeEnabled);
  const lobby = useXmageLobby();

  if (!isFeatureEnabled("xmageRuntime") || !enabled) return <Navigate to={ROUTES.PLAY} replace />;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-ui-title">Play on an XMage server</h1>
      <p className="text-ui-body text-muted-foreground">
        Create or join tables, spectate running matches, check deck legality, and play with the
        XMage rules engine through a proxy.
      </p>

      {!lobby.connected && (
        <XmageConnectCard
          config={lobby.config}
          busy={lobby.busy}
          onConfigChange={lobby.setConfig}
          onConnect={() => void lobby.connect()}
        />
      )}

      {lobby.connected && (
        <>
          <XmageLobbyHeader
            host={lobby.config.host}
            release={lobby.release}
            roomUserCount={lobby.catalog.roomUsers.length}
            linkState={lobby.linkState}
            busy={lobby.busy}
            savedDecks={lobby.savedDecks}
            selectedDeckId={lobby.selected?.id ?? ""}
            hasSelectedDeck={Boolean(lobby.selected)}
            hasBotTypes={lobby.botTypes.length > 0}
            onRefresh={() => void lobby.refreshTables()}
            onDisconnect={() => void lobby.disconnect()}
            onSelectDeck={(id) => {
              lobby.setDeckId(id);
              lobby.setValidation(null);
            }}
            onCheckDeck={() => void lobby.checkDeck()}
            onPlayAi={() => void lobby.playAi()}
          />

          {lobby.validation && (
            <XmageDeckValidationBanner
              validation={lobby.validation}
              onDismiss={() => lobby.setValidation(null)}
            />
          )}

          {lobby.matchInfo && (
            <div className="flex items-center justify-between rounded-md border p-3 text-ui-body">
              <span>
                Match {lobby.matchInfo.matchOver ? "finished" : "in progress"} ·{" "}
                {lobby.matchInfo.wins}-{lobby.matchInfo.losses} {lobby.matchInfo.matchInfo}
              </span>
              <Button variant="outline" size="sm" onClick={() => lobby.setMatchInfo(null)}>
                Close
              </Button>
            </div>
          )}

          {lobby.sideboard && (
            <XmagePlaySideboardCard
              sideboard={lobby.sideboard}
              busy={lobby.busy}
              onMoveCard={(id, from) =>
                lobby.setSideboard((current) => moveSideboardCard(current, id, from))
              }
              onSubmit={() => void lobby.submitSideboard()}
            />
          )}

          {lobby.seated && (
            <XmageSeatedTableCard
              seated={lobby.seated}
              seatedRow={lobby.seatedRow}
              busy={lobby.busy}
              swapSelection={lobby.swapSelection}
              tableChatId={lobby.tableChatId}
              tableChatEntries={lobby.tableChatEntries}
              tableChatDraft={lobby.tableChatDraft}
              onStartMatch={() => void lobby.startSeatedMatch()}
              onLeaveOrRemove={(remove) => void lobby.leaveOrRemoveSeated(remove)}
              onSeatSwap={(seatNum) => void lobby.handleSeatSwap(seatNum)}
              onTableChatDraftChange={lobby.setTableChatDraft}
              onSendTableChat={() => void lobby.sendTableChat()}
            />
          )}

          <div className="flex gap-2">
            <Button
              variant={lobby.tab === "tables" ? "selected" : "outline"}
              size="sm"
              onClick={() => lobby.setTab("tables")}
            >
              Tables ({lobby.openRows.length} open / {lobby.runningRows.length} live)
            </Button>
            <Button
              variant={lobby.tab === "create" ? "selected" : "outline"}
              size="sm"
              onClick={() => lobby.setTab("create")}
            >
              Create table
            </Button>
            <Button
              variant={lobby.tab === "chat" ? "selected" : "outline"}
              size="sm"
              onClick={() => lobby.setTab("chat")}
            >
              Room chat ({lobby.catalog.roomUsers.length})
            </Button>
          </div>

          {lobby.tab === "tables" && (
            <XmageTablesTab
              filter={lobby.filter}
              allRows={lobby.allRows}
              openRows={lobby.openRows}
              runningRows={lobby.runningRows}
              passwords={lobby.passwords}
              busy={lobby.busy}
              hasSelectedDeck={Boolean(lobby.selected)}
              isSeated={Boolean(lobby.seated)}
              onFilterChange={lobby.setFilter}
              onPasswordChange={(tableId, password) =>
                lobby.setPasswords((current) => ({ ...current, [tableId]: password }))
              }
              onJoinTable={(table) => void lobby.joinExistingTable(table)}
              onWatchTable={(table) => void lobby.watchRunningTable(table)}
            />
          )}

          {lobby.tab === "create" && (
            <XmageCreateTableTab
              createOpts={lobby.createOpts}
              gameTypes={lobby.gameTypes}
              deckTypes={lobby.deckTypes}
              botTypes={lobby.botTypes}
              showAdvanced={lobby.showAdvanced}
              busy={lobby.busy}
              hasSelectedDeck={Boolean(lobby.selected)}
              isSeated={Boolean(lobby.seated)}
              onChange={lobby.setCreateOpts}
              onToggleAdvanced={() => lobby.setShowAdvanced((current) => !current)}
              onCreateAndSit={() => void lobby.createAndSit()}
            />
          )}

          {lobby.tab === "chat" && (
            <XmageRoomChatTab
              entries={lobby.roomChatEntries}
              roomUsers={lobby.catalog.roomUsers}
              roomChatId={lobby.catalog.roomChatId}
              draft={lobby.chatDraft}
              onDraftChange={lobby.setChatDraft}
              onSend={() => void lobby.sendRoomChat()}
            />
          )}
        </>
      )}

      {lobby.error && (
        <p role="alert" className="text-ui-body text-destructive">
          {lobby.error}
        </p>
      )}
    </div>
  );
}
