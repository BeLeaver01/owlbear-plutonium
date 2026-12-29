import type { AbilityKey, ActorSheet, Class5e, ClassName } from '../types/dnd';
import { getEffectiveAbilities } from './actorMath';

type Requirement = NonNullable<Class5e['multiclassRequirement']>;

/** Ability minimums from the core rules, the same in 2014 and 2024. */
const CORE_REQUIREMENTS: Record<string, Requirement> = {
  Artificer: { all: { int: 13 } },
  Barbarian: { all: { str: 13 } },
  Bard: { all: { cha: 13 } },
  Cleric: { all: { wis: 13 } },
  Druid: { all: { wis: 13 } },
  Fighter: { any: { str: 13, dex: 13 } },
  Monk: { all: { dex: 13, wis: 13 } },
  Paladin: { all: { str: 13, cha: 13 } },
  Ranger: { all: { dex: 13, wis: 13 } },
  Rogue: { all: { dex: 13 } },
  Sorcerer: { all: { cha: 13 } },
  Warlock: { all: { cha: 13 } },
  Wizard: { all: { int: 13 } },
};

/**
 * Lists the ability scores a character lacks for a first level in a new class.
 * The rules ask for the minimums of the new class and of every class the character already has.
 */
export function missingMulticlassRequirements(actor: ActorSheet, newClass: Class5e, knownClasses: Class5e[] = []): string[] {
  const isNew = actor.classes.length > 0 && !actor.classes.some((c) => c.className === newClass.className);
  if (!isNew) return [];
  const scores = getEffectiveAbilities(actor);
  const names: ClassName[] = [newClass.className, ...actor.classes.map((c) => c.className)];
  return names.flatMap((className) => {
    const def = className === newClass.className ? newClass : knownClasses.find((c) => c.className === className);
    const req = def?.multiclassRequirement || CORE_REQUIREMENTS[className];
    if (!req) return [];
    const lacks = ([k, min]: [string, number]) => scores[k as AbilityKey] < min;
    const show = ([k, min]: [string, number]) => `${k.toUpperCase()} ${min} (has ${scores[k as AbilityKey]})`;
    const missing = Object.entries(req.all || {}).filter(lacks).map(show);
    const any = Object.entries(req.any || {});
    if (any.length > 0 && any.every(lacks)) missing.push(any.map(show).join(' or '));
    return missing.length > 0 ? [`${className} multiclassing needs ${missing.join(' and ')}`] : [];
  });
}
