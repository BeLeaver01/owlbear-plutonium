import type {
  AbilityKey,
  AbilityScores,
  ActorSheet,
  SkillKey,
} from '../types/dnd';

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
  const scores: AbilityScores = { ...actor.abilities };
  const mods = collectActiveModifiers(actor);

  for (const mod of mods) {
    const val = typeof mod.value === 'number' ? mod.value : Number(mod.value) || 0;
    if (mod.target === 'str_set') scores.str = Math.max(scores.str, val);
    else if (mod.target === 'dex_set') scores.dex = Math.max(scores.dex, val);
    else if (mod.target === 'con_set') scores.con = Math.max(scores.con, val);
    else if (mod.target === 'int_set') scores.int = Math.max(scores.int, val);
    else if (mod.target === 'wis_set') scores.wis = Math.max(scores.wis, val);
    else if (mod.target === 'cha_set') scores.cha = Math.max(scores.cha, val);
    else if (mod.target === 'str_add') scores.str += val;
    else if (mod.target === 'dex_add') scores.dex += val;
    else if (mod.target === 'con_add') scores.con += val;
    else if (mod.target === 'int_add') scores.int += val;
    else if (mod.target === 'wis_add') scores.wis += val;
    else if (mod.target === 'cha_add') scores.cha += val;
  }

  return scores;
}

export function collectActiveModifiers(actor: ActorSheet) {
  const mods = [];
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
    if (opt.modifiers) mods.push(...opt.modifiers);
  }
  return mods;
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
    if (m.target === target && typeof m.value === 'number') {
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
    if (m.target === target && typeof m.value === 'string' && m.value.trim()) {
      out.push(m.value.trim());
    }
  }
  return out;
}

export function getSaveModifier(actor: ActorSheet, ability: AbilityKey): number {
  const eff = getEffectiveAbilities(actor);
  const base = abilityMod(eff[ability]);
  const explicit = actor.saveBonuses?.[ability];
  if (typeof explicit === 'number') {
    return explicit + getFlatModifierBonus(actor, 'save_bonus');
  }
  const prof = actor.saveProficiencies.includes(ability) ? actor.proficiencyBonus : 0;
  return base + prof + getFlatModifierBonus(actor, 'save_bonus');
}

export function getSkillModifier(actor: ActorSheet, skill: SkillKey): number {
  const ability = SKILL_TO_ABILITY[skill];
  const eff = getEffectiveAbilities(actor);
  const base = abilityMod(eff[ability]);
  const explicit = actor.skillBonuses?.[skill];
  if (typeof explicit === 'number') {
    return explicit + getFlatModifierBonus(actor, 'check_bonus');
  }
  const isExpert = actor.skillExpertise.includes(skill);
  const isProf = actor.skillProficiencies.includes(skill);
  const prof = isExpert ? actor.proficiencyBonus * 2 : isProf ? actor.proficiencyBonus : 0;
  return base + prof + getFlatModifierBonus(actor, 'check_bonus');
}

export function getAbilityCheckModifier(actor: ActorSheet, ability: AbilityKey): number {
  const eff = getEffectiveAbilities(actor);
  return abilityMod(eff[ability]) + getFlatModifierBonus(actor, 'check_bonus');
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
    return m.target === 'advantage_on' && typeof m.value === 'string' && m.value.toLowerCase() === t;
  });
}

export function hasDisadvantageOn(actor: ActorSheet, tag: string): boolean {
  const t = tag.toLowerCase();
  return collectActiveModifiers(actor).some(
    (m) => m.target === 'disadvantage_on' && typeof m.value === 'string' && m.value.toLowerCase() === t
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

export function getCritThreshold(actor: ActorSheet): number {
  let minCrit = 20;
  for (const m of collectActiveModifiers(actor)) {
    if (m.target === 'crit_threshold') {
      const n = Number(m.value);
      if (Number.isFinite(n) && n >= 1 && n < minCrit) minCrit = n;
    }
  }
  return minCrit;
}

export function hasCondition(actor: ActorSheet, name: string): boolean {
  return actor.conditions.some((c) => c.name.toLowerCase() === name.toLowerCase());
}

export function getInitiativeModifier(actor: ActorSheet): number {
  const eff = getEffectiveAbilities(actor);
  const base = typeof actor.initiativeBonus === 'number' ? actor.initiativeBonus : abilityMod(eff.dex);
  const hasPbInit = collectActiveModifiers(actor).some((m) => m.target === 'pb_to_initiative');
  return base + getFlatModifierBonus(actor, 'initiative') + (hasPbInit ? actor.proficiencyBonus : 0);
}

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
    return {
      ...res,
      max: nextMax,
      current: shouldReset ? nextMax : Math.min(nextMax, res.current),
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
