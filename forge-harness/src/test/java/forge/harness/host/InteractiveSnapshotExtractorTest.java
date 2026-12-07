package forge.harness.host;

import forge.StaticData;
import forge.ai.AiCache;
import forge.ai.ComputerUtilCombat;
import forge.ai.LobbyPlayerAi;
import forge.card.CardStateName;
import forge.deck.Deck;
import forge.game.Game;
import forge.game.GameRules;
import forge.game.GameStage;
import forge.game.GameType;
import forge.game.Match;
import forge.game.card.Card;
import forge.game.combat.Combat;
import forge.game.phase.PhaseType;
import forge.game.player.Player;
import forge.game.player.RegisteredPlayer;
import forge.game.spellability.SpellAbility;
import forge.game.zone.ZoneType;
import forge.gui.GuiBase;
import forge.harness.common.HeadlessGuiBase;
import forge.localinstance.properties.ForgePreferences.FPref;
import forge.model.FModel;

import java.util.List;
import java.util.Objects;
import java.util.Set;

public final class InteractiveSnapshotExtractorTest {
    private InteractiveSnapshotExtractorTest() {}

    public static void main(final String[] args) {
        assertFaceIndex(CardStateName.Backside, CardStateName.Original, 1);
        assertFaceIndex(null, CardStateName.Backside, 1);
        assertFaceIndex(CardStateName.Original, CardStateName.Backside, 0);
        assertFaceIndex(null, CardStateName.Original, 0);
        GuiBase.setInterface(new HeadlessGuiBase("forge/forge-gui/"));
        FModel.initialize(null, prefs -> {
            prefs.setPref(FPref.LOAD_CARD_SCRIPTS_LAZILY, true);
            prefs.setPref(FPref.UI_LANGUAGE, "en-US");
            return null;
        });
        manaPreviewDoesNotChangeSpellAbility();
        combatPreviewDoesNotUseAiCache();
        legacyRestoreClearsAiCache();
        System.out.println("PASS: mana preview, Fog preview cache isolation, and legacy restore");
    }

    private static void assertFaceIndex(
            final CardStateName abilityState,
            final CardStateName sourceState,
            final int expected
    ) {
        final int actual = InteractiveSnapshotExtractor.stackFaceIndex(abilityState, sourceState);
        if (actual != expected) {
            throw new AssertionError("expected " + expected + " but got " + actual);
        }
    }

    private static void manaPreviewDoesNotChangeSpellAbility() {
        final Game game = newGame();
        final Player player = game.getPlayers().get(0);
        addCard("Sphere of Resistance", player, ZoneType.Battlefield);
        final Card spirit = addCard("Benevolent River Spirit", player, ZoneType.Hand);
        final SpellAbility ability = spirit.getFirstSpellAbility();
        for (int i = 0; i < 2; i++) {
            assertEquals("{6}{U}{U}", InteractiveSnapshotExtractor.cardDto(game, spirit, true, player).effectiveManaCost);
            assertEquals(null, ability.getMaxWaterbend());
            assertEquals(null, ability.getActivatingPlayer());
        }
    }

    private static void combatPreviewDoesNotUseAiCache() {
        final Game game = newGame();
        final Player player = game.getPlayers().get(0);
        final Player opponent = game.getPlayers().get(1);
        final Card attacker = addCard("Grizzly Bears", player, ZoneType.Battlefield);
        final Card blocker = addCard("Grizzly Bears", opponent, ZoneType.Battlefield);
        final Combat combat = new Combat(player);
        game.getPhaseHandler().setCombat(combat);
        combat.addAttacker(attacker, opponent);
        combat.addBlocker(attacker, blocker);

        final Card fog = resolveFog(player);
        assertEquals(false, InteractiveSnapshotExtractor.cardDto(game, blocker, false, opponent).wouldDieInCombat);
        game.getAction().exileEffect(fog);
        assertEquals(2, ComputerUtilCombat.predictDamageTo(blocker, 2, attacker, true));

        AiCache.clear(game);
        final Card nextFog = resolveFog(player);
        assertEquals(0, ComputerUtilCombat.predictDamageTo(blocker, 2, attacker, true));
        game.getAction().exileEffect(nextFog);
        assertEquals(true, InteractiveSnapshotExtractor.cardDto(game, blocker, false, opponent).wouldDieInCombat);
        assertEquals(0, ComputerUtilCombat.predictDamageTo(blocker, 2, attacker, true));
    }

    private static void legacyRestoreClearsAiCache() {
        final Game game = newGame();
        final ManaBrewInteractiveSession session = new ManaBrewInteractiveSession("legacy-restore");
        session.attach(game.getMatch(), game, Set.of(), true);
        final Player player = game.getPlayers().get(0);
        final Player opponent = game.getPlayers().get(1);
        final Card attacker = addCard("Grizzly Bears", player, ZoneType.Battlefield);
        final var snapshot = session.captureSnapshot();
        resolveFog(player);
        assertEquals(0, ComputerUtilCombat.predictDamageTo(opponent, 2, attacker, true));

        session.restoreSnapshot(snapshot, player);
        final Card restoredAttacker = game.findById(attacker.getId());
        assertEquals(2, ComputerUtilCombat.predictDamageTo(opponent, 2, restoredAttacker, true));
    }

    private static Game newGame() {
        final List<RegisteredPlayer> players = List.of(
                new RegisteredPlayer(new Deck()).setPlayer(new LobbyPlayerAi("p1", null)),
                new RegisteredPlayer(new Deck()).setPlayer(new LobbyPlayerAi("p2", null)));
        final GameRules rules = new GameRules(GameType.Constructed);
        final Match match = new Match(rules, players, "InteractiveSnapshotExtractorTest");
        final Game game = new Game(players, rules, match);
        game.setAge(GameStage.Play);
        game.getPhaseHandler().devModeSet(PhaseType.MAIN1, game.getPlayers().get(0));
        return game;
    }

    private static Card addCard(final String name, final Player owner, final ZoneType zone) {
        StaticData.instance().attemptToLoadCard(name);
        final Card card = Card.fromPaperCard(FModel.getMagicDb().getCommonCards().getCard(name), owner);
        card.setGameTimestamp(owner.getGame().getNextTimestamp());
        owner.getZone(zone).add(card);
        return card;
    }

    private static Card resolveFog(final Player player) {
        final SpellAbility fog = addCard("Fog", player, ZoneType.Graveyard).getFirstSpellAbility();
        fog.setActivatingPlayer(player);
        fog.resolve();
        return player.getCardsIn(ZoneType.Command).stream()
                .filter(card -> card.getEffectSource() == fog.getHostCard())
                .findFirst().orElseThrow();
    }

    private static void assertEquals(final Object expected, final Object actual) {
        if (!Objects.equals(expected, actual)) {
            throw new AssertionError("expected " + expected + " but got " + actual);
        }
    }
}
