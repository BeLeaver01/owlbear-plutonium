import type {
  ActorSheet,
  ActorSpellEntry,
  BlocklistFile,
  Class5e,
  ClassName,
  RulesetMode,
  Spell5e,
  SpellExtras,
  SpellSlotPool,
} from '../types/dnd';
import { isEntityBlocked } from '../data/blocklist';
import { FULL_CASTER_SLOTS, SRD_CLASSES } from '../data/srd/classesRacesBackgrounds';

/** Caster type of one class: stored on the character, else looked up by class name. */
function casterTypeOf(cl: ActorSheet['classes'][number]): Class5e['spellcastingType'] {
  if (cl.spellcastingType) return cl.spellcastingType;
  const def = SRD_CLASSES.find((c) => c.className === cl.className);
  if (def) return def.spellcastingType;
  return cl.className === 'Artificer' ? 'half' : 'none';
}

export function getSpellSlotsForClassLevels(classes: ActorSheet['classes']): SpellSlotPool[] {
  let effectiveCasterLevel = 0;
  let pactLevel = 0;
  const types = classes.map(casterTypeOf);
  const isMulticlassStandard = types.filter((t) => t === 'full' || t === 'half').length > 1;

  classes.forEach((cl, i) => {
    if (types[i] === 'full') effectiveCasterLevel += cl.level;
    else if (types[i] === 'half') {
      effectiveCasterLevel += isMulticlassStandard ? Math.floor(cl.level / 2) : Math.ceil(cl.level / 2);
    } else if (types[i] === 'pact') pactLevel = Math.max(pactLevel, cl.level);
  });

  const pools: SpellSlotPool[] = [];
  if (effectiveCasterLevel > 0) {
    const clamped = Math.min(20, effectiveCasterLevel);
    const arr = FULL_CASTER_SLOTS[clamped] || [2];
    arr.forEach((max, idx) => {
      pools.push({ level: idx + 1, max, current: max });
    });
  }
  if (pactLevel > 0) {
    const slotLv = Math.min(5, Math.ceil(pactLevel / 2));
    const slotCount = pactLevel >= 17 ? 4 : pactLevel >= 11 ? 3 : pactLevel >= 2 ? 2 : 1;
    pools.push({ level: slotLv, max: slotCount, current: slotCount, isPact: true });
  }
  return pools;
}

export function getMaxSpellLevelForActor(actor: ActorSheet): number {
  const fromPools = actor.spellSlots.reduce((max, p) => Math.max(max, p.level), 0);
  if (fromPools > 0) return fromPools;
  const computed = getSpellSlotsForClassLevels(actor.classes);
  return computed.reduce((max, p) => Math.max(max, p.level), 0);
}

export function isSpellEligibleForClass(
  spell: Spell5e,
  classNames: ClassName[],
  subclassNames: string[] = []
): boolean {
  if (classNames.some((cls) => spell.classes.includes(cls))) {
    return true;
  }
  if (
    spell.subclassAccess &&
    subclassNames.some((sub) =>
      spell.subclassAccess!.some((acc) => acc.toLowerCase() === sub.toLowerCase())
    )
  ) {
    return true;
  }
  return false;
}

export interface SpellEligibilityResult {
  spell: Spell5e;
  eligible: boolean;
  reason?: string;
}

/**
 * Strictly separates spells by actor's class(es), subclass expanded list, and max spell level.
 */
export function evaluateSpellsForActor(
  actor: ActorSheet,
  allSpells: Spell5e[],
  options: {
    ruleset?: RulesetMode;
    blocklist?: BlocklistFile;
    enforceLevel?: boolean;
  } = {}
): SpellEligibilityResult[] {
  const classNames = actor.classes.map((c) => c.className);
  const subclassNames = actor.classes.map((c) => c.subclass).filter(Boolean) as string[];
  const maxSpellLevel = getMaxSpellLevelForActor(actor);
  const enforceLevel = options.enforceLevel ?? true;

  return allSpells
    .filter((sp) => {
      if (options.blocklist && isEntityBlocked(sp, options.blocklist, options.ruleset ?? 'both')) {
        return false;
      }
      return true;
    })
    .map((spell) => {
      if (classNames.length === 0) {
        return {
          spell,
          eligible: false,
          reason: 'This character has no spellcasting class (the DM can grant the spell)',
        };
      }
      const classOk = isSpellEligibleForClass(spell, classNames, subclassNames);
      if (!classOk && spell.classes.length === 0) {
        return {
          spell,
          eligible: false,
          reason: 'The import did not say which classes get this spell (the DM can grant it)',
        };
      }
      if (!classOk) {
        return {
          spell,
          eligible: false,
          reason: `${spell.classes.join(', ')} only${spell.subclassAccess?.length ? ` (${spell.subclassAccess.join(', ')})` : ''}`,
        };
      }
      if (enforceLevel && spell.level > 0 && spell.level > maxSpellLevel) {
        return {
          spell,
          eligible: false,
          reason: `Requires a Lv ${spell.level} Spell Slot (character maximum: Lv ${maxSpellLevel})`,
        };
      }
      return { spell, eligible: true };
    });
}

const EXTRA_KEYS = [
  'damageTypes', 'damageAddsMod', 'hitCondition', 'attacks', 'attacksPerSlot', 'cantripBeams', 'tempHp', 'tempHpPerSlot', 'ignoresCover', 'options',
] as const satisfies readonly (keyof SpellExtras)[];

const spellExtrasOf = (spell: SpellExtras): SpellExtras =>
  Object.fromEntries(EXTRA_KEYS.filter((k) => spell[k] !== undefined).map((k) => [k, spell[k]]));

export function spellToActorEntry(
  spell: Spell5e,
  options: { prepared?: boolean; grantedByDm?: boolean; freeUsesMax?: number } = {}
): ActorSpellEntry {
  return {
    spellId: spell.id,
    name: spell.name,
    level: spell.level,
    school: spell.school,
    castingTime: spell.castingTime,
    range: spell.range,
    concentration: spell.concentration,
    ritual: spell.ritual,
    prepared: options.prepared ?? true,
    grantedByDm: options.grantedByDm,
    freeUsesMax: options.freeUsesMax,
    freeUsesCurrent: options.freeUsesMax,
    attackType: spell.attackType,
    saveAbility: spell.saveAbility,
    halfOnSave: spell.halfOnSave,
    damageDice: spell.damageDice,
    damageType: spell.damageType,
    healDice: spell.healDice,
    healAddsMod: spell.healAddsMod,
    upcastDice: spell.upcastDice,
    upcastEvery: spell.upcastEvery,
    cantripDice: spell.cantripDice,
    ...spellExtrasOf(spell),
    aoe: spell.aoe,
    conditionOnFail: spell.conditionOnFail,
    conditionDuration: spell.conditionDuration,
    autoTriggers: spell.autoTriggers,
    grantsEffect: spell.grantsEffect,
    grantsAuraOrZone: spell.grantsAuraOrZone,
    description: spell.description,
  };
}

/**
 * DM Override: Grants ANY spell to an actor regardless of class or spell level!
 */
export function grantSpellAsDm(
  actor: ActorSheet,
  spell: Spell5e,
  options: { alwaysPrepared?: boolean; freeUsesMax?: number } = {}
): ActorSheet {
  const existing = actor.spells.find((s) => s.spellId === spell.id || s.name.toLowerCase() === spell.name.toLowerCase());
  if (existing) {
    return {
      ...actor,
      spells: actor.spells.map((s) =>
        s.spellId === existing.spellId
          ? {
              ...s,
              prepared: options.alwaysPrepared ?? true,
              grantedByDm: true,
              freeUsesMax: options.freeUsesMax ?? s.freeUsesMax,
              freeUsesCurrent: options.freeUsesMax ?? s.freeUsesCurrent,
            }
          : s
      ),
      updatedAt: Date.now(),
    };
  }
  return {
    ...actor,
    spells: [
      ...actor.spells,
      spellToActorEntry(spell, {
        prepared: options.alwaysPrepared ?? true,
        grantedByDm: true,
        freeUsesMax: options.freeUsesMax,
      }),
    ],
    updatedAt: Date.now(),
  };
}

export function scaleCantripDiceForLevel(diceExpr: string, totalLevel: number): string {
  const m = diceExpr.trim().match(/^(\d+)d(\d+)(.*)$/i);
  if (!m) return diceExpr;
  const multiplier = totalLevel >= 17 ? 4 : totalLevel >= 11 ? 3 : totalLevel >= 5 ? 2 : 1;
  return `${multiplier}d${m[2]}${m[3] || ''}`;
}

/** Damage dice of a cantrip at a character level, from its own table when it has one. */
export function cantripDiceAtLevel(
  spell: Pick<ActorSpellEntry, 'damageDice' | 'cantripDice'>,
  totalLevel: number
): string | undefined {
  if (!spell.damageDice) return undefined;
  const steps = Object.keys(spell.cantripDice || {}).map(Number).filter((l) => l <= totalLevel);
  return steps.length > 0 ? spell.cantripDice![Math.max(...steps)] : scaleCantripDiceForLevel(spell.damageDice, totalLevel);
}

/** Spell text with a cantrip's damage dice as they are at this character level. */
export function describeSpell(spell: ActorSpellEntry, totalLevel: number): string {
  const dice = spell.level === 0 ? cantripDiceAtLevel(spell, totalLevel) : undefined;
  const die = dice?.match(/^\d+(d\d+)/)?.[1];
  return dice && die ? spell.description.replace(new RegExp(`\\b\\d+${die}\\b`), dice) : spell.description;
}
