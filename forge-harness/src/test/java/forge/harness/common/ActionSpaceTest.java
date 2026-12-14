package forge.harness.common;

import forge.StaticData;
import forge.ai.LobbyPlayerAi;
import forge.ai.PlayerControllerAi;
import forge.card.CardStateName;
import forge.card.ColorSet;
import forge.card.MagicColor;
import forge.card.mana.ManaCost;
import forge.deck.Deck;
import forge.game.Game;
import forge.game.GameRules;
import forge.game.GameStage;
import forge.game.GameType;
import forge.game.Match;
import forge.game.ability.AbilityFactory;
import forge.game.ability.AbilityKey;
import forge.game.card.Card;
import forge.game.card.CardCollection;
import forge.game.card.CardCollectionView;
import forge.game.card.CounterEnumType;
import forge.game.cost.CostPart;
import forge.game.cost.CostPartMana;
import forge.game.mana.ManaCostBeingPaid;
import forge.game.mana.ManaConversionMatrix;
import forge.game.phase.PhaseType;
import forge.game.player.Player;
import forge.game.player.RegisteredPlayer;
import forge.game.spellability.SpellAbility;
import forge.game.zone.ZoneType;
import forge.gui.GuiBase;
import forge.item.IPaperCard;
import forge.localinstance.properties.ForgePreferences.FPref;
import forge.model.FModel;

import java.util.ArrayList;
import java.util.List;

public final class ActionSpaceTest {
    private ActionSpaceTest() {}

    public static void main(final String[] args) {
        GuiBase.setInterface(new HeadlessGuiBase("forge/forge-gui/"));
        FModel.initialize(null, prefs -> {
            prefs.setPref(FPref.LOAD_CARD_SCRIPTS_LAZILY, true);
            prefs.setPref(FPref.UI_LANGUAGE, "en-US");
            return null;
        });

        stackGrantedAffinityIsOffered();
        stackGrantedAffinityNeedsTheGrant();
        stackGrantedAffinityLeavesNoResidue();
        targetDiscountedSpellIsOffered();
        targetDiscountedSpellNeedsTheDiscountTarget();
        relativeTargetDiscountIsOffered();
        relativeTargetDiscountNeedsTheDiscountTarget();
        targetsDependingOnAnnouncedXAreOffered();
        announcedXWithoutTargetsIsNotOffered();
        equipAlternateCostIsOffered();
        equipAlternateCostNeedsTheCounter();
        reconfigureAlternateCostIsOffered();
        reconfigureAlternateCostNeedsTheEnergy();
        blackLotusAutoPayChoosesSingleColorForVirtussManeuver();
        singleBlackLotusCannotCastTwoColorSpell();
        twoBlackLotusesCanCastAndAutoPayTwoColorSpell();
        manyBlackLotusesCanCastAndAutoPayThreeColorSpell();
        blackLotusAutoPayPaysHybridManaWithoutPrompting();
        twilightMireConverterAutoPaysTwoColors();
        cascadingCataractsComboAutoPaysFiveColors();
        equalSizeMultiManaPlainAbilitiesBothUsable();
        graveyardCastDiscountIsOffered();
        graveyardCastDiscountSkipsHandCasts();
        System.exit(0);
    }

    private static void blackLotusAutoPayChoosesSingleColorForVirtussManeuver() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Black Lotus", p, ZoneType.Battlefield);
        final Card spell = add("Virtus's Maneuver", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Virtus's Maneuver")) {
            throw new AssertionError("Virtus's Maneuver was not offered with Black Lotus");
        }
        final List<SpellAbility> activated = autoFloatAndVerifyPayable(p, spell.getFirstSpellAbility());
        if (activated.size() != 1) {
            throw new AssertionError("Expected 1 activation, got " + activated.size());
        }
        if (p.getManaPool().getAmountOfColor(MagicColor.BLACK) != 3) {
            throw new AssertionError("Expected 3 black mana in pool, got " + p.getManaPool());
        }
    }

    private static void singleBlackLotusCannotCastTwoColorSpell() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Black Lotus", p, ZoneType.Battlefield);
        add("Baleful Strix", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (offered(p, true).contains("Baleful Strix")) {
            throw new AssertionError("Baleful Strix ({U}{B}) offered with only one Black Lotus");
        }
    }

    private static void twoBlackLotusesCanCastAndAutoPayTwoColorSpell() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Black Lotus", p, ZoneType.Battlefield);
        add("Black Lotus", p, ZoneType.Battlefield);
        final Card spell = add("Baleful Strix", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Baleful Strix")) {
            throw new AssertionError("Baleful Strix ({U}{B}) was not offered with two Black Lotuses");
        }
        final List<SpellAbility> activated = autoFloatAndVerifyPayable(p, spell.getFirstSpellAbility());
        if (activated.size() != 2) {
            throw new AssertionError("Expected 2 activations for {U}{B}, got " + activated.size());
        }
    }

    private static void manyBlackLotusesCanCastAndAutoPayThreeColorSpell() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        for (int i = 0; i < 10; i++) {
            add("Black Lotus", p, ZoneType.Battlefield);
        }
        final Card spell = add("Mantis Rider", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Mantis Rider")) {
            throw new AssertionError("Mantis Rider ({U}{R}{W}) was not offered with ten Black Lotuses");
        }
        final List<SpellAbility> activated = autoFloatAndVerifyPayable(p, spell.getFirstSpellAbility());
        if (activated.size() != 3) {
            throw new AssertionError("Expected 3 activations for {U}{R}{W}, got " + activated.size());
        }
    }

    private static void blackLotusAutoPayPaysHybridManaWithoutPrompting() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Black Lotus", p, ZoneType.Battlefield);
        final Card spell = add("Nightveil Specter", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Nightveil Specter")) {
            throw new AssertionError("Nightveil Specter ({U/B}{U/B}{U/B}) was not offered with Black Lotus");
        }
        final List<SpellAbility> activated = autoFloatAndVerifyPayable(p, spell.getFirstSpellAbility());
        if (activated.size() != 1) {
            throw new AssertionError("Expected 1 activation for Nightveil Specter, got " + activated.size());
        }
    }

    private static void twilightMireConverterAutoPaysTwoColors() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Twilight Mire", p, ZoneType.Battlefield);
        add("Swamp", p, ZoneType.Battlefield);
        final Card spell = add("Lotleth Troll", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Lotleth Troll")) {
            throw new AssertionError("Lotleth Troll ({B}{G}) was not offered with Twilight Mire + Swamp");
        }
        autoFloatAndVerifyPayable(p, spell.getFirstSpellAbility());
    }

    private static void cascadingCataractsComboAutoPaysFiveColors() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Cascading Cataracts", p, ZoneType.Battlefield);
        for (int i = 0; i < 5; i++) {
            add("Wastes", p, ZoneType.Battlefield);
        }
        final Card spell = add("Niv-Mizzet Reborn", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Niv-Mizzet Reborn")) {
            throw new AssertionError("Niv-Mizzet Reborn ({W}{U}{B}{R}{G}) was not offered with Cascading Cataracts");
        }
        autoFloatAndVerifyPayable(p, spell.getFirstSpellAbility());
    }

    private static void equalSizeMultiManaPlainAbilitiesBothUsable() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        final Card rock = add("The Eternity Elevator", p, ZoneType.Battlefield);
        rock.addSpellAbility(AbilityFactory.getAbility(
                "AB$ Mana | Cost$ T | Produced$ Any | Amount$ 3 | SpellDescription$ Add three mana of any one color.",
                rock));
        final Card spell = add("Virtus's Maneuver", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Virtus's Maneuver")) {
            throw new AssertionError("Virtus's Maneuver was not offered with equal-size {C}{C}{C} and Any*3 rock");
        }
        autoFloatAndVerifyPayable(p, spell.getFirstSpellAbility());
        if (p.getManaPool().getAmountOfColor(MagicColor.BLACK) != 3) {
            throw new AssertionError("Expected 3 black mana in pool, got " + p.getManaPool());
        }
    }

    private static List<SpellAbility> autoFloatAndVerifyPayable(final Player p, final SpellAbility sa) {
        sa.setActivatingPlayer(p);
        final PlayerControllerAi strictController = new PlayerControllerAi(
                p.getGame(), p, p.getOriginalLobbyPlayer()) {
            @Override
            public byte chooseColor(final String message, final SpellAbility ability, final ColorSet colors) {
                if (colors == null || colors.countColors() != 1) {
                    throw new AssertionError(
                            "AutoPay prompted for ambiguous color choice " + colors + " on " + ability);
                }
                return colors.getColor();
            }

            @Override
            public boolean confirmPayment(
                    final CostPart costPart, final String string, final SpellAbility ability) {
                return true;
            }

            @Override
            public boolean payManaCost(
                    final ManaCost toPay,
                    final CostPartMana costPartMana,
                    final SpellAbility ability,
                    final String prompt,
                    final ManaConversionMatrix matrix,
                    final boolean effect
            ) {
                final ManaCostBeingPaid unpaid = new ManaCostBeingPaid(toPay);
                return AutoPay.payManaCostFromPool(
                        p.getManaPool(), unpaid, ability, false, new ArrayList<>());
            }
        };
        p.dangerouslySetController(strictController);
        final HarnessPlayHooks hooks = new HarnessPlayHooks() {
            @Override
            public void markFailedPaymentCard(final Card card) {}

            @Override
            public CardCollectionView chooseTapTypeForCost(
                    final CardCollection valid, final SpellAbility ability, final int totalPowerRequired) {
                return null;
            }
        };
        final HarnessCostPlumbing plumbing = new HarnessCostPlumbing(strictController, hooks, p, true);
        final AutoPay autoPay = new AutoPay(p, plumbing);
        final ManaCost cost = sa.getPayCosts().getTotalMana();
        final List<SpellAbility> activated = new ArrayList<>();
        autoPay.floatManaForCost(cost, sa, false, activated);

        final ManaCostBeingPaid unpaid = new ManaCostBeingPaid(cost);
        final List<forge.game.mana.Mana> probe = new ArrayList<>();
        if (!AutoPay.payManaCostFromPool(p.getManaPool(), unpaid, sa, true, probe)) {
            throw new AssertionError("Floated mana " + p.getManaPool() + " could not pay " + cost);
        }
        p.getManaPool().refundMana(probe);
        return activated;
    }

    private static void graveyardCastDiscountIsOffered() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Island", p, ZoneType.Battlefield);
        addGreenGoblin(p);
        p.discard(add("Frantic Search", p, ZoneType.Hand), null, false, AbilityKey.newMap());
        game.getAction().checkStaticAbilities();

        for (final boolean lifePaymentFallback : new boolean[] {false, true}) {
            if (!offered(p, lifePaymentFallback).contains("Frantic Search")) {
                throw new AssertionError(
                        "discarded Frantic Search castable for {U} through Green Goblin's mayhem and discount"
                                + " was not offered (lifePaymentFallback=" + lifePaymentFallback + ")");
            }
        }
    }

    private static void graveyardCastDiscountSkipsHandCasts() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Island", p, ZoneType.Battlefield);
        addGreenGoblin(p);
        add("Frantic Search", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (offered(p, true).contains("Frantic Search")) {
            throw new AssertionError("Frantic Search in hand offered for {U} through Green Goblin's graveyard discount");
        }
    }

    private static void addGreenGoblin(final Player p) {
        final Card goblin = create("Norman Osborn", p);
        goblin.setBackSide(true);
        goblin.setState(CardStateName.Backside, true);
        p.getZone(ZoneType.Battlefield).add(goblin);
    }

    private static void equipAlternateCostIsOffered() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Grizzly Bears", p, ZoneType.Battlefield);
        add("Gavel of the Righteous", p, ZoneType.Battlefield).setCounters(CounterEnumType.CHARGE, 1);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Gavel of the Righteous")) {
            throw new AssertionError(
                    "Gavel of the Righteous equip by removing its charge counter was not offered without mana");
        }
    }

    private static void equipAlternateCostNeedsTheCounter() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Grizzly Bears", p, ZoneType.Battlefield);
        add("Gavel of the Righteous", p, ZoneType.Battlefield);
        game.getAction().checkStaticAbilities();

        if (offered(p, true).contains("Gavel of the Righteous")) {
            throw new AssertionError("Gavel of the Righteous equip offered with no mana and no counter");
        }
    }

    private static void reconfigureAlternateCostIsOffered() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Grizzly Bears", p, ZoneType.Battlefield);
        add("Razorfield Ripper", p, ZoneType.Battlefield);
        p.setCounters(CounterEnumType.ENERGY, 3, null, false);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Razorfield Ripper")) {
            throw new AssertionError(
                    "Razorfield Ripper reconfigure by paying three energy was not offered without mana");
        }
    }

    private static void reconfigureAlternateCostNeedsTheEnergy() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Grizzly Bears", p, ZoneType.Battlefield);
        add("Razorfield Ripper", p, ZoneType.Battlefield);
        p.setCounters(CounterEnumType.ENERGY, 2, null, false);
        game.getAction().checkStaticAbilities();

        if (offered(p, true).contains("Razorfield Ripper")) {
            throw new AssertionError("Razorfield Ripper reconfigure offered with no mana and two energy");
        }
    }

    private static void targetsDependingOnAnnouncedXAreOffered() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Swamp", p, ZoneType.Battlefield);
        add("Swamp", p, ZoneType.Battlefield);
        add("Swamp", p, ZoneType.Battlefield);
        add("Swamp", p, ZoneType.Battlefield);
        add("Lazotep Quarry", p, ZoneType.Battlefield);
        add("Grizzly Bears", p, ZoneType.Graveyard);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Lazotep Quarry")) {
            throw new AssertionError(
                    "Lazotep Quarry's X ability targeting a mana value 2 creature card was not offered");
        }
    }

    private static void announcedXWithoutTargetsIsNotOffered() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Mountain", p, ZoneType.Battlefield);
        add("Mountain", p, ZoneType.Battlefield);
        add("Mountain", p, ZoneType.Battlefield);
        add("Mountain", p, ZoneType.Battlefield);
        add("Heat Ray", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (offered(p, true).contains("Heat Ray")) {
            throw new AssertionError("Heat Ray offered with no creature to target");
        }
    }

    private static void relativeTargetDiscountIsOffered() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        castAt("Murder", game.getPlayers().get(0), add("Ancient Brontodon", p, ZoneType.Battlefield));
        add("Not of This World", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Not of This World")) {
            throw new AssertionError(
                    "Not of This World castable for {0} by targeting Murder on Ancient Brontodon was not offered");
        }
    }

    private static void relativeTargetDiscountNeedsTheDiscountTarget() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        castAt("Murder", game.getPlayers().get(0), add("Grizzly Bears", p, ZoneType.Battlefield));
        add("Not of This World", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (offered(p, true).contains("Not of This World")) {
            throw new AssertionError("Not of This World offered with no mana and no power 7 creature targeted");
        }
    }

    private static void targetDiscountedSpellIsOffered() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Island", p, ZoneType.Battlefield);
        add("Llanowar Elves", game.getPlayers().get(0), ZoneType.Battlefield);
        add("Roadside Blowout", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (!offered(p, true).contains("Roadside Blowout")) {
            throw new AssertionError(
                    "Roadside Blowout castable for {U} by targeting Llanowar Elves was not offered");
        }
    }

    private static void targetDiscountedSpellNeedsTheDiscountTarget() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Island", p, ZoneType.Battlefield);
        add("Grizzly Bears", game.getPlayers().get(0), ZoneType.Battlefield);
        add("Roadside Blowout", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (offered(p, true).contains("Roadside Blowout")) {
            throw new AssertionError("Roadside Blowout offered with one Island and no mana value 1 target");
        }
    }

    private static void stackGrantedAffinityIsOffered() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Forest", p, ZoneType.Battlefield);
        add("Grizzly Bears", p, ZoneType.Battlefield);
        add("Witherbloom, the Balancer", p, ZoneType.Battlefield);
        add("Rampant Growth", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        for (final boolean lifePaymentFallback : new boolean[] {false, true}) {
            if (!offered(p, lifePaymentFallback).contains("Rampant Growth")) {
                throw new AssertionError(
                        "Rampant Growth castable through Witherbloom's affinity for creatures was not offered"
                                + " (lifePaymentFallback=" + lifePaymentFallback + ")");
            }
        }
    }

    private static void stackGrantedAffinityNeedsTheGrant() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Forest", p, ZoneType.Battlefield);
        add("Grizzly Bears", p, ZoneType.Battlefield);
        add("Rampant Growth", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        if (offered(p, false).contains("Rampant Growth")) {
            throw new AssertionError("Rampant Growth offered with one Forest and no affinity");
        }
    }

    private static void stackGrantedAffinityLeavesNoResidue() {
        final Game game = newGame();
        final Player p = game.getPlayers().get(1);
        add("Forest", p, ZoneType.Battlefield);
        add("Grizzly Bears", p, ZoneType.Battlefield);
        add("Witherbloom, the Balancer", p, ZoneType.Battlefield);
        final Card inHand = add("Rampant Growth", p, ZoneType.Hand);
        game.getAction().checkStaticAbilities();

        offered(p, false);
        if (inHand.hasKeyword("Affinity:Creature")) {
            throw new AssertionError("stack-only affinity grant leaked onto the card in hand");
        }
        if (inHand.getCastSA() != null || inHand.getCastFrom() != null) {
            throw new AssertionError("cast bookkeeping leaked onto the card in hand");
        }
    }

    private static List<String> offered(final Player p, final boolean lifePaymentFallback) {
        final List<String> names = new ArrayList<>();
        for (final SpellAbility sa : ActionSpace.getPossibleActions(p, false, lifePaymentFallback)) {
            names.add(sa.getHostCard().getName());
        }
        return names;
    }

    private static Game newGame() {
        final List<RegisteredPlayer> players = new ArrayList<>();
        final Deck deck = new Deck();
        players.add(new RegisteredPlayer(deck).setPlayer(new LobbyPlayerAi("p2", null)));
        players.add(new RegisteredPlayer(deck).setPlayer(new LobbyPlayerAi("p1", null)));
        final GameRules rules = new GameRules(GameType.Constructed);
        final Game game = new Game(players, rules, new Match(rules, players, "ActionSpaceTest"));
        game.setAge(GameStage.Play);
        game.getPhaseHandler().devModeSet(PhaseType.MAIN1, game.getPlayers().get(1));
        game.getPhaseHandler().onStackResolved();
        return game;
    }

    private static Card add(final String name, final Player p, final ZoneType zone) {
        final Card card = create(name, p);
        p.getZone(zone).add(card);
        return card;
    }

    private static void castAt(final String name, final Player caster, final Card target) {
        final Card card = create(name, caster);
        final SpellAbility sa = card.getFirstSpellAbility();
        sa.setActivatingPlayer(caster);
        sa.getTargets().add(target);
        caster.getGame().getStackZone().add(card);
        caster.getGame().getStack().add(sa);
    }

    private static Card create(final String name, final Player p) {
        IPaperCard paper = FModel.getMagicDb().getCommonCards().getCard(name);
        if (paper == null) {
            StaticData.instance().attemptToLoadCard(name);
            paper = FModel.getMagicDb().getCommonCards().getCard(name);
        }
        final Card card = Card.fromPaperCard(paper, p);
        card.setGameTimestamp(p.getGame().getNextTimestamp());
        return card;
    }
}
