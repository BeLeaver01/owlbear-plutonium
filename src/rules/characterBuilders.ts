import type {
  AbilityScores,
  ActorSheet,
  Background5e,
  Class5e,
  Feat5e,
  Item5e,
  Monster5e,
  Race5e,
  Spell5e,
} from '../types/dnd';
import {
  calculateMaxHpForClass,
  proficiencyBonusForLevel,
} from '../rules/actorMath';
import { getSpellSlotsForClassLevels, spellToActorEntry } from '../rules/spellClassRules';
import { applyFeatToActor } from '../rules/featPrereqRules';
import { item5eToInventory, recalculateActorAc } from '../rules/inventoryEngine';

export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];

export const POINT_BUY_COSTS: Record<number, number> = {
  8: 0,
  9: 1,
  10: 2,
  11: 3,
  12: 4,
  13: 5,
  14: 7,
  15: 9,
};

export function calculatePointBuySpent(scores: AbilityScores): number {
  return Object.values(scores).reduce((sum, val) => {
    const clamped = Math.max(8, Math.min(15, val));
    return sum + (POINT_BUY_COSTS[clamped] ?? 0);
  }, 0);
}

export function monsterToActorSheet(
  monster: Monster5e,
  options: { hpOverride?: number; nameOverride?: string; ownerPlayerId?: string } = {}
): ActorSheet {
  const maxHp = options.hpOverride ?? monster.hp;
  return {
    id: `actor-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: options.nameOverride || monster.name,
    kind: 'npc',
    ownerPlayerId: options.ownerPlayerId,
    size: monster.size,
    type: monster.type,
    alignment: monster.alignment,
    sourceRef: `${monster.name} (${monster.source})`,
    edition: monster.edition,
    level: Math.max(1, Math.round(Number(monster.cr.includes('/') ? 1 : monster.cr) || 1)),
    cr: monster.cr,
    classes: [],
    speed: monster.speed,
    senses: monster.senses,
    languages: monster.languages,
    abilities: { ...monster.abilities },
    hp: maxHp,
    maxHp,
    tempHp: 0,
    ac: monster.ac,
    acBaseOverride: monster.ac,
    proficiencyBonus: 2,
    saveProficiencies: [],
    skillProficiencies: [],
    skillExpertise: [],
    saveBonuses: monster.saves,
    skillBonuses: monster.skills,
    resist: monster.resist ? [...monster.resist] : [],
    immune: monster.immune ? [...monster.immune] : [],
    vulnerable: monster.vulnerable ? [...monster.vulnerable] : [],
    conditionImmune: monster.conditionImmune ? [...monster.conditionImmune] : [],
    hitDice: { die: 8, max: 1, current: 1 },
    deathSaves: { successes: 0, failures: 0 },
    actions: [
      ...(monster.traits || []),
      ...(monster.actions || []),
      ...(monster.bonusActions || []),
      ...(monster.reactions || []),
      ...(monster.legendaryActions || []),
    ].map((a) => ({ ...a, uses: a.uses ? { ...a.uses } : undefined })),
    spells: [],
    spellcastingAbility: monster.spellcasting?.ability,
    spellSlots: [],
    feats: [],
    inventory: [],
    currency: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
    activeEffects: [],
    conditions: [],
    legendaryMax: monster.legendaryMax,
    legendaryCurrent: monster.legendaryMax,
    tokenUrl: monster.tokenUrl,
    updatedAt: Date.now(),
  };
}

export function applyPolymorph(
  actor: ActorSheet,
  form: Monster5e,
  mode: 'wild_shape' | 'polymorph' | 'custom'
): ActorSheet {
  const backup = actor.polymorph ?? {
    originalName: actor.name,
    originalAc: actor.ac,
    originalHp: actor.hp,
    originalMaxHp: actor.maxHp,
    originalTempHp: actor.tempHp,
    originalSize: actor.size,
    originalAbilities: { ...actor.abilities },
    originalActions: [...actor.actions],
    originalSpeed: actor.speed,
    mode,
    formName: form.name,
    formTokenUrl: form.tokenUrl,
  };

  const nextAbilities: AbilityScores =
    mode === 'wild_shape'
      ? {
          str: form.abilities.str,
          dex: form.abilities.dex,
          con: form.abilities.con,
          int: actor.abilities.int,
          wis: actor.abilities.wis,
          cha: actor.abilities.cha,
        }
      : { ...form.abilities };

  return {
    ...actor,
    name: `${backup.originalName} (${form.name})`,
    size: form.size,
    ac: form.ac,
    acBaseOverride: form.ac,
    hp: form.hp,
    maxHp: form.hp,
    tempHp: 0,
    speed: form.speed,
    abilities: nextAbilities,
    actions: form.actions.map((a) => ({ ...a })),
    polymorph: { ...backup, mode, formName: form.name },
    updatedAt: Date.now(),
  };
}

export function restoreTransformation(actor: ActorSheet): ActorSheet {
  if (!actor.polymorph) return actor;
  const p = actor.polymorph;
  // Carry over excess damage if form dropped below 0 (handled as caller passes damage or keeps original HP)
  return {
    ...actor,
    name: p.originalName,
    size: p.originalSize,
    ac: p.originalAc,
    acBaseOverride: actor.kind === 'npc' ? p.originalAc : undefined,
    hp: p.originalHp,
    maxHp: p.originalMaxHp,
    tempHp: p.originalTempHp,
    speed: p.originalSpeed,
    abilities: { ...p.originalAbilities },
    actions: [...p.originalActions],
    polymorph: undefined,
    updatedAt: Date.now(),
  };
}

export interface BuildCharacterInput {
  name: string;
  level: number;
  classDef: Class5e;
  subclassName?: string;
  raceDef: Race5e;
  bgDef: Background5e;
  abilities: AbilityScores;
  selectedSpellDefs: Spell5e[];
  selectedFeatDefs: Feat5e[];
  selectedItemDefs: Item5e[];
  startingGoldGp: number;
  ownerPlayerId?: string;
  edition: '2014' | '2024';
}

export function buildCharacterFromWizard(input: BuildCharacterInput): ActorSheet {
  const pb = proficiencyBonusForLevel(input.level);
  const maxHp = calculateMaxHpForClass(input.classDef.hitDie, input.level, input.abilities.con);
  const classes = [
    {
      className: input.classDef.className,
      level: input.level,
      subclass: input.subclassName,
      hitDie: input.classDef.hitDie,
    },
  ];
  const spellSlots = getSpellSlotsForClassLevels(classes);
  const skills = Array.from(new Set([...input.bgDef.skills]));

  let actor: ActorSheet = {
    id: `pc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: input.name.trim() || 'New Hero',
    kind: 'pc',
    ownerPlayerId: input.ownerPlayerId,
    size: input.raceDef.size,
    type: 'Humanoid',
    alignment: 'Neutral Good',
    edition: input.edition,
    level: input.level,
    classes,
    race: input.raceDef.name,
    background: input.bgDef.name,
    speed: `${input.raceDef.speed} ft`,
    senses: input.raceDef.darkvision ? `Darkvision ${input.raceDef.darkvision} ft` : undefined,
    languages: input.raceDef.languages.join(', '),
    abilities: { ...input.abilities },
    hp: maxHp,
    maxHp,
    tempHp: 0,
    ac: 10,
    proficiencyBonus: pb,
    saveProficiencies: [...input.classDef.savingThrows],
    skillProficiencies: skills,
    skillExpertise: [],
    resist: [],
    immune: [],
    vulnerable: [],
    conditionImmune: [],
    hitDice: { die: input.classDef.hitDie, max: input.level, current: input.level },
    deathSaves: { successes: 0, failures: 0 },
    actions: input.classDef.features
      .filter((f) => f.level <= input.level)
      .map((f, idx) => ({
        id: `feat-act-${idx}`,
        name: f.name,
        category: 'trait' as const,
        description: f.description,
      })),
    spells: input.selectedSpellDefs.map((s) => spellToActorEntry(s, { prepared: true })),
    spellcastingAbility: input.classDef.spellcastingAbility,
    spellSlots,
    feats: [],
    inventory: input.selectedItemDefs.map((it) =>
      item5eToInventory(it, 1, {
        equipped: Boolean(it.weapon || it.armor),
      })
    ),
    currency: { pp: 0, gp: input.startingGoldGp, ep: 0, sp: 0, cp: 0 },
    activeEffects: [],
    conditions: [],
    updatedAt: Date.now(),
  };

  for (const f of input.selectedFeatDefs) {
    actor = applyFeatToActor(actor, f);
  }

  return {
    ...actor,
    ac: recalculateActorAc(actor),
  };
}
