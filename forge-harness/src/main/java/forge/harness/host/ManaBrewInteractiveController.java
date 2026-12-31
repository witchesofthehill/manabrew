package forge.harness.host;

import forge.harness.common.ActionSpace;
import forge.harness.common.AutoPay;
import forge.harness.common.ChoiceSpace;
import forge.harness.common.CombatChoiceSpace;
import forge.harness.common.EngineHandler;
import forge.harness.common.HarnessCostPlumbing;
import forge.harness.common.HarnessPlayHooks;
import forge.harness.common.HarnessPlayPlumbing;
import forge.harness.common.ParityOrder;
import forge.harness.common.SnapshotExtractor;
import forge.harness.protocol.SelectionOption;
import forge.harness.protocol.TargetKind;
import forge.harness.protocol.TargetRef;

import com.google.common.collect.ListMultimap;
import com.google.common.collect.Lists;
import com.google.common.collect.Multimap;
import forge.LobbyPlayer;
import forge.ai.AiCostDecision;
import forge.ai.ComputerUtilCombat;
import forge.ai.ComputerUtilMana;
import forge.card.CardRules;
import forge.card.ColorSet;
import forge.card.ICardFace;
import forge.card.MagicColor.Color;
import forge.card.mana.ManaAtom;
import forge.card.mana.ManaCost;
import forge.card.mana.ManaCostShard;
import forge.deck.Deck;
import forge.deck.DeckSection;
import forge.game.*;
import forge.game.ability.AbilityKey;
import forge.game.ability.AbilityUtils;
import forge.game.ability.ApiType;
import forge.game.ability.effects.RollDiceEffect;
import forge.game.card.*;
import forge.game.card.sticker.Sticker;
import forge.game.combat.Combat;
import forge.game.combat.CombatExplainer;
import forge.game.combat.CombatUtil;
import forge.game.cost.*;
import forge.game.keyword.Keyword;
import forge.game.keyword.KeywordInterface;
import forge.game.mana.*;
import forge.game.phase.PhaseType;
import forge.game.player.*;
import forge.game.replacement.ReplacementEffect;
import forge.game.spellability.*;
import forge.game.staticability.StaticAbility;
import forge.game.staticability.StaticAbilityManaConvert;
import forge.game.staticability.StaticAbilityMustTarget;
import forge.game.trigger.Trigger;
import forge.game.trigger.TriggerType;
import forge.game.trigger.WrappedAbility;
import forge.game.zone.MagicStack;
import forge.game.zone.PlayerZone;
import forge.game.zone.ZoneType;
import forge.item.PaperCard;
import forge.util.Aggregates;
import forge.util.ITriggerEvent;
import forge.util.Lang;
import forge.util.Localizer;
import forge.util.MessageUtil;
import forge.util.collect.FCollectionView;
import org.apache.commons.lang3.tuple.ImmutablePair;
import org.apache.commons.lang3.tuple.Pair;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Predicate;

public final class ManaBrewInteractiveController extends PlayerController implements HarnessPlayHooks {
    private final Game game;
    private final ManaBrewInteractiveSession session;
    private final HarnessCostPlumbing costPlumbing;
    private final AutoPay autoPay;
    private final HarnessPlayPlumbing playPlumbing;
    private String passUntilPlayer;
    private String passUntilPhase;
    private boolean passUntilThroughCombat;
    private int passUntilDeclaredTurn;
    private int passUntilObservedTurn;
    private PhaseType passUntilMaxPhase;
    private Set<Integer> exhaustStackIds;
    private boolean probingPayability;
    private boolean autoConfirmPayment;

    public ManaBrewInteractiveController(
            final Game game,
            final Player player,
            final LobbyPlayer lobbyPlayer,
            final ManaBrewInteractiveSession session
    ) {
        super(game, player, lobbyPlayer);
        this.game = game;
        this.session = session;
        this.costPlumbing = new HarnessCostPlumbing(this, this, player, true);
        this.autoPay = new AutoPay(player, costPlumbing, true);
        this.playPlumbing = new HarnessPlayPlumbing(this, player, costPlumbing, true);
    }

    private int me() {
        return SnapshotExtractor.playerIndex(game, player);
    }

    // ── HarnessPlayHooks ──────────────────────────────────────────────

    @Override
    public void markFailedPaymentCard(final Card card) {
        // Interactive play re-prompts naturally; no per-turn skip list.
    }

    @Override
    public CardCollectionView chooseTapTypeForCost(final CardCollection valid, final SpellAbility sa, final int totalPowerRequired) {
        return chooseCardsForEffect(
                valid, sa, "Select creatures to tap (total power " + totalPowerRequired + " or greater)",
                0, valid.size(), true, null);
    }

    @Override
    public boolean mulliganKeepHand(final Player mulliganingPlayer, final int cardsToReturn) {
        final boolean keep = session.awaitMulliganDecision(me(), cardsToReturn);
        if (keep && cardsToReturn > 0) {
            final CardCollection hand = new CardCollection(player.getCardsIn(ZoneType.Hand));
            final CardCollection selected = session.awaitMulliganPutBack(me(), hand, cardsToReturn);
            for (final Card card : selected) {
                game.getAction().moveToLibrary(card, -1, null);
            }
        }
        return keep;
    }

    @Override
    public CardCollection tuckCardsViaMulligan(final CardCollectionView hand, final int cardsToReturn) {
        return new CardCollection();
    }

    @Override
    public CostDecisionMakerBase getCostDecisionMaker(Player player, SpellAbility ability, boolean effect, String prompt) {
        return new AiCostDecision(player, ability, effect);
    }

    public boolean confirmMulliganScry(final Player p) {
        return session.awaitBooleanChoice(
                "confirm_action", me(), "Scry 1 after mulligan?", null, "confirm_mulligan_scry", null, null);
    }

    @Override
    public List<SpellAbility> chooseSpellAbilityToPlay() {
        if (session.restoreIfApproved() || session.actionRepeat().revertFailedRepeat()) {
            return new ArrayList<>();
        }
        if (session.actionRepeat().passesDuringReplay(player)) {
            return null;
        }
        if (exhaustStackIds != null) {
            if (PriorityFastForward.exhaustEnded(game, exhaustStackIds)) {
                exhaustStackIds = null;
            } else {
                return null;
            }
        }
        if (passUntilPhase != null) {
            final PhaseType currentPhase = game.getPhaseHandler().getPhase();
            if (game.getPhaseHandler().getTurn() != passUntilObservedTurn) {
                passUntilObservedTurn = game.getPhaseHandler().getTurn();
                passUntilMaxPhase = currentPhase;
            }
            if (PriorityFastForward.reachedTarget(game, passUntilPlayer, passUntilPhase)
                    || PriorityFastForward.invalidatedByExtraTurn(
                            game, player, passUntilPlayer, passUntilDeclaredTurn)
                    || PriorityFastForward.invalidatedByExtraPhase(currentPhase, passUntilMaxPhase)) {
                passUntilPlayer = null;
                passUntilPhase = null;
                passUntilThroughCombat = false;
            } else {
                if (currentPhase != null
                        && (passUntilMaxPhase == null || passUntilMaxPhase.isBefore(currentPhase))) {
                    passUntilMaxPhase = currentPhase;
                }
                if (PriorityFastForward.canSkip(game, passUntilThroughCombat)) {
                    return null;
                }
            }
        }
        while (true) {
            final List<SpellAbility> all;
            probingPayability = true;
            try {
                all = ChoiceSpace.sortNative(
                        new ArrayList<>(ActionSpace.getPossibleActions(player, true, true)),
                        ParityOrder.actionComparator());
            } finally {
                probingPayability = false;
            }
            final ManaBrewInteractiveSession.PriorityChoice choice =
                    session.awaitPriorityAction(me(), all, undoableManaSources());
            if (choice.kind() == ManaBrewInteractiveSession.PriorityActionKind.UNDO) {
                undoManaSource(choice.untapCard());
                continue;
            }
            if (choice.kind() == ManaBrewInteractiveSession.PriorityActionKind.RESTORE) {
                if (session.restoreIfApproved()) {
                    return new ArrayList<>();
                }
                continue;
            }
            passUntilPlayer = choice.untilPlayer();
            passUntilPhase = choice.untilPhase();
            passUntilThroughCombat = choice.throughCombat();
            passUntilDeclaredTurn = game.getPhaseHandler().getTurn();
            passUntilObservedTurn = passUntilDeclaredTurn;
            passUntilMaxPhase = game.getPhaseHandler().getPhase();
            exhaustStackIds = choice.exhaustStack() ? PriorityFastForward.stackIds(game) : null;
            final SpellAbility selected = choice.action();
            if (selected != null && selected.isManaAbility() && selected.getManaPart() != null) {
                if (choice.color() == null) {
                    selected.getManaPart().clearExpressChoice();
                } else {
                    selected.getManaPart().setExpressChoice(shortColorName(choice.color()));
                }
            }
            return selected == null ? null : Lists.newArrayList(selected);
        }
    }

    void clearHeldPass() {
        passUntilPlayer = null;
        passUntilPhase = null;
        passUntilThroughCombat = false;
        exhaustStackIds = null;
    }

    private List<Card> undoableManaSources() {
        if (!game.getStack().canUndo(player)) {
            return new ArrayList<>();
        }
        final List<Card> sources = new ArrayList<>();
        for (final Card card : player.getCardsIn(ZoneType.Battlefield)) {
            if (game.getStack().filterUndoStackByHost(card).iterator().hasNext()) {
                sources.add(card);
            }
        }
        return sources;
    }

    private void undoManaSource(final Card source) {
        final MagicStack stack = game.getStack();
        if (source == null) {
            stack.undo();
            return;
        }
        for (final SpellAbility sa : Lists.newArrayList(stack.filterUndoStackByHost(source))) {
            if (sa.undo()) {
                stack.clearUndoStack(sa);
                new ManaRefundService(sa).refundManaPaid();
            } else {
                stack.clearUndoStack(sa);
                for (final Mana pay : sa.getPayingMana()) {
                    stack.clearUndoStack(pay.getManaAbility().getSourceSA());
                }
            }
        }
    }

    @Override
    public boolean playChosenSpellAbility(final SpellAbility sa) {
        final Integer staleX = sa.getXManaCostPaid();
        sa.setXManaCostPaid(null);
        session.beginCast(sa);
        try {
            final boolean played = playPlumbing.handlePlayingSpellAbility(player, sa, getGame());
            if (!played) {
                sa.setXManaCostPaid(staleX);
            }
            return played;
        } finally {
            session.endCast();
        }
    }

    @Override
    public void playSpellAbilityNoStack(final SpellAbility effectSA, final boolean mayChoseNewTargets) {
        if (mayChoseNewTargets && !effectSA.setupTargets()) {
            return;
        }
        playPlumbing.playNoStack(player, effectSA, getGame(), true);
    }

    @Override
    public List<SpellAbility> orderSimultaneousSa(final List<SpellAbility> activePlayerSAs) {
        return playPlumbing.orderSimultaneousSa(activePlayerSAs);
    }

    @Override
    public void orderAndPlaySimultaneousSa(final List<SpellAbility> activePlayerSAs) {
        if (needPromptForOrder(activePlayerSAs)) {
            final List<SpellAbility> ordered = session.awaitTriggerOrder(me(), activePlayerSAs, null);
            playPlumbing.playSimultaneousSaInOrder(ordered, getGame());
        } else {
            playPlumbing.orderAndPlaySimultaneousSa(activePlayerSAs, getGame());
        }
    }

    private boolean needPromptForOrder(final List<SpellAbility> sas) {
        if (sas.size() < 2) {
            return false;
        }
        final SpellAbility first = sas.get(0);
        boolean needPrompt = !first.isTrigger();
        for (final SpellAbility sa : sas) {
            if (sa.usesTargeting()) {
                needPrompt = true;
            }
            if (sa.isTrigger() && sa.getTrigger().hasParam("OrderDuplicates")) {
                needPrompt = true;
            }
            if (!sa.toString().equals(first.toString())) {
                needPrompt = true;
            }
        }
        return needPrompt;
    }

    @Override
    public boolean playTrigger(final Card host, final WrappedAbility wrapperAbility, final boolean isMandatory) {
        if (playPlumbing.prepareSingleSa(host, wrapperAbility, isMandatory)) {
            return playPlumbing.playNoStack(wrapperAbility.getActivatingPlayer(), wrapperAbility, getGame(), true);
        }
        return false;
    }

    @Override
    public boolean playSaFromPlayEffect(final SpellAbility tgtSA) {
        return playPlumbing.playSaFromPlayEffect(tgtSA, getGame());
    }

    @Override
    public SpellAbility getAbilityToPlay(final Card hostCard, final List<SpellAbility> abilities, final ITriggerEvent triggerEvent) {
        if (abilities == null || abilities.isEmpty()) {
            return null;
        }
        if (triggerEvent != null && !hostCard.isInPlay() && !hostCard.getOwner().equals(player)
                && !hostCard.getController().equals(player)
                && (!player.hasKeyword("Shaman's Trance") || !hostCard.isInZone(ZoneType.Graveyard))) {
            boolean noPermission = true;
            for (final CardPlayOption o : hostCard.mayPlay(player)) {
                if (o.grantsZonePermissions()) {
                    noPermission = false;
                    break;
                }
            }
            for (final SpellAbility sa : hostCard.getAllSpellAbilities()) {
                if (sa.hasParam("Activator")
                        && player.isValid(sa.getParam("Activator"), hostCard.getController(), hostCard, sa)) {
                    noPermission = false;
                    break;
                }
            }
            if (noPermission) {
                return null;
            }
        }
        if (abilities.size() == 1) {
            return abilities.get(0);
        }
        final List<String> labels = new ArrayList<>();
        for (final SpellAbility sa : abilities) {
            labels.add(sa == null ? "Ability" : sa.toString());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 0, 1, hostCard == null ? null : hostCard.getName());
        if (chosen.isEmpty()) {
            return null;
        }
        final int idx = chosen.get(0);
        return idx >= 0 && idx < abilities.size() ? abilities.get(idx) : null;
    }

    @Override
    public void declareAttackers(final Player attacker, final Combat combat) {
        for (final Card card : CardLists.filterControlledBy(combat.getAttackers(), attacker)) {
            combat.removeFromCombat(card);
        }
        if (passUntilPhase != null
                && !PriorityFastForward.reachedTarget(game, passUntilPlayer, passUntilPhase)
                && CombatUtil.validateAttackers(combat)) {
            return;
        }
        final List<Card> legalAttackers = ChoiceSpace.sortNative(
                CombatChoiceSpace.legalAttackers(attacker, combat), ParityOrder.cardComparator());
        final int seat = me();
        String error = null;
        while (!session.isClosed() && !game.isGameOver() && !player.hasLost()) {
            final List<Pair<Card, GameEntity>> assignments =
                    session.awaitAttackAssignments(seat, combat, legalAttackers, error);
            if (session.isClosed() || game.isGameOver() || player.hasLost()) {
                return;
            }
            final CardCollection selected = new CardCollection();
            final List<String> reasons = new ArrayList<>();
            for (final Pair<Card, GameEntity> assignment : assignments) {
                final Card card = assignment.getLeft();
                final GameEntity defender = assignment.getRight();
                if (selected.contains(card)) {
                    continue;
                }
                final String reason = CombatExplainer.whyCantAttack(card, defender);
                if (reason != null) {
                    reasons.add(reason);
                } else {
                    combat.addAttacker(card, defender);
                    selected.add(card);
                }
            }
            if (reasons.isEmpty()) {
                reasons.addAll(CombatExplainer.explainInvalidAttack(combat, attacker));
            }
            if (reasons.isEmpty()) {
                return;
            }
            for (final Card card : selected) {
                combat.removeFromCombat(card);
            }
            error = String.join("\n", reasons);
        }
    }

    @Override
    public void declareBlockers(final Player defender, final Combat combat) {
        final List<Card> attackers = new ArrayList<>();
        for (final Card attacker : combat.getAttackers()) {
            if (combat.getDefendingPlayerRelatedTo(attacker) == defender) {
                attackers.add(attacker);
            }
        }
        ChoiceSpace.sortNative(attackers, ParityOrder.cardComparator());
        final List<Card> blockers = ChoiceSpace.sortNative(
                CombatChoiceSpace.legalBlockers(defender, combat), ParityOrder.cardComparator());
        final Map<Card, List<Card>> validByAttacker =
                EngineHandler.validBlockersByAttacker(combat, attackers, blockers);
        final int defenderIndex = SnapshotExtractor.playerIndex(game, defender);
        String error = null;
        while (true) {
            final List<Pair<Card, Card>> assignments =
                    session.awaitBlockers(defenderIndex, attackers, blockers, validByAttacker, error);
            error = EngineHandler.applyBlockerAssignments(combat, defender, assignments);
            if (error == null || session.isClosed() || game.isGameOver()) {
                return;
            }
        }
    }

    @Override
    public CardCollection orderBlockers(final Card attacker, final CardCollection blockers) {
        return session.awaitDamageAssignmentOrder(me(), attacker, blockers);
    }

    @Override
    public CardCollection orderBlocker(final Card attacker, final Card blocker, final CardCollection oldBlockers) {
        final CardCollection all = new CardCollection(oldBlockers);
        all.add(blocker);
        final CardCollection ordered = session.awaitDamageAssignmentOrder(me(), attacker, all);
        int previous = -1;
        for (final Card old : oldBlockers) {
            final int index = ordered.indexOf(old);
            if (index <= previous) {
                throw new IllegalArgumentException(
                        "damage assignment order must preserve the relative order of existing blockers");
            }
            previous = index;
        }
        return ordered;
    }

    @Override
    public CardCollection orderAttackers(final Card blocker, final CardCollection attackers) {
        return session.awaitDamageAssignmentOrder(me(), blocker, attackers);
    }

    private static final String DIVIDE_COMBAT_DAMAGE_KEYWORD =
            "You may assign CARDNAME's combat damage divided as you choose among "
                    + "defending player and/or any number of creatures they control.";

    @Override
    public Map<Card, Integer> assignCombatDamage(
            final Card attacker,
            final CardCollectionView blockers,
            final CardCollectionView remaining,
            final int damageDealt,
            final GameEntity defender,
            final boolean overrideOrder
    ) {
        final boolean dividesFreely = attacker.hasKeyword(DIVIDE_COMBAT_DAMAGE_KEYWORD) && overrideOrder;
        final boolean mustPrompt = (attacker.hasKeyword(Keyword.TRAMPLE) && defender != null)
                || blockers.size() > 1
                || (dividesFreely && !blockers.isEmpty())
                || (attacker.hasKeyword("Trample:Planeswalker") && defender instanceof Card);
        if (!mustPrompt) {
            final Map<Card, Integer> map = new LinkedHashMap<>();
            map.put(blockers.isEmpty() ? null : blockers.get(0), damageDealt);
            return map;
        }
        final boolean defenderAssignable = defender != null
                && (attacker.hasKeyword(Keyword.TRAMPLE)
                        || (attacker.hasKeyword("Trample:Planeswalker") && defender instanceof Card)
                        || (dividesFreely && !blockers.isEmpty()));
        final boolean maySkip = remaining != null && remaining.size() > 1 && attacker.isAttacking();
        final Map<Card, Integer> selected = session.awaitCombatDamageAssignment(
                me(), attacker, blockers, damageDealt, defender, defenderAssignable, maySkip);
        if (selected == null) {
            return null;
        }
        if (!selected.isEmpty()) {
            validateCombatDamageAssignment(selected, attacker, blockers, damageDealt, overrideOrder, dividesFreely);
            return selected;
        }
        return fallbackCombatDamage(attacker, blockers, damageDealt, defender);
    }

    static void validateCombatDamageAssignment(
            final Map<Card, Integer> assignment,
            final Card attacker,
            final CardCollectionView blockers,
            final int damageDealt,
            final boolean overrideOrder,
            final boolean dividesFreely
    ) {
        int total = 0;
        for (final Integer damage : assignment.values()) {
            total += damage == null ? 0 : damage;
        }
        if (total != damageDealt) {
            throw new IllegalArgumentException(
                    "combat damage assignment must total " + damageDealt + ", got " + total);
        }
        if (dividesFreely) {
            return;
        }
        boolean priorLethal = true;
        boolean allBlockersLethal = true;
        for (final Card blocker : blockers) {
            final int assigned = assignment.getOrDefault(blocker, 0);
            if (assigned > 0 && !overrideOrder && !priorLethal) {
                throw new IllegalArgumentException(
                        "combat damage assigned out of damage assignment order to " + blocker);
            }
            final int lethal = blocker.getExcessDamageValue(attacker.hasKeyword(Keyword.DEATHTOUCH));
            priorLethal &= assigned >= lethal;
            allBlockersLethal &= assigned >= lethal;
        }
        if (assignment.getOrDefault(null, 0) > 0 && !allBlockersLethal) {
            throw new IllegalArgumentException("trample damage assigned before all blockers have lethal damage");
        }
    }

    @Override
    public List<Card> exertAttackers(final List<Card> attackers) {
        if (attackers == null || attackers.isEmpty()) {
            return new ArrayList<>();
        }
        return chooseCardSubset(attackers, "Choose attackers to exert");
    }

    @Override
    public List<Card> enlistAttackers(final List<Card> attackers) {
        if (attackers == null || attackers.isEmpty() || CostEnlist.getCardsForEnlisting(player).isEmpty()) {
            return new ArrayList<>();
        }
        return chooseCardSubset(attackers, "Choose attackers to enlist");
    }


    @Override
    public boolean chooseTargetsFor(final SpellAbility currentAbility) {
        if (currentAbility == null || !currentAbility.usesTargeting()) {
            return true;
        }
        final TargetRestrictions tr = currentAbility.getTargetRestrictions();
        if (tr == null) {
            return true;
        }
        boolean canFilterMustTarget = true;
        SpellAbility checkSA = currentAbility.getParent();
        while (checkSA != null) {
            if (checkSA.usesTargeting()) {
                canFilterMustTarget = false;
                break;
            }
            checkSA = checkSA.getParent();
        }
        checkSA = currentAbility.getSubAbility();
        while (checkSA != null) {
            if (checkSA.usesTargeting()) {
                canFilterMustTarget = false;
                break;
            }
            checkSA = checkSA.getSubAbility();
        }
        if (!selectTargets(currentAbility, tr, null, null, isMandatoryTargeting(currentAbility, tr), canFilterMustTarget)) {
            return false;
        }
        return assignDividedAllocation(currentAbility, null);
    }

    private static boolean isMandatoryTargeting(final SpellAbility ability, final TargetRestrictions tr) {
        return ability.isTrigger() || tr.getMandatory();
    }

    private boolean selectTargets(
            final SpellAbility ability,
            final TargetRestrictions tr,
            final Integer numTargets,
            final Predicate<GameObject> filter,
            final boolean mandatory,
            final boolean canFilterMustTarget) {
        if (tr.isRandomTarget() && numTargets == null) {
            final List<GameEntity> candidates = tr.getAllCandidates(ability, false);
            final List<GameEntity> choices = new ArrayList<>();
            final int minTargets = ability.getMinTargets();
            final int top = Math.min(candidates.size(), ability.getMaxTargets());
            final int bot = minTargets > 0 ? minTargets : 1;
            final int num = tr.isRandomNumTargets() ? Aggregates.randomInt(bot, top) : minTargets;
            for (int i = 0; i < num; i++) {
                final GameEntity choice = Aggregates.random(candidates);
                if (choice != null) {
                    choices.add(choice);
                    candidates.remove(choice);
                }
            }
            return ability.getTargets().addAll(choices);
        }
        while (numTargets != null ? ability.getTargets().size() < numTargets : ability.canAddMoreTarget()) {
            List<Card> validCards = CardUtil.getValidCardsToTarget(ability);
            final boolean mustTargetFiltered = canFilterMustTarget
                    && StaticAbilityMustTarget.filterMustTargetCards(player, validCards, ability);
            if (mustTargetFiltered && validCards.isEmpty()) {
                return false;
            }
            final List<Pair<GameEntity, GameObject>> valid =
                    targetCandidates(ability, tr, filter, mustTargetFiltered ? validCards : null);
            valid.removeIf(pair -> ability.getTargets().contains(pair.getRight()));
            if (valid.isEmpty()) {
                break;
            }
            final boolean mustChoose = mandatory && (numTargets != null || !ability.isMinTargetChosen());
            final Pair<GameEntity, GameObject> chosen = session.awaitTargetChoice(me(), ability, valid, mustChoose);
            if (chosen == ManaBrewInteractiveSession.CANCELLED_TARGETING) {
                return false;
            }
            if (chosen == null) {
                break;
            }
            ability.getTargets().add(chosen.getRight());
        }
        return numTargets != null ? ability.getTargets().size() == numTargets : ability.isTargetNumberValid();
    }

    private boolean assignDividedAllocation(final SpellAbility ability, final Collection<Integer> dividedValues) {
        if (!ability.isDividedAsYouChoose()) {
            return true;
        }
        final List<GameEntity> targets = new ArrayList<>();
        for (final GameEntity entity : ability.getTargets().getTargetEntities()) {
            targets.add(entity);
        }
        if (dividedValues != null) {
            final Iterator<Integer> values = dividedValues.iterator();
            for (final GameEntity entity : targets) {
                if (!values.hasNext()) {
                    return false;
                }
                ability.addDividedAllocation(entity, values.next());
            }
            return true;
        }
        final int size = targets.size();
        int amount = ability.getStillToDivide();
        if (size == 0 || amount <= 0) {
            return true;
        }
        if (ability.hasParam("DividedUpTo")) {
            amount = chooseNumber(ability, "How many?", size, amount);
        }
        if (size == 1) {
            ability.addDividedAllocation(targets.get(0), amount);
            return true;
        }
        if (size == amount) {
            for (final GameEntity entity : targets) {
                ability.addDividedAllocation(entity, 1);
            }
            return true;
        }
        if (amount == 0) {
            for (final GameEntity entity : targets) {
                ability.addDividedAllocation(entity, 0);
            }
            return true;
        }
        if (size > amount) {
            return false;
        }
        final Map<GameEntity, Integer> allocation = session.awaitDividedAllocation(me(), ability, targets, amount);
        for (final GameEntity entity : targets) {
            ability.addDividedAllocation(entity, allocation.getOrDefault(entity, 0));
        }
        return ability.getStillToDivide() <= 0;
    }

    @Override
    public TargetChoices chooseNewTargetsFor(final SpellAbility ability, final Predicate<GameObject> filter, final boolean optional) {
        final SpellAbility sa = ability.isWrapper() ? ((WrappedAbility) ability).getWrappedAbility() : ability;
        if (!sa.usesTargeting()) {
            return null;
        }
        final TargetRestrictions tr = sa.getTargetRestrictions();
        if (tr == null) {
            return null;
        }
        final TargetChoices oldTarget = sa.getTargets();
        final List<Integer> dividedValues =
                sa.isDividedAsYouChoose() ? Lists.newArrayList(oldTarget.getDividedValues()) : null;
        sa.clearTargets();
        if (selectTargets(sa, tr, oldTarget.size(), filter, isMandatoryTargeting(sa, tr) && !optional, false)
                && assignDividedAllocation(sa, dividedValues)) {
            return sa.getTargets();
        }
        sa.setTargets(oldTarget);
        return null;
    }

    @Override
    public Pair<SpellAbilityStackInstance, GameObject> chooseTarget(
            final SpellAbility sa,
            final List<Pair<SpellAbilityStackInstance, GameObject>> allTargets
    ) {
        if (allTargets == null || allTargets.isEmpty()) {
            return null;
        }
        if (allTargets.size() == 1) {
            return allTargets.get(0);
        }
        final List<String> labels = new ArrayList<>();
        for (final Pair<SpellAbilityStackInstance, GameObject> pair : allTargets) {
            labels.add(String.valueOf(pair.getRight()));
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, sourceName(sa));
        final int idx = chosen.isEmpty() ? 0 : chosen.get(0);
        return idx >= 0 && idx < allTargets.size() ? allTargets.get(idx) : allTargets.get(0);
    }


    @Override
    public CardCollection chooseCardsToDiscardFrom(
            final Player playerDiscard, final SpellAbility sa, final CardCollection validCards, final int min, final int max,
            final DelayedReveal delayedReveal) {
        if (playerDiscard != player && delayedReveal != null) {
            reveal(delayedReveal);
        }
        return session.awaitCardChoice("choose_discard", me(), validCards, min, max);
    }

    @Override
    public CardCollection chooseCardsToDiscardToMaximumHandSize(final int numDiscard) {
        final CardCollection hand = new CardCollection(player.getCardsIn(ZoneType.Hand));
        return session.awaitCardChoice("choose_discard", me(), hand, numDiscard, numDiscard);
    }

    @Override
    public CardCollectionView chooseCardsToDiscardUnlessType(
            final int min, final CardCollectionView hand, final String[] unlessTypes, final SpellAbility sa) {
        final int max = Math.min(min, hand.size());
        if (max == 0) {
            return session.awaitCardChoice("choose_discard", me(), hand, 0, 0, sourceName(sa), sourceCardId(sa), null);
        }
        int guard = 0;
        while (guard++ < 512) {
            final CardCollection chosen =
                    session.awaitCardChoice("choose_discard", me(), hand, 1, max, sourceName(sa), sourceCardId(sa), null);
            if (chosen.size() >= max || containsType(chosen, unlessTypes, sa)) {
                return chosen;
            }
        }
        return new CardCollection(new CardCollection(hand).subList(0, max));
    }

    @Override
    public CardCollectionView chooseCardsForCost(final CardCollectionView optionList, final SpellAbility sa,
            final CostPartWithList cpl, final int amount, final boolean isOptional, final String prompt) {
        final CardCollection selected =
                session.awaitCardChoice("choose_cards_for_cost", me(), optionList, amount, amount, sourceName(sa), sourceCardId(sa), prompt);
        if (isOptional && selected.size() != amount) {
            return null;
        }
        return selected;
    }

    private static boolean containsType(final CardCollection chosen, final String[] splitUTypes, final SpellAbility sa) {
        for (final Card c : chosen) {
            if (c.isValid(splitUTypes, sa.getActivatingPlayer(), sa.getHostCard(), sa)) {
                return true;
            }
        }
        return false;
    }

    @Override
    public CardCollectionView chooseCardsForEffect(
            final CardCollectionView sourceList,
            final SpellAbility sa,
            final String title,
            final int min,
            final int max,
            final boolean isOptional,
            final Map<String, Object> params
    ) {
        if (sourceList.isEmpty()) {
            return CardCollection.EMPTY;
        }
        return session.awaitCardChoice(
                "choose_cards_for_effect", me(), sourceList, min, max, sourceName(sa), sourceCardId(sa), title, isOptional);
    }

    @Override
    public CardCollection chooseCardsForEffectMultiple(
            final Map<String, CardCollection> validMap, final SpellAbility sa, final String title, final boolean isOptional) {
        final CardCollection result = new CardCollection();
        if (validMap == null || validMap.isEmpty()) {
            return result;
        }
        for (final Map.Entry<String, CardCollection> entry : validMap.entrySet()) {
            result.addAll(chooseCardsForEffect(
                    entry.getValue(), sa, title + " (" + entry.getKey() + ")", 0, 1, isOptional, null));
        }
        return result;
    }

    @Override
    public <T extends GameEntity> T chooseSingleEntityForEffect(
            final FCollectionView<T> optionList,
            final DelayedReveal delayedReveal,
            final SpellAbility sa,
            final String title,
            final boolean isOptional,
            final Player relatedPlayer,
            final Map<String, Object> params
    ) {
        if (delayedReveal != null) {
            reveal(delayedReveal);
        }
        if (optionList.isEmpty()) {
            return null;
        }
        if (!isOptional && optionList.size() == 1) {
            for (final T option : optionList) {
                return rememberSecretPlayerViewer(sa, option);
            }
        }
        final CardCollection cards = cardOptions(optionList);
        if (cards == null) {
            return rememberSecretPlayerViewer(
                    sa, chooseSingleEntityGeneric(optionList, sa, title, isOptional));
        }
        final CardCollection selected = session.awaitCardChoice(
                "choose_cards_for_effect", me(), cards, 1, 1, sourceName(sa), sourceCardId(sa), title, isOptional);
        if (selected.isEmpty()) {
            return null;
        }
        final Card selectedCard = selected.get(0);
        for (final T option : optionList) {
            if (option == selectedCard) {
                return option;
            }
        }
        return null;
    }

    @Override
    public <T extends GameEntity> List<T> chooseEntitiesForEffect(
            final FCollectionView<T> optionList,
            final int min,
            final int max,
            final DelayedReveal delayedReveal,
            final SpellAbility sa,
            final String title,
            final Player relatedPlayer,
            final Map<String, Object> params
    ) {
        if (delayedReveal != null) {
            reveal(delayedReveal);
        }
        if (optionList.isEmpty()) {
            return new ArrayList<>();
        }
        final CardCollection cards = cardOptions(optionList);
        if (cards == null) {
            return chooseEntitiesGeneric(optionList, min, max, sa);
        }
        final CardCollection selected = session.awaitCardChoice(
                "choose_cards_for_effect", me(), cards, min, max, sourceName(sa), sourceCardId(sa), title);
        final List<T> out = new ArrayList<>();
        for (final Card card : selected) {
            for (final T option : optionList) {
                if (option == card) {
                    out.add(option);
                    break;
                }
            }
        }
        return out;
    }

    @Override
    public CardCollectionView choosePermanentsToSacrifice(
            final SpellAbility sa, final int min, final int max, final CardCollectionView validTargets, final String message) {
        final int cappedMax = Math.min(max, validTargets.size());
        if (cappedMax <= 0) {
            return CardCollection.EMPTY;
        }
        if (probingPayability) {
            final CardCollection sorted = new CardCollection(validTargets);
            CardLists.sortByCmcDesc(sorted);
            return new CardCollection(sorted.subList(0, Math.max(min, Math.min(cappedMax, 1))));
        }
        return session.awaitSacrificeChoice(me(), sa, validTargets, min, cappedMax, message);
    }

    @Override
    public CardCollectionView choosePermanentsToDestroy(
            final SpellAbility sa, final int min, final int max, final CardCollectionView validTargets, final String message) {
        final int cappedMax = Math.min(max, validTargets.size());
        if (cappedMax <= 0) {
            return CardCollection.EMPTY;
        }
        return session.awaitCardChoice("choose_cards_for_effect", me(), validTargets, min, cappedMax, sourceName(sa), sourceCardId(sa), message);
    }

    @Override
    public Card chooseSingleCardForZoneChange(
            final ZoneType destination,
            final List<ZoneType> origin,
            final SpellAbility sa,
            final CardCollection fetchList,
            final DelayedReveal delayedReveal,
            final String selectPrompt,
            final boolean isOptional,
            final Player decider
    ) {
        if (delayedReveal != null) {
            reveal(delayedReveal);
        }
        if (fetchList.isEmpty()) {
            return null;
        }
        if (!isOptional && fetchList.size() == 1) {
            return fetchList.get(0);
        }
        final String description = sa != null && sa.getApi() == ApiType.Learn ? LEARN_REMINDER : selectPrompt;
        final CardCollection selected = session.awaitCardChoice(
                "choose_cards_for_effect", me(), fetchList, 1, 1, sourceName(sa), sourceCardId(sa), description, isOptional);
        return selected.isEmpty() ? null : selected.get(0);
    }

    private static final String LEARN_REMINDER =
            "Reveal a Lesson card you own from outside the game and put it into your hand, or discard a card to draw a card.";

    @Override
    public List<Card> chooseCardsForZoneChange(
            final ZoneType destination,
            final List<ZoneType> origin,
            final SpellAbility sa,
            final CardCollection fetchList,
            final int min,
            final int max,
            final DelayedReveal delayedReveal,
            final String selectPrompt,
            final Player decider
    ) {
        if (delayedReveal != null) {
            reveal(delayedReveal);
        }
        if (fetchList.isEmpty()) {
            return new ArrayList<>();
        }
        return new ArrayList<Card>(session.awaitCardChoice(
                "choose_cards_for_effect", me(), fetchList, min, max, sourceName(sa), sourceCardId(sa), selectPrompt));
    }

    @Override
    public CardCollectionView chooseCardsToDelve(final int genericAmount, final CardCollection grave) {
        final int max = Math.min(genericAmount, grave.size());
        if (max <= 0) {
            return CardCollection.EMPTY;
        }
        if (probingPayability) {
            return new CardCollection(grave.subList(0, max));
        }
        return CardCollection.EMPTY;
    }

    @Override
    public Map<Card, ManaCostShard> chooseCardsForConvokeOrImprovise(
            final SpellAbility sa,
            final ManaCost manaCost,
            final CardCollectionView untappedCards,
            final boolean artifacts,
            final boolean creatures,
            final Integer maxReduction
    ) {
        final Map<Card, ManaCostShard> result = new LinkedHashMap<>();
        if (untappedCards == null || untappedCards.isEmpty()) {
            return result;
        }
        int cap = Math.min(manaCost.getCMC(), untappedCards.size());
        if (maxReduction != null) {
            cap = Math.max(0, Math.min(maxReduction, cap));
        }
        if (cap <= 0) {
            return result;
        }
        final ManaCostBeingPaid remainingCost = new ManaCostBeingPaid(manaCost);
        if (probingPayability) {
            for (final Card card : untappedCards) {
                if (result.size() >= cap) {
                    break;
                }
                final ManaCostShard shard = remainingCost.payManaViaConvoke(
                        convokeColor(card, remainingCost, artifacts, true));
                if (shard != null) {
                    result.put(card, shard);
                }
            }
            return result;
        }
        // Interactive play resolves convoke/improvise inside the mana-payment
        // session (tap a creature/artifact as a mana source), so the upfront
        // cost reduction is declined and the cost stays full into payment.
        return result;
    }

    private byte convokeColor(
            final Card card, final ManaCostBeingPaid remainingCost, final boolean artifacts, final boolean silent) {
        if (artifacts) {
            return ManaCostShard.COLORLESS.getColorMask();
        }
        ColorSet colors = card.getColor();
        if (colors.isMulticolor()) {
            colors = ColorSet.fromMask(colors.getColor() & remainingCost.getUnpaidColors());
        }
        if (colors.isMulticolor()) {
            return silent
                    ? (byte) Integer.lowestOneBit(colors.getColor())
                    : chooseColorAllowColorless("Convoke " + card + "  for which color?", card, colors);
        }
        return colors.getColor();
    }

    @Override
    public List<Card> chooseCardsForSplice(final SpellAbility sa, final List<Card> cards) {
        if (cards == null || cards.isEmpty()) {
            return new ArrayList<>();
        }
        return new ArrayList<>(session.awaitCardChoice(
                "choose_cards_for_effect", me(), new CardCollection(cards), 0, cards.size(), sourceName(sa), sourceCardId(sa), "Splice"));
    }

    @Override
    public CardCollectionView chooseCardsToRevealFromHand(final int min, final int max, final CardCollectionView valid) {
        final int clampedMax = Math.min(max, valid.size());
        final int clampedMin = Math.min(min, clampedMax);
        return session.awaitCardChoice("reveal_cards", me(), valid, clampedMin, clampedMax);
    }

    @Override
    public List<Card> chooseContraptionsToCrank(final List<Card> contraptions) {
        if (contraptions == null || contraptions.isEmpty()) {
            return new ArrayList<>();
        }
        return new ArrayList<>(session.awaitCardChoice(
                "choose_cards_for_effect", me(), new CardCollection(contraptions), 0, contraptions.size(), null, null, "Crank contraptions"));
    }

    // ── Modes / spell-ability choices ─────────────────────────────────

    @Override
    public List<AbilitySub> chooseModeForAbility(
            final SpellAbility sa, final List<AbilitySub> possible, final int min, final int num, final boolean allowRepeat) {
        final List<SelectionOption> options = new ArrayList<>();
        for (final AbilitySub mode : possible) {
            if (mode == null) {
                options.add(new SelectionOption("Mode", 1, allowRepeat));
                continue;
            }
            final int weight = mode.hasParam("Pawprint")
                    ? AbilityUtils.calculateAmount(mode.getHostCard(), mode.getParam("Pawprint"), mode)
                    : 1;
            final String label = mode.hasParam("Pawprint")
                    ? "{P}".repeat(weight) + " — " + mode
                    : mode.toString();
            options.add(new SelectionOption(label, weight, allowRepeat));
        }
        final String description;
        if (sa.hasParam("Pawprint")) {
            description = "Choose " + (min == 0 ? "up to " : "") + Lang.getNumeral(num) + " {P} worth of modes."
                    + (allowRepeat ? " You may choose the same mode more than once." : "");
        } else {
            description = null;
        }
        final List<Integer> chosen =
                session.awaitModeChoice(me(), options, min, num, sourceName(sa), description, sourceCardId(sa));
        return EngineHandler.selectModes(possible, chosen, allowRepeat);
    }

    @Override
    public List<SpellAbility> chooseSpellAbilitiesForEffect(
            final List<SpellAbility> spells, final SpellAbility sa, final String title, final int num, final Map<String, Object> params) {
        if (spells == null || spells.isEmpty() || num <= 0) {
            return new ArrayList<>();
        }
        final List<SelectionOption> options = new ArrayList<>();
        for (final SpellAbility spell : spells) {
            final String label = spell == null ? null : spell.toUnsuppressedString();
            options.add(new SelectionOption(label == null || label.isBlank() ? "Ability" : label, 1, false));
        }
        String description = title != null && !title.isBlank() ? sourceNamePrompt(title, sa) : null;
        if (sa != null && sa.getHostCard() != null && sa.hasParam("ShowCurrentCard")) {
            final CardCollection currentCards =
                    AbilityUtils.getDefinedCards(sa.getHostCard(), sa.getParam("ShowCurrentCard"), sa);
            if (!currentCards.isEmpty()) {
                final String promptCurrent =
                        Localizer.getInstance().getMessage("lblCurrentCard") + ": " + currentCards.get(0);
                description = description == null ? promptCurrent : description + "\n" + promptCurrent;
            }
        }
        final List<TargetRef> targets = new ArrayList<>();
        final Object affected = params != null ? params.get("Affected") : null;
        if (affected instanceof Player) {
            targets.add(new TargetRef(
                    TargetKind.PLAYER,
                    "player-" + SnapshotExtractor.playerIndex(getGame(), (Player) affected),
                    null,
                    null));
        } else if (affected instanceof Card) {
            targets.add(new TargetRef(
                    TargetKind.CARD,
                    SnapshotExtractor.javaCardId((Card) affected),
                    null,
                    null));
        }
        final List<Integer> chosen =
                session.awaitModeChoice(me(), options, num, num, sourceName(sa), description, sourceCardId(sa), targets);
        final List<SpellAbility> selected = new ArrayList<>();
        for (final Integer index : chosen) {
            if (index != null && index >= 0 && index < spells.size()) {
                selected.add(spells.get(index));
            }
        }
        return selected;
    }

    @Override
    public SpellAbility chooseSingleSpellForEffect(
            final List<SpellAbility> spells, final SpellAbility sa, final String title, final Map<String, Object> params) {
        if (spells == null || spells.size() < 2) {
            return spells == null || spells.isEmpty() ? null : spells.get(0);
        }
        final List<SpellAbility> selected = chooseSpellAbilitiesForEffect(spells, sa, title, 1, params);
        return selected.isEmpty() ? null : selected.get(0);
    }

    @Override
    public List<SpellAbility> chooseSaToActivateFromOpeningHand(final List<SpellAbility> usableFromOpeningHand) {
        if (usableFromOpeningHand == null || usableFromOpeningHand.isEmpty()) {
            return new ArrayList<>();
        }
        final List<String> labels = new ArrayList<>();
        for (final SpellAbility sa : usableFromOpeningHand) {
            labels.add(sa == null ? "Ability" : sa.toString());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 0, usableFromOpeningHand.size(), null);
        final List<SpellAbility> selected = new ArrayList<>();
        for (final Integer index : chosen) {
            if (index != null && index >= 0 && index < usableFromOpeningHand.size()) {
                selected.add(usableFromOpeningHand.get(index));
            }
        }
        return selected;
    }

    @Override
    public ReplacementEffect chooseSingleReplacementEffect(final List<ReplacementEffect> possibleReplacers) {
        if (possibleReplacers == null || possibleReplacers.isEmpty()) {
            return null;
        }
        final ReplacementEffect first = possibleReplacers.get(0);
        if (possibleReplacers.size() == 1) {
            return first;
        }
        final String firstStr = first.toString();
        boolean allSame = true;
        for (int i = 1; i < possibleReplacers.size(); i++) {
            if (!possibleReplacers.get(i).toString().equals(firstStr)) {
                allSame = false;
                break;
            }
        }
        if (allSame) {
            return first;
        }
        final List<String> labels = new ArrayList<>();
        for (final ReplacementEffect replacer : possibleReplacers) {
            labels.add(replacer == null ? "Replacement effect" : replacer.getDescription());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, null);
        final int index = chosen.isEmpty() ? 0 : chosen.get(0);
        return index >= 0 && index < possibleReplacers.size() ? possibleReplacers.get(index) : possibleReplacers.get(0);
    }

    @Override
    public StaticAbility chooseSingleStaticAbility(final List<StaticAbility> possibleReplacers) {
        return possibleReplacers == null || possibleReplacers.isEmpty() ? null : possibleReplacers.get(0);
    }


    @Override
    public boolean confirmTrigger(final WrappedAbility sa) {
        final SpellAbility wrapped = sa == null ? null : sa.getWrappedAbility();
        if (wrapped != null && wrapped.hasParam("Cost") && !"0".equals(wrapped.getParam("Cost"))) {
            return true;
        }
        final Trigger trigger = sa == null ? null : sa.getTrigger();
        final Card host = sa == null ? null : sa.getHostCard();
        final String title = host == null
                ? "Resolve optional trigger?"
                : "Use triggered ability of " + host.getName() + "?";
        final String body = trigger == null ? null : trigger.toString();
        return session.awaitBooleanChoice(
                "choose_optional_trigger",
                me(),
                title,
                body,
                sourceCardId(sa),
                "optional_trigger",
                null,
                sa == null || sa.getApi() == null ? null : sa.getApi().toString());
    }

    @Override
    public boolean confirmAction(
            final SpellAbility sa,
            final PlayerActionConfirmMode mode,
            final String message,
            final List<String> options,
            final Card cardToShow,
            final Map<String, Object> params
    ) {
        return session.awaitBooleanChoice(
                "confirm_action",
                me(),
                message == null ? "Confirm action?" : message,
                cardToShow != null ? SnapshotExtractor.javaCardId(cardToShow) : sourceCardId(sa),
                "confirm_action",
                mode == null ? null : mode.toString(),
                sa == null || sa.getApi() == null ? null : sa.getApi().toString(),
                options != null && options.size() == 2 ? options : null,
                null);
    }

    @Override
    public boolean confirmBidAction(
            final SpellAbility sa, final PlayerActionConfirmMode bidlife, final String string, final int bid, final Player winner) {
        final String question = (string == null ? "Bid life? Current bid: " + bid : string)
                + " Highest Bidder " + winner;
        return session.awaitBooleanChoice(
                "confirm_action", me(), question, sourceCardId(sa), "confirm_bid", null, null);
    }

    @Override
    public boolean confirmReplacementEffect(
            final ReplacementEffect replacementEffect, final SpellAbility effectSA, final GameEntity affected, final String question) {
        final String description = replacementEffect == null ? "Apply replacement effect?" : replacementEffect.getDescription();
        final String source = replacementEffect != null && replacementEffect.getHostCard() != null
                ? SnapshotExtractor.javaCardId(replacementEffect.getHostCard())
                : sourceCardId(effectSA);
        return session.awaitBooleanChoice(
                "choose_optional_trigger",
                me(),
                question == null ? description : question,
                source,
                "replacement_effect",
                null,
                effectSA == null || effectSA.getApi() == null ? null : effectSA.getApi().toString());
    }

    @Override
    public boolean confirmStaticApplication(
            final Card hostCard, final PlayerActionConfirmMode mode, final String message, final String logic) {
        return session.awaitBooleanChoice(
                "confirm_action",
                me(),
                message == null ? "Apply static effect?" : message,
                hostCard == null ? null : SnapshotExtractor.javaCardId(hostCard),
                "static_application",
                mode == null ? null : mode.toString(),
                logic);
    }

    @Override
    public boolean confirmPayment(final CostPart costPart, final String prompt, final SpellAbility sa) {
        if (costPart == null || costPart instanceof CostPartMana || probingPayability
                || autoConfirmPayment) {
            return true;
        }
        final String description = sourceNamePrompt(prompt == null ? "Confirm payment?" : prompt, sa);
        return session.awaitBooleanChoice(
                "confirm_action",
                me(),
                description,
                sourceCardId(sa),
                "confirm_payment",
                costPart.getClass().getSimpleName(),
                sa == null || sa.getApi() == null ? null : sa.getApi().toString());
    }

    @Override
    public boolean chooseBinary(
            final SpellAbility sa, final String question, final BinaryChoiceType kindOfChoice, final Boolean defaultChoice) {
        return session.awaitBooleanChoice(
                "confirm_action",
                me(),
                question == null ? "Choose" : question,
                sourceCardId(sa),
                "binary",
                kindOfChoice == null ? null : kindOfChoice.name(),
                sa == null || sa.getApi() == null ? null : sa.getApi().toString(),
                binaryLabels(kindOfChoice),
                defaultChoice == null || defaultChoice);
    }

    private static List<String> binaryLabels(final BinaryChoiceType kindOfChoice) {
        if (kindOfChoice == null) {
            return null;
        }
        switch (kindOfChoice) {
            case HeadsOrTails:
                return Lists.newArrayList("heads", "tails");
            case TapOrUntap:
                return Lists.newArrayList("Tap", "Untap");
            case OddsOrEvens:
                return Lists.newArrayList("Odds", "Evens");
            case UntapOrLeaveTapped:
                return Lists.newArrayList("Untap", "Leave tapped");
            case PlayOrDraw:
                return Lists.newArrayList("Play", "Draw");
            case LeftOrRight:
                return Lists.newArrayList("Left", "Right");
            case AddOrRemove:
                return Lists.newArrayList("Add Counter", "Remove Counter");
            case IncreaseOrDecrease:
                return Lists.newArrayList("Increase", "Decrease");
            default:
                return Lists.newArrayList(kindOfChoice.toString().split("Or"));
        }
    }

    @Override
    public boolean chooseFlipResult(final SpellAbility sa, final Player flipper, final boolean call) {
        final List<String> labels = call
                ? Lists.newArrayList("heads", "tails")
                : Lists.newArrayList("win the flip", "lose the flip");
        return session.awaitBooleanChoice(
                "confirm_action", me(), "Choose a result", sourceCardId(sa), "flip_coin", null, null, labels, null);
    }

    @Override
    public boolean chooseCardsPile(
            final SpellAbility sa, final CardCollectionView pile1, final CardCollectionView pile2, final String faceUp) {
        final List<String> labels = new ArrayList<>();
        labels.add(pileLabel(1, pile1, "False".equals(faceUp)));
        labels.add(pileLabel(2, pile2, !"True".equals(faceUp)));
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, sourceName(sa));
        final int idx = chosen.isEmpty() ? 0 : chosen.get(0);
        return idx == 0;
    }

    private static String pileLabel(final int pileNumber, final CardCollectionView pile, final boolean revealed) {
        final StringBuilder label = new StringBuilder()
                .append("-- Pile ").append(pileNumber).append(" (").append(pile.size()).append(" cards) --");
        if (revealed) {
            for (final Card card : pile) {
                label.append(" ").append(card.getName());
            }
        }
        return label.toString();
    }

    @Override
    public boolean willPutCardOnTop(final Card c) {
        return session.awaitBooleanChoice(
                "confirm_action", me(), "Put on top of library?", c == null ? null : SnapshotExtractor.javaCardId(c), "put_on_top", null, null);
    }

    @Override
    public boolean helpPayForAssistSpell(final ManaCostBeingPaid cost, final SpellAbility sa, final int max, final int requested) {
        final String title = String.format(
                "%s trying to cast (%s) How much would you like to help pay for Assist? (Max: %s)",
                sa.getActivatingPlayer(), sa, max);
        final int willPay = chooseNumber(sa, title, 0, max);
        if (willPay <= 0) {
            return true;
        }
        final ManaCostBeingPaid assistCost = new ManaCostBeingPaid(ManaCost.get(willPay));
        final ManaBrewInteractiveSession.SessionSnapshot snapshot = beginManaPaymentSnapshot();
        if (payManaInteractively(assistCost, sa, true, snapshot, null)) {
            cost.decreaseGenericMana(willPay);
            return true;
        }
        return false;
    }

    // ── Reveal ────────────────────────────────────────────────────────

    @Override
    public void reveal(
            final CardCollectionView cards, final ZoneType zone, final Player owner, final String messagePrefix, final boolean addMsgSuffix) {
        session.awaitRevealCards(me(), cards, zone, owner == null ? player : owner, messagePrefix);
    }

    @Override
    public void reveal(
            final List<CardView> cards, final ZoneType zone, final PlayerView owner, final String messagePrefix, final boolean addMsgSuffix) {
        session.awaitRevealCardViews(me(), cards, zone, owner, messagePrefix);
    }

    // ── Scry / surveil / library order ────────────────────────────────

    @Override
    public ImmutablePair<CardCollection, CardCollection> arrangeForScry(final CardCollection topN) {
        // (top, bottom) — both ordered by the player.
        final Pair<CardCollection, CardCollection> decision =
                session.awaitScryDecision("choose_scry", me(), topN, sourceName(null));
        return ImmutablePair.of(decision.getLeft(), decision.getRight());
    }

    @Override
    public ImmutablePair<CardCollection, CardCollection> arrangeForSurveil(final CardCollection topN) {
        // (top, graveyard) — both ordered by the player.
        final Pair<CardCollection, CardCollection> decision =
                session.awaitScryDecision("choose_surveil", me(), topN, sourceName(null));
        return ImmutablePair.of(decision.getLeft(), decision.getRight());
    }

    @Override
    public CardCollectionView orderMoveToZoneList(
            final CardCollectionView cards, final ZoneType destinationZone, final SpellAbility source) {
        if (cards.size() <= 1) {
            return new CardCollection(cards);
        }
        final boolean orderedByEffect = source != null && source.getApi() == ApiType.ReorderZone;
        if (destinationZone == ZoneType.Graveyard && !orderedByEffect) {
            return new CardCollection(cards);
        }
        switch (destinationZone) {
            case Library:
            case Battlefield:
            case Graveyard:
            case Exile:
            case PlanarDeck:
            case SchemeDeck:
            case AttractionDeck:
            case ContraptionDeck:
            case Stack:
            case None:
                break;
            default:
                return new CardCollection(cards);
        }
        final boolean topOfDeck = destinationZone.isDeck()
                && (source == null
                        || !source.hasParam("LibraryPosition")
                        || AbilityUtils.calculateAmount(source.getHostCard(), source.getParam("LibraryPosition"), source) >= 0);
        return session.awaitReorderZone(
                me(), cards, destinationZone, topOfDeck, sourceName(source), sourceCardId(source));
    }

    // ── Numbers / colors / types / names ──────────────────────────────

    private void rememberSecretNumberViewer(final SpellAbility sa) {
        if (sa != null && sa.hasParam("Secretly") && sa.hasParam("KeepSecret")) {
            session.rememberSecretNumberViewer(sourceCardId(sa), player);
        }
    }

    private void rememberSecretTypeViewer(final SpellAbility sa) {
        if (sa != null && sa.hasParam("Secretly")) {
            session.rememberSecretTypeViewer(sourceCardId(sa), player);
        }
    }

    private <T extends GameEntity> T rememberSecretPlayerViewer(
            final SpellAbility sa, final T choice) {
        if (choice instanceof Player && sa != null && sa.hasParam("Secretly")) {
            session.rememberSecretPlayerViewer(sourceCardId(sa), (Player) choice);
        }
        return choice;
    }

    @Override
    public int chooseNumber(final SpellAbility sa, final String title, final int min, final int max) {
        final int chosen = session.awaitNumberChoice(me(), min, max, sourceCardId(sa), title);
        rememberSecretNumberViewer(sa);
        return chosen;
    }

    @Override
    public int chooseNumber(final SpellAbility sa, final String title, final List<Integer> values, final Player relatedPlayer) {
        if (values == null || values.isEmpty()) {
            return 0;
        }
        final List<String> labels = new ArrayList<>();
        for (final Integer value : values) {
            labels.add(String.valueOf(value));
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, sourceName(sa));
        final int idx = chosen.isEmpty() ? 0 : chosen.get(0);
        final int result = idx >= 0 && idx < values.size() ? values.get(idx) : values.get(0);
        rememberSecretNumberViewer(sa);
        return result;
    }

    @Override
    public int chooseNumberForCostReduction(final SpellAbility sa, final int min, final int max) {
        return max;
    }

    @Override
    public int chooseNumberForKeywordCost(
            final SpellAbility sa, final Cost cost, final KeywordInterface keyword, final String prompt, final int max) {
        return session.awaitNumberChoice(me(), 0, Math.max(0, max), sourceCardId(sa), prompt == null ? "Choose count" : prompt);
    }

    @Override
    public Integer announceRequirements(final SpellAbility ability, final int min, final int max, final String announce) {
        final int[] bounds = EngineHandler.announceBounds(player, ability, announce);
        if (bounds == null) {
            return null;
        }
        bounds[0] = Math.max(bounds[0], min);
        bounds[1] = Math.min(bounds[1], max);
        final Cost cost = ability.getPayCosts();
        final boolean manaX = "X".equals(announce)
                && cost != null
                && cost.getCostMana() != null
                && cost.getCostMana().getAmountOfX() > 0;
        if (manaX) {
            probingPayability = true;
            try {
                bounds[1] = Math.min(bounds[1], ComputerUtilMana.determineLeftoverMana(ability, player, false));
            } finally {
                probingPayability = false;
            }
        }
        final Integer chosen;
        if (bounds[0] >= bounds[1]) {
            chosen = bounds[0];
        } else if (ability.getPayCosts() != null && ability.getPayCosts().isMandatory()) {
            chosen = session.awaitNumberChoice(
                    me(), bounds[0], bounds[1], sourceCardId(ability), "Choose a value for " + announce);
        } else {
            chosen = session.awaitCancellableNumberChoice(
                    me(), bounds[0], bounds[1], sourceCardId(ability), "Choose a value for " + announce);
        }
        if (chosen != null) {
            rememberSecretNumberViewer(ability);
        }
        return chosen;
    }

    @Override
    public byte chooseColor(final String message, final SpellAbility sa, final ColorSet colors) {
        final Card host = sa == null ? null : sa.getHostCard();
        // Player.initCommanderColor asks before the commander has a zone; the deck fixes this color.
        if (host != null && host.getZone() == null && host.getRules() != null
                && host.getRules().getAddsWildCardColor()) {
            return ManaBrewEngineAdapter.chosenCommanderColor(player.getRegisteredPlayer().getDeck());
        }
        final int cntColors = colors == null ? 0 : colors.countColors();
        switch (cntColors) {
            case 0:
                return 0;
            case 1:
                return colors.getColor();
            default:
                final List<String> colorNames = new ArrayList<>();
                for (final Color color : colors) {
                    colorNames.add(colorName(color));
                }
                final String chosen =
                        session.awaitStringChoice("choose_color", me(), colorNames, sourceCardId(sa), message);
                return colorMask(chosen);
        }
    }

    @Override
    public byte chooseColorAllowColorless(final String message, final Card c, final ColorSet colors) {
        final int cntColors = 1 + (colors == null ? 0 : colors.countColors());
        if (cntColors == 1) {
            return 0;
        }
        final List<String> colorNames = new ArrayList<>();
        for (final Color color : colors) {
            colorNames.add(colorName(color));
        }
        if (!colors.isColorless()) {
            colorNames.add(colorName(Color.COLORLESS));
        }
        final String chosen = session.awaitStringChoice(
                "choose_color", me(), colorNames,
                c == null ? null : SnapshotExtractor.javaCardId(c), message);
        return colorMask(chosen);
    }

    @Override
    public ColorSet chooseColors(final String message, final SpellAbility sa, final int min, final int max, final ColorSet options) {
        if (options == null || options.isColorless()) {
            return ColorSet.fromMask(0);
        }
        final List<String> labels = new ArrayList<>();
        final List<Byte> atoms = new ArrayList<>();
        for (final Color color : options) {
            labels.add(colorName(color));
            atoms.add(color.getColorMask());
        }
        if (min > 0 && min == max) {
            final List<String> chosen = session.awaitColorChoice(
                    me(), labels, min, false, sourceName(sa), sourceCardId(sa));
            int mask = 0;
            for (final String color : chosen) {
                mask |= colorMask(color);
            }
            return ColorSet.fromMask(mask);
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, min, max, sourceName(sa));
        int mask = 0;
        for (final Integer index : chosen) {
            if (index != null && index >= 0 && index < atoms.size()) {
                mask |= atoms.get(index);
            }
        }
        return ColorSet.fromMask(mask);
    }

    @Override
    public String chooseSomeType(
            final String kindOfType, final SpellAbility sa, final Collection<String> validTypes, final boolean isOptional) {
        final List<String> typeOptions = validTypes == null ? new ArrayList<>() : new ArrayList<>(validTypes);
        if (isOptional) {
            final List<Integer> chosen = session.awaitModeChoice(me(), typeOptions, 0, 1, sourceName(sa));
            if (chosen.isEmpty()) {
                return null;
            }
            final int idx = chosen.get(0);
            final String result = idx >= 0 && idx < typeOptions.size() ? typeOptions.get(idx) : null;
            if (result != null) {
                rememberSecretTypeViewer(sa);
            }
            return result;
        }
        final String chosen = session.awaitStringChoice("choose_type", me(), typeOptions, sourceCardId(sa), kindOfType == null ? "Card" : kindOfType);
        final String result = EngineHandler.validateOption(chosen, typeOptions, false);
        if (result != null) {
            rememberSecretTypeViewer(sa);
        }
        return result;
    }

    @Override
    public Sticker chooseSticker(final List<Sticker> options, final Card target,
            final SpellAbility sa, final boolean isOptional) {
        final List<SelectionOption> choices = new ArrayList<>();
        for (final Sticker sticker : options) {
            final String label = sticker.getTickets() == 0 ? sticker.getDescription()
                    : "{TK}".repeat(sticker.getTickets()) + " - " + sticker.getDescription();
            choices.add(new SelectionOption(label, 1, false));
        }
        final List<Integer> selected = session.awaitModeChoice(
                me(), choices, isOptional ? 0 : 1, 1, "Choose a sticker",
                "Put a sticker on " + target.getName(), SnapshotExtractor.javaCardId(target));
        return selected.isEmpty() ? null : options.get(selected.get(0));
    }

    @Override
    public int chooseStickerNamePosition(final Sticker sticker, final Card target) {
        if (target.getName().isBlank() || target.stickerWouldFillBlank()) {
            return 0;
        }
        final int words = target.getName().split(" ").length;
        final List<SelectionOption> positions = new ArrayList<>();
        for (int at = 0; at <= words; at++) {
            positions.add(new SelectionOption(Card.addStickerWord(target.getName(), sticker.getWord(), at), 1, false));
        }
        return session.awaitModeChoice(me(), positions, 1, 1, "Choose sticker name position",
                null, SnapshotExtractor.javaCardId(target)).get(0);
    }

    @Override
    public Card chooseCardToKeepStickers(final CardCollectionView options) {
        return chooseSingleEntityForEffect(options, null, null, "Choose a card to keep stickers",
                false, null, null);
    }

    @Override
    public String chooseSector(final Card assignee, final String ai, final List<String> sectors) {
        final List<String> options = sectors == null ? new ArrayList<>() : new ArrayList<>(sectors);
        final String chosen = session.awaitStringChoice(
                "choose_type", me(), options,
                assignee == null ? null : SnapshotExtractor.javaCardId(assignee), "Sector");
        return EngineHandler.validateOption(chosen, options, false);
    }

    @Override
    public int chooseSprocket(final Card assignee, final List<Integer> sprockets) {
        final List<Integer> options = sprockets == null ? new ArrayList<>(List.of(1, 2, 3)) : new ArrayList<>(sprockets);
        return chooseNumber(null, "Choose sprocket", options, null);
    }

    @Override
    public String chooseKeywordForPump(final List<String> options, final SpellAbility sa, final String prompt, final Card tgtCard) {
        final List<String> choices = options == null ? new ArrayList<>() : new ArrayList<>(options);
        if (choices.size() <= 1) {
            return choices.isEmpty() ? null : choices.get(0);
        }
        final String chosen = session.awaitStringChoice("choose_type", me(), choices, sourceCardId(sa), prompt == null ? "Keyword" : prompt);
        return EngineHandler.validateOption(chosen, choices, false);
    }

    @Override
    public String chooseProtectionType(final SpellAbility sa, final List<String> choices) {
        final List<String> options = choices == null ? new ArrayList<>() : new ArrayList<>(choices);
        final String chosen = session.awaitStringChoice("choose_type", me(), options, sourceCardId(sa), "Protection");
        return EngineHandler.validateOption(chosen, options, false);
    }

    @Override
    public CounterType chooseCounterType(
            final List<CounterType> options, final SpellAbility sa, final String prompt, final Map<String, Object> params) {
        if (options == null || options.isEmpty()) {
            return null;
        }
        final List<String> labels = new ArrayList<>();
        for (final CounterType type : options) {
            labels.add(type == null ? "Counter" : type.toString());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, sourceName(sa));
        final int idx = chosen.isEmpty() ? 0 : chosen.get(0);
        return idx >= 0 && idx < options.size() ? options.get(idx) : options.get(0);
    }

    @Override
    public String chooseCardName(final SpellAbility sa, final List<ICardFace> faces, final String message) {
        final ICardFace face = chooseSingleCardFace(sa, faces, message);
        return face == null ? "" : face.getName();
    }

    @Override
    public String chooseCardName(final SpellAbility sa, final Predicate<ICardFace> cpp, final String valid, final String message) {
        while (true) {
            final ICardFace cardFace = chooseSingleCardFace(sa, message, cpp, sa.getHostCard().getName());
            if (cardFace == null) {
                return "";
            }
            final PaperCard cp = forge.StaticData.instance().getCommonCards().getCard(cardFace.getName());
            if (cp == null) {
                continue;
            }
            final Card instanceForPlayer = Card.fromPaperCard(cp, player);
            if (instanceForPlayer.isValid(valid, sa.getHostCard().getController(), sa.getHostCard(), sa)) {
                return cardFace.getName();
            }
        }
    }

    @Override
    public ICardFace chooseSingleCardFace(final SpellAbility sa, final String message, final Predicate<ICardFace> cpp, final String name) {
        final List<ICardFace> faces = filterCardFaces(cpp);
        return chooseSingleCardFace(sa, faces, message);
    }

    @Override
    public ICardFace chooseSingleCardFace(final SpellAbility sa, final List<ICardFace> faces, final String message) {
        if (faces == null || faces.isEmpty()) {
            return null;
        }
        final List<String> names = new ArrayList<>();
        for (final ICardFace face : faces) {
            names.add(face.getName());
        }
        final String chosen = session.awaitStringChoice("choose_card_name", me(), names, sourceCardId(sa), message);
        for (final ICardFace face : faces) {
            if (face.getName().equals(chosen)) {
                return face;
            }
        }
        return faces.get(0);
    }

    @Override
    public CardState chooseSingleCardState(
            final SpellAbility sa, final List<CardState> states, final String message, final Map<String, Object> params) {
        if (states == null || states.isEmpty()) {
            return null;
        }
        final List<String> labels = new ArrayList<>();
        for (final CardState state : states) {
            labels.add(state == null ? "Face" : state.toString());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, sourceName(sa));
        final int idx = chosen.isEmpty() ? 0 : chosen.get(0);
        return idx >= 0 && idx < states.size() ? states.get(idx) : states.get(0);
    }

    // ── Optional / additional costs ───────────────────────────────────

    @Override
    public List<OptionalCostValue> chooseOptionalCosts(final SpellAbility chosen, final List<OptionalCostValue> optionalCostValues) {
        if (optionalCostValues == null || optionalCostValues.isEmpty()) {
            return new ArrayList<>();
        }
        final List<String> labels = new ArrayList<>();
        for (final OptionalCostValue value : optionalCostValues) {
            labels.add(value == null ? "Optional cost" : value.toString());
        }
        final List<Integer> chosenIndices = session.awaitModeChoice(me(), labels, 0, optionalCostValues.size(), sourceName(chosen));
        final List<OptionalCostValue> selected = new ArrayList<>();
        for (final Integer index : chosenIndices) {
            if (index != null && index >= 0 && index < optionalCostValues.size()) {
                selected.add(optionalCostValues.get(index));
            }
        }
        return selected;
    }

    @Override
    public List<CostPart> orderCosts(final List<CostPart> costs) {
        return costs;
    }

    private static String describePayCost(final Cost cost, final SpellAbility sa) {
        final StringBuilder sb = new StringBuilder("Pay ");
        boolean first = true;
        for (final CostPart part : cost.getCostParts()) {
            if (!first) {
                sb.append(", ");
            }
            sb.append(HarnessCostPlumbing.describeCostPart(part, sa).replaceFirst("^Pay ", ""));
            first = false;
        }
        return sb.append("?").toString();
    }

    public boolean payCostToPreventEffect(
            final Cost cost, final SpellAbility sa, final boolean alreadyPaid, final FCollectionView<Player> allPayers) {
        probingPayability = true;
        try {
            if (!ActionSpace.canPayCost(cost, sa, player, true)) {
                return false;
            }
        } finally {
            probingPayability = false;
        }
        final java.util.List<Card> targetCards = new java.util.ArrayList<>();
        final java.util.List<Player> targetPlayers = new java.util.ArrayList<>();
        if (sa != null && sa.getTargets() != null) {
            for (final Card card : sa.getTargets().getTargetCards()) {
                targetCards.add(card);
            }
            for (final Player target : sa.getTargets().getTargetPlayers()) {
                targetPlayers.add(target);
            }
        }
        final boolean accept = session.awaitBooleanChoice(
                "pay_cost_to_prevent_effect",
                me(),
                cost == null ? "Pay cost?" : describePayCost(cost, sa),
                sourceCardId(sa),
                "pay_cost_to_prevent_effect",
                cost == null ? null : cost.getClass().getSimpleName(),
                sa == null || sa.getApi() == null ? null : sa.getApi().toString(),
                null,
                null,
                targetCards,
                targetPlayers,
                sa == null ? null : sa.getStackDescription(),
                null);
        if (!accept) {
            return false;
        }
        return payAuthorizedCost(cost, sa);
    }

    @Override
    public boolean payCostDuringRoll(final Cost cost, final SpellAbility sa) {
        probingPayability = true;
        try {
            if (!ActionSpace.canPayCost(cost, sa, player, true)) {
                return false;
            }
        } finally {
            probingPayability = false;
        }
        final boolean accept = session.awaitBooleanChoice(
                "pay_cost_to_prevent_effect",
                me(),
                cost == null ? "Pay cost?" : describePayCost(cost, sa),
                sourceCardId(sa),
                "pay_cost_during_roll",
                cost == null ? null : cost.getClass().getSimpleName(),
                null);
        return accept && payAuthorizedCost(cost, sa);
    }

    private boolean payAuthorizedCost(final Cost cost, final SpellAbility sa) {
        autoConfirmPayment = true;
        try {
            return costPlumbing.payWithControllerDecision(cost, sa, true);
        } finally {
            autoConfirmPayment = false;
        }
    }

    @Override
    public boolean payCombatCost(final Card card, final Cost cost, final SpellAbility sa, final String prompt) {
        return costPlumbing.payWithControllerDecision(cost, sa, true);
    }

    int pendingCounterRemoval(final Card card, final CounterType type) {
        return costPlumbing.pendingCounterRemoval(card, type);
    }

    // ── Mana payment (interactive) ────────────────────────────────────

    @Override
    public boolean applyManaToCost(
            final ManaCostBeingPaid toPay,
            final SpellAbility ability,
            final String prompt,
            final ManaConversionMatrix matrix,
            final boolean effect
    ) {
        if (ability != null) {
            applyManaConversionMatrix(matrix, ability);
        }
        return autoPay.payManaCost(toPay.toManaCost(), ability, effect);
    }

    @Override
    public boolean payManaCost(
            final ManaCost toPay,
            final CostPartMana costPartMana,
            final SpellAbility sa,
            final String prompt,
            final ManaConversionMatrix matrix,
            final boolean effect
    ) {
        final ManaCostBeingPaid toPayBeing = effectiveManaCost(toPay, costPartMana, sa);
        final ManaCost payableCost = toPayBeing == null ? toPay : toPayBeing.toManaCost();
        if (sa == null
                || sa.isManaAbility()
                || payableCost == null
                || payableCost.isNoCost()) {
            if (sa != null && payableCost != null && !payableCost.isNoCost()) {
                applyManaConversionMatrix(matrix, sa);
            }
            return autoPay.payManaCost(payableCost, sa, effect);
        }
        final Player activator = sa.getActivatingPlayer() != null ? sa.getActivatingPlayer() : player;
        final ManaBrewInteractiveSession.SessionSnapshot snapshot = beginManaPaymentSnapshot();
        final CardCollection cardsToDelve = new CardCollection();
        CostAdjustment.adjust(toPayBeing, sa, activator, cardsToDelve, false, effect);
        if ((sa.isOffering() && sa.getSacrificedAsOffering() == null)
                || (sa.isEmerge() && sa.getSacrificedAsEmerge() == null)) {
            restoreManaPaymentSnapshot(snapshot);
            sa.setSkip(true);
            return false;
        }
        boolean paid = toPayBeing.isPaid();
        if (!paid) {
            applyManaConversionMatrix(matrix, sa);
            paid = payManaInteractively(toPayBeing, sa, effect, snapshot, cardsToDelve);
            if (paid) {
                sa.getHostCard().setXManaCostPaidByColor(toPayBeing.getXManaCostPaidByColor());
            }
        }
        return handleOfferingConvokeAndDelve(sa, cardsToDelve, !paid);
    }

    private ManaCostBeingPaid effectiveManaCost(final ManaCost toPay, final CostPartMana costPartMana, final SpellAbility sa) {
        if (sa != null && sa.getManaCostBeingPaid() != null) {
            return new ManaCostBeingPaid(sa.getManaCostBeingPaid());
        }
        if (toPay == null) {
            return null;
        }
        final ManaCostBeingPaid toPayBeing = new ManaCostBeingPaid(toPay);
        if (sa == null) {
            return toPayBeing;
        }
        final Card source = sa.getHostCard();
        final String xInCard = sa.getParamOrDefault("XAlternative", sa.getSVar("X"));
        String xColor = sa.getXColor();
        if (source != null && source.hasKeyword("Spend only colored mana on X. No more than one mana of each color may be spent this way.")) {
            xColor = "WUBRGX";
        }
        if (costPartMana != null && costPartMana.getAmountOfX() > 0 && !"Count$xPaid".equals(xInCard)) {
            final int xPaid = AbilityUtils.calculateAmount(source, xInCard, sa);
            toPayBeing.setXManaCostPaid(xPaid, xColor);
            sa.setXManaCostPaid(xPaid);
        } else if (sa.getXManaCostPaid() != null) {
            toPayBeing.setXManaCostPaid(sa.getXManaCostPaid(), xColor);
        }
        return toPayBeing;
    }

    private void applyManaConversionMatrix(final ManaConversionMatrix matrix, final SpellAbility sa) {
        ManaConversionMatrix extraMatrix = matrix;
        if (extraMatrix == null) {
            extraMatrix = new ManaConversionMatrix();
            extraMatrix.restoreColorReplacements();
            final Player activator = sa.getActivatingPlayer() != null ? sa.getActivatingPlayer() : player;
            StaticAbilityManaConvert.manaConvert(extraMatrix, activator, sa.getHostCard(), null);
        }
        player.getManaPool().applyCardMatrix(extraMatrix);
    }

    private boolean handleOfferingConvokeAndDelve(
            final SpellAbility ability, final CardCollection cardsToDelve, final boolean manaInputCancelled) {
        final Card hostCard = ability.getHostCard();
        final CardZoneTable table = new CardZoneTable(game.getLastStateBattlefield(), game.getLastStateGraveyard());
        final Map<AbilityKey, Object> params = AbilityKey.newMap();
        AbilityKey.addCardZoneTableParams(params, table);

        if (!manaInputCancelled && !cardsToDelve.isEmpty()) {
            for (final Card c : cardsToDelve) {
                hostCard.addDelved(c);
                final Card d = game.getAction().exile(c, null, params);
                hostCard.addExiledCard(d);
                d.setExiledWith(hostCard);
                d.setExiledBy(hostCard.getController());
                d.setExiledSA(ability);
            }
        }
        if (ability.isOffering() && ability.getSacrificedAsOffering() != null) {
            final Card offering = ability.getSacrificedAsOffering();
            offering.setUsedToPay(false);
            if (!manaInputCancelled) {
                game.getAction().sacrifice(new CardCollection(offering), ability, false, params);
            }
            ability.resetSacrificedAsOffering();
        }
        if (ability.isEmerge() && ability.getSacrificedAsEmerge() != null) {
            final Card emerge = ability.getSacrificedAsEmerge();
            emerge.setUsedToPay(false);
            if (!manaInputCancelled) {
                game.getAction().sacrifice(new CardCollection(emerge), ability, false, params);
                ability.setSacrificedAsEmerge(game.getChangeZoneLKIInfo(emerge));
            } else {
                ability.resetSacrificedAsEmerge();
            }
        }
        if (!table.isEmpty() && !manaInputCancelled) {
            table.triggerChangesZoneAll(game, ability);
        }
        return !manaInputCancelled;
    }

    private boolean payManaInteractively(
            final ManaCostBeingPaid unpaid, final SpellAbility sa, final boolean effect,
            final ManaBrewInteractiveSession.SessionSnapshot sessionSnapshot, final CardCollection cardsToDelve) {
        final ManaPool pool = player.getManaPool();
        final Map<Integer, Card> sessionTapped = new LinkedHashMap<>();
        final List<SpellAbility> sessionManaAbilities = new ArrayList<>();
        final Map<Integer, ManaCostShard> sessionConvoke = new LinkedHashMap<>();
        final Map<Integer, ManaCostShard> sessionWaterbend = new LinkedHashMap<>();
        final CardCollection waterbentCards = new CardCollection();
        final Card host = sa.getHostCard();
        final boolean convoke = sa.isSpell() && host != null
                && (host.hasKeyword(Keyword.CONVOKE) || sa.hasParam("TapCreaturesForMana"));
        final boolean improvise = sa.isSpell() && host != null && host.hasKeyword(Keyword.IMPROVISE);
        final int maxWaterbend = sa.getMaxWaterbend() == null ? 0 : sa.getMaxWaterbend();
        final boolean delve = cardsToDelve != null && sa.isSpell() && host != null && host.hasKeyword(Keyword.DELVE);
        // CR 118.3c: a mandatory cost the pool can already cover may not be cancelled
        // (mirrors InputPayManaOfCostPayment's constructor).
        boolean mandatory = false;
        if (sa.getPayCosts() != null && sa.getPayCosts().isMandatory()) {
            mandatory = poolCanCover(pool, unpaid, sa);
        }
        int guard = 0;
        while (guard++ < 512) {
            final List<SpellAbility> sources = autoPay.manaSources(sa);
            final List<Card> untappable = sessionTappedCards(sessionTapped);
            final List<Card> convokeSources = convoke || improvise
                    ? convokePaymentSources(player, convoke, improvise)
                    : new ArrayList<>();
            final List<Card> waterbendSources =
                    waterbendPaymentSources(player, unpaid, maxWaterbend, waterbentCards);
            final List<Card> delveSources = delve
                    ? delvePaymentSources(player, unpaid, cardsToDelve)
                    : new ArrayList<>();
            final boolean canConfirm = poolCanCover(pool, unpaid, sa);
            final boolean lifeInsteadBlack =
                    player.hasKeyword("PayLifeInsteadOf:B") && unpaid.hasAnyKind(ManaAtom.BLACK);
            final boolean canPayLife = (unpaid.containsPhyrexianMana() || lifeInsteadBlack)
                    && player.canPayLife(2, effect, sa);
            final ManaBrewInteractiveSession.ManaPaymentChoice choice = session.awaitManaPaymentChoice(
                    me(), sa.getHostCard(), unpaid.toString(), sources, untappable, convokeSources,
                    waterbendSources, waterbentCards, delveSources, cardsToDelve, canConfirm,
                    !mandatory, canPayLife, 2);
            switch (choice.kind()) {
                case TAP: {
                    if (choice.convokeCard() != null) {
                        payConvoke(unpaid, sa, choice.convokeCard(), convoke, sessionTapped, sessionConvoke);
                        break;
                    }
                    final SpellAbility chosen = choice.tapAbility();
                    if (chosen == null) {
                        break;
                    }
                    if (choice.color() != null && chosen.getManaPart() != null) {
                        chosen.getManaPart().setExpressChoice(choice.color());
                    }
                    final Card source = chosen.getHostCard();
                    if (autoPay.floatManaFromSource(chosen, effect) && source != null) {
                        sessionTapped.put(source.getId(), source);
                        sessionManaAbilities.add(chosen);
                    }
                    break;
                }
                case UNTAP: {
                    final Card untap = choice.untapCard();
                    if (untap != null && sessionConvoke.containsKey(untap.getId())) {
                        unpaid.increaseShard(sessionConvoke.remove(untap.getId()), 1);
                        sa.getTappedForConvoke().remove(untap);
                        untap.untap();
                        sessionTapped.remove(untap.getId());
                    } else {
                        untapSource(untap, sessionTapped);
                        sessionManaAbilities.removeIf(ability -> ability.getHostCard() == untap);
                    }
                    break;
                }
                case WATERBEND: {
                    payWaterbend(unpaid, sa, choice.convokeCard(), sessionWaterbend, waterbentCards);
                    break;
                }
                case UNWATERBEND: {
                    unwaterbend(unpaid, choice.untapCard(), sessionWaterbend, waterbentCards);
                    break;
                }
                case DELVE: {
                    payDelve(unpaid, cardsToDelve, choice.delveCard());
                    if (unpaid.isPaid()) {
                        sa.getPayingManaAbilities().addAll(sessionManaAbilities);
                        return true;
                    }
                    break;
                }
                case UNDELVE: {
                    undelve(unpaid, cardsToDelve, choice.delveCard());
                    break;
                }
                case PAY_LIFE: {
                    if (player.canPayLife(2, effect, sa)) {
                        final ManaCostShard shard =
                                ActionSpace.chooseLifePaymentShard(unpaid, sa, player, effect);
                        if (shard != null) {
                            unpaid.decreaseShard(shard, 1);
                            if (shard.isPhyrexian()) {
                                sa.setSpendPhyrexianMana(true);
                            }
                            player.payLife(2, sa, effect);
                        }
                    }
                    if (unpaid.isPaid()) {
                        sa.getPayingManaAbilities().addAll(sessionManaAbilities);
                        return true;
                    }
                    break;
                }
                case PAY: {
                    if (choice.auto()) {
                        if (delve) {
                            autoDelve(unpaid, cardsToDelve, delvePaymentSources(player, unpaid, cardsToDelve));
                        }
                        final int firstActivation = sessionManaAbilities.size();
                        autoPay.floatManaForCost(unpaid.toManaCost(), sa, effect, sessionManaAbilities);
                        for (int i = firstActivation; i < sessionManaAbilities.size(); i++) {
                            final Card source = sessionManaAbilities.get(i).getHostCard();
                            sessionTapped.put(source.getId(), source);
                        }
                        autoWaterbend(unpaid, sa, pool, maxWaterbend, sessionWaterbend, waterbentCards);
                        break;
                    }
                    // Only commit when floating mana fully covers the cost — a partial
                    // payManaCostFromPool spend cannot be cleanly rolled back on cancel.
                    if (!canConfirm) {
                        break;
                    }
                    AutoPay.payManaCostFromPool(pool, unpaid, sa, false, sa.getPayingMana());
                    if (unpaid.isPaid()) {
                        sa.getPayingManaAbilities().addAll(sessionManaAbilities);
                        return true;
                    }
                    break;
                }
                case CANCEL:
                    if (mandatory) {
                        break;
                    }
                    restoreManaPaymentSnapshot(sessionSnapshot);
                    sa.setSkip(true);
                    return false;
                default:
                    break;
            }
        }
        restoreManaPaymentSnapshot(sessionSnapshot);
        sa.setSkip(true);
        return false;
    }

    private boolean poolCanCover(final ManaPool pool, final ManaCostBeingPaid unpaid, final SpellAbility sa) {
        final ManaCostBeingPaid probe = new ManaCostBeingPaid(unpaid.toManaCost());
        final List<Mana> spent = new ArrayList<>();
        final boolean paid = AutoPay.payManaCostFromPool(pool, probe, sa, true, spent);
        if (!paid) {
            pool.refundMana(spent);
        }
        return paid;
    }

    private List<Card> sessionTappedCards(final Map<Integer, Card> sessionTapped) {
        final List<Card> out = new ArrayList<>();
        for (final Card source : sessionTapped.values()) {
            if (source != null && !out.contains(source)) {
                out.add(source);
            }
        }
        return out;
    }

    private ManaBrewInteractiveSession.SessionSnapshot beginManaPaymentSnapshot() {
        return session.captureSnapshot();
    }

    private List<Card> convokePaymentSources(
            final Player payer, final boolean convoke, final boolean improvise) {
        final List<Card> out = new ArrayList<>();
        for (final Card c : payer.getCardsIn(ZoneType.Battlefield)) {
            if (c.isTapped()) {
                continue;
            }
            if ((convoke && c.isCreature()) || (improvise && c.isArtifact())) {
                out.add(c);
            }
        }
        return out;
    }

    private List<Card> delvePaymentSources(
            final Player payer, final ManaCostBeingPaid unpaid, final CardCollection cardsToDelve) {
        // Already-delved cards stay offered so they can be un-delved
        final List<Card> out = new ArrayList<>(cardsToDelve);
        if (unpaid.getGenericManaAmount() > 0) {
            for (final Card c : payer.getCardsIn(ZoneType.Graveyard)) {
                if (!out.contains(c)) {
                    out.add(c);
                }
            }
        }
        return out;
    }

    private void payDelve(
            final ManaCostBeingPaid unpaid, final CardCollection cardsToDelve, final Card card) {
        if (card == null || cardsToDelve.contains(card) || unpaid.getGenericManaAmount() <= 0) {
            return;
        }
        cardsToDelve.add(card);
        unpaid.decreaseGenericMana(1);
    }

    private void undelve(
            final ManaCostBeingPaid unpaid, final CardCollection cardsToDelve, final Card card) {
        if (card == null || !cardsToDelve.contains(card)) {
            return;
        }
        cardsToDelve.remove(card);
        unpaid.increaseGenericMana(1);
    }

    private void autoDelve(
            final ManaCostBeingPaid unpaid, final CardCollection cardsToDelve, final List<Card> delveSources) {
        for (final Card c : delveSources) {
            if (unpaid.getGenericManaAmount() <= 0) {
                break;
            }
            payDelve(unpaid, cardsToDelve, c);
        }
    }

    private List<Card> waterbendPaymentSources(
            final Player payer,
            final ManaCostBeingPaid unpaid,
            final int maxWaterbend,
            final CardCollection waterbentCards
    ) {
        final List<Card> out = new ArrayList<>(waterbentCards);
        if (out.size() >= maxWaterbend || unpaid.getGenericManaAmount() <= 0) {
            return out;
        }
        for (final Card c : waterbendCandidates(payer)) {
            if (!out.contains(c)) {
                out.add(c);
            }
        }
        return out;
    }

    private CardCollectionView waterbendCandidates(final Player payer) {
        final CardCollectionView untapped =
                CardLists.filter(payer.getCardsIn(ZoneType.Battlefield), CardPredicates.CAN_TAP);
        return CardLists.filter(untapped, card -> card.isArtifact() || card.isCreature());
    }

    private void autoWaterbend(
            final ManaCostBeingPaid unpaid,
            final SpellAbility sa,
            final ManaPool pool,
            final int maxWaterbend,
            final Map<Integer, ManaCostShard> sessionWaterbend,
            final CardCollection waterbentCards
    ) {
        for (final Card card : waterbendCandidates(player)) {
            if (waterbentCards.size() >= maxWaterbend || unpaid.getGenericManaAmount() <= 0
                    || poolCanCover(pool, unpaid, sa)) {
                break;
            }
            payWaterbend(unpaid, sa, card, sessionWaterbend, waterbentCards);
        }
    }

    private void payWaterbend(
            final ManaCostBeingPaid unpaid,
            final SpellAbility sa,
            final Card card,
            final Map<Integer, ManaCostShard> sessionWaterbend,
            final CardCollection waterbentCards
    ) {
        if (card == null || waterbentCards.contains(card)) {
            return;
        }
        final ManaCostShard shard = unpaid.payManaViaConvoke(ManaCostShard.COLORLESS.getColorMask());
        if (shard == null) {
            return;
        }
        if (card.tap(true, sa, player)) {
            final Map<AbilityKey, Object> runParams = AbilityKey.newMap();
            runParams.put(AbilityKey.Cards, new CardCollection(card));
            game.getTriggerHandler().runTrigger(TriggerType.TapAll, runParams, false);
        }
        waterbentCards.add(card);
        sessionWaterbend.put(card.getId(), shard);
    }

    private void unwaterbend(
            final ManaCostBeingPaid unpaid,
            final Card card,
            final Map<Integer, ManaCostShard> sessionWaterbend,
            final CardCollection waterbentCards
    ) {
        if (card == null || !waterbentCards.contains(card)) {
            return;
        }
        unpaid.increaseShard(sessionWaterbend.remove(card.getId()), 1);
        waterbentCards.remove(card);
        card.untap();
    }

    private void payConvoke(
            final ManaCostBeingPaid unpaid,
            final SpellAbility sa,
            final Card card,
            final boolean convoke,
            final Map<Integer, Card> sessionTapped,
            final Map<Integer, ManaCostShard> sessionConvoke
    ) {
        final boolean asConvoke = convoke && card.isCreature();
        final ManaCostShard shard = unpaid.payManaViaConvoke(convokeColor(card, unpaid, !asConvoke, false));
        if (shard == null) {
            return;
        }
        if (asConvoke) {
            sa.addTappedForConvoke(card);
        }
        if (card.tap(true, sa, player)) {
            final Map<AbilityKey, Object> runParams = AbilityKey.newMap();
            runParams.put(AbilityKey.Cards, new CardCollection(card));
            game.getTriggerHandler().runTrigger(TriggerType.TapAll, runParams, false);
        }
        sessionTapped.put(card.getId(), card);
        sessionConvoke.put(card.getId(), shard);
    }

    private void untapSource(final Card source, final Map<Integer, Card> sessionTapped) {
        if (source == null) {
            return;
        }
        undoManaSource(source);
        sessionTapped.remove(source.getId());
    }

    private void restoreManaPaymentSnapshot(final ManaBrewInteractiveSession.SessionSnapshot snapshot) {
        session.restoreSnapshot(snapshot);
    }

    // ── Voting / division / mana from pool ────────────────────────────

    @Override
    public Object vote(
            final SpellAbility sa,
            final String prompt,
            final List<Object> options,
            final ListMultimap<Object, Player> votes,
            final Player forPlayer,
            final boolean optional
    ) {
        if (options == null || options.isEmpty()) {
            return null;
        }
        final List<String> labels = new ArrayList<>();
        for (final Object option : options) {
            labels.add(String.valueOf(option));
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, optional ? 0 : 1, 1, sourceName(sa));
        if (chosen.isEmpty()) {
            return null;
        }
        final int idx = chosen.get(0);
        return idx >= 0 && idx < options.size() ? options.get(idx) : null;
    }

    @Override
    public Map<GameEntity, Integer> divideShield(final Card effectSource, final Map<GameEntity, Integer> affected, final int shieldAmount) {
        final Map<GameEntity, Integer> out = new LinkedHashMap<>();
        if (affected == null || shieldAmount <= 0) {
            return out;
        }
        final List<GameEntity> pool = new ArrayList<>();
        for (final Map.Entry<GameEntity, Integer> e : affected.entrySet()) {
            if (e.getKey() != null && e.getValue() != null && e.getValue() > 0) {
                pool.add(e.getKey());
                out.put(e.getKey(), 0);
            }
        }
        int remaining = shieldAmount;
        while (remaining > 0 && !pool.isEmpty()) {
            final List<String> labels = new ArrayList<>();
            for (final GameEntity entity : pool) {
                labels.add(entity.getName());
            }
            final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, effectSource == null ? null : effectSource.getName());
            final int idx = chosen.isEmpty() ? 0 : chosen.get(0);
            final GameEntity entity = pool.get(idx >= 0 && idx < pool.size() ? idx : 0);
            final int current = out.getOrDefault(entity, 0);
            final int cap = affected.getOrDefault(entity, 0);
            out.put(entity, current + 1);
            remaining--;
            if (current + 1 >= cap) {
                pool.remove(entity);
            }
        }
        return out;
    }

    @Override
    public Map<Byte, Integer> specifyManaCombo(final SpellAbility sa, final ColorSet colorSet, final int manaAmount, final boolean different) {
        final Map<Byte, Integer> result = new LinkedHashMap<>();
        ColorSet mutable = colorSet == null
                ? ColorSet.fromMask(0)
                : ColorSet.fromMask(colorSet.getColor() & ~Color.COLORLESS.getColorMask());
        final int amount = different ? Math.min(manaAmount, mutable.countColors()) : manaAmount;
        final List<String> colorNames = new ArrayList<>();
        for (final Color color : mutable) {
            colorNames.add(shortColorName(colorName(color)));
        }
        if (amount <= 0 || colorNames.isEmpty()) {
            return result;
        }
        final List<String> chosenColors = session.awaitManaCombo(me(), colorNames, amount, sourceName(sa));
        for (final String color : chosenColors) {
            final byte chosen = colorMask(color);
            if (chosen == 0 || (mutable.getColor() & chosen) == 0) {
                continue;
            }
            result.put(chosen, result.getOrDefault(chosen, 0) + 1);
            if (different) {
                mutable = ColorSet.fromMask(mutable.getColor() & ~chosen);
            }
        }
        return result;
    }

    @Override
    public Mana chooseManaFromPool(final List<Mana> manaChoices) {
        if (manaChoices == null || manaChoices.isEmpty()) {
            return null;
        }
        // Probes and auto-pay must not prompt, and exact floating-mana selection is too noisy until it has an opt-in UI.
        // Greedy selection of the first option is a reasonable approximation in the meantime.
        return manaChoices.get(0);
    }

    @Override
    public Player choosePlayerToAssistPayment(final FCollectionView<Player> optionList, final SpellAbility sa, final String title, final int max) {
        if (probingPayability) {
            return null;
        }
        final List<Player> players = new ArrayList<>();
        for (final Player p : optionList) {
            players.add(p);
        }
        if (players.isEmpty()) {
            return null;
        }
        final List<String> labels = new ArrayList<>();
        for (final Player p : players) {
            labels.add(p.getName());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 0, 1, sourceName(sa));
        if (chosen.isEmpty()) {
            return null;
        }
        final int idx = chosen.get(0);
        return idx >= 0 && idx < players.size() ? players.get(idx) : null;
    }

    @Override
    public Player chooseStartingPlayer(final boolean isFirstGame) {
        final List<Player> players = getGame().getPlayers();
        if (players.size() <= 1) {
            return players.get(0);
        }
        final Player chooser = isFirstGame ? session.awaitFirstPlayerRoll(me(), players) : player;
        return chooser.isAI() ? chooser : session.awaitStartingPlayerChoice(chooser, players);
    }

    @Override
    public PlayerZone chooseStartingHand(final List<PlayerZone> zones) {
        if (zones == null || zones.isEmpty()) {
            return null;
        }
        final List<String> labels = new ArrayList<>();
        for (final PlayerZone zone : zones) {
            labels.add(zone == null ? "Hand" : zone.toString());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, null);
        final int idx = chosen.isEmpty() ? 0 : chosen.get(0);
        return idx >= 0 && idx < zones.size() ? zones.get(idx) : zones.get(0);
    }

    // ── Dice ──────────────────────────────────────────────────────────

    @Override
    public PlanarDice choosePDRollToIgnore(final List<PlanarDice> rolls) {
        return chooseFromList(rolls);
    }

    @Override
    public Integer chooseRollToIgnore(final List<Integer> rolls) {
        return chooseFromList(rolls);
    }

    @Override
    public List<Integer> chooseDiceToReroll(final List<Integer> rolls) {
        if (rolls == null || rolls.isEmpty()) {
            return new ArrayList<>();
        }
        final List<String> labels = new ArrayList<>();
        for (final Integer roll : rolls) {
            labels.add(String.valueOf(roll));
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 0, rolls.size(), null);
        final List<Integer> out = new ArrayList<>();
        for (final Integer index : chosen) {
            if (index != null && index >= 0 && index < rolls.size()) {
                out.add(rolls.get(index));
            }
        }
        return out;
    }

    @Override
    public Integer chooseRollToModify(final List<Integer> rolls) {
        return chooseFromListOptional(rolls);
    }

    @Override
    public RollDiceEffect.DieRollResult chooseRollToSwap(final List<RollDiceEffect.DieRollResult> rolls) {
        return chooseFromListOptional(rolls);
    }

    @Override
    public String chooseRollSwapValue(final List<String> swapChoices, final Integer currentResult, final int power, final int toughness) {
        return chooseFromListOptional(swapChoices);
    }

    // ── Deck / ante / headless no-ops ─────────────────────────────────

    @Override
    public List<PaperCard> sideboard(final Deck deck, final GameType gameType, final String message) {
        return null;
    }

    @Override
    public List<PaperCard> chooseCardsYouWonToAddToDeck(final List<PaperCard> losses) {
        return null;
    }

    @Override
    public void notifyOfValue(final SpellAbility saSource, final GameObject realtedTarget, final String value) {
        final String message = MessageUtil.formatNotificationMessage(saSource, player, realtedTarget, value);
        if (saSource != null && saSource.isManaAbility()) {
            game.getGameLog().add(GameLogEntryType.LAND, message);
        } else {
            session.awaitNotifyAcknowledgement(me(), message);
        }
    }

    @Override
    public void revealAnte(final String message, final Multimap<Player, PaperCard> removedAnteCards) {
        for (final Player p : removedAnteCards.keySet()) {
            session.awaitNotifyAcknowledgement(me(), fromPlayerDeckMessage(message, p)
                    + ": " + paperCardNames(removedAnteCards.get(p)));
        }
    }

    @Override
    public void revealAISkipCards(final String message, final Map<Player, Map<DeckSection, List<? extends PaperCard>>> deckCards) {
        for (final Player p : deckCards.keySet()) {
            final Map<DeckSection, List<? extends PaperCard>> removedUnplayableCards = deckCards.get(p);
            final List<PaperCard> cards = new ArrayList<>();
            for (final DeckSection section : new TreeSet<>(removedUnplayableCards.keySet())) {
                cards.addAll(removedUnplayableCards.get(section));
            }
            session.awaitRevealPaperCards(me(), cards, p, fromPlayerDeckMessage(message, p));
        }
    }

    @Override
    public void revealUnsupported(final Map<Player, List<PaperCard>> unsupported) {
        for (final Player p : unsupported.keySet()) {
            final List<PaperCard> removed = unsupported.get(p);
            if (removed == null || removed.isEmpty()) {
                continue;
            }
            session.awaitNotifyAcknowledgement(me(), fromPlayerDeckMessage("Removed", p)
                    + ": " + paperCardNames(removed));
        }
    }

    private String fromPlayerDeckMessage(final String message, final Player p) {
        return message + " from " + Lang.getInstance().getPossessedObject(MessageUtil.mayBeYou(player, p), "deck");
    }

    private static String paperCardNames(final Iterable<? extends PaperCard> cards) {
        final List<String> names = new ArrayList<>();
        for (final PaperCard card : cards) {
            names.add(card.getName());
        }
        return String.join(", ", names);
    }

    @Override
    public void resetAtEndOfTurn() {
    }

    @Override
    public void autoPassCancel() {
    }

    @Override
    public void awaitNextInput() {
    }

    @Override
    public void cancelAwaitNextInput() {
    }

    // ── Helpers ───────────────────────────────────────────────────────

    private <T> T chooseFromList(final List<T> options) {
        if (options == null || options.isEmpty()) {
            return null;
        }
        final List<String> labels = new ArrayList<>();
        for (final T option : options) {
            labels.add(String.valueOf(option));
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 1, 1, null);
        final int idx = chosen.isEmpty() ? 0 : chosen.get(0);
        return idx >= 0 && idx < options.size() ? options.get(idx) : options.get(0);
    }

    private <T> T chooseFromListOptional(final List<T> options) {
        if (options == null || options.isEmpty()) {
            return null;
        }
        final List<String> labels = new ArrayList<>();
        for (final T option : options) {
            labels.add(String.valueOf(option));
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, 0, 1, null);
        if (chosen.isEmpty()) {
            return null;
        }
        final int idx = chosen.get(0);
        return idx >= 0 && idx < options.size() ? options.get(idx) : null;
    }

    private List<Card> chooseCardSubset(final List<Card> cards, final String title) {
        final CardCollection selected = session.awaitCardChoice(
                "choose_cards_for_effect", me(), new CardCollection(cards), 0, cards.size(), null, null, title);
        return new ArrayList<>(selected);
    }

    private <T extends GameEntity> T chooseSingleEntityGeneric(
            final FCollectionView<T> optionList, final SpellAbility sa, final String title, final boolean isOptional) {
        final List<T> opts = new ArrayList<>();
        for (final T option : optionList) {
            opts.add(option);
        }
        if (opts.isEmpty()) {
            return null;
        }
        final List<String> labels = new ArrayList<>();
        for (final T option : opts) {
            labels.add(option == null ? "?" : option.toString());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, isOptional ? 0 : 1, 1, sourceName(sa));
        if (chosen.isEmpty()) {
            return null;
        }
        final int idx = chosen.get(0);
        return idx >= 0 && idx < opts.size() ? opts.get(idx) : null;
    }

    private <T extends GameEntity> List<T> chooseEntitiesGeneric(
            final FCollectionView<T> optionList, final int min, final int max, final SpellAbility sa) {
        final List<T> opts = new ArrayList<>();
        for (final T option : optionList) {
            opts.add(option);
        }
        final List<String> labels = new ArrayList<>();
        for (final T option : opts) {
            labels.add(option == null ? "?" : option.toString());
        }
        final List<Integer> chosen = session.awaitModeChoice(me(), labels, min, max, sourceName(sa));
        final List<T> out = new ArrayList<>();
        for (final Integer index : chosen) {
            if (index != null && index >= 0 && index < opts.size()) {
                out.add(opts.get(index));
            }
        }
        return out;
    }

    private List<ICardFace> filterCardFaces(final Predicate<ICardFace> cpp) {
        final Predicate<ICardFace> faceFilter = cpp == null ? x -> true : cpp;
        final CardCollection cards = new CardCollection(getGame().getCardsInGame());
        for (final Player p : getGame().getPlayers()) {
            cards.addAll(p.getCardsIn(ZoneType.Sideboard));
        }
        final List<ICardFace> faces = new ArrayList<>();
        for (final Card card : cards) {
            final CardRules rules = card.getRules();
            if (rules == null) {
                continue;
            }
            addNameableFace(faces, faceFilter, rules.getMainPart());
            addNameableFace(faces, faceFilter, rules.getOtherPart());
        }
        Collections.sort(faces);
        return faces;
    }

    private static void addNameableFace(
            final List<ICardFace> faces, final Predicate<ICardFace> faceFilter, final ICardFace face) {
        if (face != null && faceFilter.test(face) && !faces.contains(face)) {
            faces.add(face);
        }
    }

    private List<Pair<GameEntity, GameObject>> targetCandidates(
            final SpellAbility ability,
            final TargetRestrictions restrictions,
            final Predicate<GameObject> filter,
            final List<Card> mustTargetCards) {
        final List<Pair<GameEntity, GameObject>> valid = new ArrayList<>();
        for (final GameEntity candidate : restrictions.getAllCandidates(ability, false)) {
            if (mustTargetCards != null && (!(candidate instanceof Card) || !mustTargetCards.contains(candidate))) {
                continue;
            }
            final GameObject normalized = normalizeStackTargetCandidate(candidate);
            if (ability.canTarget(normalized) && (filter == null || filter.test(normalized))) {
                valid.add(ImmutablePair.of(candidate, normalized));
            }
        }
        if (mustTargetCards == null) {
            valid.addAll(ActionSpace.getStackTargetCandidates(ability));
        }
        final Map<String, Pair<GameEntity, GameObject>> deduped = new LinkedHashMap<>();
        for (final Pair<GameEntity, GameObject> pair : valid) {
            deduped.putIfAbsent(targetCandidateKey(pair), pair);
        }
        return new ArrayList<>(deduped.values());
    }

    private GameObject normalizeStackTargetCandidate(final GameObject candidate) {
        if (candidate instanceof Card && ((Card) candidate).isInZone(ZoneType.Stack)) {
            final Card card = (Card) candidate;
            for (final SpellAbilityStackInstance item : card.getGame().getStack()) {
                if (item.getSourceCard() == card) {
                    return item.getSpellAbility();
                }
            }
        }
        return candidate;
    }

    private String targetCandidateKey(final Pair<GameEntity, GameObject> pair) {
        final GameObject normalized = pair == null ? null : pair.getRight();
        if (normalized instanceof SpellAbility) {
            return "spell:" + ((SpellAbility) normalized).getId();
        }
        if (normalized instanceof Card) {
            return "card:" + ((Card) normalized).getId();
        }
        if (normalized instanceof Player) {
            return "player:" + ((Player) normalized).getId();
        }
        return String.valueOf(normalized);
    }

    private static String sourceName(final SpellAbility sa) {
        return sa == null || sa.getHostCard() == null ? null : sa.getHostCard().getName();
    }

    private static String sourceCardId(final SpellAbility sa) {
        return sa == null || sa.getHostCard() == null
                ? null
                : SnapshotExtractor.javaCardId(sa.getHostCard());
    }

    private static String sourceNamePrompt(final String prompt, final SpellAbility sa) {
        final String name = sourceName(sa);
        if (name == null) {
            return prompt;
        }
        return prompt.replace("CARDNAME", name).replace("NICKNAME", Lang.getInstance().getNickName(name));
    }

    private static <T extends GameEntity> CardCollection cardOptions(final FCollectionView<T> optionList) {
        final CardCollection cards = new CardCollection();
        for (final T option : optionList) {
            if (!(option instanceof Card)) {
                return null;
            }
            cards.add((Card) option);
        }
        return cards;
    }

    private static String colorName(final Color color) {
        if (color == Color.WHITE) {
            return "White";
        }
        if (color == Color.BLUE) {
            return "Blue";
        }
        if (color == Color.BLACK) {
            return "Black";
        }
        if (color == Color.RED) {
            return "Red";
        }
        if (color == Color.GREEN) {
            return "Green";
        }
        return "Colorless";
    }

    private static byte colorMask(final String color) {
        if ("White".equals(color) || "W".equals(color)) {
            return Color.WHITE.getColorMask();
        }
        if ("Blue".equals(color) || "U".equals(color)) {
            return Color.BLUE.getColorMask();
        }
        if ("Black".equals(color) || "B".equals(color)) {
            return Color.BLACK.getColorMask();
        }
        if ("Red".equals(color) || "R".equals(color)) {
            return Color.RED.getColorMask();
        }
        if ("Green".equals(color) || "G".equals(color)) {
            return Color.GREEN.getColorMask();
        }
        return Color.COLORLESS.getColorMask();
    }

    private static String shortColorName(final String color) {
        if ("White".equals(color) || "W".equals(color)) {
            return "W";
        }
        if ("Blue".equals(color) || "U".equals(color)) {
            return "U";
        }
        if ("Black".equals(color) || "B".equals(color)) {
            return "B";
        }
        if ("Red".equals(color) || "R".equals(color)) {
            return "R";
        }
        if ("Green".equals(color) || "G".equals(color)) {
            return "G";
        }
        return "C";
    }

    private Map<Card, Integer> fallbackCombatDamage(
            final Card attacker, final CardCollectionView blockers, final int damageDealt, final GameEntity defender) {
        final Map<Card, Integer> result = new LinkedHashMap<>();
        int damageLeft = damageDealt;
        final boolean canTrampleToDefender = defender != null && attacker != null && attacker.hasKeyword("Trample");
        for (final Card blocker : blockers) {
            final int lethal = ComputerUtilCombat.getEnoughDamageToKill(blocker, damageLeft, attacker, false, false);
            final int assign = Math.min(lethal, damageLeft);
            result.put(blocker, assign);
            damageLeft -= assign;
            if (damageLeft <= 0) {
                break;
            }
        }
        if (damageLeft > 0) {
            if (canTrampleToDefender) {
                result.put(null, damageLeft);
            } else if (!blockers.isEmpty()) {
                final Card last = blockers.get(blockers.size() - 1);
                result.put(last, result.getOrDefault(last, 0) + damageLeft);
            }
        }
        return result;
    }
}
