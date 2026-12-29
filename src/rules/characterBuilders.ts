import type {
  AbilityScores,
  ActorSheet,
  ActorSpellEntry,
  Background5e,
  Class5e,
  Feat5e,
  Item5e,
  Monster5e,
  Race5e,
  SkillKey,
  Spell5e,
} from '../types/dnd';
import {
  abilityMod,
  calculateMaxHpForClass,
  crValue,
  proficiencyBonusForLevel,
} from '../rules/actorMath';
import { cantripDiceAtLevel, getSpellSlotsForClassLevels, spellToActorEntry } from '../rules/spellClassRules';
import { applyFeatToActor } from '../rules/featPrereqRules';
import { item5eToInventory, recalculateActorAc } from '../rules/inventoryEngine';
import { SRD_SPELLS } from '../data/srd/spells';
import { enrichClassAutomation } from '../data/automationParsers';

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
  options: {
    hpOverride?: number;
    nameOverride?: string;
    ownerPlayerId?: string;
    /** Imported spells, so a monster can cast spells that are not in the starter set. */
    spellDefs?: Spell5e[];
  } = {}
): ActorSheet {
  const maxHp = options.hpOverride ?? monster.hp;
  const magic = monster.spellcasting;
  const spellPool = [...(options.spellDefs || []), ...SRD_SPELLS];
  const spells = (magic?.spells || []).flatMap((spellName) => {
    const wanted = spellPool.filter((s) => s.name.toLowerCase() === spellName.toLowerCase());
    const def = wanted.find((s) => s.edition === monster.edition) || wanted[0];
    if (!def) return [];
    const uses = magic?.dailyUses?.[spellName.toLowerCase()];
    return [
      {
        ...spellToActorEntry(def, { prepared: true, freeUsesMax: uses }),
        atWill: !uses && !magic?.slots && def.level > 0 ? true : undefined,
      },
    ];
  });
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
    proficiencyBonus: proficiencyBonusForLevel(monster.cr.includes('/') ? 1 : Number(monster.cr) || 1),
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
    spells,
    spellcastingAbility: magic?.ability,
    spellDcOverride: magic?.dc,
    spellAttackOverride: magic?.attackBonus,
    spellSlots: Object.entries(magic?.slots || {}).map(([level, max]) => ({ level: Number(level), max, current: max })),
    feats: [],
    inventory: [],
    currency: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
    activeEffects: [],
    conditions: [],
    legendaryMax: monster.legendaryMax,
    legendaryCurrent: monster.legendaryMax,
    resources: (() => {
      const lrTrait = (monster.traits || []).find((t) => /legendary resistance/i.test(t.name));
      if (!lrTrait) return [];
      const m = lrTrait.name.match(/(\d+)\s*\/\s*day/i);
      const max = lrTrait.uses?.max ?? (m ? Number(m[1]) : 3);
      return [
        {
          id: 'res-legendary_resistance',
          name: 'Legendary Resistance',
          source: 'Boss Trait',
          current: max,
          max,
          reset: 'long_rest' as const,
        },
      ];
    })(),
    tokenUrl: monster.tokenUrl,
    updatedAt: Date.now(),
  };
}

/** Whether a druid of this level may take the form: Challenge Rating 1/4, 1/2 from level 4, 1 from level 8, and flying from level 8. */
export function isWildShapeForm(actor: ActorSheet, form: Pick<Monster5e, 'cr' | 'speed' | 'type'>): boolean {
  const level = actor.classes.find((c) => c.className === 'Druid')?.level ?? 0;
  if (!form.type.toLowerCase().includes('beast')) return false;
  if (crValue(String(form.cr)) > (level >= 8 ? 1 : level >= 4 ? 0.5 : 0.25)) return false;
  if (level < 8 && /fly/i.test(form.speed)) return false;
  return !(actor.edition === '2014' && level < 4 && /swim/i.test(form.speed));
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
  const is2024 = actor.edition === '2024';
  const hpModel = is2024 && mode === 'wild_shape' ? 'own' : is2024 && mode === 'polymorph' ? 'temp' : 'form';
  const druid = actor.classes.find((c) => c.className === 'Druid');
  const wildShapeTempHp = (druid?.level ?? actor.level) * (/moon/i.test(druid?.subclass || '') ? 3 : 1);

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
    hp: hpModel === 'form' ? form.hp : actor.hp,
    maxHp: hpModel === 'form' ? form.hp : actor.maxHp,
    tempHp: hpModel === 'form' ? 0 : Math.max(actor.tempHp, hpModel === 'own' ? wildShapeTempHp : form.hp),
    speed: form.speed,
    abilities: nextAbilities,
    actions: form.actions.map((a) => ({ ...a })),
    polymorph: { ...backup, mode, formName: form.name, hpModel },
    updatedAt: Date.now(),
  };
}

export function restoreTransformation(actor: ActorSheet): ActorSheet {
  if (!actor.polymorph) return actor;
  const p = actor.polymorph;
  const ownHp = Boolean(p.hpModel && p.hpModel !== 'form');
  return {
    ...actor,
    name: p.originalName,
    size: p.originalSize,
    ac: p.originalAc,
    acBaseOverride: actor.kind === 'npc' ? p.originalAc : undefined,
    hp: ownHp ? Math.min(actor.hp, p.originalMaxHp) : p.originalHp,
    maxHp: p.originalMaxHp,
    tempHp: p.hpModel === 'temp' ? 0 : ownHp ? actor.tempHp : p.originalTempHp,
    speed: p.originalSpeed,
    abilities: { ...p.originalAbilities },
    actions: [...p.originalActions],
    polymorph: undefined,
    updatedAt: Date.now(),
  };
}

import type { ActiveEffect, CombatToggleOption, DamageType, MonsterAction, ResourcePool } from '../types/dnd';

export function getDragonbornBreathDice(level: number, edition: '2014' | '2024' | 'homebrew'): string {
  if (edition === '2024') {
    if (level >= 17) return '4d10';
    if (level >= 11) return '3d10';
    if (level >= 5) return '2d10';
    return '1d10';
  }
  if (level >= 16) return '5d6';
  if (level >= 11) return '4d6';
  if (level >= 6) return '3d6';
  return '2d6';
}

/**
 * Applies a Race5e / Species5e and optional ancestry choice onto an ActorSheet:
 * merges resistances, creates a Species ActiveEffect for passive modifiers,
 * adds scaled ResourcePools (PB/LR, SR, LR), adds Breath Weapon / Healing Hands /
 * Adrenaline Rush actions, grants innate spells meeting level requirement, and adds HP/Lv.
 */
export function applySpeciesToActor(
  actor: ActorSheet,
  raceDef: Race5e,
  ancestryId?: string
): ActorSheet {
  const chosenAncestry =
    (ancestryId && raceDef.ancestryChoices?.find((c) => c.id === ancestryId)) ||
    raceDef.ancestryChoices?.[0];

  const resists = new Set<DamageType>(actor.resist || []);
  for (const r of raceDef.resist || []) resists.add(r);
  if (chosenAncestry?.resist) resists.add(chosenAncestry.resist);

  const mods = [...(raceDef.modifiers || []), ...(chosenAncestry?.modifiers || [])];
  const nextActiveEffects: ActiveEffect[] = actor.activeEffects.filter(
    (e) => e.id !== 'eff-species-traits'
  );
  if (mods.length > 0) {
    nextActiveEffects.push({
      id: 'eff-species-traits',
      name: `Species: ${raceDef.name}${chosenAncestry ? ` (${chosenAncestry.label.split(' ')[0]})` : ''}`,
      source: raceDef.source,
      enabled: true,
      modifiers: mods,
    });
  }

  let nextMaxHp = actor.maxHp;
  let nextHp = actor.hp;
  const hpPerLvlMod = mods.find((m) => m.target === 'hp_max_per_level');
  if (hpPerLvlMod && typeof hpPerLvlMod.value === 'number') {
    const bonus = hpPerLvlMod.value * actor.level;
    nextMaxHp += bonus;
    nextHp += bonus;
  }

  const speedBonus = mods
    .filter((m) => m.target === 'speed' && typeof m.value === 'number')
    .reduce((s, m) => s + Number(m.value), 0);
  const nextSpeed = `${raceDef.speed + speedBonus} ft`;

  const nextResources: ResourcePool[] = [...(actor.resources || [])];
  const rawResources = [
    ...(raceDef.resources || []),
    ...(chosenAncestry?.resource ? [chosenAncestry.resource] : []),
  ];
  for (const r of rawResources) {
    if (!nextResources.some((x) => x.id === r.id)) {
      const max = r.scaleWithPb ? Math.max(1, actor.proficiencyBonus) : r.max;
      nextResources.push({ ...r, max, current: max });
    }
  }

  const nextActions: MonsterAction[] = [...actor.actions];
  const conMod = abilityMod(actor.abilities.con);
  const speciesDc = 8 + conMod + actor.proficiencyBonus;
  const rawActions = [
    ...(raceDef.grantsActions || []),
    ...(chosenAncestry?.grantsAction ? [chosenAncestry.grantsAction] : []),
  ];
  for (const act of rawActions) {
    const resolved: MonsterAction = {
      ...act,
      saveDc: act.saveAbility ? speciesDc : act.saveDc,
      healDice: act.healDice === 'PBd4' ? `${actor.proficiencyBonus}d4` : act.healDice,
      tempHpDice: act.tempHpDice === 'PB' ? String(actor.proficiencyBonus) : act.tempHpDice,
    };
    if (!nextActions.some((a) => a.id === resolved.id)) nextActions.push(resolved);
  }

  // Synthesize Dragonborn Breath Weapon from chosen ancestry
  if (chosenAncestry?.breathShape && chosenAncestry.resist && raceDef.name.toLowerCase().includes('dragonborn')) {
    const dice = getDragonbornBreathDice(actor.level, raceDef.edition);
    const shape = chosenAncestry.breathShape;
    const sizeFt = chosenAncestry.breathSizeFt || (shape === 'line' ? 30 : 15);
    const dmgType = chosenAncestry.resist;
    const breathAction: MonsterAction = {
      id: 'sp-breath-weapon',
      name: `Breath Weapon (${dmgType.charAt(0).toUpperCase() + dmgType.slice(1)})`,
      category: 'action',
      resourceId: 'res-breath_weapon',
      damageDice: dice,
      damageType: dmgType,
      saveAbility: 'dex',
      saveDc: speciesDc,
      halfOnSave: true,
      aoe: { shape, sizeFt },
      description: `Exhale ${dmgType} in a ${sizeFt}-ft ${shape} (${dice} ${dmgType}, DC ${speciesDc} DEX Save, Half on Save)`,
    };
    if (!nextActions.some((a) => a.id === breathAction.id)) nextActions.push(breathAction);
  }

  const nextSpells = [...actor.spells];
  const spellGrants = [
    ...(raceDef.grantsSpells || []),
    ...(chosenAncestry?.innateSpells || []),
  ];
  for (const sg of spellGrants) {
    if (actor.level < sg.minLevel) continue;
    const spDef = SRD_SPELLS.find((s) => s.name.toLowerCase() === sg.name.toLowerCase());
    if (spDef && !nextSpells.some((s) => s.name.toLowerCase() === spDef.name.toLowerCase())) {
      nextSpells.push(
        spellToActorEntry(spDef, {
          prepared: true,
          freeUsesMax: sg.freeUsesPerLr,
        })
      );
    }
  }

  const nextToggles: CombatToggleOption[] = [...(actor.combatToggles || [])];

  return {
    ...actor,
    race: raceDef.name,
    raceId: raceDef.id,
    speciesAncestry: chosenAncestry?.id,
    speed: nextSpeed,
    senses: raceDef.darkvision ? `Darkvision ${raceDef.darkvision} ft` : actor.senses,
    resist: Array.from(resists),
    maxHp: nextMaxHp,
    hp: nextHp,
    activeEffects: nextActiveEffects,
    resources: nextResources,
    actions: nextActions,
    spells: nextSpells,
    combatToggles: nextToggles,
    updatedAt: Date.now(),
  };
}

export interface BuildCharacterInput {
  name: string;
  level: number;
  classDef: Class5e;
  subclassName?: string;
  raceDef: Race5e;
  speciesAncestry?: string;
  bgDef: Background5e;
  abilities: AbilityScores;
  selectedSpellDefs: Spell5e[];
  selectedFeatDefs: Feat5e[];
  selectedItemDefs: Item5e[];
  startingGoldGp: number;
  /** Skills the player picked from the class and background lists. */
  chosenSkills?: SkillKey[];
  ownerPlayerId?: string;
  edition: '2014' | '2024';
}

/** Uses of a class feature at a class level: 0 before it is gained, undefined when it does not grow by level. */
function classResourceMax(
  id: string,
  className: string,
  level: number,
  rules2024: boolean,
  chaMod: number
): number | undefined {
  const byLevel = (...steps: [number, number][]) => steps.reduce((max, [from, uses]) => (level >= from ? uses : max), 0);
  switch (id) {
    case 'res-rage':
      return byLevel([1, 2], [3, 3], [6, 4], [12, 5], [17, 6]);
    case 'res-ki-points':
    case 'res-sorcery-points':
      return level >= 2 ? level : 0;
    case 'res-lay-on-hands':
      return level * 5;
    case 'res-channel-divinity':
      if (className === 'paladin') return rules2024 ? byLevel([3, 2], [11, 3]) : byLevel([3, 1]);
      return rules2024 ? byLevel([2, 2], [6, 3], [18, 4]) : byLevel([2, 1], [6, 2], [18, 3]);
    case 'res-wild-shape':
      return rules2024 ? byLevel([2, 2], [6, 3], [17, 4]) : byLevel([2, 2]);
    case 'res-action-surge':
      return byLevel([2, 1], [17, 2]);
    case 'res-superiority-dice':
      return byLevel([3, 4], [7, 5], [15, 6]);
    case 'res-bardic-insp':
      return Math.max(1, chaMod);
    default:
      return undefined;
  }
}

export function applyClassAndSubclassToActor(
  actor: ActorSheet,
  classDef: Class5e,
  subclassName?: string
): ActorSheet {
  const enriched = enrichClassAutomation(classDef);
  const clsLower = enriched.className.toLowerCase();
  const chosenSub = subclassName
    ? enriched.subclasses.find((sc) => sc.name.toLowerCase() === subclassName.toLowerCase())
    : undefined;

  // Class features grow with the level in that class, not with the character's total level.
  const classLevel = actor.classes.find((c) => c.className === enriched.className)?.level ?? actor.level;
  const rules2024 = actor.edition === '2024';

  const nextResources: ResourcePool[] = [...(actor.resources || [])];
  const rawResources = [...(enriched.resources || []), ...(chosenSub?.resources || [])];
  for (const r of rawResources) {
    const scaled = classResourceMax(r.id, clsLower, classLevel, rules2024, abilityMod(actor.abilities.cha));
    if (scaled === 0) continue;
    const max = scaled ?? (r.scaleWithPb ? Math.max(1, actor.proficiencyBonus) : r.max);
    const at = nextResources.findIndex((x) => x.id === r.id);
    if (at < 0) nextResources.push({ ...r, max, current: max });
    else if (max > nextResources[at].max) {
      // What was already spent stays spent
      const had = nextResources[at];
      nextResources[at] = { ...had, max, current: had.current + (max - had.max) };
    }
  }

  const nextToggles: CombatToggleOption[] = [...(actor.combatToggles || [])];
  const rawToggles = [...(enriched.toggles || []), ...(chosenSub?.toggles || [])];
  for (const tg of rawToggles) {
    let { label, damageDice } = tg;
    if (tg.kind === 'sneak_attack') {
      damageDice = `${Math.ceil(classLevel / 2)}d6`;
      label = `Sneak Attack (+${damageDice})`;
    }
    const at = nextToggles.findIndex((x) => x.id === tg.id);
    if (at < 0) nextToggles.push({ ...tg, label, damageDice, enabled: false });
    else if (tg.kind === 'sneak_attack') nextToggles[at] = { ...nextToggles[at], label, damageDice };
  }

  const nextActions: MonsterAction[] = [...actor.actions];
  const rawActions = [...(enriched.grantsActions || []), ...(chosenSub?.grantsActions || [])];
  for (const act of rawActions) {
    const healDice = act.id === 'cls-second-wind' ? `1d10+${classLevel}` : act.healDice;
    const at = nextActions.findIndex((a) => a.id === act.id);
    if (at < 0) nextActions.push({ ...act, healDice });
    else if (act.id === 'cls-second-wind') nextActions[at] = { ...nextActions[at], healDice };
  }

  const classMods = [...(enriched.modifiers || []), ...(chosenSub?.modifiers || [])];
  // The first class keeps the plain id; a multiclass adds its own effect next to it.
  const isFirstClass = !actor.classes[0] || actor.classes[0].className === enriched.className;
  const traitsId = isFirstClass ? 'eff-class-traits' : `eff-class-traits-${clsLower}`;
  const nextActiveEffects: ActiveEffect[] = actor.activeEffects.filter((e) => e.id !== traitsId);
  if (classMods.length > 0) {
    nextActiveEffects.push({
      id: traitsId,
      name: `Class: ${enriched.className}${chosenSub ? ` (${chosenSub.name})` : ''}`,
      source: enriched.source,
      enabled: true,
      modifiers: classMods,
    });
  }

  return {
    ...actor,
    resources: nextResources,
    combatToggles: nextToggles,
    actions: nextActions,
    activeEffects: nextActiveEffects,
    updatedAt: Date.now(),
  };
}

const withCantripDice = (spell: ActorSpellEntry, level: number): ActorSpellEntry =>
  spell.level === 0 && spell.damageDice ? { ...spell, damageDice: cantripDiceAtLevel(spell, level) } : spell;

export function buildCharacterFromWizard(input: BuildCharacterInput): ActorSheet {
  const pb = proficiencyBonusForLevel(input.level);
  const maxHp = calculateMaxHpForClass(input.classDef.hitDie, input.level, input.abilities.con);
  const classes = [
    {
      className: input.classDef.className,
      level: input.level,
      subclass: input.subclassName,
      hitDie: input.classDef.hitDie,
      spellcastingType: input.classDef.spellcastingType,
    },
  ];
  const spellSlots = getSpellSlotsForClassLevels(classes);
  const skills = Array.from(new Set([...input.bgDef.skills, ...(input.raceDef.skills || []), ...(input.chosenSkills || [])]));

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
    raceId: input.raceDef.id,
    speciesAncestry: input.speciesAncestry,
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
    inventory: input.selectedItemDefs.map((it) => {
      const isMartial2024 =
        input.edition === '2024' &&
        ['Fighter', 'Barbarian', 'Paladin', 'Ranger', 'Rogue'].includes(input.classDef.className);
      const inv = item5eToInventory(it, 1, {
        equipped: Boolean(it.weapon || it.armor),
      });
      return inv.weapon && isMartial2024 ? { ...inv, mastered: true } : inv;
    }),
    currency: { pp: 0, gp: input.startingGoldGp, ep: 0, sp: 0, cp: 0 },
    activeEffects: [],
    resources: [],
    combatToggles: [],
    conditions: [],
    updatedAt: Date.now(),
  };

  actor = applySpeciesToActor(actor, input.raceDef, input.speciesAncestry);
  actor = applyClassAndSubclassToActor(actor, input.classDef, input.subclassName);

  for (const f of input.selectedFeatDefs) {
    actor = applyFeatToActor(actor, f);
  }

  return {
    ...actor,
    spells: actor.spells.map((s) => withCantripDice(s, input.level)),
    ac: recalculateActorAc(actor),
  };
}
