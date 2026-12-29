import type {
  AbilityKey,
  ActorSheet,
  Class5e,
  ClassName,
  Feat5e,
} from '../types/dnd';
import { abilityMod } from './actorMath';
import { applyClassFeatures, type FeatureLibrary } from './classFeatures';
import { applyFeatToActor, withAbilities } from './featPrereqRules';
import { recalculateActorAc } from './inventoryEngine';
import { cantripDiceAtLevel, getSpellSlotsForClassLevels } from './spellClassRules';

export { scaleCantripDiceForLevel } from './spellClassRules';

export interface LevelUpInput {
  classDef: Class5e;
  subclassName?: string;
  hpMode: 'average' | 'roll';
  rolledHitDie?: number;
  asiChoice?:
    | { type: 'asi'; increases: Partial<Record<AbilityKey, number>> }
    | { type: 'feat'; feat: Feat5e };
  /** Choices for class features, by feature id. */
  featureChoices?: Record<string, string[]>;
  /** Installed books, for imported subclasses and always-prepared spells. */
  library?: FeatureLibrary;
}

export function isAsiLevel(className: ClassName, newClassLevel: number): boolean {
  if ([4, 8, 12, 16, 19].includes(newClassLevel)) return true;
  if (className === 'Fighter' && (newClassLevel === 6 || newClassLevel === 14)) return true;
  if (className === 'Rogue' && newClassLevel === 10) return true;
  return false;
}

export function needsSubclassChoice(
  className: ClassName,
  newClassLevel: number,
  existingSubclass?: string,
  edition: '2014' | '2024' = '2024'
): boolean {
  if (existingSubclass) return false;
  if (edition === '2024') {
    return newClassLevel >= 3;
  }
  if (className === 'Cleric' || className === 'Sorcerer' || className === 'Warlock') {
    return newClassLevel >= 1;
  }
  if (className === 'Druid' || className === 'Wizard') {
    return newClassLevel >= 2;
  }
  return newClassLevel >= 3;
}

export function applyLevelUpToActor(
  actor: ActorSheet,
  input: LevelUpInput
): { actor: ActorSheet; summary: string; hpGained: number } {
  const { classDef, hpMode, rolledHitDie, asiChoice } = input;
  const existingIdx = actor.classes.findIndex((c) => c.className === classDef.className);
  const nextClasses = actor.classes.map((c) => ({ ...c }));
  let isMulticlassNew = false;
  let newClassLevel = 1;
  let finalSubclass = input.subclassName;

  if (existingIdx >= 0) {
    newClassLevel = nextClasses[existingIdx].level + 1;
    finalSubclass = input.subclassName || nextClasses[existingIdx].subclass;
    nextClasses[existingIdx] = {
      ...nextClasses[existingIdx],
      level: newClassLevel,
      subclass: finalSubclass,
      spellcastingType: classDef.spellcastingType,
    };
  } else {
    isMulticlassNew = true;
    nextClasses.push({
      className: classDef.className,
      level: 1,
      subclass: input.subclassName,
      hitDie: classDef.hitDie,
      spellcastingType: classDef.spellcastingType,
    });
  }

  const nextLevel = nextClasses.reduce((sum, c) => sum + c.level, 0);
  const nextPb = Math.ceil(nextLevel / 4) + 1;

  // Compute HP gain (average = die/2 + 1)
  const dieVal =
    hpMode === 'roll' && typeof rolledHitDie === 'number'
      ? Math.max(1, Math.min(classDef.hitDie, Math.round(rolledHitDie)))
      : Math.floor(classDef.hitDie / 2) + 1;
  const conMod = abilityMod(actor.abilities.con);
  // Tough, Hill Dwarf and the like add HP for each level.
  const perLevel = [
    ...actor.feats.map((f) => f.modifiers),
    ...actor.activeEffects.filter((e) => e.enabled).map((e) => e.modifiers),
  ]
    .flatMap((mods) => mods || [])
    .filter((m) => m.target === 'hp_max_per_level')
    .reduce((sum, m) => sum + Number(m.value), 0);
  const dieGain = Math.max(1, dieVal + conMod) + perLevel;

  // Preserve spent slots per pool (matching level + isPact)
  const freshPools = getSpellSlotsForClassLevels(nextClasses);
  const nextSlots = freshPools.map((pool) => {
    const prev = actor.spellSlots.find(
      (p) => p.level === pool.level && Boolean(p.isPact) === Boolean(pool.isPact)
    );
    if (!prev) return pool;
    const spent = Math.max(0, prev.max - prev.current);
    return { ...pool, current: Math.max(0, pool.max - spent) };
  });

  // Scale cantrip damage dice to new total level
  const nextSpells = actor.spells.map((sp) =>
    sp.level === 0 && sp.damageDice
      ? { ...sp, damageDice: cantripDiceAtLevel(sp, nextLevel) }
      : sp
  );

  const nextAbilities = { ...actor.abilities };
  let asiSummary = '';
  let updated: ActorSheet = {
    ...actor,
    level: nextLevel,
    classes: nextClasses,
    proficiencyBonus: nextPb,
    maxHp: actor.maxHp + dieGain,
    hp: actor.hp + dieGain,
    hitDice: {
      ...actor.hitDice,
      max: nextLevel,
      current: Math.min(nextLevel, actor.hitDice.current + 1),
    },
    spellSlots: nextSlots,
    spellcastingAbility: actor.spellcastingAbility || classDef.spellcastingAbility,
    spells: nextSpells,
    updatedAt: Date.now(),
  };

  if (asiChoice?.type === 'asi') {
    const parts: string[] = [];
    for (const [k, delta] of Object.entries(asiChoice.increases) as [AbilityKey, number][]) {
      if (!delta) continue;
      nextAbilities[k] = Math.min(20, nextAbilities[k] + delta);
      parts.push(`${k.toUpperCase()} +${delta}`);
    }
    updated = withAbilities(updated, nextAbilities);
    if (parts.length > 0) asiSummary = ` • ASI (${parts.join(', ')})`;
  } else if (asiChoice?.type === 'feat') {
    updated = applyFeatToActor(updated, asiChoice.feat);
    asiSummary = ` • Feat: ${asiChoice.feat.name}`;
  }

  updated = applyClassFeatures(updated, input.library ?? { classes: [classDef], spells: [] }, input.featureChoices);
  updated = { ...updated, ac: recalculateActorAc(updated) };

  // Includes the HP that a higher CON adds for the levels gained before.
  const hpGained = updated.maxHp - actor.maxHp;
  const summary = `${actor.name} ${isMulticlassNew ? `Multiclass → ${classDef.className} 1` : `Level Up → ${classDef.className} ${newClassLevel}`} (total Lv ${nextLevel}, +${hpGained} HP, PB +${nextPb}${asiSummary})`;

  return { actor: updated, summary, hpGained };
}
