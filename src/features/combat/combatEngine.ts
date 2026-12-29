import type {
  AbilityKey,
  ActiveEffect,
  ActorSheet,
  ActorSpellEntry,
  AppliedCondition,
  AutoTriggerEffect,
  CombatLogEntry,
  DamagePart,
  DamageType,
  MonsterAction,
  PendingCheckPrompt,
  PendingCheckTarget,
  ReactionPrompt,
  SkillKey,
} from '../../types/dnd';
import {
  abilityMod,
  formatSigned,
  getAbilityCheckModifier,
  getCritThreshold,
  getDiceModifierFormulas,
  getEffectiveAbilities,
  getEffectiveImmunities,
  getEffectiveResistances,
  getFlatModifierBonus,
  getSaveModifier,
  getSkillModifier,
  getSpellAttackBonus,
  getSpellSaveDc,
  getD20Rules,
  getEffectiveConditionImmunities,
  modifiersFor,
  hasAdvantageOn,
  hasConcentrationAdvantage,
  hasCondition,
  hasDisadvantageOn,
  hasElvenAccuracy,
  hasPbToHeavyDamage,
  hasRerollNat1,
  collectActiveModifiers,
} from '../../rules/actorMath';
import { restoreTransformation } from '../../rules/characterBuilders';
import { recalculateActorAc } from '../../rules/inventoryEngine';
import { canReact } from '../../rules/turnRules';
import { applyHitRules, attackTags, rulesForAttack, type AttackMoment, type AttackState, type HitOutcome } from '../../engine/attackRules';
import { isReplacedToggle } from '../../engine/syncFeatures';
import { damageReactions } from '../../engine/reactionRules';
import { slotSteps, spellAttackAction, spellAttackCount, spellDamageDice, spellEffects, spellMod, spreadAttacks, upcastDice } from '../../engine/spellEffects';
import { damageRng, planCast, type CastPlan } from '../../engine/spellRules';
import { rollDiceExpression } from '../dice/avraeParser';

export function getCoverBonus(actor: ActorSheet): number {
  const set = actor.cover === 'half' ? 2 : actor.cover === 'three_quarters' ? 5 : 0;
  // Only the best cover counts.
  return Math.max(set, ...collectActiveModifiers(actor).filter((m) => m.target === 'cover').map((m) => Number(m.value) || 0));
}

export interface DamageCalcResult {
  raw: number;
  final: number;
  multiplier: number;
  reason?: 'immune' | 'resist' | 'vulnerable' | 'dr';
  tempHpAbsorbed: number;
  hpLost: number;
  newHp: number;
  newTempHp: number;
  droppedToZero: boolean;
  concentrationDc?: number;
  /** Name of the form this damage ended, if any. */
  formEnded?: string;
  died?: boolean;
}

export function calculateDamageWithDefenses(
  target: ActorSheet,
  amount: number,
  damageType: DamageType,
  parts?: DamagePart[]
): DamageCalcResult {
  if (parts && new Set(parts.map((p) => p.type)).size > 1) {
    // Each damage type meets its own resistance, then the total hits as one blow.
    const each = parts.map((p) => calculateDamageWithDefenses({ ...target, tempHp: 0 }, p.amount, p.type));
    return finishDamage(target, amount, each.reduce((sum, c) => sum + c.final, 0), {
      multiplier: 1,
      reason: each.find((c) => c.reason)?.reason,
    });
  }
  let multiplier = 1;
  let reason: DamageCalcResult['reason'];

  const immunities = getEffectiveImmunities(target);
  const resistances = getEffectiveResistances(target);

  if (immunities.includes(damageType)) {
    multiplier = 0;
    reason = 'immune';
  } else if (target.vulnerable.includes(damageType)) {
    multiplier = 2;
    reason = 'vulnerable';
  } else if (resistances.includes(damageType) || hasCondition(target, 'Petrified')) {
    multiplier = 0.5;
    reason = 'resist';
  }

  let final = Math.floor(amount * multiplier);
  const dr = getFlatModifierBonus(target, 'damage_reduction');
  if (
    dr > 0 &&
    final > 0 &&
    (damageType === 'bludgeoning' || damageType === 'piercing' || damageType === 'slashing')
  ) {
    final = Math.max(0, final - dr);
    reason = 'dr';
  }

  return finishDamage(target, amount, final, { multiplier, reason });
}

function finishDamage(
  target: ActorSheet,
  amount: number,
  final: number,
  { multiplier, reason }: Pick<DamageCalcResult, 'multiplier' | 'reason'>
): DamageCalcResult {
  const tempHpAbsorbed = Math.min(target.tempHp, final);
  const newTempHp = target.tempHp - tempHpAbsorbed;
  const remaining = final - tempHpAbsorbed;
  const newHp = Math.max(0, target.hp - remaining);
  const hpLost = target.hp - newHp;

  const concentrationDc =
    target.concentratingOn && final > 0 ? Math.max(10, Math.floor(final / 2)) : undefined;

  return {
    raw: amount,
    final,
    multiplier,
    reason,
    tempHpAbsorbed,
    hpLost,
    newHp,
    newTempHp,
    droppedToZero: target.hp > 0 && newHp === 0,
    concentrationDc,
  };
}

export function applyDamageToActor(
  actor: ActorSheet,
  amount: number,
  damageType: DamageType,
  options: { tokenId?: string; isAttackDamage?: boolean; attackTags?: string[]; sourceTokenId?: string; isCrit?: boolean; parts?: DamagePart[] } = {}
): {
  actor: ActorSheet;
  calc: DamageCalcResult;
  concentrationPrompt?: PendingCheckPrompt;
  reactionPrompts: ReactionPrompt[];
} {
  const calc = calculateDamageWithDefenses(actor, amount, damageType, options.parts);
  const beforeDamage = actor;
  let hp = calc.newHp;
  let tempHp = calc.newTempHp;

  // A transformation ends when its hit points run out. In the 2014 rules the rest of the damage carries over.
  if (actor.polymorph) {
    const model = actor.polymorph.hpModel || 'form';
    const ends = model === 'temp' ? actor.tempHp > 0 && calc.newTempHp === 0 : calc.droppedToZero;
    if (ends) {
      const excess = calc.final - calc.tempHpAbsorbed - calc.hpLost;
      calc.formEnded = actor.polymorph.formName;
      actor = restoreTransformation(actor);
      if (model === 'form') {
        const own = Math.max(0, actor.hp - Math.max(0, excess - actor.tempHp));
        tempHp = Math.max(0, actor.tempHp - excess);
        calc.droppedToZero = own === 0;
        hp = own;
      }
    }
  }

  // Damage at 0 HP is a failed death save, two on a critical hit. Damage of max HP or more kills outright.
  let deathSaves = actor.deathSaves;
  if (actor.kind === 'pc' && calc.final > 0) {
    const wasDown = beforeDamage.hp === 0;
    const overflow = wasDown ? calc.final - calc.tempHpAbsorbed : 0;
    const massive = calc.droppedToZero
      ? calc.final - calc.tempHpAbsorbed - calc.hpLost - (calc.formEnded ? actor.hp + actor.tempHp : 0) >= actor.maxHp
      : overflow >= actor.maxHp;
    if (massive) deathSaves = { ...deathSaves, failures: 3 };
    else if (overflow > 0) {
      const stable = deathSaves.successes >= 3;
      deathSaves = {
        successes: stable ? 0 : deathSaves.successes,
        failures: Math.min(3, deathSaves.failures + (options.isCrit ? 2 : 1)),
      };
    }
    calc.died = deathSaves.failures >= 3 && actor.deathSaves.failures < 3;
  }
  calc.newHp = hp;

  const conditions = calc.final > 0 ? actor.conditions.filter((c) => !c.endsOnDamage) : [...actor.conditions];
  let concentratingOn = actor.concentratingOn;

  let activeEffects = actor.activeEffects;
  if (calc.final > 0 && activeEffects.some((e) => e.endsWhen === 'damaged')) {
    activeEffects = activeEffects.filter((e) => e.endsWhen !== 'damaged');
  }
  if (calc.droppedToZero && activeEffects.some((e) => e.endsWhen)) activeEffects = activeEffects.filter((e) => !e.endsWhen);
  if (calc.droppedToZero) {
    if (!conditions.some((c) => c.name === 'Unconscious')) {
      conditions.push({ name: 'Unconscious' });
    }
    if (!conditions.some((c) => c.name === 'Prone')) {
      conditions.push({ name: 'Prone' });
    }
    if (actor.concentratingOn?.spellName) {
      const prevSpell = actor.concentratingOn.spellName.toLowerCase();
      activeEffects = activeEffects.filter(
        (e) => !e.linkedConcentration || e.linkedConcentration.toLowerCase() !== prevSpell
      );
    }
    concentratingOn = undefined;
  }

  const baseUpdated: ActorSheet = {
    ...actor,
    hp,
    tempHp,
    deathSaves,
    conditions,
    activeEffects,
    concentratingOn,
    updatedAt: Date.now(),
  };
  const updated: ActorSheet =
    activeEffects.length !== actor.activeEffects.length || (calc.formEnded && actor.kind === 'pc')
      ? { ...baseUpdated, ac: recalculateActorAc(baseUpdated) }
      : baseUpdated;

  let concentrationPrompt: PendingCheckPrompt | undefined;
  if (calc.concentrationDc && !calc.droppedToZero && actor.concentratingOn) {
    concentrationPrompt = {
      id: `conc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `Concentration Check (${actor.concentratingOn.spellName})`,
      sourceName: actor.concentratingOn.spellName,
      checkType: 'concentration',
      dc: calc.concentrationDc,
      ability: 'con',
      targets: [
        {
          tokenId: options.tokenId || actor.id,
          tokenName: actor.name,
          ability: 'con',
          dc: calc.concentrationDc,
          isConcentration: true,
        },
      ],
      createdAt: Date.now(),
    };
  }

  const reactionPrompts: ReactionPrompt[] = [];
  const resources = actor.resources || [];
  const tokId = options.tokenId || actor.id;

  // Relentless Endurance (Orc / Half-Orc) when dropping to 0 HP
  if (calc.droppedToZero) {
    const relentless = resources.find(
      (r) => r.id.toLowerCase().includes('relentless_endurance') && r.current > 0
    );
    if (relentless) {
      reactionPrompts.push({
        id: `rxn-rel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'relentless_endurance',
        tokenId: tokId,
        actorId: actor.id,
        actorName: actor.name,
        title: `Relentless Endurance (${actor.name})`,
        description: `Dropped to 0 HP — use ${relentless.name} (${relentless.current}/${relentless.max}) to stay at 1 HP and remove Unconscious?`,
        resourceId: relentless.id,
        incomingDamage: calc.final,
        damageType,
        createdAt: Date.now(),
      });
    }
  }

  // Stone's Endurance (Goliath) on taking damage
  if (calc.final > 0 && beforeDamage.hp > 0 && canReact(beforeDamage)) {
    const stones = resources.find(
      (r) => r.id.toLowerCase().includes('stones_endurance') && r.current > 0
    );
    if (stones) {
      reactionPrompts.push({
        id: `rxn-stn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'stones_endurance',
        tokenId: tokId,
        actorId: actor.id,
        actorName: actor.name,
        title: `Stone's Endurance (${actor.name})`,
        description: `Took ${calc.final} ${damageType} damage — use your Reaction to roll 1d12+CON and reduce it? (${stones.current}/${stones.max})`,
        resourceId: stones.id,
        incomingDamage: calc.final,
        damageType,
        createdAt: Date.now(),
      });
    }

    // Absorb Elements (acid/cold/fire/lightning/thunder)
    if (['acid', 'cold', 'fire', 'lightning', 'thunder'].includes(damageType)) {
      const hasAbsorb = actor.spells.some(
        (sp) => sp.prepared && sp.name.toLowerCase() === 'absorb elements'
      );
      const hasSlot = actor.spellSlots.some((p) => p.level >= 1 && p.current > 0);
      if (hasAbsorb && hasSlot) {
        reactionPrompts.push({
          id: `rxn-abs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'absorb_elements',
          tokenId: tokId,
          actorId: actor.id,
          actorName: actor.name,
          title: `Absorb Elements (${actor.name})`,
          description: `Took ${calc.final} ${damageType} — use your Reaction & a Lv1 Slot to halve it (${Math.floor(calc.final / 2)}) and add +1d6 ${damageType} to your next hit?`,
          incomingDamage: calc.final,
          damageType,
          requiredSlotLevel: 1,
          createdAt: Date.now(),
        });
      }
    }

  }
  reactionPrompts.push(...damageReactions(beforeDamage, tokId, calc, damageType, options));

  return { actor: updated, calc, concentrationPrompt, reactionPrompts };
}

export function applyHealToActor(actor: ActorSheet, amount: number): ActorSheet {
  const heal = Math.max(0, Math.floor(amount));
  const nextHp = Math.min(actor.maxHp, actor.hp + heal);
  const conditions =
    actor.hp === 0 && nextHp > 0
      ? actor.conditions.filter((c) => c.name !== 'Unconscious')
      : actor.conditions;

  return {
    ...actor,
    hp: nextHp,
    conditions,
    deathSaves: actor.hp === 0 && nextHp > 0 ? { successes: 0, failures: 0 } : actor.deathSaves,
    updatedAt: Date.now(),
  };
}

export function applyConditionToActor(
  actor: ActorSheet,
  name: string,
  options: {
    durationRounds?: number;
    sourceName?: string;
    repeatSave?: { ability: AbilityKey; dc: number; timing: 'start_of_turn' | 'end_of_turn' };
    escapeCheck?: { ability: AbilityKey; skill?: SkillKey; dc: number };
    endsOnDamage?: boolean;
    untilTurnOf?: AppliedCondition['untilTurnOf'];
  } = {}
): ActorSheet {
  if (getEffectiveConditionImmunities(actor).some((ci) => ci.toLowerCase() === name.toLowerCase())) {
    return actor;
  }
  const filtered = actor.conditions.filter((c) => c.name.toLowerCase() !== name.toLowerCase());
  const breakConc =
    name === 'Incapacitated' || name === 'Paralyzed' || name === 'Stunned' || name === 'Unconscious' || name === 'Petrified';

  return {
    ...actor,
    conditions: [
      ...filtered,
      {
        name,
        roundsRemaining: options.durationRounds,
        sourceName: options.sourceName,
        repeatSave: options.repeatSave,
        escapeCheck: options.escapeCheck,
        ...(options.endsOnDamage ? { endsOnDamage: true } : {}),
        ...(options.untilTurnOf ? { untilTurnOf: options.untilTurnOf } : {}),
      },
    ],
    activeEffects: breakConc
      ? actor.activeEffects.filter((e) => !(e.endsWhen === 'incapacitated' || (e.endsWhen === 'unconscious' && name === 'Unconscious')))
      : actor.activeEffects,
    concentratingOn: breakConc ? undefined : actor.concentratingOn,
    updatedAt: Date.now(),
  };
}

export function removeConditionFromActor(actor: ActorSheet, name: string): ActorSheet {
  return {
    ...actor,
    conditions: actor.conditions.filter((c) => c.name.toLowerCase() !== name.toLowerCase()),
    updatedAt: Date.now(),
  };
}

export function getAttackRollMode(
  attacker: ActorSheet,
  target: ActorSheet,
  attackType: MonsterAction['attackType'] = 'melee',
  requested: 'normal' | 'adv' | 'dis' = 'normal',
  tags: ReadonlySet<string> = new Set([attackType])
): 'normal' | 'adv' | 'dis' {
  let advCount = requested === 'adv' ? 1 : 0;
  let disCount = requested === 'dis' ? 1 : 0;

  const onAttacks = (kind: 'advantage_on' | 'disadvantage_on') =>
    modifiersFor(attacker, kind, tags, target.id).some((m) => m.value === 'attack');
  if (onAttacks('advantage_on')) advCount++;
  if (onAttacks('disadvantage_on')) disCount++;
  if (modifiersFor(target, 'attackers_adv', tags, attacker.id).some((m) => m.value === 1)) advCount++;
  if (modifiersFor(target, 'attackers_dis', tags, attacker.id).length > 0) disCount++;

  if (hasCondition(attacker, 'Invisible')) advCount++;
  if (hasAdvantageOn(attacker, 'attack_next')) advCount++;
  if (hasDisadvantageOn(attacker, 'attack_next')) disCount++;
  if (hasCondition(attacker, 'Blinded') || hasCondition(attacker, 'Poisoned') || hasCondition(attacker, 'Frightened') || hasCondition(attacker, 'Prone') || hasCondition(attacker, 'Restrained')) {
    disCount++;
  }
  if (hasCondition(target, 'Blinded') || hasCondition(target, 'Restrained') || hasCondition(target, 'Paralyzed') || hasCondition(target, 'Stunned') || hasCondition(target, 'Unconscious')) {
    advCount++;
  }
  if (hasCondition(target, 'Invisible')) disCount++;
  if (hasCondition(target, 'Prone')) {
    if (attackType === 'melee') advCount++;
    else disCount++;
  }

  if (modifiersFor(target, 'attackers_no_adv', tags).length > 0) advCount = 0;
  if (advCount > 0 && disCount > 0) return 'normal';
  if (advCount > 0) return 'adv';
  if (disCount > 0) return 'dis';
  return 'normal';
}

export function resolveAttackAction(
  attacker: ActorSheet,
  target: ActorSheet,
  targetTokenId: string,
  action: MonsterAction,
  options: {
    attackerTokenId?: string;
    mode?: 'normal' | 'adv' | 'dis';
    rng?: (sides: number) => number;
    moment?: AttackMoment;
    /** A d20 that has already been rolled, with what a feature adds to it. */
    settled?: { d20: number; bonus: number };
  } = {}
): {
  log: CombatLogEntry;
  autoPrompts: PendingCheckPrompt[];
  reactionPrompts: ReactionPrompt[];
  consumedResourceIds: string[];
  resetToggleIds: string[];
  /** What class features did with this attack. */
  features: HitOutcome;
  tags: Set<string>;
  mode: 'normal' | 'adv' | 'dis' | 'ea';
  masteryEffects?: {
    vexOnAttacker?: boolean;
    sapOnTarget?: boolean;
    slowOnTarget?: boolean;
    pushTargetFt?: number;
    cleaveNotice?: boolean;
    nickNotice?: boolean;
    consumeVexOnAttacker?: boolean;
    consumeSapOnAttacker?: boolean;
  };
} {
  const consumeVexOnAttacker = attacker.activeEffects.some(
    (e) => e.enabled && e.name.toLowerCase().includes('vexed')
  );
  const consumeSapOnAttacker = attacker.activeEffects.some(
    (e) => e.enabled && e.name.toLowerCase().includes('sapped')
  );
  const moment = options.moment || {};
  const tags = attackTags(action, moment, { attacker, target });
  let mode: 'normal' | 'adv' | 'dis' | 'ea' = getAttackRollMode(attacker, target, action.attackType, options.mode, tags);
  const stateFor = (): AttackState => ({
    attacker, target, action, tags, moment, hasAdvantage: mode === 'adv' || mode === 'ea', hasDisadvantage: mode === 'dis',
  });
  let toggleAtkDelta = 0;
  let toggleDmgDelta = 0;
  const toggleNotes: string[] = [];
  const consumedResourceIds: string[] = [];
  const resetToggleIds: string[] = [];

  const activeToggles = (attacker.combatToggles || []).filter((t) => t.enabled && t.kind !== 'feature' && !isReplacedToggle(attacker, t.id));
  const bonusDiceEntries: { expr: string; type?: DamageType; label: string; critDoubles: boolean }[] = [];
  let elvenAccToggled = false;
  const effAttackType = action.attackType || 'melee';
  const targetTypeLower = (target.type || '').toLowerCase();

  for (const tog of activeToggles) {
    if (tog.appliesTo && tog.appliesTo !== 'all' && tog.appliesTo !== effAttackType) {
      continue;
    }

    const canPayResource =
      !tog.usesResourceId ||
      (attacker.resources || []).some((r) => r.id === tog.usesResourceId && r.current > 0);
    if (!canPayResource) {
      if (tog.autoResetAfterRoll) resetToggleIds.push(tog.id);
      continue;
    }

    if (tog.kind === 'gwm_2014' && effAttackType === 'melee') {
      toggleAtkDelta += tog.attackDelta ?? -5;
      toggleDmgDelta += tog.damageDelta ?? 10;
      toggleNotes.push('GWM -5/+10');
    } else if (tog.kind === 'sharpshooter_2014' && effAttackType === 'ranged') {
      toggleAtkDelta += tog.attackDelta ?? -5;
      toggleDmgDelta += tog.damageDelta ?? 10;
      toggleNotes.push('Sharpshooter -5/+10');
    } else if (tog.kind === 'lucky_adv') {
      if (mode === 'normal' || mode === 'dis') mode = 'adv';
      toggleNotes.push('Lucky (Adv)');
      if (tog.usesResourceId) consumedResourceIds.push(tog.usesResourceId);
      if (tog.autoResetAfterRoll) resetToggleIds.push(tog.id);
    } else if (tog.kind === 'elven_accuracy') {
      elvenAccToggled = true;
    } else if (tog.kind === 'reckless' && effAttackType === 'melee') {
      if (mode === 'normal') mode = 'adv';
      toggleNotes.push(tog.label || 'Reckless (Adv)');
      if (tog.usesResourceId) consumedResourceIds.push(tog.usesResourceId);
      if (tog.autoResetAfterRoll) resetToggleIds.push(tog.id);
    } else if (
      tog.kind === 'sneak_attack' ||
      tog.kind === 'divine_smite' ||
      tog.kind === 'bonus_dice' ||
      tog.kind === 'custom'
    ) {
      if (tog.attackDelta) toggleAtkDelta += tog.attackDelta;
      if (tog.damageDelta) toggleDmgDelta += tog.damageDelta;
      if (tog.grantsAdvantage && mode === 'normal') mode = 'adv';
      if (tog.damageDice && tog.damageDice.trim()) {
        bonusDiceEntries.push({
          expr: tog.damageDice.trim(),
          type: tog.damageType,
          label: tog.label,
          critDoubles: tog.critDoubles ?? true,
        });
      }
      if (
        tog.conditionalTargetBonus &&
        tog.conditionalTargetBonus.creatureTypes.some((ct) => targetTypeLower.includes(ct.toLowerCase()))
      ) {
        bonusDiceEntries.push({
          expr: tog.conditionalTargetBonus.extraDice,
          type: tog.conditionalTargetBonus.damageType,
          label: tog.conditionalTargetBonus.label,
          critDoubles: true,
        });
        toggleNotes.push(tog.conditionalTargetBonus.label);
      }
      if (tog.usesResourceId) consumedResourceIds.push(tog.usesResourceId);
      if (tog.autoResetAfterRoll) resetToggleIds.push(tog.id);
      toggleNotes.push(tog.label);
    }
  }

  // Weapon conditional target bonus (e.g. Dragon Slayer +3d6 vs Dragon, Holy Avenger +2d10 vs Fiend/Undead)
  if (
    action.conditionalTargetBonus &&
    action.conditionalTargetBonus.creatureTypes.some((ct) => targetTypeLower.includes(ct.toLowerCase()))
  ) {
    bonusDiceEntries.push({
      expr: action.conditionalTargetBonus.extraDice,
      type: action.conditionalTargetBonus.damageType,
      label: action.conditionalTargetBonus.label,
      critDoubles: true,
    });
    toggleNotes.push(action.conditionalTargetBonus.label);
  }

  // Add bonus damage dice from Active Effects / attuned items (e.g. Hex, Hunter's Mark, Holy Weapon)
  for (const rawFormula of getDiceModifierFormulas(attacker, 'damage_bonus')) {
    const clean = rawFormula.replace(/^\+/, '').trim();
    if (!clean) continue;
    bonusDiceEntries.push({
      expr: clean,
      label: `Buff ${rawFormula}`,
      critDoubles: true,
    });
  }

  const beforeRoll = rulesForAttack(stateFor());
  if (mode === 'adv' && beforeRoll.some((o) => o.it.dropsAdvantage)) mode = 'normal';
  const swapped = beforeRoll.find((o) => o.it.mastery);
  if (swapped) {
    action = { ...action, mastery: swapped.it.mastery };
    toggleNotes.push(swapped.it.name);
  }
  for (const m of modifiersFor(attacker, 'attack_bonus', tags, target.id)) {
    if (!(m.only || m.vs) || typeof m.value !== 'number') continue;
    toggleAtkDelta += m.value;
    toggleNotes.push(`${formatSigned(m.value)} to hit`);
  }
  for (const m of modifiersFor(target, 'attackers_adv', tags, attacker.id)) {
    if (typeof m.value !== 'string') continue;
    toggleAtkDelta += Number(m.value) || 0;
    toggleNotes.push(`${m.value} to hit`);
  }
  for (const m of modifiersFor(attacker, 'damage_bonus', tags, target.id)) {
    if (!(m.only || m.vs) || !m.value) continue;
    if (typeof m.value === 'number') toggleDmgDelta += m.value;
    else {
      const [expr, type] = m.value.replace(/^\+/, '').split(' ');
      bonusDiceEntries.push({ expr, type: type as DamageType | undefined, label: m.label || 'Buff', critDoubles: true });
    }
    toggleNotes.push(`${typeof m.value === 'number' ? formatSigned(m.value) : m.value} DMG`);
  }
  if (moment.offhand && (action.abilityModForGraze ?? 0) > 0 && modifiersFor(attacker, 'offhand_ability_damage', tags).length === 0) {
    toggleDmgDelta -= action.abilityModForGraze!;
    toggleNotes.push('Extra Light attack');
  }

  // For non-synthesized actions (monster/species/spell attacks), include flat damage_bonus from buffs (avoid double-counting wpn-*)
  if (!action.id.startsWith('wpn-')) {
    const flatBuffDmg = getFlatModifierBonus(attacker, 'damage_bonus');
    if (flatBuffDmg !== 0) {
      toggleDmgDelta += flatBuffDmg;
      toggleNotes.push(`Buff ${formatSigned(flatBuffDmg)} DMG`);
    }
  }

  // Upgrade ADV to 3d20kh1 when Elven Accuracy applies (DEX/ranged/spell or toggle)
  if (
    mode === 'adv' &&
    (elvenAccToggled || hasElvenAccuracy(attacker)) &&
    (action.usesFinesseOrMental || action.attackType === 'ranged' || action.attackType === 'spell')
  ) {
    mode = 'ea';
    toggleNotes.push('Elven Accuracy (3d20)');
  }

  const pbHeavyBonus =
    hasPbToHeavyDamage(attacker) && action.isHeavyWeapon ? attacker.proficiencyBonus : 0;
  if (pbHeavyBonus > 0) {
    toggleDmgDelta += pbHeavyBonus;
    toggleNotes.push(`GWM 2024 (+${pbHeavyBonus})`);
  }

  const atkBonus = (action.attackBonus ?? 0) + toggleAtkDelta;
  const bonusDice = getDiceModifierFormulas(attacker, 'attack_bonus');
  const atkExpr = `1d20${formatSigned(atkBonus)}${bonusDice.map((d) => (d.startsWith('+') ? d : `+${d}`)).join('')}`;

  const settled = options.settled;
  const atkRoll = rollDiceExpression(settled ? `${settled.d20}${atkExpr.slice(4)}${formatSigned(settled.bonus)}` : atkExpr, {
    label: `${action.name} Attack${toggleNotes.length ? ` [${toggleNotes.join(', ')}]` : ''}`,
    actorName: attacker.name,
    actorId: attacker.id,
    mode: settled ? 'normal' : mode,
    targetName: target.name,
    rng: options.rng,
  });

  const keptD20 = settled?.d20 ?? atkRoll.groups[0]?.dice.find((d) => d.kept)?.value ?? atkRoll.total;
  const critThreshold = getCritThreshold(attacker, tags);

  const piercesCover = action.ignoresCover || modifiersFor(attacker, 'spell_pierces_cover', tags).length > 0;
  const coverBonus = piercesCover ? 0 : getCoverBonus(target);
  // Some defenses raise the AC against one attacker only.
  const guarded = modifiersFor(target, 'ac', tags, attacker.id).reduce((sum, m) => (m.vs ? sum + (Number(m.value) || 0) : sum), 0);
  const effectiveTargetAc = target.ac + coverBonus + guarded;
  if (coverBonus > 0) {
    toggleNotes.push(coverBonus === 2 ? 'Half Cover +2 AC' : '3/4 Cover +5 AC');
  }

  const meleeAutoCrit =
    action.attackType === 'melee' &&
    (hasCondition(target, 'Paralyzed') || hasCondition(target, 'Unconscious'));

  const isCrit = Boolean(
    atkRoll.isCrit || keptD20 >= critThreshold || (atkRoll.total >= effectiveTargetAc && meleeAutoCrit)
  );
  const isFumble = Boolean(atkRoll.isFumble || keptD20 === 1);
  const hit = !isFumble && (isCrit || atkRoll.total >= effectiveTargetAc);

  const features = applyHitRules(rulesForAttack(stateFor(), hit ? 'hit' : 'miss'), stateFor(), {
    targetTokenId,
    attackerTokenId: options.attackerTokenId,
    makePrompt: (trigger) => createPendingPromptFromTrigger(trigger, targetTokenId, target.name, options.attackerTokenId, options.rng),
  });
  if (hit) {
    for (const extra of features.damage) bonusDiceEntries.push({ ...extra, critDoubles: true });
    toggleNotes.push(...features.notes);
  }

  const dmgType = features.changeType || action.damageType || 'slashing';
  let dmgTotal = 0;
  const dmgExpr = action.damageDice || '1d4';
  const dmgParts: string[] = [];
  const typedParts: DamagePart[] = [];
  if (hit && action.damageDice) {
    const floor = modifiersFor(attacker, 'damage_dice_floor', tags)[0]?.value;
    const weaponDice = floor ? action.damageDice.replace(/(\d+d\d+)/g, `$1${floor}`) : action.damageDice;
    const finalDmgExpr =
      toggleDmgDelta !== 0 ? `${weaponDice}${toggleDmgDelta > 0 ? `+${toggleDmgDelta}` : toggleDmgDelta}` : weaponDice;
    const extraCritDice = isCrit ? Math.max(0, ...modifiersFor(attacker, 'crit_dice', tags).map((m) => Number(m.value))) : 0;
    const weaponDie = action.damageDice.match(/\d+(d\d+)/)?.[1];
    if (extraCritDice > 0 && weaponDie) {
      bonusDiceEntries.push({ expr: `${extraCritDice}${weaponDie}`, label: 'Brutal Critical', critDoubles: false });
    }
    const dmgRoll = rollDiceExpression(finalDmgExpr, {
      label: `${action.name} Damage`,
      actorName: attacker.name,
      isCrit,
      rng: options.rng,
    });
    const baseDmg = Math.max(0, dmgRoll.total);
    dmgTotal = baseDmg;
    dmgParts.push(`${baseDmg} ${dmgType}`);
    typedParts.push({ amount: baseDmg, type: dmgType });
    if (action.secondaryDamageDice) {
      const sec = rollDiceExpression(action.secondaryDamageDice, { isCrit, rng: options.rng });
      dmgTotal += sec.total;
      dmgParts.push(`+${sec.total}${action.secondaryDamageType ? ` ${action.secondaryDamageType}` : ''}`);
      typedParts.push({ amount: sec.total, type: action.secondaryDamageType || dmgType });
    }
    for (const extra of bonusDiceEntries) {
      const extraRoll = rollDiceExpression(extra.expr, {
        label: extra.label,
        actorName: attacker.name,
        isCrit: isCrit && extra.critDoubles,
        rng: options.rng,
      });
      const val = Math.max(0, extraRoll.total);
      dmgTotal += val;
      dmgParts.push(`+${val}${extra.type ? ` ${extra.type}` : ''} (${extra.label})`);
      typedParts.push({ amount: val, type: extra.type || dmgType });
    }
  }

  const autoPrompts: PendingCheckPrompt[] = [];
  if (hit && action.autoTriggers && action.autoTriggers.length > 0) {
    for (const trig of action.autoTriggers) {
      autoPrompts.push(createPendingPromptFromTrigger(trig, targetTokenId, target.name, options.attackerTokenId, options.rng));
    }
  }
  if (hit) autoPrompts.push(...features.prompts);

  const reactionPrompts: ReactionPrompt[] = [];
  if (keptD20 === 1 && hasRerollNat1(attacker)) {
    reactionPrompts.push({
      id: `rxn-hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'halfling_lucky',
      tokenId: options.attackerTokenId || attacker.id,
      actorId: attacker.id,
      actorName: attacker.name,
      title: `Halfling Lucky (${attacker.name})`,
      description: `Rolled a 1 on ${action.name}! Use Halfling Lucky to Reroll the d20?`,
      rollContext: {
        expr: atkExpr,
        originalRollTotal: atkRoll.total,
        label: `${action.name} Attack (Lucky Reroll)`,
      },
      createdAt: Date.now(),
    });
  }

  const logId = `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const masteryEffects: {
    vexOnAttacker?: boolean;
    sapOnTarget?: boolean;
    slowOnTarget?: boolean;
    pushTargetFt?: number;
    cleaveNotice?: boolean;
    nickNotice?: boolean;
    consumeVexOnAttacker?: boolean;
    consumeSapOnAttacker?: boolean;
  } = {
    consumeVexOnAttacker,
    consumeSapOnAttacker,
  };
  let grazeApplied = false;

  if (action.mastery && action.mastered) {
    if (hit) {
      if (action.mastery === 'vex') {
        masteryEffects.vexOnAttacker = true;
        toggleNotes.push('Mastery: Vex → Adv next');
      } else if (action.mastery === 'topple') {
        const dc = 8 + (action.abilityModForGraze ?? 3) + attacker.proficiencyBonus;
        autoPrompts.push({
          id: `topple-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: `Topple Mastery (DC ${dc} CON Save)`,
          sourceName: `${action.name} [Topple]`,
          sourceTokenId: options.attackerTokenId,
          checkType: 'save',
          dc,
          ability: 'con',
          conditionOnFail: 'Prone',
          targets: [
            {
              tokenId: targetTokenId,
              tokenName: target.name,
              ability: 'con',
              dc,
              conditionToApply: 'Prone',
            },
          ],
          createdAt: Date.now(),
        });
        toggleNotes.push(`Mastery: Topple (DC ${dc} CON)`);
      } else if (action.mastery === 'sap') {
        masteryEffects.sapOnTarget = true;
        toggleNotes.push('Mastery: Sap → Disadv');
      } else if (action.mastery === 'push') {
        masteryEffects.pushTargetFt = 10;
        toggleNotes.push('Mastery: Push 10 ft');
      } else if (action.mastery === 'slow') {
        masteryEffects.slowOnTarget = true;
        toggleNotes.push('Mastery: Slow -10 ft');
      } else if (action.mastery === 'cleave') {
        masteryEffects.cleaveNotice = true;
        toggleNotes.push('Mastery: Cleave (5 ft)');
      } else if (action.mastery === 'nick') {
        masteryEffects.nickNotice = true;
        toggleNotes.push('Mastery: Nick (Free Off-hand)');
      }
    } else if (!isFumble && action.mastery === 'graze') {
      const grazeDmg = Math.max(1, action.abilityModForGraze ?? 1);
      dmgTotal = grazeDmg;
      grazeApplied = true;
      toggleNotes.push(`Mastery: Graze ${grazeDmg} ${dmgType}`);
    }
  }

  // Retroactive Shield (+5 AC) ReactionPrompt when hit is blockable by Shield
  if (hit && !isCrit && atkRoll.total < effectiveTargetAc + 5) {
    const hasShieldSpell = target.spells.some(
      (sp) => sp.prepared && sp.name.toLowerCase() === 'shield'
    );
    const hasSlot = target.spellSlots.some((p) => p.level >= 1 && p.current > 0);
    const hasFree = target.spells.some(
      (sp) => sp.prepared && sp.name.toLowerCase() === 'shield' && (sp.freeUsesCurrent ?? 0) > 0
    );
    if (hasShieldSpell && (hasSlot || hasFree) && canReact(target)) {
      reactionPrompts.push({
        id: `rxn-sh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'shield_spell',
        tokenId: targetTokenId,
        actorId: target.id,
        actorName: target.name,
        title: `Shield (+5 AC) (${target.name})`,
        description: `Attacked with ${atkRoll.total} vs AC ${effectiveTargetAc} — use your Reaction to cast Shield (AC becomes ${effectiveTargetAc + 5}) and turn it into a MISS?`,
        attackLogId: logId,
        attackTotal: atkRoll.total,
        targetAc: effectiveTargetAc,
        requiredSlotLevel: 1,
        createdAt: Date.now(),
      });
    }
  }

  const coverSuffix = coverBonus > 0 ? ` [Cover +${coverBonus}]` : '';
  const statusText = isCrit
    ? 'CRITICAL HIT!'
    : isFumble
      ? 'FUMBLE (Miss)'
      : hit
        ? `HIT (${atkRoll.total} vs AC ${effectiveTargetAc}${coverSuffix})`
        : grazeApplied
          ? `MISS • Mastery Graze: ${dmgTotal} ${dmgType}`
          : `MISS (${atkRoll.total} vs AC ${effectiveTargetAc}${coverSuffix})`;

  return {
    log: {
      id: logId,
      timestamp: Date.now(),
      actorName: attacker.name,
      actorTokenId: options.attackerTokenId,
      kind: 'attack',
      title: `${attacker.name} → ${action.name} against ${target.name}`,
      body: `${statusText}${toggleNotes.length ? ` [${toggleNotes.join(', ')}]` : ''}${hit ? ` • Damage ${dmgTotal} ${dmgType}${dmgParts.length > 1 ? ` (${dmgParts.join(' ')})` : ''}` : ''}${autoPrompts.length ? ` • ⚠️ Trigger: ${autoPrompts.map((p) => p.title).join(', ')}` : ''}`,
      roll: atkRoll,
      attackSummary: {
        targetTokenId,
        targetName: target.name,
        targetAc: effectiveTargetAc,
        attackTotal: atkRoll.total,
        attackD20: keptD20,
        isCrit,
        isFumble,
        hit,
        damageTotal: dmgTotal,
        damageType: dmgType,
        damageDice: dmgExpr,
        grazeApplied: grazeApplied || undefined,
        parts: typedParts.length > 1 ? typedParts : undefined,
      },
      pendingPromptId: autoPrompts[0]?.id,
    },
    autoPrompts,
    reactionPrompts,
    consumedResourceIds,
    resetToggleIds,
    masteryEffects,
    features,
    tags,
    mode,
  };
}

export function createPendingPromptFromTrigger(
  trig: AutoTriggerEffect,
  targetTokenId: string,
  targetName: string,
  sourceTokenId?: string,
  rng?: (sides: number) => number
): PendingCheckPrompt {
  const rolledDamage = trig.damageDice
    ? rollDiceExpression(trig.damageDice, { label: trig.name, rng }).total
    : undefined;

  return {
    id: `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: `${trig.name} (DC ${trig.dc} ${trig.ability.toUpperCase()} ${trig.checkType === 'save' ? 'Save' : 'Check'})`,
    sourceName: trig.name,
    sourceTokenId,
    checkType: trig.checkType,
    dc: trig.dc,
    ability: trig.ability,
    skill: trig.skill,
    damageDice: trig.damageDice,
    rolledDamage,
    damageType: trig.damageType,
    halfOnSuccess: trig.halfOnSuccess,
    conditionOnFail: trig.conditionOnFail,
    conditionDuration: trig.conditionDuration,
    repeatSaveTiming: trig.repeatSaveEndOfTurn ? 'end_of_turn' : undefined,
    targets: [
      {
        tokenId: targetTokenId,
        tokenName: targetName,
        ability: trig.ability,
        skill: trig.skill,
        dc: trig.dc,
        damageType: trig.damageType,
        conditionToApply: trig.conditionOnFail,
        conditionDuration: trig.conditionDuration,
      },
    ],
    createdAt: Date.now(),
  };
}

const HEALS_WITH_MODIFIER = /^(mass )?(cure wounds|healing word)$|^prayer of healing$/i;

/** Characters saved before this rule existed have no flag, so the common healing spells are known by name. */
const healAddsSpellMod = (spell: ActorSpellEntry): boolean => spell.healAddsMod ?? HEALS_WITH_MODIFIER.test(spell.name);

export function resolveSpellCast(
  caster: ActorSheet,
  spell: ActorSpellEntry,
  targets: { tokenId: string; actor: ActorSheet }[],
  options: {
    casterTokenId?: string;
    slotLevel?: number;
    rng?: (sides: number) => number;
    /** What the caster's features change, already worked out. */
    plan?: CastPlan;
    /** Attack rolls are made by the caller instead. */
    skipAttacks?: boolean;
  } = {}
): {
  logs: CombatLogEntry[];
  pendingPrompt?: PendingCheckPrompt;
  appliedEffects?: { targetTokenIds: string[]; effect: ActiveEffect }[];
  /** Damage that needs no roll to hit, such as Magic Missile, split between its targets. */
  autoHits?: { tokenId: string; amount: number; damageType: DamageType }[];
  reactionPrompts?: ReactionPrompt[];
  /** HP each target regains. */
  healing?: number;
  tempHp?: { tokenIds: string[]; amount: number };
} {
  const castLevel = options.slotLevel ?? spell.level;
  const plan = options.plan ?? planCast(caster, spell, castLevel);
  spell = plan.spell;
  const casterId = options.casterTokenId || caster.id;
  const dc = getSpellSaveDc(caster);
  const steps = slotSteps(spell, castLevel);
  const scaledDmgDice = spellDamageDice(caster, spell, castLevel);
  const longer = plan.doubleDuration ? 2 : 1;
  const logs: CombatLogEntry[] = [];
  const addLog = (entry: Partial<CombatLogEntry> & Pick<CombatLogEntry, 'kind' | 'title' | 'body'>) =>
    logs.push({
      id: `log-sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      actorName: caster.name,
      actorTokenId: options.casterTokenId,
      ...entry,
    });
  const withNotes = (text: string) => (plan.notes.length > 0 ? `${text} [${plan.notes.join(', ')}]` : text);
  const names = targets.map((t) => t.actor.name).join(', ');

  // What stays on creatures, whatever else the spell does
  const appliedEffects = spellEffects(caster, spell, castLevel, targets, casterId, longer);
  const tempDice = upcastDice(spell.tempHp, spell.tempHpPerSlot, Math.max(0, castLevel - spell.level));
  const tempRoll = tempDice
    ? rollDiceExpression(tempDice.includes('d') ? tempDice : `0d4+${tempDice}`, { label: `${spell.name} Temp HP`, actorName: caster.name, rng: options.rng })
    : undefined;
  const lasting = {
    ...(appliedEffects.length > 0 ? { appliedEffects } : {}),
    ...(tempRoll ? { tempHp: { tokenIds: targets.length > 0 ? targets.map((t) => t.tokenId) : [casterId], amount: tempRoll.total } } : {}),
  };

  // Healing spell
  if (spell.healDice) {
    const healMod = healAddsSpellMod(spell) ? spellMod(caster) : 0;
    const healRoll = rollDiceExpression(`${upcastDice(spell.healDice, spell.upcastDice, steps)}${healMod ? formatSigned(healMod) : ''}`, {
      label: `${spell.name} Heal`,
      actorName: caster.name,
      rng: plan.maxHeal ? (sides) => sides : options.rng,
    });
    const healing = healRoll.total + plan.healBonus;
    addLog({
      kind: 'heal',
      title: `${caster.name} casts ${spell.name} (Heal)`,
      body: withNotes(`Restored ${healing} HP${steps > 0 ? ` with a level ${castLevel} slot` : ''}${targets.length ? ` to ${names}` : ''}`),
      roll: healRoll,
    });
    return { logs, healing, ...lasting };
  }

  // Spell Attack
  if (spell.attackType) {
    const reactionPrompts: ReactionPrompt[] = [];
    const autoHits: { tokenId: string; amount: number; damageType: DamageType }[] = [];
    const action = spellAttackAction(caster, spell, castLevel);
    if (!options.skipAttacks) {
      const rng = damageRng(plan, options.rng);
      spreadAttacks(targets, spellAttackCount(caster, spell, castLevel)).forEach((t, i) => {
        const strike = i === 0 && plan.damageBonus && action.damageDice ? { ...action, damageDice: `${action.damageDice}${formatSigned(plan.damageBonus)}` } : action;
        const res = resolveAttackAction(caster, t.actor, t.tokenId, strike, { attackerTokenId: options.casterTokenId, rng });
        logs.push(res.log);
        reactionPrompts.push(...res.reactionPrompts);
      });
    }
    return { logs, reactionPrompts, autoHits, ...lasting };
  }

  const rollDamage = () =>
    scaledDmgDice
      ? rollDiceExpression(`${scaledDmgDice}${plan.damageBonus ? formatSigned(plan.damageBonus) : ''}`, {
          label: `${spell.name} Damage`,
          actorName: caster.name,
          rng: damageRng(plan, options.rng),
        })
      : undefined;

  // Save-based Spell (Single or AoE!)
  if (spell.saveAbility) {
    const ability = spell.saveAbility;
    const rolledDamage = rollDamage()?.total;
    const halfOnSuccess = spell.halfOnSave || (plan.halfOnMiss && Boolean(scaledDmgDice)) || undefined;
    const conditionDuration = spell.conditionDuration && spell.conditionDuration * longer;
    const spared = new Set(targets.filter((t) => t.actor.kind === caster.kind).slice(0, plan.spare).map((t) => t.tokenId));
    const hardest = plan.saveDisadvantage ? targets.find((t) => t.actor.kind !== caster.kind) : undefined;

    const promptTargets: PendingCheckTarget[] = targets.map((t) => ({
      tokenId: t.tokenId,
      tokenName: t.actor.name,
      ability,
      dc,
      damageType: spell.damageType,
      conditionToApply: spell.conditionOnFail,
      conditionDuration,
      ...(spared.has(t.tokenId) ? { spared: true, sparedHalf: plan.spareHalf && spell.halfOnSave } : {}),
      ...(t === hardest ? { rollMode: 'dis' as const } : {}),
    }));

    const pendingPrompt: PendingCheckPrompt = {
      id: `sp-prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `${spell.name} (DC ${dc} ${ability.toUpperCase()} Save)`,
      sourceName: spell.name,
      sourceTokenId: options.casterTokenId,
      checkType: 'save',
      dc,
      ability,
      damageDice: scaledDmgDice,
      rolledDamage,
      damageType: spell.damageType,
      halfOnSuccess,
      conditionOnFail: spell.conditionOnFail,
      conditionDuration,
      repeatSaveTiming: spell.autoTriggers?.some((t) => t.repeatSaveEndOfTurn) ? 'end_of_turn' : undefined,
      targets: promptTargets,
      createdAt: Date.now(),
    };

    addLog({
      kind: 'spell',
      title: `${caster.name} casts ${spell.name}${spell.aoe ? ` (${spell.aoe.shape.toUpperCase()} ${spell.aoe.sizeFt} ft)` : ''}`,
      body: withNotes(
        `DC ${dc} ${ability.toUpperCase()} Save${rolledDamage ? ` • ${rolledDamage} ${spell.damageType} (${halfOnSuccess ? 'Half on a success' : 'none on a success'})` : ''}${spell.conditionOnFail ? ` • Fail: ${spell.conditionOnFail}` : ''} • ${targets.length} targets`
      ),
      pendingPromptId: pendingPrompt.id,
    });

    return { logs, pendingPrompt, ...lasting };
  }

  // Auto-hit spell like Magic Missile or Utility
  const roll = rollDamage();
  if (roll) {
    addLog({
      kind: 'spell',
      title: `${caster.name} casts ${spell.name}`,
      body: withNotes(`Hits automatically: ${roll.total} ${spell.damageType || 'force'}${targets.length ? ` to ${names}` : ''}`),
      roll,
    });
    const share = Math.floor(roll.total / Math.max(1, targets.length));
    const rest = roll.total - share * targets.length;
    return {
      logs,
      autoHits: targets.map((t, i) => ({
        tokenId: t.tokenId,
        amount: share + (i < rest ? 1 : 0),
        damageType: spell.damageType || 'force',
      })),
      ...lasting,
    };
  }

  const [main] = appliedEffects;
  if (main || tempRoll) {
    const mods = (main?.effect.modifiers || []).map((m) => `${m.target} ${m.value}`).join(', ');
    addLog({
      kind: 'spell',
      title: `${caster.name} casts ${spell.name} (Buff)`,
      body: [
        main ? `Applied Active Effect "${main.effect.name}"${mods ? ` [${mods}]` : ''} to ${main.targetTokenIds.length} targets` : '',
        tempRoll ? `${tempRoll.total} Temp HP` : '',
        main?.effect.durationRounds ? `${main.effect.durationRounds} rounds` : '',
        spell.concentration ? 'Concentration' : '',
      ].filter(Boolean).join(' • '),
      roll: tempRoll?.groups.some((g) => g.count > 0) ? tempRoll : undefined,
    });
    return { logs, ...lasting };
  }

  addLog({
    kind: 'spell',
    title: `${caster.name} casts ${spell.name}`,
    body: spell.concentration ? `Started Concentration on ${spell.name}` : spell.description.slice(0, 120),
  });
  return { logs };
}

/** Damage a creature takes from a save's result, with Evasion counted. */
export function damageAfterSave(prompt: PendingCheckPrompt, actor: ActorSheet, ability: AbilityKey, passed: boolean): number {
  const full = prompt.rolledDamage || 0;
  const half = Math.floor(full / 2);
  const evades = prompt.halfOnSuccess && ability === 'dex' && modifiersFor(actor, 'evasion', new Set()).length > 0;
  if (evades) return passed ? 0 : half;
  return passed ? (prompt.halfOnSuccess ? half : 0) : full;
}

/**
 * Rolls a target's Save or Ability Check inside a PendingCheckPrompt and calculates resulting damage/condition.
 */
export function rollTargetInPrompt(
  prompt: PendingCheckPrompt,
  targetTokenId: string,
  targetActor: ActorSheet,
  rng?: (sides: number) => number,
  options?: { extraSaveBonus?: number; auraSources?: string[] }
): PendingCheckPrompt {
  const targets = prompt.targets.map((t) => {
    if (t.tokenId !== targetTokenId) return t;

    // Allies left out of the area by Sculpt Spells or Careful Spell succeed without rolling.
    if (t.spared) {
      return {
        ...t, rolled: true, d20: 20, modifier: 0, total: t.dc, passed: true, conditionToApply: undefined, damageType: prompt.damageType,
        damageToApply: t.sparedHalf ? damageAfterSave(prompt, targetActor, t.ability, true) : 0,
      };
    }

    const isSave = prompt.checkType === 'save' || prompt.checkType === 'concentration';
    const autoFail =
      prompt.checkType === 'save' &&
      (t.ability === 'str' || t.ability === 'dex') &&
      (hasCondition(targetActor, 'Paralyzed') ||
        hasCondition(targetActor, 'Stunned') ||
        hasCondition(targetActor, 'Unconscious') ||
        hasCondition(targetActor, 'Petrified'));

    const condFail = (prompt.conditionOnFail || '').toLowerCase();
    const dmgType = (prompt.damageType || '').toLowerCase();
    const isMentalSave = t.ability === 'int' || t.ability === 'wis' || t.ability === 'cha';
    const isMagicPrompt =
      prompt.checkType === 'save' &&
      (/spell|magic|breath|charm|fright/i.test(prompt.sourceName || '') ||
        /spell|magic|charm|fright/i.test(prompt.title || ''));

    const rules = getD20Rules(targetActor, {
      kind: t.isDeathSave ? 'death' : isSave ? 'save' : 'check',
      ability: t.ability,
      skill: isSave || t.isDeathSave ? undefined : t.skill,
    });
    const special =
      (t.isConcentration && hasConcentrationAdvantage(targetActor)) ||
      (prompt.checkType === 'save' &&
        (((condFail === 'poisoned' || dmgType === 'poison') && hasAdvantageOn(targetActor, 'save_poison')) ||
          (condFail === 'charmed' && hasAdvantageOn(targetActor, 'save_charmed')) ||
          (condFail === 'frightened' && hasAdvantageOn(targetActor, 'save_frightened')) ||
          (isMentalSave && isMagicPrompt && hasAdvantageOn(targetActor, 'save_magic_mental'))));
    const adv = special || rules.mode === 'adv' || t.rollMode === 'adv';
    const dis = rules.mode === 'dis' || t.rollMode === 'dis';
    const mode = adv === dis ? 'normal' : adv ? 'adv' : 'dis';

    const baseMod =
      prompt.checkType === 'ability_check' || prompt.checkType === 'contested_check'
        ? t.skill
          ? getSkillModifier(targetActor, t.skill)
          : getAbilityCheckModifier(targetActor, t.ability)
        : t.isDeathSave
          ? 0
          : getSaveModifier(targetActor, t.ability);
    const coverDexBonus =
      prompt.checkType === 'save' && t.ability === 'dex' ? getCoverBonus(targetActor) : 0;
    const mod = baseMod + (isSave && options?.extraSaveBonus ? options.extraSaveBonus : 0) + coverDexBonus;

    const saveBonusDice = prompt.checkType === 'save' ? getDiceModifierFormulas(targetActor, 'save_bonus') : [];
    const expr = `1d20${rules.d20Floor ? `mi${rules.d20Floor}` : ''}${formatSigned(mod)}${saveBonusDice.map((d) => (d.startsWith('+') ? d : `+${d}`)).join('')}`;
    const roll = rollDiceExpression(expr, { mode, dc: t.dc, rng });
    let d20 = roll.groups[0]?.dice.find((d) => d.kept)?.value ?? roll.total;
    // Survivor lets a death save of 18 or more count as a 20.
    const deathCrit = t.isDeathSave ? modifiersFor(targetActor, 'death_save_crit', new Set())[0]?.value : undefined;
    if (deathCrit && d20 >= Number(deathCrit)) d20 = 20;
    const total = Math.max(roll.total, rules.totalFloor ?? 0);
    const passed = autoFail ? false : total >= t.dc;

    return {
      ...t,
      rolled: true,
      d20,
      modifier: mod,
      total: autoFail ? 0 : total,
      autoFailed: autoFail || undefined,
      passed,
      damageToApply: damageAfterSave(prompt, targetActor, t.ability, passed),
      damageType: prompt.damageType,
      conditionToApply: !passed ? prompt.conditionOnFail : undefined,
      conditionDuration: !passed ? prompt.conditionDuration : undefined,
    };
  });

  return { ...prompt, targets };
}

/**
 * Generates turn-start / turn-end repeat save, escape check, recharge, and death save prompts.
 */
export function buildTurnTransitionChecks(
  actor: ActorSheet,
  tokenId: string,
  timing: 'start_of_turn' | 'end_of_turn',
  rng: (sides: number) => number = (s) => Math.floor(Math.random() * s) + 1
): { prompts: PendingCheckPrompt[]; rechargedActions: string[]; updatedActor: ActorSheet } {
  const prompts: PendingCheckPrompt[] = [];
  const rechargedActions: string[] = [];
  let updatedActor = { ...actor };

  if (timing === 'start_of_turn') {
    // Recharge 5-6 / 4-6 rolls
    updatedActor.actions = updatedActor.actions.map((act) => {
      if (act.recharge && act.uses && act.uses.current === 0) {
        const minRoll = Number(act.recharge.split('-')[0]) || 5;
        const r = rng(6);
        if (r >= minRoll) {
          rechargedActions.push(`${act.name} (rolled ${r})`);
          return { ...act, uses: { ...act.uses, current: act.uses.max } };
        }
      }
      return act;
    });

    // Death Saving Throw at 0 HP
    const settled = actor.deathSaves.successes >= 3 || actor.deathSaves.failures >= 3;
    if (actor.hp === 0 && actor.kind === 'pc' && !settled) {
      prompts.push({
        id: `death-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `Death Saving Throw (${actor.name})`,
        sourceName: '0 HP Death Save',
        checkType: 'death_save',
        dc: 10,
        ability: 'con',
        targets: [{ tokenId, tokenName: actor.name, ability: 'con', dc: 10, isDeathSave: true }],
        createdAt: Date.now(),
      });
    }
  }

  // Condition repeat saves / escape checks
  for (const cond of actor.conditions) {
    if (cond.repeatSave && cond.repeatSave.timing === timing) {
      prompts.push({
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `Repeat Save vs ${cond.name} (DC ${cond.repeatSave.dc} ${cond.repeatSave.ability.toUpperCase()})`,
        sourceName: cond.name,
        checkType: 'save',
        dc: cond.repeatSave.dc,
        ability: cond.repeatSave.ability,
        targets: [
          {
            tokenId,
            tokenName: actor.name,
            ability: cond.repeatSave.ability,
            dc: cond.repeatSave.dc,
            endsConditionOnPass: cond.name,
          },
        ],
        createdAt: Date.now(),
      });
    }
    if (timing === 'start_of_turn' && cond.escapeCheck) {
      prompts.push({
        id: `esc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `Escape Check vs ${cond.name} (DC ${cond.escapeCheck.dc} ${(cond.escapeCheck.skill || cond.escapeCheck.ability).toUpperCase()})`,
        sourceName: cond.name,
        checkType: 'ability_check',
        dc: cond.escapeCheck.dc,
        ability: cond.escapeCheck.ability,
        skill: cond.escapeCheck.skill,
        targets: [
          {
            tokenId,
            tokenName: actor.name,
            ability: cond.escapeCheck.ability,
            skill: cond.escapeCheck.skill,
            dc: cond.escapeCheck.dc,
            endsConditionOnPass: cond.name,
          },
        ],
        createdAt: Date.now(),
      });
    }
  }

  // Tick condition durations at end of turn
  if (timing === 'end_of_turn') {
    updatedActor.conditions = updatedActor.conditions
      .map((c) =>
        typeof c.roundsRemaining === 'number'
          ? { ...c, roundsRemaining: c.roundsRemaining - 1 }
          : c
      )
      .filter((c) => typeof c.roundsRemaining !== 'number' || c.roundsRemaining > 0);
  }

  return { prompts, rechargedActions, updatedActor };
}
