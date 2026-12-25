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
  return mods;
}

export function getFlatModifierBonus(
  actor: ActorSheet,
  target: 'ac' | 'attack_bonus' | 'damage_bonus' | 'save_bonus' | 'check_bonus' | 'initiative' | 'damage_reduction'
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
  return 8 + actor.proficiencyBonus + abilityMod(eff[ab]);
}

export function getSpellAttackBonus(actor: ActorSheet): number {
  const ab = actor.spellcastingAbility || 'int';
  const eff = getEffectiveAbilities(actor);
  return actor.proficiencyBonus + abilityMod(eff[ab]) + getFlatModifierBonus(actor, 'attack_bonus');
}

export function hasConcentrationAdvantage(actor: ActorSheet): boolean {
  return collectActiveModifiers(actor).some((m) => m.target === 'concentration_adv');
}

export function hasCondition(actor: ActorSheet, name: string): boolean {
  return actor.conditions.some((c) => c.name.toLowerCase() === name.toLowerCase());
}

export function getInitiativeModifier(actor: ActorSheet): number {
  const eff = getEffectiveAbilities(actor);
  const base = typeof actor.initiativeBonus === 'number' ? actor.initiativeBonus : abilityMod(eff.dex);
  return base + getFlatModifierBonus(actor, 'initiative');
}

export function calculateMaxHpForClass(hitDie: number, level: number, conScore: number, bonusPerLevel = 0): number {
  const conMod = abilityMod(conScore);
  const lv1 = Math.max(1, hitDie + conMod + bonusPerLevel);
  if (level <= 1) return lv1;
  const avg = Math.floor(hitDie / 2) + 1;
  return lv1 + (level - 1) * Math.max(1, avg + conMod + bonusPerLevel);
}
