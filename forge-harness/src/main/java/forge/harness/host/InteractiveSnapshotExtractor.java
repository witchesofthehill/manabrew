package forge.harness.host;

import forge.harness.common.ParityCardMap;
import forge.harness.common.SnapshotExtractor;
import forge.harness.protocol.CardChoiceDto;
import forge.harness.protocol.CardChoiceDto_chosenCard;
import forge.harness.protocol.CardChoiceDto_color;
import forge.harness.protocol.CardChoiceDto_namedCard;
import forge.harness.protocol.CardChoiceDto_mode;
import forge.harness.protocol.CardChoiceDto_number;
import forge.harness.protocol.CardChoiceDto_player;
import forge.harness.protocol.CardChoiceDto_type;
import forge.harness.protocol.CardDto;
import forge.harness.protocol.CardIdentity;
import forge.harness.protocol.ClassLevelDto;
import forge.harness.protocol.SagaChapterDto;
import forge.harness.protocol.StationLevelDto;
import forge.harness.protocol.ManaColor;
import forge.harness.protocol.RoomDoor;
import forge.harness.protocol.ZoneKind;

import com.google.common.collect.Multimap;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import forge.ImageKeys;
import forge.card.ColorSet;
import forge.card.CardStateName;
import forge.card.CardTypeView;
import forge.card.MagicColor;
import forge.card.mana.ManaAtom;
import forge.game.Game;
import forge.game.GameEntity;
import forge.ai.AiCache;
import forge.ai.ComputerUtilCombat;
import forge.game.card.Card;
import forge.game.card.CardCollectionView;
import forge.game.card.CardState;
import forge.game.card.CounterEnumType;
import forge.game.card.CounterType;
import forge.game.combat.Combat;
import forge.game.cost.Cost;
import forge.game.cost.CostAdjustment;
import forge.game.keyword.KeywordInterface;
import forge.game.phase.PhaseType;
import forge.game.player.Player;
import forge.game.spellability.SpellAbility;
import forge.game.spellability.SpellAbilityStackInstance;
import forge.game.spellability.TargetChoices;
import forge.game.staticability.StaticAbility;
import forge.game.trigger.Trigger;
import forge.game.zone.ZoneType;
import forge.item.IPaperCard;
import forge.item.PaperToken;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;

public final class InteractiveSnapshotExtractor {
    private InteractiveSnapshotExtractor() {}

    static final class SecretChoiceVisibility {
        private final Map<String, Player> numberViewers = new ConcurrentHashMap<>();
        private final Map<String, Player> typeViewers = new ConcurrentHashMap<>();
        private final Map<String, Player> playerViewers = new ConcurrentHashMap<>();

        void rememberNumber(final String cardId, final Player viewer) {
            if (cardId != null) {
                numberViewers.put(cardId, viewer);
            }
        }

        void rememberType(final String cardId, final Player viewer) {
            if (cardId != null) {
                typeViewers.put(cardId, viewer);
            }
        }

        void rememberPlayer(final String cardId, final Player viewer) {
            if (cardId != null) {
                playerViewers.put(cardId, viewer);
            }
        }

        boolean canViewNumber(final Card card, final Player viewer) {
            return viewer != null
                    && numberViewers.get(SnapshotExtractor.javaCardId(card)) == viewer;
        }

        boolean canViewType(final Card card, final Player viewer) {
            return viewer != null
                    && typeViewers.get(SnapshotExtractor.javaCardId(card)) == viewer;
        }

        boolean canViewPlayer(final Card card, final Player viewer) {
            return viewer != null
                    && playerViewers.get(SnapshotExtractor.javaCardId(card)) == viewer;
        }

    }

    private static final Gson GSON = new GsonBuilder().create();

    public static String snapshotJson(
            final Game game,
            final SpellAbility castingAbility,
            final String gameId,
            final int viewer,
            final SecretChoiceVisibility secretChoiceVisibility,
            final HandKnowledge handKnowledge,
            final List<Map<String, Object>> checkpoints,
            final Map<String, Object> restoreVote,
            final boolean snapshotRecording
    ) {
        ParityCardMap.beginSnapshot(game);
        try {
            return GSON.toJson(buildGameView(
                    game, castingAbility, gameId, viewer, secretChoiceVisibility, handKnowledge,
                    checkpoints, restoreVote, snapshotRecording));
        } finally {
            ParityCardMap.endSnapshot();
        }
    }

    static com.google.gson.JsonObject verificationView(final Game game, final SpellAbility castingAbility,
            final String gameId, final int viewer, final SecretChoiceVisibility secretChoiceVisibility,
            final HandKnowledge handKnowledge) {
        ParityCardMap.beginSnapshot(game);
        try {
            final Map<String, Object> view = buildGameView(game, castingAbility, gameId, viewer,
                    secretChoiceVisibility, handKnowledge, List.of(), null, false);
            view.remove("checkpoints");
            view.remove("restoreVote");
            view.remove("snapshotRecording");
            return GSON.toJsonTree(view).getAsJsonObject();
        } finally {
            ParityCardMap.endSnapshot();
        }
    }

    private static Map<String, Object> buildGameView(
            final Game game,
            final SpellAbility castingAbility,
            final String gameId,
            final int viewer,
            final SecretChoiceVisibility secretChoiceVisibility,
            final HandKnowledge handKnowledge,
            final List<Map<String, Object>> checkpoints,
            final Map<String, Object> restoreVote,
            final boolean snapshotRecording
    ) {
        final Map<String, Object> base = SnapshotExtractor.extractSnapshot(game);

        final Player viewerPlayer = playerForIndex(game, viewer);
        final List<Map<String, Object>> players = new ArrayList<>();
        final List<Object> zones = new ArrayList<>();
        for (final Player player : game.getRegisteredPlayers()) {
            final int index = SnapshotExtractor.playerIndex(game, player);
            final String ownerId = "player-" + index;
            players.add(toPlayer(game, player, index, viewer));
            zones.add(handZone(game, player, index, viewerPlayer, secretChoiceVisibility, handKnowledge));
            zones.add(visibleZone("graveyard", ownerId, game, player.getCardsIn(ZoneType.Graveyard),
                    index, false, viewerPlayer, secretChoiceVisibility));
            zones.add(zoneWithVisibility("exile", ownerId, game,
                    player.getCardsIn(ZoneType.Exile), index, false, viewerPlayer, true,
                    secretChoiceVisibility));
            final List<Card> commandZone = new ArrayList<>();
            for (final Card card : player.getCardsIn(ZoneType.Command)) {
                if (!card.isImmutable() || !card.getSpellAbilities().isEmpty()) {
                    commandZone.add(card);
                }
            }
            zones.add(visibleZone("command", ownerId, game, commandZone, index, true,
                    viewerPlayer, secretChoiceVisibility));
            // Library bulk stays hidden (count only); the top card is included
            // when the viewer may see it (Augur/Courser-style statics), so
            // `count >= cards.length`.
            final List<JsonObject> libraryCards = new ArrayList<>();
            final CardCollectionView library = player.getCardsIn(ZoneType.Library);
            if (!library.isEmpty() && shownTo(library.get(0), viewerPlayer)) {
                libraryCards.add(visibleCard(toCard(
                        game, library.get(0), index, true, viewerPlayer, secretChoiceVisibility)));
            }
            zones.add(zoneEntry("library", ownerId, libraryCards, library.size()));
            zones.add(zoneEntry("attractions", ownerId, List.of(),
                    player.getCardsIn(ZoneType.AttractionDeck).size()));
            zones.add(visibleZone("junkyard", ownerId, game, player.getCardsIn(ZoneType.Junkyard),
                    index, false, viewerPlayer, secretChoiceVisibility));
        }
        final Map<String, List<JsonObject>> battlefieldByController = new LinkedHashMap<>();
        for (final Player player : game.getRegisteredPlayers()) {
            for (final Card card : player.getCardsIn(ZoneType.Battlefield)) {
                final String controllerId =
                        "player-" + SnapshotExtractor.playerIndex(game, card.getController());
                final CardDto dto = toCard(
                        game, card, SnapshotExtractor.playerIndex(game, card.getOwner()),
                        false, viewerPlayer, secretChoiceVisibility);
                if (card.isFaceDown() && !faceShownTo(card, viewerPlayer)) {
                    redact(dto);
                }
                battlefieldByController
                        .computeIfAbsent(controllerId, key -> new ArrayList<>())
                        .add(visibleCard(dto));
                if (card.hasMergedCard()) {
                    // Mutate pile members ride the battlefield zone as attachments of the
                    // top card; `mergedCardIds` is what tells them apart from real auras.
                    for (final Card merged : card.getMergedCards()) {
                        if (merged == card) {
                            continue;
                        }
                        final CardDto component = toCard(
                                game, merged, SnapshotExtractor.playerIndex(game, merged.getOwner()),
                                false, viewerPlayer, secretChoiceVisibility);
                        component.attachedTo = dto.id;
                        dto.attachmentIds.add(component.id);
                        battlefieldByController
                                .computeIfAbsent(controllerId, key -> new ArrayList<>())
                                .add(visibleCard(component));
                    }
                }
            }
        }
        for (final Player player : game.getRegisteredPlayers()) {
            final String controllerId = "player-" + SnapshotExtractor.playerIndex(game, player);
            final List<JsonObject> cards =
                    battlefieldByController.getOrDefault(controllerId, new ArrayList<>());
            zones.add(zoneEntry("battlefield", controllerId, cards, cards.size()));
        }

        final String activePlayerId = "player-" + asIndex(base.get("active_player"));

        final Map<String, Object> view = new LinkedHashMap<>();
        view.put("gameId", gameId);
        view.put("turn", base.get("turn"));
        view.put("step", normalizeStep((String) base.get("phase")));
        view.put("combatAssignments", snapshotCombat(game));
        view.put("activePlayerId", activePlayerId);
        view.put("priorityPlayerId", "player-" + asIndex(base.get("priority_player")));
        view.put("players", players);
        view.put("zones", zones);
        view.put("stack", snapshotStack(game, castingAbility, activePlayerId, viewerPlayer));
        view.put("gameOver", base.get("game_over"));
        view.put("dayTime", dayTime(game));
        view.put("checkpoints", checkpoints);
        view.put("snapshotRecording", snapshotRecording);
        if (restoreVote != null) {
            view.put("restoreVote", restoreVote);
        }
        final List<String> activePlaneNames = activePlaneNames(game);
        if (!activePlaneNames.isEmpty()) {
            view.put("activePlaneNames", activePlaneNames);
        }
        final Object winner = base.get("winner");
        if (winner != null) {
            view.put("winnerId", "player-" + winner);
        }
        final Player monarch = game.getMonarch();
        if (monarch != null) {
            view.put("monarchId", "player-" + SnapshotExtractor.playerIndex(game, monarch));
        }
        final Player initiative = game.getHasInitiative();
        if (initiative != null) {
            view.put("initiativeHolderId", "player-" + SnapshotExtractor.playerIndex(game, initiative));
        }
        return view;
    }

    static Map<String, Object> checkpointView(
            final Game game,
            final int checkpointId,
            final int turn,
            final PhaseType phase,
            final Player activePlayer
    ) {
        final Map<String, Object> view = new LinkedHashMap<>();
        view.put("checkpointId", checkpointId);
        view.put("turn", turn);
        view.put("step", normalizeStep(SnapshotExtractor.phaseToRustName(phase)));
        view.put("activePlayerId", "player-" + SnapshotExtractor.playerIndex(game, activePlayer));
        return view;
    }

    private static int asIndex(final Object value) {
        return value instanceof Number ? ((Number) value).intValue() : 0;
    }

    private static Map<String, Object> toPlayer(
            final Game game,
            final Player player,
            final int index,
            final int viewer
    ) {
        final Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", "player-" + index);
        out.put("name", player.getName());
        out.put("status", player.conceded() ? "conceded" : player.hasLost() ? "lost" : "playing");
        out.put("isHuman", index == viewer);
        out.put("life", player.getLife());
        out.put("maxHandSize", player.getMaxHandSize());
        out.put("unlimitedHandSize", player.isUnlimitedHandSize());
        out.put("landsPlayedThisTurn", player.getLandsPlayedThisTurn());
        out.put("maxLandPlaysPerTurn", player.getMaxLandPlays());
        out.put("unlimitedLandPlays", player.getMaxLandPlaysInfinite());
        out.put("cardsDrawnThisTurn", player.getNumDrawnThisTurn());
        out.put("damagePrevention", player.getPreventNextDamageTotalShields());
        out.put("isExtraTurn", player.isExtraTurn());
        out.put("extraTurnCount", player.getExtraTurnCount());
        final Player controller = player.getControllingPlayer();
        if (controller != null && controller != player) {
            out.put("controlledBy", "player-" + SnapshotExtractor.playerIndex(game, controller));
        }
        out.put("playerKeywords", playerKeywords(player));
        out.put("commanderCasts", commanderCasts(player));
        out.put("counters", playerCounters(player));
        out.put("manaPool", manaPool(player));
        out.put("commanderDamage", commanderDamage(game, player));
        out.put("hasCityBlessing", player.hasBlessing());
        out.put("ringLevel", player.getNumRingTemptedYou());
        out.put("speed", player.getSpeed());
        out.put("hasEnduringStory", player.hasEnduringStory());
        final Map<String, Object> dungeonState = dungeonState(player);
        if (dungeonState != null) {
            out.put("dungeonState", dungeonState);
        }
        final List<String> activeSchemeNames = activeSchemeNames(player);
        if (!activeSchemeNames.isEmpty()) {
            out.put("activeSchemeNames", activeSchemeNames);
        }
        final Integer teamNumber = teamNumber(game, player);
        if (teamNumber != null) {
            out.put("teamNumber", teamNumber);
        }
        return out;
    }

    private static List<String> activePlaneNames(final Game game) {
        final List<String> names = new ArrayList<>();
        if (game.getActivePlanes() == null) {
            return names;
        }
        for (final Card plane : game.getActivePlanes()) {
            names.add(plane.getName());
        }
        return names;
    }

    private static Map<String, Object> dungeonState(final Player player) {
        for (final Card card : player.getCardsIn(ZoneType.Command)) {
            if (!card.getType().isDungeon()) {
                continue;
            }
            final Map<String, Object> state = new LinkedHashMap<>();
            state.put("name", card.getName());
            state.put("room", card.getCurrentRoom() == null ? "" : card.getCurrentRoom());
            return state;
        }
        return null;
    }

    private static List<String> activeSchemeNames(final Player player) {
        final List<String> names = new ArrayList<>();
        for (final Card card : player.getCardsIn(ZoneType.Command)) {
            if (card.isScheme()) {
                names.add(card.getName());
            }
        }
        return names;
    }

    private static Integer teamNumber(final Game game, final Player player) {
        for (final Player other : game.getRegisteredPlayers()) {
            if (other != player && other.getTeam() == player.getTeam()) {
                return player.getTeam();
            }
        }
        return null;
    }

    private static Map<String, Integer> playerCounters(final Player player) {
        final Map<String, Integer> counters = new LinkedHashMap<>();
        putIfPositive(counters, "poison", player.getPoisonCounters());
        putIfPositive(counters, "energy", player.getCounters(CounterEnumType.ENERGY));
        putIfPositive(counters, "experience", player.getCounters(CounterEnumType.EXPERIENCE));
        putIfPositive(counters, "radiation", player.getCounters(CounterEnumType.RAD));
        putIfPositive(counters, "ticket", player.getCounters(CounterEnumType.TICKET));
        return counters;
    }

    private static void putIfPositive(final Map<String, Integer> map, final String key, final int value) {
        if (value > 0) {
            map.put(key, value);
        }
    }

    private static List<String> playerKeywords(final Player player) {
        final List<String> keywords = new ArrayList<>();
        for (final KeywordInterface keyword : player.getKeywords()) {
            keywords.add(keyword.getOriginal());
        }
        Collections.sort(keywords);
        return keywords;
    }

    private static Map<String, Integer> commanderCasts(final Player player) {
        final Map<String, Integer> casts = new LinkedHashMap<>();
        for (final Card commander : player.getCommanders()) {
            casts.put(SnapshotExtractor.javaCardId(commander), player.getCommanderCast(commander));
        }
        return casts;
    }

    private static Map<String, Object> visibleZone(
            final String zone,
            final String ownerId,
            final Game game,
            final Iterable<Card> cards,
            final int ownerIndex,
            final boolean castable,
            final Player viewerPlayer,
            final SecretChoiceVisibility secretChoiceVisibility
    ) {
        final List<JsonObject> views = new ArrayList<>();
        for (final Card card : cards) {
            views.add(visibleCard(toCard(
                    game, card, ownerIndex, castable, viewerPlayer, secretChoiceVisibility)));
        }
        return zoneEntry(zone, ownerId, views, views.size());
    }

    private static Map<String, Object> zoneEntry(
            final String zone,
            final String ownerId,
            final List<JsonObject> cards,
            final int count
    ) {
        final Map<String, Object> out = new LinkedHashMap<>();
        out.put("zone", zone);
        out.put("ownerId", ownerId);
        out.put("cards", cards);
        out.put("count", count);
        return out;
    }

    private static JsonObject visibleCard(final CardDto dto) {
        final JsonObject obj = GSON.toJsonTree(dto).getAsJsonObject();
        obj.addProperty("visibility", "visible");
        return obj;
    }

    private static JsonObject hiddenCard(final Card card) {
        final JsonObject obj = new JsonObject();
        obj.addProperty("visibility", "hidden");
        obj.addProperty("id", SnapshotExtractor.javaCardId(card));
        return obj;
    }

    private static Map<String, Object> handZone(
            final Game game,
            final Player owner,
            final int ownerIndex,
            final Player viewer,
            final SecretChoiceVisibility secretChoiceVisibility,
            final HandKnowledge handKnowledge
    ) {
        final List<JsonObject> views = new ArrayList<>();
        int count = 0;
        for (final Card card : owner.getCardsIn(ZoneType.Hand)) {
            count++;
            final CardDto dto;
            if (shownTo(card, viewer)) {
                dto = toCard(game, card, ownerIndex, true, viewer, secretChoiceVisibility);
                handKnowledge.remember(viewer, card, dto);
            } else {
                dto = handKnowledge.recalled(viewer, card);
            }
            if (dto != null) {
                views.add(visibleCard(dto));
            }
        }
        return zoneEntry("hand", "player-" + ownerIndex, views, count);
    }

    private static Map<String, Object> zoneWithVisibility(
            final String zone,
            final String ownerId,
            final Game game,
            final Iterable<Card> cards,
            final int ownerIndex,
            final boolean castable,
            final Player viewerPlayer,
            final boolean keepHiddenEntries,
            final SecretChoiceVisibility secretChoiceVisibility
    ) {
        final List<JsonObject> views = new ArrayList<>();
        int count = 0;
        for (final Card card : cards) {
            count++;
            if (shownTo(card, viewerPlayer)) {
                views.add(visibleCard(toCard(
                        game, card, ownerIndex, castable, viewerPlayer, secretChoiceVisibility)));
            } else if (keepHiddenEntries) {
                views.add(hiddenCard(card));
            }
        }
        return zoneEntry(zone, ownerId, views, count);
    }

    /** Forge's per-viewer visibility oracle; null viewer = spectator (public info only). */
    private static boolean shownTo(final Card card, final Player viewerPlayer) {
        if (viewerPlayer != null) {
            return card.getView().canBeShownTo(viewerPlayer.getView());
        }
        final ZoneType zone = card.getZone() == null ? null : card.getZone().getZoneType();
        if (zone == ZoneType.Exile || zone == ZoneType.Merged) {
            return !card.isFaceDown();
        }
        return zone == ZoneType.Battlefield
                || zone == ZoneType.Graveyard
                || zone == ZoneType.Command
                || zone == ZoneType.Stack
                || zone == ZoneType.Flashback;
    }

    /** CR 707.7: a face-down permanent's face is visible to its controller. */
    private static boolean faceShownTo(final Card card, final Player viewerPlayer) {
        if (viewerPlayer == null) {
            return false;
        }
        return card.getController() == viewerPlayer
                || card.getView().canFaceDownBeShownTo(viewerPlayer.getView());
    }

    private static void redact(final CardDto dto) {
        dto.finalChapter = null;
        dto.classLevel = null;
        dto.faceIndex = null;
        dto.unlockedDoors = null;
        dto.isSolved = null;
        dto.isSuspended = null;
        dto.isOnAdventure = null;
        dto.isPrototyped = null;
        dto.classLevels = Collections.emptyList();
        dto.sagaChapters = Collections.emptyList();
        dto.stationLevels = null;
        dto.choices = Collections.emptyList();
        dto.identity = new CardIdentity("", "", "", false, null);
        dto.cosmetics = null;
        dto.foil = false;
        dto.text = "";
        dto.keywordLabels = null;
        dto.manaCost = "";
        dto.flashbackCost = null;
        dto.kickerCost = null;
        dto.effectiveManaCost = null;
        dto.commanderTax = null;
        dto.madnessCost = null;
    }

    private static Player playerForIndex(final Game game, final int viewer) {
        if (viewer < 0) {
            return null;
        }
        for (final Player player : game.getRegisteredPlayers()) {
            if (SnapshotExtractor.playerIndex(game, player) == viewer) {
                return player;
            }
        }
        return null;
    }

    /** Hidden information: only the browser hosting the game may read it, for its own seat. */
    public static String libraryTopJson(final Game game, final int playerIndex, final int count) {
        final Player player = playerForIndex(game, playerIndex);
        final List<CardIdentity> top = new ArrayList<>();
        if (player != null) {
            final CardCollectionView library = player.getCardsIn(ZoneType.Library);
            for (int index = 0; index < Math.min(count, library.size()); index++) {
                final Card card = library.get(index);
                final IPaperCard paper = card.getPaperCard();
                top.add(new CardIdentity(
                        normalizeCardName(paper != null ? paper.getName() : card.getName()),
                        paper != null ? paper.getEdition() : card.getSetCode(),
                        paper != null ? paper.getCollectorNumber() : "",
                        card.isToken(),
                        null));
            }
        }
        return GSON.toJson(top);
    }

    private static String dayTime(final Game game) {
        if (game.isNeitherDayNorNight()) {
            return "neither";
        }
        return game.isNight() ? "night" : "day";
    }

    private static Map<String, Integer> manaPool(final Player player) {
        final Map<String, Integer> pool = new LinkedHashMap<>();
        pool.put("W", player.getManaPool().getAmountOfColor(MagicColor.WHITE));
        pool.put("U", player.getManaPool().getAmountOfColor(MagicColor.BLUE));
        pool.put("B", player.getManaPool().getAmountOfColor(MagicColor.BLACK));
        pool.put("R", player.getManaPool().getAmountOfColor(MagicColor.RED));
        pool.put("G", player.getManaPool().getAmountOfColor(MagicColor.GREEN));
        // ManaPool keys colorless by ManaAtom.COLORLESS (1 << 5), not
        // MagicColor.COLORLESS (0, "the absence of any color").
        pool.put("C", player.getManaPool().getAmountOfColor((byte) ManaAtom.COLORLESS));
        return pool;
    }

    private static Map<String, Integer> commanderDamage(final Game game, final Player player) {
        final Map<String, Integer> out = new LinkedHashMap<>();
        for (final Map.Entry<Card, Integer> entry : player.getCommanderDamage()) {
            if (entry.getValue() != null && entry.getValue() > 0) {
                out.put(SnapshotExtractor.javaCardId(entry.getKey()), entry.getValue());
            }
        }
        return out;
    }

    static CardDto cardDto(final Game game, final Card card, final boolean castable, final Player viewerPlayer) {
        final int ownerIndex = card.getOwner() != null ? SnapshotExtractor.playerIndex(game, card.getOwner()) : 0;
        final CardDto dto = toCard(game, card, ownerIndex, castable, viewerPlayer, null);
        if (card.isFaceDown() && !faceShownTo(card, viewerPlayer)) {
            redact(dto);
        }
        return dto;
    }

    private static List<String> mergedCardIds(final Card card) {
        final List<String> ids = new ArrayList<>();
        if (card.hasMergedCard()) {
            for (final Card merged : card.getMergedCards()) {
                if (merged != card) {
                    ids.add(SnapshotExtractor.javaCardId(merged));
                }
            }
        }
        return ids;
    }

    private static ManaColor manaColor(final String color) {
        if (color.equalsIgnoreCase("W") || color.equalsIgnoreCase("White")) {
            return ManaColor.W;
        }
        if (color.equalsIgnoreCase("U") || color.equalsIgnoreCase("Blue")) {
            return ManaColor.U;
        }
        if (color.equalsIgnoreCase("B") || color.equalsIgnoreCase("Black")) {
            return ManaColor.B;
        }
        if (color.equalsIgnoreCase("R") || color.equalsIgnoreCase("Red")) {
            return ManaColor.R;
        }
        if (color.equalsIgnoreCase("G") || color.equalsIgnoreCase("Green")) {
            return ManaColor.G;
        }
        if (color.equalsIgnoreCase("C") || color.equalsIgnoreCase("Colorless")) {
            return ManaColor.C;
        }
        return null;
    }

    private static List<CardChoiceDto> choices(
            final Game game,
            final Card card,
            final Player viewerPlayer,
            final SecretChoiceVisibility secretChoiceVisibility
    ) {
        final List<CardChoiceDto> choices = new ArrayList<>();
        final List<ManaColor> colors = new ArrayList<>();
        final List<String> chosenColors = card.getView().getChosenColors();
        if (chosenColors != null) {
            for (final String color : chosenColors) {
                final ManaColor parsed = manaColor(color);
                if (parsed != null) {
                    colors.add(parsed);
                }
            }
            if (!colors.isEmpty()) {
                choices.add(new CardChoiceDto_color(colors));
            }
        }

        final List<String> types = new ArrayList<>();
        String chosenType = card.getView().getChosenType();
        if (chosenType.isEmpty()
                && secretChoiceVisibility != null
                && secretChoiceVisibility.canViewType(card, viewerPlayer)
                && card.hasChosenType()) {
            chosenType = card.getChosenType();
        }
        if (!chosenType.isEmpty()) {
            types.add(chosenType);
        }
        if (!card.getView().getChosenType2().isEmpty()) {
            types.add(card.getView().getChosenType2());
        }
        if (!types.isEmpty()) {
            choices.add(new CardChoiceDto_type(types));
        }

        final List<String> namedCards = card.getView().getNamedCard();
        if (namedCards != null && !namedCards.isEmpty()) {
            choices.add(new CardChoiceDto_namedCard(new ArrayList<>(namedCards)));
        }
        if (!card.getView().getChosenCards().isEmpty()) {
            choices.add(new CardChoiceDto_chosenCard(card.getView().getChosenCards().size()));
        }
        String chosenNumber = card.getView().getChosenNumber();
        if (chosenNumber.isEmpty()
                && secretChoiceVisibility != null
                && secretChoiceVisibility.canViewNumber(card, viewerPlayer)
                && card.hasChosenNumber()) {
            chosenNumber = String.valueOf(card.getChosenNumber());
        }
        if (!chosenNumber.isEmpty()) {
            choices.add(new CardChoiceDto_number(Integer.parseInt(chosenNumber)));
        }
        if (!card.getView().getChosenMode().isEmpty()) {
            choices.add(new CardChoiceDto_mode(card.getView().getChosenMode()));
        }
        final boolean chosenPlayerVisible = card.getView().getChosenPlayer() != null
                || secretChoiceVisibility != null
                && secretChoiceVisibility.canViewPlayer(card, viewerPlayer);
        if (chosenPlayerVisible && card.getChosenPlayer() != null) {
            final Player player = card.getChosenPlayer();
            choices.add(new CardChoiceDto_player(
                    "player-" + SnapshotExtractor.playerIndex(game, player),
                    player.getName()));
        }
        return choices;
    }

    static CardDto paperCardDto(
            final IPaperCard paper,
            final String id,
            final String ownerPlayerId
    ) {
        final CardDto dto = new CardDto();
        dto.id = id;
        dto.identity = new CardIdentity(
                normalizeCardName(paper.getName()),
                paper.getEdition(),
                paper.getCollectorNumber(),
                paper.isToken(),
                null);
        dto.color = "";
        dto.manaCost = "";
        dto.types = Collections.emptyList();
        dto.subtypes = Collections.emptyList();
        dto.supertypes = Collections.emptyList();
        dto.classLevels = Collections.emptyList();
        dto.sagaChapters = Collections.emptyList();
        dto.text = "";
        dto.choices = Collections.emptyList();
        dto.controllerId = ownerPlayerId;
        dto.ownerId = ownerPlayerId;
        dto.keywords = Collections.emptyList();
        dto.counters = Collections.emptyMap();
        dto.attachmentIds = Collections.emptyList();
        dto.mergedCardIds = Collections.emptyList();
        dto.foil = paper.isFoil();
        return dto;
    }

    private static CardDto toCard(
            final Game game,
            final Card card,
            final int ownerIndex,
            final boolean castable,
            final Player viewerPlayer,
            final SecretChoiceVisibility secretChoiceVisibility
    ) {
        final CardDto dto = new CardDto();
        dto.id = SnapshotExtractor.javaCardId(card);
        dto.zone = card.getZone() == null ? null : cardZoneKind(card.getZone().getZoneType());
        final Card face = card.isImmutable() && card.getEffectSource() != null ? card.getEffectSource() : card;
        final IPaperCard paper = face.getPaperCard();
        final String name = paper != null && (face.isFaceDown() || face.getName().isEmpty())
                ? paper.getName() : face.getName();
        dto.identity = new CardIdentity(
                normalizeCardName(name),
                paper != null ? paper.getEdition() : face.getSetCode(),
                paper != null ? paper.getCollectorNumber() : "",
                face.isToken(),
                tokenScript(face, paper));
        dto.color = colorString(card.getColor());
        dto.manaCost = card.getManaCost() == null ? "" : card.getManaCost().toString();
        dto.cmc = card.getCMC();
        dto.types = coreTypes(card.getType());
        dto.subtypes = subtypes(card.getType());
        dto.supertypes = supertypes(card.getType());
        if (card.isCreature()) {
            final int ptDelta = pendingCounterRemoval(game, card, CounterEnumType.M1M1)
                    - pendingCounterRemoval(game, card, CounterEnumType.P1P1);
            dto.power = String.valueOf(card.getNetPower() + ptDelta);
            dto.toughness = String.valueOf(card.getNetToughness() + ptDelta);
            dto.basePower = card.getBasePower();
            dto.baseToughness = card.getBaseToughness();
        }
        if (card.isInPlay()) {
            if (card.getType().hasSubtype("Saga") && card.hasChapter()) {
                final int finalChapter = card.getFinalChapterNr();
                dto.finalChapter = finalChapter > 0 ? finalChapter : null;
            }
            if (card.isClassCard()) {
                dto.classLevel = card.getClassLevel();
            }
        }
        dto.classLevels = classLevels(card.getCurrentState());
        dto.sagaChapters = sagaChapters(card.getCurrentState());
        dto.stationLevels = stationLevels(card.getCurrentState());
        dto.text = normalizedOracle(card.getCurrentState());
        dto.choices = choices(game, card, viewerPlayer, secretChoiceVisibility);
        dto.controllerId = "player-" + SnapshotExtractor.playerIndex(game, card.getController());
        dto.ownerId = "player-" + ownerIndex;
        final Player owner = card.getOwner();
        if (card.isCommander() && owner != null) {
            dto.commanderTax = 2 * owner.getCommanderTaxCasts(card);
        }
        dto.tapped = card.isTapped();
        final List<KeywordInterface> keywords = card.getKeywords();
        keywords(keywords, dto);
        dto.counters = counterMap(game, card);
        dto.mergedCardIds = mergedCardIds(card);
        dto.damage = card.getDamage();
        dto.summoningSick = card.hasSickness();
        dto.isCopy = card.isCloned() || card.getCopiedPermanent() != null;
        dto.isDoubleFaced = card.isDoubleFaced() || card.isModal();
        dto.isTransformed = card.isTransformed();
        dto.faceIndex = stackFaceIndex(null, card.getCurrentStateName());
        dto.isFaceDown = card.isFaceDown();
        dto.isBestowed = card.isBestowed();
        dto.phasedOut = card.isPhasedOut();
        dto.exerted = card.getExertedThisTurn() > 0;
        dto.isRingBearer = card.isRingBearer();
        dto.isCrewed = card.getTimesCrewedThisTurn() > 0;
        dto.isMadnessExiled = card.isMadness();
        dto.isPlotted = card.isPlotted();
        dto.isWarpExiled = card.isWarped();
        if (card.isRoom() && !card.isLKI()) {
            dto.unlockedDoors = new ArrayList<>();
            if (card.getUnlockedRooms().contains(CardStateName.LeftSplit)) {
                dto.unlockedDoors.add(RoomDoor.LEFT);
            }
            if (card.getUnlockedRooms().contains(CardStateName.RightSplit)) {
                dto.unlockedDoors.add(RoomDoor.RIGHT);
            }
        }
        dto.isSolved = card.isSolved();
        dto.isSuspended = card.isInZone(ZoneType.Exile) && card.hasSuspend();
        dto.isOnAdventure = card.isInZone(ZoneType.Exile) && card.isOnAdventure();
        if (!card.isLKI()) {
            dto.isPrototyped = card.getPrototypeTimestamp() != -1;
        }
        dto.foil = card.hasPaperFoil();
        if (!card.isFaceDown() || faceShownTo(card, viewerPlayer)) {
            final var presentation = CardCosmeticBindings.get(game, card);
            if (presentation != null) {
                dto.cosmetics = presentation.getCosmetics();
                dto.foil = presentation.isFoil();
            }
        }

        final Card attachedTo = card.getAttachedTo();
        if (attachedTo != null) {
            dto.attachedTo = SnapshotExtractor.javaCardId(attachedTo);
        }
        final List<String> attachmentIds = new ArrayList<>();
        for (final Card attachment : card.getAttachedCards()) {
            attachmentIds.add(SnapshotExtractor.javaCardId(attachment));
        }
        dto.attachmentIds = attachmentIds;

        dto.flashbackCost = keywordCost(keywords, "Flashback");
        dto.kickerCost = keywordCost(keywords, "Kicker");
        dto.madnessCost = keywordCost(keywords, "Madness");

        final Combat combat = game.getCombat();
        if (combat != null) {
            final boolean attacking = combat.isAttacking(card);
            if (attacking) {
                dto.isAttacking = true;
                final Player defender = combat.getDefenderPlayerByAttacker(card);
                if (defender != null) {
                    dto.attackingPlayerId = "player-" + SnapshotExtractor.playerIndex(game, defender);
                }
                final GameEntity target = combat.getDefenderByAttacker(card);
                if (target instanceof Player) {
                    dto.attackTargetId =
                            "player-" + SnapshotExtractor.playerIndex(game, (Player) target);
                } else if (target instanceof Card) {
                    dto.attackTargetId = SnapshotExtractor.javaCardId((Card) target);
                }
            }
            // AI combat eval invoked from snapshot extraction, a context Forge
            // never calls it from; an escaped exception kills the game thread.
            if (attacking || combat.isBlocking(card)) {
                try {
                    dto.wouldDieInCombat = CombatPreview.wouldBeDestroyed(game, card, combat);
                } catch (final RuntimeException ignored) {
                    dto.wouldDieInCombat = false;
                }
            }
        }
        if (castable) {
            dto.effectiveManaCost = effectiveManaCost(card);
        }
        if (card.isFaceDown() && card.isInZone(ZoneType.Exile) && shownTo(card, viewerPlayer)) {
            alternateState(dto, card, card.getAlternateState());
        }
        return dto;
    }

    private static final class CombatPreview {
        private static final Map<Game, Multimap<String, List<Object>>> AI_CACHES = getAiCaches();

        @SuppressWarnings("unchecked")
        private static Map<Game, Multimap<String, List<Object>>> getAiCaches() {
            try {
                final Field field = AiCache.class.getDeclaredField("byGame");
                field.setAccessible(true);
                return (Map<Game, Multimap<String, List<Object>>>) field.get(null);
            } catch (final ReflectiveOperationException error) {
                throw new ExceptionInInitializerError(error);
            }
        }

        private static boolean wouldBeDestroyed(final Game game, final Card card, final Combat combat) {
            // Forge has no uncached entry point; hold its lock while using a private cache for the forecast.
            synchronized (AI_CACHES) {
                final var aiCache = AI_CACHES.remove(game);
                try {
                    return ComputerUtilCombat.combatantWouldBeDestroyed(card.getController(), card, combat);
                } finally {
                    if (aiCache == null) {
                        AI_CACHES.remove(game);
                    } else {
                        AI_CACHES.put(game, aiCache);
                    }
                }
            }
        }
    }

    private static void alternateState(final CardDto dto, final Card card, final CardState face) {
        dto.isFaceDown = false;
        dto.faceIndex = stackFaceIndex(null, face.getStateName());
        dto.color = colorString(face.getColor());
        dto.manaCost = face.getManaCost().toString();
        dto.cmc = face.getManaCost().getCMC();
        dto.types = coreTypes(face.getType());
        dto.subtypes = subtypes(face.getType());
        dto.supertypes = supertypes(face.getType());
        if (face.getType().isCreature()) {
            dto.power = String.valueOf(face.getBasePower());
            dto.toughness = String.valueOf(face.getBaseToughness());
            dto.basePower = face.getBasePower();
            dto.baseToughness = face.getBaseToughness();
        }
        dto.classLevels = classLevels(face);
        dto.sagaChapters = sagaChapters(face);
        dto.stationLevels = stationLevels(face);
        dto.text = normalizedOracle(face);
        final List<KeywordInterface> keywords = card.getKeywords(face);
        keywords(keywords, dto);
        dto.flashbackCost = keywordCost(keywords, "Flashback");
        dto.kickerCost = keywordCost(keywords, "Kicker");
        dto.madnessCost = keywordCost(keywords, "Madness");
    }

    static ZoneKind cardZoneKind(final ZoneType zone) {
        switch (zone) {
            case Hand:
                return ZoneKind.HAND;
            case Graveyard:
            case Flashback:
                return ZoneKind.GRAVEYARD;
            case Battlefield:
            case Merged:
                return ZoneKind.BATTLEFIELD;
            case Exile:
                return ZoneKind.EXILE;
            case Command:
                return ZoneKind.COMMAND;
            case AttractionDeck:
                return ZoneKind.ATTRACTIONS;
            case Junkyard:
                return ZoneKind.JUNKYARD;
            case Library:
                return ZoneKind.LIBRARY;
            case Sideboard:
                return ZoneKind.SIDEBOARD;
            default:
                return null;
        }
    }

    private static String normalizedOracle(final CardState state) {
        return state.getOracleText().replace("\\n", "\n");
    }

    private static List<StationLevelDto> stationLevels(final CardState state) {
        final CardTypeView type = state.getType();
        if (!type.hasSubtype("Spacecraft") && !type.hasSubtype("Planet")) {
            return null;
        }
        TreeMap<Integer, StationLevelDto> levels = null;
        for (final StaticAbility ability : state.getStaticAbilities()) {
            if (!ability.isIntrinsic() || !ability.hasParam("Station")) {
                continue;
            }
            final int threshold;
            try {
                threshold = Integer.parseInt(ability.getParam("Station").trim());
            } catch (NumberFormatException ignored) {
                continue;
            }
            if (levels == null) {
                levels = new TreeMap<>();
            }
            levels.put(threshold, new StationLevelDto(
                    threshold, ability.getParam("SetPower"), ability.getParam("SetToughness")));
        }
        return levels == null ? null : new ArrayList<>(levels.values());
    }

    private static List<ClassLevelDto> classLevels(final CardState state) {
        if (!state.getType().hasStringType("Class")) {
            return Collections.emptyList();
        }
        final List<ClassLevelDto> levels = new ArrayList<>();
        levels.add(new ClassLevelDto(1, "", null));
        int current = 0;
        for (final String rawLine : normalizedOracle(state).split("\\R")) {
            final String line = rawLine.trim();
            if (line.isEmpty()) {
                continue;
            }
            if (line.startsWith("(") && levels.size() == 1 && levels.get(0).oracle.isEmpty()) {
                continue;
            }
            final int marker = line.lastIndexOf(": Level ");
            if (marker >= 0) {
                try {
                    final int level = Integer.parseInt(line.substring(marker + 8));
                    levels.add(new ClassLevelDto(level, "", line.substring(0, marker).trim()));
                    current = levels.size() - 1;
                    continue;
                } catch (NumberFormatException ignored) {
                }
            }
            final ClassLevelDto level = levels.get(current);
            level.oracle = level.oracle.isEmpty() ? line : level.oracle + "\n" + line;
        }
        if (levels.stream().allMatch(level -> level.oracle.isEmpty())) {
            return Collections.emptyList();
        }

        levels.sort(java.util.Comparator.comparingInt(level -> level.level));
        return levels;
    }

    private static List<SagaChapterDto> sagaChapters(final CardState state) {
        if (!state.getType().hasSubtype("Saga")) {
            return Collections.emptyList();
        }
        final List<SagaChapterDto> chapters = new ArrayList<>();
        SagaChapterDto current = null;
        for (final String rawLine : normalizedOracle(state).split("\\R")) {
            final String line = rawLine.trim();
            if (line.isEmpty()) {
                continue;
            }
            final String[] heading = splitChapterHeading(line);
            if (heading != null) {
                final List<Integer> positions = new ArrayList<>();
                boolean valid = true;
                for (final String label : heading[0].split(",")) {
                    final Integer position = romanValue(label.trim());
                    if (position == null) {
                        valid = false;
                        break;
                    }
                    positions.add(position);
                }
                if (valid) {
                    current = new SagaChapterDto(positions, heading[1]);
                    chapters.add(current);
                    continue;
                }
            }
            if (current != null && line.startsWith("•")) {
                current.oracle = current.oracle + "\n" + line;
            }
        }
        return chapters;
    }

    private static String[] splitChapterHeading(final String line) {
        for (final String separator : new String[] {" — ", " – ", " - "}) {
            final int index = line.indexOf(separator);
            if (index >= 0) {
                return new String[] {
                    line.substring(0, index),
                    line.substring(index + separator.length())
                };
            }
        }
        return null;
    }

    private static Integer romanValue(final String value) {
        int total = 0;
        int previous = 0;
        for (int i = value.length() - 1; i >= 0; --i) {
            final int current;
            switch (value.charAt(i)) {
                case 'I': current = 1; break;
                case 'V': current = 5; break;
                case 'X': current = 10; break;
                case 'L': current = 50; break;
                case 'C': current = 100; break;
                case 'D': current = 500; break;
                case 'M': current = 1000; break;
                default: return null;
            }
            if (current < previous) {
                total -= current;
            } else {
                total += current;
                previous = current;
            }
        }
        return total > 0 ? total : null;
    }

    private static String keywordCost(final List<KeywordInterface> keywords, final String name) {
        for (final KeywordInterface keyword : keywords) {
            final String original = keyword.getOriginal();
            if (original == null || !original.startsWith(name)) {
                continue;
            }
            final String rest = original.substring(name.length());
            if (!rest.startsWith(":")) {
                continue;
            }
            final String body = rest.substring(1);
            final int next = body.indexOf(':');
            final String cost = (next >= 0 ? body.substring(0, next) : body).trim();
            if (!cost.isEmpty()) {
                return cost;
            }
        }
        return null;
    }

    private static String effectiveManaCost(final Card card) {
        if (card.isLand()) {
            return null;
        }
        final SpellAbility sa = card.getFirstSpellAbility();
        if (sa == null || !sa.isSpell() || sa.isCastFaceDown() || sa.getPayCosts() == null) {
            return null;
        }
        final Player activator = sa.getActivatingPlayer();
        try {
            final SpellAbility preview = sa.copy(card, activator == null ? card.getController() : activator, true);
            final Cost adjusted = CostAdjustment.adjust(preview.getPayCosts(), preview, false);
            if (adjusted == null || adjusted.getCostMana() == null) {
                return null;
            }
            final String effective = adjusted.getCostMana().getMana().toString();
            final String printed = card.getManaCost() == null ? "" : card.getManaCost().toString();
            return effective.isEmpty() || effective.equals(printed) ? null : effective;
        } catch (final RuntimeException error) {
            return null;
        }
    }

    private static String colorString(final ColorSet colors) {
        final StringBuilder sb = new StringBuilder();
        if (colors.hasWhite()) {
            sb.append('W');
        }
        if (colors.hasBlue()) {
            sb.append('U');
        }
        if (colors.hasBlack()) {
            sb.append('B');
        }
        if (colors.hasRed()) {
            sb.append('R');
        }
        if (colors.hasGreen()) {
            sb.append('G');
        }
        return sb.toString();
    }

    private static List<String> coreTypes(final CardTypeView cardType) {
        final List<String> out = new ArrayList<>();
        for (final Object type : cardType.getCoreTypes()) {
            out.add(String.valueOf(type));
        }
        return out;
    }

    private static List<String> subtypes(final CardTypeView cardType) {
        final List<String> out = new ArrayList<>();
        for (final String subtype : cardType.getSubtypes()) {
            out.add(subtype);
        }
        return out;
    }

    private static List<String> supertypes(final CardTypeView cardType) {
        final List<String> out = new ArrayList<>();
        for (final Object supertype : cardType.getSupertypes()) {
            out.add(String.valueOf(supertype));
        }
        return out;
    }

    private static void keywords(final List<KeywordInterface> keywords, final CardDto dto) {
        dto.keywords = new ArrayList<>();
        dto.keywordLabels = new TreeMap<>();
        dto.grantedKeywords = new ArrayList<>();
        final Set<String> intrinsic = new HashSet<>();
        for (final KeywordInterface keyword : keywords) {
            if (keyword.isIntrinsic()) {
                intrinsic.add(keyword.getOriginal());
            }
        }
        for (final KeywordInterface keyword : keywords) {
            final String original = keyword.getOriginal();
            dto.keywords.add(original);
            dto.keywordLabels.put(original, keyword.getTitle());
            if (!intrinsic.contains(original) && !dto.grantedKeywords.contains(original)) {
                dto.grantedKeywords.add(original);
            }
        }
    }

    private static int pendingCounterRemoval(final Game game, final Card card, final CounterType type) {
        if (game == null || card == null || type == null) {
            return 0;
        }
        int total = 0;
        for (final Player player : game.getRegisteredPlayers()) {
            if (player.getController() instanceof ManaBrewInteractiveController controller) {
                total += controller.pendingCounterRemoval(card, type);
            }
        }
        return total;
    }

    private static Map<String, Integer> counterMap(final Game game, final Card card) {
        final Map<String, Integer> counters = new TreeMap<>();
        for (final com.google.common.collect.Multiset.Entry<CounterType> entry : card.getCounters().entrySet()) {
            final int remaining = entry.getCount() - pendingCounterRemoval(game, card, entry.getElement());
            if (remaining > 0) {
                counters.put(uiCounterName(entry.getElement()), remaining);
            }
        }
        return counters;
    }

    private static List<Map<String, Object>> snapshotCombat(final Game game) {
        final List<Map<String, Object>> out = new ArrayList<>();
        final Combat combat = game.getCombat();
        if (combat == null) {
            return out;
        }
        for (final Card attacker : combat.getAttackers()) {
            for (final Card blocker : combat.getBlockers(attacker)) {
                final Map<String, Object> block = new LinkedHashMap<>();
                block.put("blockerId", SnapshotExtractor.javaCardId(blocker));
                block.put("attackerId", SnapshotExtractor.javaCardId(attacker));
                out.add(block);
            }
        }
        return out;
    }

    private static List<Map<String, Object>> snapshotStack(
            final Game game,
            final SpellAbility castingAbility,
            final String activePlayerId,
            final Player viewerPlayer
    ) {
        final List<Map<String, Object>> out = new ArrayList<>();
        final List<SpellAbilityStackInstance> entries = new ArrayList<>();
        for (final SpellAbilityStackInstance item : game.getStack()) {
            entries.add(item);
        }
        Collections.reverse(entries);
        int index = 0;
        for (final SpellAbilityStackInstance item : entries) {
            final Map<String, Object> stackItem = new LinkedHashMap<>();
            stackItem.put("id", stackItemId(item));
            final Card source = item.getSourceCard();
            final Card visibleSource = stackSourceShownTo(source, viewerPlayer) ? source : null;
            stackItem.put("sourceId", source == null
                    ? "engine-stack-source-" + index
                    : SnapshotExtractor.javaCardId(source));
            final SpellAbility sa = item.getSpellAbility();
            stackItem.put("controllerId", sa != null && sa.getActivatingPlayer() != null
                    ? "player-" + SnapshotExtractor.playerIndex(game, sa.getActivatingPlayer())
                    : activePlayerId);
            stackItem.put("ownerId", source != null && source.getOwner() != null
                    ? "player-" + SnapshotExtractor.playerIndex(game, source.getOwner())
                    : "");
            final String text = item.getStackDescription();
            if (visibleSource != null) {
                stackItem.put("sourceCard", stackSourceCard(game, visibleSource, sa, viewerPlayer));
            } else if (source == null) {
                stackItem.put("identity", new CardIdentity(text, "", "", false, null));
            }
            stackItem.put("text", text);
            if (visibleSource != null) {
                putIfNotBlank(stackItem, "sourceAbilityText", sourceAbilityText(sa, text));
            }
            stackItem.put("isPermanentSpell", source != null && item.isSpell() && source.isPermanent());
            stackItem.put("isCasting", false);
            stackItem.put("targets", stackTargets(game, sa, item, text));
            out.add(stackItem);
            index++;
        }
        final Map<String, Object> casting = castingStackEntry(
                game, castingAbility, activePlayerId, viewerPlayer);
        if (casting != null) {
            out.add(casting);
        }
        return out;
    }

    private static Map<String, Object> castingStackEntry(
            final Game game,
            final SpellAbility castingAbility,
            final String activePlayerId,
            final Player viewerPlayer
    ) {
        if (castingAbility == null) {
            return null;
        }
        if (!castingAbility.isSpell()) {
            return null;
        }
        final Card source = castingAbility.getHostCard();
        if (source == null) {
            return null;
        }
        for (final SpellAbilityStackInstance item : game.getStack()) {
            if (item.getSpellAbility() == castingAbility || item.getSourceCard() == source) {
                return null;
            }
        }
        final Card visibleSource = stackSourceShownTo(source, viewerPlayer) ? source : null;
        final Map<String, Object> stackItem = new LinkedHashMap<>();
        stackItem.put("id", "casting-" + castingAbility.getId());
        stackItem.put("sourceId", SnapshotExtractor.javaCardId(source));
        stackItem.put("controllerId", castingAbility.getActivatingPlayer() != null
                ? "player-" + SnapshotExtractor.playerIndex(game, castingAbility.getActivatingPlayer())
                : activePlayerId);
        stackItem.put("ownerId", source.getOwner() != null
                ? "player-" + SnapshotExtractor.playerIndex(game, source.getOwner())
                : "");
        if (visibleSource != null) {
            stackItem.put("sourceCard", stackSourceCard(game, visibleSource, castingAbility, viewerPlayer));
        }
        final String text = visibleSource == null ? "Casting a spell" : castingAbility.toString();
        stackItem.put("text", text);
        if (visibleSource != null && !source.isPermanent()) {
            putIfNotBlank(stackItem, "sourceAbilityText", text.trim());
        }
        stackItem.put("isPermanentSpell", castingAbility.isSpell() && source.isPermanent());
        stackItem.put("isCasting", true);
        stackItem.put("targets", stackTargets(game, castingAbility, null, text));
        return stackItem;
    }

    private static CardDto stackSourceCard(
            final Game game,
            final Card source,
            final SpellAbility ability,
            final Player viewerPlayer
    ) {
        final CardDto dto = toCard(
                game, source,
                source.getOwner() == null ? 0 : SnapshotExtractor.playerIndex(game, source.getOwner()),
                false, viewerPlayer, null);
        dto.faceIndex = stackFaceIndex(source, ability);
        if (source.isLKI() && ability != null && ability.isSpell()) {
            dto.isPrototyped = ability.hasParam("Prototype");
        }
        return dto;
    }

    private static boolean stackSourceShownTo(final Card source, final Player viewerPlayer) {
        if (source == null) {
            return false;
        }
        if (source.getZone() != null) {
            return shownTo(source, viewerPlayer)
                    && (!source.isFaceDown() || faceShownTo(source, viewerPlayer));
        }
        if (source.getLastKnownZone() == null) {
            return false;
        }
        final ZoneType zone = source.getLastKnownZone().getZoneType();
        final boolean visible = switch (zone) {
            case Battlefield, Graveyard, Command, Stack, Flashback, Junkyard, Ante -> true;
            case Exile, Merged -> !source.isFaceDown();
            case Hand -> viewerPlayer != null && source.getController() == viewerPlayer;
            default -> false;
        };
        return visible && (!source.isFaceDown() || faceShownTo(source, viewerPlayer));
    }

    static String sourceAbilityText(final SpellAbility ability) {
        return sourceAbilityText(ability, null);
    }

    private static String sourceAbilityText(final SpellAbility ability, final String stackText) {
        if (ability == null) {
            return null;
        }
        if (ability.isTrigger()) {
            final Trigger trigger = ability.getTrigger();
            String text = trigger.toString(true);
            if (text.contains("ABILITY")) {
                text = stackText == null ? trigger.replaceAbilityText(text, ability, true) : stackText;
            }
            return text.trim();
        }
        final Card source = ability.getHostCard();
        if (ability.isSpell() && source != null && source.isPermanent()) {
            return null;
        }
        return ability.toString().trim();
    }

    private static void putIfNotBlank(
            final Map<String, Object> target,
            final String key,
            final String value
    ) {
        if (value != null && !value.isEmpty()) {
            target.put(key, value);
        }
    }

    private static int stackFaceIndex(final Card source, final SpellAbility ability) {
        if (source == null) {
            return 0;
        }
        final CardStateName abilityState = ability != null && ability.getCardState() != null
                ? ability.getCardStateName()
                : null;
        return stackFaceIndex(abilityState, source.getCurrentStateName());
    }

    static int stackFaceIndex(final CardStateName abilityState, final CardStateName sourceState) {
        final CardStateName state = abilityState != null ? abilityState : sourceState;
        return state == CardStateName.Backside || state == CardStateName.RightSplit
                || state == CardStateName.Secondary ? 1 : 0;
    }

    private static List<Map<String, Object>> stackTargets(final Game game, final SpellAbility ability,
            final SpellAbilityStackInstance item, final String text) {
        final List<Map<String, Object>> out = new ArrayList<>();
        // Mirror Forge's StackItemView (and the Rust collect_stack_targets): targets
        // live per ability node, so walk the sub-ability chain, not just the root.
        SpellAbilityStackInstance node = item;
        for (SpellAbility sa = ability; sa != null;
                sa = sa.getSubAbility(), node = node == null ? null : node.getSubInstance()) {
            final TargetChoices targets = sa.getTargets();
            if (targets == null || targets.isEmpty()) {
                continue;
            }
            final String oracle = node == null || node == item ? text : node.getStackDescription();
            for (final Card card : targets.getTargetCards()) {
                out.add(stackTarget("card", SnapshotExtractor.javaCardId(card), oracle));
            }
            for (final Player player : targets.getTargetPlayers()) {
                out.add(stackTarget("player", "player-" + SnapshotExtractor.playerIndex(game, player), oracle));
            }
        }
        return out;
    }


    static String tokenScript(final Card card, final IPaperCard paper) {
        if (!card.isToken() || !(paper instanceof PaperToken token)) {
            return null;
        }
        final String imageName = ImageKeys.getTokenImageName(token.getImageKey(0));
        if (imageName == null || imageName.isBlank()) {
            return null;
        }
        return imageName.split("\\|", 2)[0];
    }

    private static Map<String, Object> stackTarget(final String kind, final String id, final String oracle) {
        final Map<String, Object> target = new LinkedHashMap<>();
        target.put("kind", kind);
        target.put("id", id);
        target.put("intent", "hostile");
        if (oracle != null && !oracle.isEmpty()) {
            target.put("oracle", oracle);
        }
        return target;
    }

    static String stackItemId(final SpellAbilityStackInstance item) {
        return "engine-stack-" + item.getId();
    }

    static String normalizeCardName(final String name) {
        if (name != null && name.startsWith("Troll of Khazad-d") && name.endsWith("m")) {
            return "Troll of Khazad-dûm";
        }
        return name;
    }

    private static String normalizeStep(final String phase) {
        if (phase == null) {
            return "untap";
        }
        switch (phase) {
            case "Untap": return "untap";
            case "Upkeep": return "upkeep";
            case "Draw": return "draw";
            case "Main1": return "main1";
            case "CombatBegin": return "combatBegin";
            case "CombatDeclareAttackers": return "combatDeclareAttackers";
            case "CombatDeclareBlockers": return "combatDeclareBlockers";
            case "CombatFirstStrikeDamage": return "combatFirstStrikeDamage";
            case "CombatDamage": return "combatDamage";
            case "CombatEnd": return "combatEnd";
            case "Main2": return "main2";
            case "EndOfTurn": return "endOfTurn";
            case "Cleanup": return "cleanup";
            default: return "untap";
        }
    }

    private static String uiCounterName(final CounterType counterType) {
        if (counterType instanceof CounterEnumType) {
            final CounterEnumType counterEnumType = (CounterEnumType) counterType;
            switch (counterEnumType) {
                case P1P1: return "P1P1";
                case M1M1: return "M1M1";
                default: return pascalCase(counterEnumType.name());
            }
        }
        return pascalCase(counterType.getName());
    }

    private static String pascalCase(final String name) {
        if (name == null || name.isEmpty()) {
            return "";
        }
        return Character.toUpperCase(name.charAt(0)) + name.substring(1).toLowerCase();
    }
}
