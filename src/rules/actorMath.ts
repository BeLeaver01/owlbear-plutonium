import type {
  AbilityKey,
  AbilityScores,
  ActiveEffect,
  ActiveEffectModifier,
  ActorSheet,
  SkillKey,
  TurnLimit,
} from '../types/dnd';
import { compileFeatures, featureAbilityMods, isChosenOption, withAbilityMods } from '../engine/compileFeatures';

export const ABILITY_LABELS: Record<AbilityKey, string> = {
  str: 'STR',
  dex: 'DEX',
  con: 'CON',
  int: 'INT',
  wis: 'WIS',
  cha: 'CHA',
};

export const SKILL_TO_ABILITY: Record<SkillKey, AbilityKey> = {
  acrobatics: 'dex',
  'animal handling': 'wis',
  arcana: 'int',
  athletics: 'str',
  deception: 'cha',
  history: 'int',
  insight: 'wis',
  intimidation: 'cha',
  investigation: 'int',
  medicine: 'wis',
  nature: 'int',
  perception: 'wis',
  performance: 'cha',
  persuasion: 'cha',
  religion: 'int',
  'sleight of hand': 'dex',
  stealth: 'dex',
  survival: 'wis',
};

export function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function proficiencyBonusForLevel(level: number): number {
  return Math.ceil(Math.max(1, level) / 4) + 1;
}

export function formatSigned(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

/**
 * Returns effective ability scores after applying enabled Active Effects and attuned Magic Items.
 */
export function getEffectiveAbilities(actor: ActorSheet): AbilityScores {
  return withAbilityMods(withAbilityMods(actor.abilities, collectWornModifiers(actor)), featureAbilityMods(actor));
}

/** Modifiers from effects, items, feats and optional features. */
function collectWornModifiers(actor: ActorSheet): ActiveEffectModifier[] {
  const mods: ActiveEffectModifier[] = [];
  for (const eff of actor.activeEffects) {
    if (eff.enabled) mods.push(...eff.modifiers);
  }
  for (const item of actor.inventory) {
    if (!item.equipped || !item.modifiers) continue;
    if (item.reqAttune && !item.attuned) continue;
    mods.push(...item.modifiers);
  }
  for (const feat of actor.feats) {
    if (feat.modifiers) mods.push(...feat.modifiers);
  }
  for (const opt of actor.optionalFeatures || []) {
    if (opt.modifiers && !isChosenOption(compileFeatures(actor).features, opt.name)) mods.push(...opt.modifiers);
  }
  return mods;
}

/** Everything that changes this creature's numbers now, class features included. */
export function collectActiveModifiers(actor: ActorSheet): ActiveEffectModifier[] {
  const features = compileFeatures(actor).mods;
  const worn = collectWornModifiers(actor);
  return features.length > 0 ? [...worn, ...features] : worn;
}

const isGeneral = (m: ActiveEffectModifier) => !m.only && !m.vs;

/** Modifiers of one kind that count for a roll with these tags, against this creature. General ones always count. */
export function modifiersFor(
  actor: ActorSheet,
  target: ActiveEffectModifier['target'],
  tags: ReadonlySet<string>,
  againstActorId?: string
): ActiveEffectModifier[] {
  return collectActiveModifiers(actor).filter(
    (m) => m.target === target && (m.only || []).every((t) => tags.has(t)) && (!m.vs || m.vs === againstActorId)
  );
}

export function getFlatModifierBonus(
  actor: ActorSheet,
  target:
    | 'ac'
    | 'attack_bonus'
    | 'damage_bonus'
    | 'save_bonus'
    | 'check_bonus'
    | 'spell_dc_bonus'
    | 'spell_attack_bonus'
    | 'initiative'
    | 'damage_reduction'
): number {
  let sum = 0;
  for (const m of collectActiveModifiers(actor)) {
    if (m.target === target && isGeneral(m) && typeof m.value === 'number') {
      sum += m.value;
    }
  }
  return sum;
}

export function getDiceModifierFormulas(
  actor: ActorSheet,
  target: 'attack_bonus' | 'damage_bonus' | 'save_bonus' | 'check_bonus'
): string[] {
  const out: string[] = [];
  for (const m of collectActiveModifiers(actor)) {
    if (m.target === target && isGeneral(m) && typeof m.value === 'string' && m.value.trim()) {
      out.push(m.value.trim());
    }
  }
  return out;
}

const valuesOf = (actor: ActorSheet, target: ActiveEffectModifier['target']): string[] =>
  collectActiveModifiers(actor).filter((m) => m.target === target).map((m) => String(m.value));

export const getSaveProficiencies = (actor: ActorSheet): AbilityKey[] =>
  Array.from(new Set([...actor.saveProficiencies, ...(valuesOf(actor, 'save_prof') as AbilityKey[])]));

/** Skills with proficiency and with Expertise, from the sheet and from class features. */
export function getSkillTraining(actor: ActorSheet): { proficient: Set<string>; expert: Set<string> } {
  const proficient = new Set<string>([...actor.skillProficiencies, ...valuesOf(actor, 'skill_prof')]);
  return { proficient, expert: new Set<string>([...actor.skillExpertise, ...valuesOf(actor, 'skill_expert')]) };
}

/** Half the Proficiency Bonus (Jack of All Trades and the like) for a check that does not use it already. */
const unskilledBonus = (actor: ActorSheet, tags: string[]): number =>
  Math.max(0, ...modifiersFor(actor, 'unskilled_bonus', new Set(tags)).map((m) => Number(m.value) || 0));

/** The ability a skill check uses: its own, or Strength while a feature allows it and it is better. */
export function skillAbility(actor: ActorSheet, skill: SkillKey): AbilityKey {
  const own = SKILL_TO_ABILITY[skill];
  if (!valuesOf(actor, 'skill_with_str').includes(skill)) return own;
  const eff = getEffectiveAbilities(actor);
  return eff.str >= eff[own] ? 'str' : own;
}

export function getSaveModifier(actor: ActorSheet, ability: AbilityKey): number {
  const eff = getEffectiveAbilities(actor);
  const base = abilityMod(eff[ability]);
  const explicit = actor.saveBonuses?.[ability];
  if (typeof explicit === 'number') {
    return explicit + getFlatModifierBonus(actor, 'save_bonus');
  }
  const prof = getSaveProficiencies(actor).includes(ability) ? actor.proficiencyBonus : 0;
  return base + prof + getFlatModifierBonus(actor, 'save_bonus');
}

/** Bonuses for one skill only, such as those of a cleric's Thaumaturge. */
const scopedCheckBonus = (actor: ActorSheet, skill: SkillKey): number =>
  modifiersFor(actor, 'check_bonus', new Set([`skill:${skill}`])).reduce((sum, m) => (m.only ? sum + (Number(m.value) || 0) : sum), 0);

/** A Challenge Rating as a number: "1/4" is 0.25. */
export function crValue(cr: string): number {
  const [top, bottom] = cr.split('/').map(Number);
  return bottom ? top / bottom : top;
}

export function getSkillModifier(actor: ActorSheet, skill: SkillKey): number {
  const ability = skillAbility(actor, skill);
  const eff = getEffectiveAbilities(actor);
  const base = abilityMod(eff[ability]);
  const explicit = actor.skillBonuses?.[skill];
  if (typeof explicit === 'number') {
    return explicit + getFlatModifierBonus(actor, 'check_bonus') + scopedCheckBonus(actor, skill);
  }
  const training = getSkillTraining(actor);
  const prof = training.expert.has(skill)
    ? actor.proficiencyBonus * 2
    : training.proficient.has(skill)
      ? actor.proficiencyBonus
      : unskilledBonus(actor, [ability, 'skill']);
  return base + prof + getFlatModifierBonus(actor, 'check_bonus') + scopedCheckBonus(actor, skill);
}

export function getAbilityCheckModifier(actor: ActorSheet, ability: AbilityKey): number {
  const eff = getEffectiveAbilities(actor);
  return abilityMod(eff[ability]) + unskilledBonus(actor, [ability]) + getFlatModifierBonus(actor, 'check_bonus');
}

export function getSpellSaveDc(actor: ActorSheet): number {
  const ab = actor.spellcastingAbility || 'int';
  const eff = getEffectiveAbilities(actor);
  const base = actor.spellDcOverride ?? 8 + actor.proficiencyBonus + abilityMod(eff[ab]);
  return base + getFlatModifierBonus(actor, 'spell_dc_bonus');
}

export function getSpellAttackBonus(actor: ActorSheet): number {
  const ab = actor.spellcastingAbility || 'int';
  const eff = getEffectiveAbilities(actor);
  return (
    (actor.spellAttackOverride ?? actor.proficiencyBonus + abilityMod(eff[ab])) +
    getFlatModifierBonus(actor, 'attack_bonus') +
    getFlatModifierBonus(actor, 'spell_attack_bonus')
  );
}

export function hasConcentrationAdvantage(actor: ActorSheet): boolean {
  return (
    collectActiveModifiers(actor).some((m) => m.target === 'concentration_adv') ||
    hasAdvantageOn(actor, 'concentration')
  );
}

export function getEffectiveResistances(actor: ActorSheet): import('../types/dnd').DamageType[] {
  const set = new Set<import('../types/dnd').DamageType>(actor.resist || []);
  for (const m of collectActiveModifiers(actor)) {
    if (m.target === 'resist_add' && typeof m.value === 'string') {
      set.add(m.value.toLowerCase() as import('../types/dnd').DamageType);
    }
  }
  return Array.from(set);
}

export function getEffectiveImmunities(actor: ActorSheet): import('../types/dnd').DamageType[] {
  const set = new Set<import('../types/dnd').DamageType>(actor.immune || []);
  for (const m of collectActiveModifiers(actor)) {
    if (m.target === 'immune_add' && typeof m.value === 'string') {
      set.add(m.value.toLowerCase() as import('../types/dnd').DamageType);
    }
  }
  return Array.from(set);
}

export function getEffectiveConditionImmunities(actor: ActorSheet): string[] {
  const set = new Set<string>(actor.conditionImmune || []);
  for (const m of collectActiveModifiers(actor)) {
    if (m.target === 'condition_immune_add' && typeof m.value === 'string') {
      set.add(m.value);
    }
  }
  return Array.from(set);
}

export function hasAdvantageOn(actor: ActorSheet, tag: string): boolean {
  const t = tag.toLowerCase();
  return collectActiveModifiers(actor).some((m) => {
    if (m.target === 'concentration_adv' && t === 'concentration') return true;
    return m.target === 'advantage_on' && isGeneral(m) && typeof m.value === 'string' && m.value.toLowerCase() === t;
  });
}

export function hasDisadvantageOn(actor: ActorSheet, tag: string): boolean {
  const t = tag.toLowerCase();
  return collectActiveModifiers(actor).some(
    (m) => m.target === 'disadvantage_on' && isGeneral(m) && typeof m.value === 'string' && m.value.toLowerCase() === t
  );
}

export function hasRerollNat1(actor: ActorSheet): boolean {
  return collectActiveModifiers(actor).some((m) => m.target === 'reroll_nat_1');
}

export function hasElvenAccuracy(actor: ActorSheet): boolean {
  return collectActiveModifiers(actor).some((m) => m.target === 'elven_accuracy');
}

export function hasPbToHeavyDamage(actor: ActorSheet): boolean {
  return collectActiveModifiers(actor).some((m) => m.target === 'pb_to_heavy_damage');
}

export function getCritThreshold(actor: ActorSheet, tags: ReadonlySet<string> = new Set()): number {
  let minCrit = 20;
  for (const m of modifiersFor(actor, 'crit_threshold', tags)) {
    const n = Number(m.value);
    if (Number.isFinite(n) && n >= 1 && n < minCrit) minCrit = n;
  }
  return minCrit;
}

export function hasCondition(actor: ActorSheet, name: string): boolean {
  return actor.conditions.some((c) => c.name.toLowerCase() === name.toLowerCase());
}

export function getInitiativeModifier(actor: ActorSheet): number {
  const eff = getEffectiveAbilities(actor);
  const base = typeof actor.initiativeBonus === 'number' ? actor.initiativeBonus : abilityMod(eff.dex) + unskilledBonus(actor, ['dex']);
  const hasPbInit = collectActiveModifiers(actor).some((m) => m.target === 'pb_to_initiative');
  return base + getFlatModifierBonus(actor, 'initiative') + (hasPbInit ? actor.proficiencyBonus : 0);
}

export interface D20Rules {
  mode: 'normal' | 'adv' | 'dis';
  /** Lowest value the d20 counts as (Reliable Talent). */
  d20Floor?: number;
  /** Lowest value the total counts as (Indomitable Might). */
  totalFloor?: number;
}

/** Advantage, Disadvantage and minimum results for a check, save, death save or Initiative roll. */
export function getD20Rules(
  actor: ActorSheet,
  roll: { kind: 'check' | 'save' | 'initiative' | 'death'; ability?: AbilityKey; skill?: SkillKey }
): D20Rules {
  const ability = roll.skill ? skillAbility(actor, roll.skill) : roll.ability;
  const isCheck = roll.kind === 'check';
  const names =
    roll.kind === 'initiative'
      ? ['initiative', 'check_dex']
      : roll.kind === 'death'
        ? ['death_save', 'save_all']
        : roll.kind === 'save'
          ? ['save_all', `save_${ability}`]
          : ['check_all', `check_${ability}`, `skill_${roll.skill}`];
  const hampered =
    (isCheck && (hasCondition(actor, 'Poisoned') || hasCondition(actor, 'Frightened'))) ||
    (roll.kind === 'save' && ability === 'dex' && hasCondition(actor, 'Restrained'));
  const adv = names.some((n) => hasAdvantageOn(actor, n));
  const dis = hampered || names.some((n) => hasDisadvantageOn(actor, n));
  const training = isCheck && roll.skill ? getSkillTraining(actor) : undefined;
  const isTrained = Boolean(training && (training.proficient.has(roll.skill!) || training.expert.has(roll.skill!)));
  const strFloor = ability === 'str' ? valuesOf(actor, 'str_total_floor')[0] : undefined;
  return {
    mode: adv === dis ? 'normal' : adv ? 'adv' : 'dis',
    d20Floor: isTrained ? Math.max(0, ...valuesOf(actor, 'skill_floor').map(Number)) || undefined : undefined,
    totalFloor: strFloor && (isCheck || (roll.kind === 'save' && strFloor === 'save')) ? getEffectiveAbilities(actor).str : undefined,
  };
}

/** Speed with class features and effects: "40 ft", plus Fly, Climb and Swim Speeds they give. */
export function getSpeedText(actor: ActorSheet): string {
  // The speed bonus of a species is already part of the written speed.
  const bonus = [
    ...compileFeatures(actor).mods,
    ...actor.activeEffects.filter((e) => e.enabled && !/^eff-species/.test(e.id)).flatMap((e) => e.modifiers),
  ];
  const base = Number(actor.speed.match(/\d+/)?.[0] ?? 0);
  const change = bonus.reduce((sum, m) => (m.target === 'speed' && typeof m.value === 'number' ? sum + m.value : sum), 0);
  const speed = Math.max(0, base + change);
  const extra = (['fly', 'climb', 'swim'] as const).flatMap((kind) => {
    const values = bonus.filter((m) => m.target === `${kind}_speed`).map((m) => (m.value === 'speed' ? speed : Number(m.value) || 0));
    return values.length > 0 && !new RegExp(`${kind}`, 'i').test(actor.speed) ? [`${kind} ${Math.max(...values)} ft`] : [];
  });
  return [actor.speed.replace(/\d+/, String(speed)), ...extra].join(', ');
}

/**
 * Ends effects and conditions that last until another creature's (or this one's) turn starts or ends.
 * Returns the same object when nothing changed.
 */
export function endAtTurn(actor: ActorSheet, whoseTurn: string, at: 'start' | 'end'): ActorSheet {
  const isOver = (limit: TurnLimit | undefined) => Boolean(limit && !limit.next && limit.actorId === whoseTurn && limit.at === at);
  const started = <T extends { untilTurnOf?: TurnLimit }>(x: T): T =>
    at === 'end' && x.untilTurnOf?.next ? { ...x, untilTurnOf: { ...x.untilTurnOf, next: undefined } } : x;
  const touched = [...actor.activeEffects, ...actor.conditions].some((x) => x.untilTurnOf && (x.untilTurnOf.next ? at === 'end' : isOver(x.untilTurnOf)));
  if (!touched) return actor;
  return {
    ...actor,
    activeEffects: actor.activeEffects.filter((e) => !isOver(e.untilTurnOf)).map(started),
    conditions: actor.conditions.filter((c) => !isOver(c.untilTurnOf)).map(started),
    updatedAt: Date.now(),
  };
}

/** Effects that end after one roll and changed this one. */
export const usedUpEffects = (actor: ActorSheet, once: NonNullable<ActiveEffect['once']>, againstActorId?: string): string[] =>
  actor.activeEffects
    .filter((e) => e.enabled && e.once === once && e.modifiers.every((m) => !m.vs || m.vs === againstActorId))
    .map((e) => e.id);

export function tickActiveEffectsRound(actor: ActorSheet): ActorSheet {
  const nextEffects = actor.activeEffects
    .map((eff) =>
      typeof eff.durationRounds === 'number'
        ? { ...eff, durationRounds: eff.durationRounds - 1 }
        : eff
    )
    .filter((eff) => typeof eff.durationRounds !== 'number' || eff.durationRounds > 0);
  if (nextEffects.length === actor.activeEffects.length && nextEffects.every((e, i) => e.durationRounds === actor.activeEffects[i].durationRounds)) {
    return actor;
  }
  return { ...actor, activeEffects: nextEffects, updatedAt: Date.now() };
}

export function resetActorResources(
  actor: ActorSheet,
  restType: 'short_rest' | 'long_rest' | 'turn'
): ActorSheet {
  const resources = (actor.resources || []).map((res) => {
    const nextMax = res.scaleWithPb ? Math.max(1, actor.proficiencyBonus) : res.max;
    const shouldReset =
      restType === 'long_rest'
        ? res.reset === 'short_rest' || res.reset === 'long_rest' || res.reset === 'dawn' || res.reset === 'turn'
        : restType === 'short_rest'
          ? res.reset === 'short_rest' || res.reset === 'turn'
          : res.reset === 'turn';
    const kept = Math.min(nextMax, res.current);
    const regained = restType === 'short_rest' ? Math.min(nextMax, kept + (res.shortRestGain ?? 0)) : kept;
    return {
      ...res,
      max: nextMax,
      current: shouldReset ? nextMax : regained,
    };
  });

  // Also recharge dawn magic items on long rest
  const inventory =
    restType === 'long_rest'
      ? actor.inventory.map((item) => {
          if (typeof item.chargesMax === 'number' && item.recharge?.toLowerCase().includes('dawn')) {
            return { ...item, chargesCurrent: item.chargesMax };
          }
          return item;
        })
      : actor.inventory;

  return {
    ...actor,
    resources,
    inventory,
    updatedAt: Date.now(),
  };
}

export function calculateMaxHpForClass(hitDie: number, level: number, conScore: number, bonusPerLevel = 0): number {
  const conMod = abilityMod(conScore);
  const lv1 = Math.max(1, hitDie + conMod + bonusPerLevel);
  if (level <= 1) return lv1;
  const avg = Math.floor(hitDie / 2) + 1;
  return lv1 + (level - 1) * Math.max(1, avg + conMod + bonusPerLevel);
}
