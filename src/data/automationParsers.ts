import type {
  ActiveEffectModifier,
  BuffPreset,
  CombatToggleOption,
  ConditionalTargetBonus,
  Class5e,
  DamageType,
  Feat5e,
  FeatPrerequisite,
  Item5e,
  MonsterAction,
  OptionalFeature5e,
  Race5e,
  ResourcePool,
  Spell5e,
  SpellEffectGrant,
  SpeciesSpellGrant,
  WeaponMasteryType,
} from '../types/dnd';

import { readSpell } from './spellReader';
import { plain5eText } from './tagParser';

const DAMAGE_TYPES: DamageType[] = [
  'acid',
  'bludgeoning',
  'cold',
  'fire',
  'force',
  'lightning',
  'necrotic',
  'piercing',
  'poison',
  'psychic',
  'radiant',
  'slashing',
  'thunder',
];

function extractResistances(text: string): DamageType[] {
  const found = new Set<DamageType>();
  const m = text.match(/resistance to ([^.;]+)/i);
  if (m) {
    const seg = m[1].toLowerCase();
    for (const dt of DAMAGE_TYPES) {
      if (seg.includes(dt)) found.add(dt);
    }
  }
  return Array.from(found);
}

/**
 * Class features often grant resistance only for a while ("While raging, you have Resistance to…").
 * Only text with no timing or cost words becomes a permanent resistance.
 */
function extractLastingResistances(featureName: string, text: string): DamageType[] {
  const conditional =
    /\b(while|when|whenever|until|unless|choose|chosen|reaction|bonus action|magic action|for \d+ (?:minute|hour|round)s?|use this|expend|spend|rage|raging)\b/i;
  return conditional.test(`${featureName} ${text}`) ? [] : extractResistances(text);
}

function mergeModifiers(
  base: ActiveEffectModifier[] | undefined,
  extra: ActiveEffectModifier[]
): ActiveEffectModifier[] | undefined {
  if ((!base || base.length === 0) && extra.length === 0) return undefined;
  const out = [...(base || [])];
  for (const mod of extra) {
    if (!out.some((o) => o.target === mod.target && String(o.value) === String(mod.value))) {
      out.push(mod);
    }
  }
  return out;
}

function mergeResources(
  base: Omit<ResourcePool, 'current'>[] | undefined,
  extra: Omit<ResourcePool, 'current'>[]
): Omit<ResourcePool, 'current'>[] | undefined {
  if ((!base || base.length === 0) && extra.length === 0) return undefined;
  const out = [...(base || [])];
  for (const r of extra) {
    if (!out.some((o) => o.id === r.id)) out.push(r);
  }
  return out;
}

function mergeToggles(
  base: Omit<CombatToggleOption, 'enabled'>[] | undefined,
  extra: Omit<CombatToggleOption, 'enabled'>[]
): Omit<CombatToggleOption, 'enabled'>[] | undefined {
  if ((!base || base.length === 0) && extra.length === 0) return undefined;
  const out = [...(base || [])];
  for (const t of extra) {
    if (!out.some((o) => o.id === t.id)) out.push(t);
  }
  return out;
}

/**
 * Enriches a Race5e / Species5e entity (from Open5e, 5e.tools, or Homebrew) with
 * structured passive modifiers, resistances, darkvision, active species actions,
 * innate spells, and resource pools — preserving any curated fields already present.
 */
export function enrichSpeciesAutomation(race: Race5e, rawText?: string): Race5e {
  const text = plain5eText(`${race.name} ${race.traits.join(' ')} ${race.description} ${rawText || ''}`);
  const lower = text.toLowerCase();
  const is2024 = race.edition === '2024';

  const resists = new Set<DamageType>(race.resist || []);
  for (const dt of extractResistances(text)) resists.add(dt);

  const extraMods: ActiveEffectModifier[] = [];
  const extraResources: Omit<ResourcePool, 'current'>[] = [];
  const extraActions: MonsterAction[] = [...(race.grantsActions || [])];
  const extraSpells: SpeciesSpellGrant[] = [...(race.grantsSpells || [])];
  const traits = [...race.traits];

  let darkvision = race.darkvision;
  if (!darkvision) {
    const dvMatch = text.match(/darkvision[^.\d]{0,30}(\d+)\s*(?:ft|feet|foot)/i);
    if (dvMatch) darkvision = Number(dvMatch[1]);
  }

  // Fey Ancestry / Advantage vs Charmed
  if (/fey ancestry|advantage on saving throws[^.]{0,40}charmed/i.test(lower)) {
    extraMods.push({ target: 'advantage_on', value: 'save_charmed' });
    if (!traits.some((t) => /fey ancestry|charmed/i.test(t))) traits.push('Fey Ancestry (Adv vs Charmed)');
  }

  // Dwarven Resilience / Poison Resist + Adv vs Poison
  if (/dwarven resilience|advantage on saving throws[^.]{0,40}poison/i.test(lower)) {
    resists.add('poison');
    extraMods.push({ target: 'advantage_on', value: 'save_poison' });
  }

  // Dwarven Toughness (+1 HP/Lv)
  if (/dwarven toughness|hit point maximum increases by 1/i.test(lower)) {
    extraMods.push({ target: 'hp_max_per_level', value: 1 });
  }

  // Brave (Adv vs Frightened)
  if (/\bbrave\b|advantage on saving throws[^.]{0,40}frightened/i.test(lower)) {
    extraMods.push({ target: 'advantage_on', value: 'save_frightened' });
  }

  // Halfling Lucky (reroll nat 1)
  if (/(?:halfling|\blucky\b)[^.]{0,60}roll a 1/i.test(lower) || race.name.toLowerCase().includes('halfling')) {
    extraMods.push({ target: 'reroll_nat_1', value: 1 });
  }

  // Gnome Cunning (Adv on INT/WIS/CHA saves vs magic)
  if (/gnome cunning|advantage on all intelligence, wisdom, and charisma saving throws against magic/i.test(lower) || race.name.toLowerCase().includes('gnome')) {
    extraMods.push({ target: 'advantage_on', value: 'save_magic_mental' });
  }

  // Relentless Endurance (Orc / Half-Orc)
  if (/relentless endurance|drop to 1 hit point instead/i.test(lower)) {
    extraResources.push({
      id: 'res-relentless_endurance',
      name: 'Relentless Endurance',
      source: `Species: ${race.name}`,
      max: 1,
      reset: 'long_rest',
    });
  }

  // Adrenaline Rush (2024 Orc)
  if (/adrenaline rush/i.test(lower)) {
    extraResources.push({
      id: 'res-adrenaline_rush',
      name: 'Adrenaline Rush',
      source: `Species: ${race.name}`,
      max: 2,
      scaleWithPb: true,
      reset: 'short_rest',
    });
    if (!extraActions.some((a) => a.id === 'sp-adrenaline-rush')) {
      extraActions.push({
        id: 'sp-adrenaline-rush',
        name: 'Adrenaline Rush (Bonus Action)',
        category: 'bonus',
        resourceId: 'res-adrenaline_rush',
        tempHpDice: 'PB',
        description: 'Dash as a Bonus Action and gain Temporary HP equal to your Proficiency Bonus (resets on a Short Rest)',
      });
    }
  }

  // Stone's Endurance (Goliath)
  if (/stone['’]s endurance/i.test(lower)) {
    extraResources.push({
      id: 'res-stones_endurance',
      name: "Stone's Endurance",
      source: `Species: ${race.name}`,
      max: is2024 ? 2 : 1,
      scaleWithPb: is2024,
      reset: is2024 ? 'long_rest' : 'short_rest',
    });
  }

  // Healing Hands (Aasimar)
  if (/healing hands/i.test(lower)) {
    extraResources.push({
      id: 'res-healing_hands',
      name: 'Healing Hands',
      source: `Species: ${race.name}`,
      max: 1,
      reset: 'long_rest',
    });
    if (!extraActions.some((a) => a.id === 'sp-healing-hands')) {
      extraActions.push({
        id: 'sp-healing-hands',
        name: 'Healing Hands',
        category: 'action',
        resourceId: 'res-healing_hands',
        healDice: 'PBd4',
        description: 'Touch a creature to restore HP equal to a number of d4s equal to your Proficiency Bonus (1/Long Rest)',
      });
    }
  }

  // Breath Weapon (Dragonborn) — if not already provided via ancestryChoices or grantsActions
  if (
    /breath weapon/i.test(lower) &&
    !race.ancestryChoices?.some((c) => c.grantsAction) &&
    !extraActions.some((a) => a.name.toLowerCase().includes('breath'))
  ) {
    extraResources.push({
      id: 'res-breath_weapon',
      name: 'Breath Weapon',
      source: `Species: ${race.name}`,
      max: is2024 ? 2 : 1,
      scaleWithPb: is2024,
      reset: is2024 ? 'long_rest' : 'short_rest',
    });
    const bwDmg: DamageType = Array.from(resists)[0] || 'fire';
    extraActions.push({
      id: 'sp-breath-weapon',
      name: `Breath Weapon (${bwDmg})`,
      category: 'action',
      resourceId: 'res-breath_weapon',
      damageDice: is2024 ? '1d10' : '2d6',
      damageType: bwDmg,
      saveAbility: 'dex',
      saveDc: 10, // recalculated with 8 + CON mod + PB in builder
      halfOnSave: true,
      aoe: { shape: 'cone', sizeFt: 15 },
      description: is2024
        ? `Exhale ${bwDmg} in a 15-ft Cone (DC = 8 + CON + PB, Half on Save, Scale 1d10→4d10, PB/LR)`
        : `Exhale ${bwDmg} in a 15-ft Cone (DC = 8 + CON + PB, Half on Save, Scale 2d6→5d6, 1/SR)`,
    });
  }

  // Tiefling innate spells fallback
  if (race.name.toLowerCase().includes('tiefling') && extraSpells.length === 0) {
    extraSpells.push(
      { name: 'Thaumaturgy', minLevel: 1 },
      { name: 'Hellish Rebuke', minLevel: 3, freeUsesPerLr: 1 },
      { name: 'Darkness', minLevel: 5, freeUsesPerLr: 1 }
    );
    resists.add('fire');
  }

  // Harengon Hare-Trigger (+PB to initiative)
  if (/hare-trigger|add your proficiency bonus to your initiative/i.test(lower)) {
    extraMods.push({ target: 'pb_to_initiative', value: 1 });
  }

  // Natural armor (e.g. Tortle AC 17 or Lizardfolk 13 + DEX)
  const natArmorFlat = text.match(/base AC (?:of |is )?(\d{2})\b|armor class is (\d{2})\b/i);
  if (natArmorFlat) {
    const val = Number(natArmorFlat[1] || natArmorFlat[2]);
    if (val >= 12 && val <= 20) extraMods.push({ target: 'ac_set', value: val });
  } else if (/13\s*\+\s*your\s+dexterity\s+modifier/i.test(lower)) {
    extraMods.push({ target: 'ac_set', value: '13+dex' });
  }

  // Condition immunities
  const condImmMatch = text.match(/immune to (?:the )?(blinded|charmed|deafened|frightened|paralyzed|petrified|poisoned|prone|restrained|stunned)\s+condition/i);
  if (condImmMatch) {
    const condName = condImmMatch[1].charAt(0).toUpperCase() + condImmMatch[1].slice(1).toLowerCase();
    extraMods.push({ target: 'condition_immune_add', value: condName });
  }

  // Generic PB-scaled / per-rest species counter (when no curated counter matched)
  if (extraResources.length === 0 && !(race.resources && race.resources.length > 0)) {
    if (/number of times equal to your proficiency bonus/i.test(lower)) {
      const isSr = /short or long rest|short rest/i.test(lower);
      extraResources.push({
        id: `res-sp-${race.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name: `${race.name} Trait`,
        source: `Species: ${race.name}`,
        max: 2,
        scaleWithPb: true,
        reset: isSr ? 'short_rest' : 'long_rest',
      });
    } else {
      const onceMatch = text.match(/once per (short or long rest|short rest|long rest)/i);
      if (onceMatch) {
        const isSr = /short/i.test(onceMatch[1]);
        extraResources.push({
          id: `res-sp-${race.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          name: `${race.name} Trait`,
          source: `Species: ${race.name}`,
          max: 1,
          reset: isSr ? 'short_rest' : 'long_rest',
        });
      }
    }
  }

  return {
    ...race,
    darkvision,
    traits,
    resist: resists.size > 0 ? Array.from(resists) : undefined,
    modifiers: mergeModifiers(race.modifiers, extraMods),
    resources: mergeResources(race.resources, extraResources),
    grantsActions: extraActions.length > 0 ? extraActions : undefined,
    grantsSpells: extraSpells.length > 0 ? extraSpells : undefined,
  };
}

function parseFeatPrerequisiteFromText(text: string): FeatPrerequisite | undefined {
  const clean = text.trim();
  if (!clean) return undefined;
  const out: FeatPrerequisite = { text: clean };

  const lvMatch = clean.match(/level\s+(\d+)/i);
  if (lvMatch) out.minLevel = Number(lvMatch[1]);

  const abMap: Record<string, keyof NonNullable<FeatPrerequisite['abilities']>> = {
    strength: 'str',
    str: 'str',
    dexterity: 'dex',
    dex: 'dex',
    constitution: 'con',
    con: 'con',
    intelligence: 'int',
    int: 'int',
    wisdom: 'wis',
    wis: 'wis',
    charisma: 'cha',
    cha: 'cha',
  };

  const abMatches = Array.from(clean.matchAll(/(strength|dexterity|constitution|intelligence|wisdom|charisma|\bstr\b|\bdex\b|\bcon\b|\bint\b|\bwis\b|\bcha\b)\s*(\d+)\+?(?:\s+or\s+higher)?/gi));
  if (abMatches.length > 0) {
    const isOr = /\bor\b/i.test(clean);
    if (isOr && abMatches.length > 1) {
      out.abilitiesAny = {};
      for (const m of abMatches) {
        const key = abMap[m[1].toLowerCase()];
        if (key) out.abilitiesAny[key] = Number(m[2]);
      }
    } else {
      out.abilities = {};
      for (const m of abMatches) {
        const key = abMap[m[1].toLowerCase()];
        if (key) out.abilities[key] = Number(m[2]);
      }
    }
  }

  if (/spellcasting|pact magic|cast at least one spell/i.test(clean)) {
    out.spellcasting = true;
  }

  const armorMatch = clean.match(/\b(heavy|medium|light)\s+armor/i);
  if (armorMatch) out.armorProficiency = armorMatch[1].toLowerCase();

  return out;
}

/**
 * Enriches a Feat5e with structured prerequisites, passive modifiers,
 * resource pools, and pre-roll combat toggles across 2014 & 2024 rules.
 */
export function enrichFeatAutomation(feat: Feat5e): Feat5e {
  const nameLower = feat.name.toLowerCase();
  const is2024 = feat.edition === '2024';
  const extraMods: ActiveEffectModifier[] = [];
  const extraResources: Omit<ResourcePool, 'current'>[] = [];
  const extraToggles: Omit<CombatToggleOption, 'enabled'>[] = [];
  const grantsSpells = [...(feat.grantsSpells || [])];

  // Parse prerequisite text if missing structured fields
  let prerequisite = feat.prerequisite;
  if (prerequisite?.text && !prerequisite.minLevel && !prerequisite.abilities && !prerequisite.abilitiesAny && !prerequisite.spellcasting && !prerequisite.armorProficiency) {
    const parsed = parseFeatPrerequisiteFromText(prerequisite.text);
    if (parsed) prerequisite = { ...parsed, ...prerequisite, minLevel: parsed.minLevel, abilities: parsed.abilities, abilitiesAny: parsed.abilitiesAny, spellcasting: parsed.spellcasting, armorProficiency: parsed.armorProficiency };
  }

  if (nameLower.includes('alert')) {
    if (is2024) extraMods.push({ target: 'pb_to_initiative', value: 1 });
    else extraMods.push({ target: 'initiative', value: 5 });
  } else if (nameLower.includes('tough')) {
    extraMods.push({ target: 'hp_max_per_level', value: 2 });
  } else if (nameLower.includes('war caster')) {
    extraMods.push({ target: 'concentration_adv', value: 1 });
  } else if (nameLower.includes('elven accuracy')) {
    extraMods.push({ target: 'elven_accuracy', value: 1 });
  } else if (nameLower.includes('heavy armor master')) {
    extraMods.push({ target: 'damage_reduction', value: 3 });
  } else if (nameLower.includes('defense') && feat.featCategory === 'Fighting Style') {
    extraMods.push({ target: 'ac', value: 1 });
  } else if (nameLower.includes('great weapon master')) {
    if (is2024) {
      extraMods.push({ target: 'pb_to_heavy_damage', value: 1 });
    } else {
      extraToggles.push({
        id: 'tog-gwm-2014',
        label: 'GWM (-5/+10)',
        source: feat.name,
        kind: 'gwm_2014',
        attackDelta: -5,
        damageDelta: 10,
      });
    }
  } else if (nameLower.includes('sharpshooter')) {
    if (!is2024 || /-5\s*penalty|\+10\s*bonus/i.test(feat.description)) {
      extraToggles.push({
        id: 'tog-ss-2014',
        label: 'Sharpshooter (-5/+10)',
        source: feat.name,
        kind: 'sharpshooter_2014',
        attackDelta: -5,
        damageDelta: 10,
      });
    }
  } else if (nameLower.includes('lucky')) {
    extraResources.push({
      id: 'res-lucky',
      name: 'Luck Points',
      source: feat.name,
      max: is2024 ? 2 : 3,
      scaleWithPb: is2024,
      reset: 'long_rest',
    });
    extraToggles.push({
      id: 'tog-lucky-adv',
      label: 'Use Lucky (Adv)',
      source: feat.name,
      kind: 'lucky_adv',
      grantsAdvantage: true,
      usesResourceId: 'res-lucky',
      autoResetAfterRoll: true,
    });
  } else if (nameLower.includes('fey touched') && grantsSpells.length === 0) {
    grantsSpells.push('Misty Step', 'Hex');
  } else if (nameLower.includes('shadow touched') && grantsSpells.length === 0) {
    grantsSpells.push('Invisibility', 'Inflict Wounds');
  } else if (nameLower.includes('magic initiate') && grantsSpells.length === 0) {
    grantsSpells.push('Fire Bolt', 'Guidance', 'Shield');
  }

  // Generic feat counter & extra damage dice parsing (for feats from XGE, TCE, FRHoF, AU, etc.)
  const desc = plain5eText(feat.description);
  if (extraResources.length === 0 && !(feat.resources && feat.resources.length > 0)) {
    if (/number of times equal to your proficiency bonus/i.test(desc)) {
      extraResources.push({
        id: `res-ft-${feat.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name: feat.name,
        source: `Feat: ${feat.name}`,
        max: 2,
        scaleWithPb: true,
        reset: /short or long rest|short rest/i.test(desc) ? 'short_rest' : 'long_rest',
      });
    } else {
      const ftRest = desc.match(/(?:once|(\d+)\s+times)\s+(?:per|before you finish a)\s+(short or long rest|short rest|long rest)/i);
      if (ftRest) {
        extraResources.push({
          id: `res-ft-${feat.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          name: feat.name,
          source: `Feat: ${feat.name}`,
          max: ftRest[1] ? Number(ftRest[1]) : 1,
          reset: /short/i.test(ftRest[2]) ? 'short_rest' : 'long_rest',
        });
      }
    }
  }

  if (extraToggles.length === 0 && !(feat.toggles && feat.toggles.length > 0)) {
    const extraDmg = desc.match(/(?:deals?|adds?)\s+an?\s+extra\s+(\d+d\d+)\s+(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\s+damage/i);
    if (extraDmg) {
      extraToggles.push({
        id: `tog-ft-${feat.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        label: `${feat.name} (+${extraDmg[1]})`,
        source: `Feat: ${feat.name}`,
        kind: 'bonus_dice',
        damageDice: extraDmg[1],
        damageType: extraDmg[2].toLowerCase() as DamageType,
        critDoubles: true,
        appliesTo: 'all',
        autoResetAfterRoll: true,
      });
    }
  }

  return {
    ...feat,
    prerequisite,
    modifiers: mergeModifiers(feat.modifiers, extraMods),
    resources: mergeResources(feat.resources, extraResources),
    toggles: mergeToggles(feat.toggles, extraToggles),
    grantsSpells: grantsSpells.length > 0 ? grantsSpells : undefined,
  };
}

/**
 * Enriches an Item5e / Magic Item (from Open5e Vault of Magic, WOTC-SRD, or 5e.tools)
 * with +1/+2/+3 bonuses, AC/Save bonuses, ability-set modifiers, resistances,
 * charges/recharge/linkedSpell, and healing potion dice.
 */
export function enrichMagicItemAutomation(item: Item5e): Item5e {
  const name = item.name;
  const desc = plain5eText(item.description);
  const combined = `${name}\n${desc}`;
  const lowerName = name.toLowerCase();
  const extraMods: ActiveEffectModifier[] = [];

  let weapon = item.weapon ? { ...item.weapon } : undefined;
  let armor = item.armor ? { ...item.armor } : undefined;
  let charges = item.charges ? { ...item.charges } : undefined;
  let consumableEffect = item.consumableEffect ? { ...item.consumableEffect } : undefined;
  let reqAttune = item.reqAttune;

  // +1/+2/+3 bonus from name or description
  const namePlus = name.match(/\+(\d)\b/);
  const plusBonus = namePlus ? Number(namePlus[1]) : undefined;
  if (plusBonus && weapon && !weapon.magicBonus) {
    weapon.magicBonus = plusBonus;
  } else if (plusBonus && armor && !armor.magicBonus) {
    armor.magicBonus = plusBonus;
  } else if (!weapon && !armor) {
    const atkDmgPlus = desc.match(/\+(\d)\s+bonus to attack and damage rolls/i);
    const acOnlyPlus = desc.match(/\+(\d)\s+bonus to AC\b/i);
    const acSavePlus = desc.match(/\+(\d)\s+bonus to AC and saving throws/i);
    if (acSavePlus) {
      const b = Number(acSavePlus[1]);
      extraMods.push({ target: 'ac', value: b }, { target: 'save_bonus', value: b });
    } else if (acOnlyPlus) {
      extraMods.push({ target: 'ac', value: Number(acOnlyPlus[1]) });
    }
    if (atkDmgPlus && item.itemType === 'weapon') {
      extraMods.push({ target: 'attack_bonus', value: Number(atkDmgPlus[1]) });
    }
  }

  // Cloak/Ring of Protection fallback
  if (lowerName.includes('of protection') && !extraMods.some((m) => m.target === 'ac')) {
    extraMods.push({ target: 'ac', value: 1 }, { target: 'save_bonus', value: 1 });
    reqAttune = reqAttune ?? true;
  }

  // Ability-set magic items (Gauntlets of Ogre Power, Belts of Giant Strength, Amulet of Health, Headband of Intellect)
  const giantStrengthTable: Record<string, number> = {
    'hill giant': 21,
    'frost giant': 23,
    'stone giant': 23,
    'fire giant': 25,
    'cloud giant': 27,
    'storm giant': 29,
  };
  for (const [k, score] of Object.entries(giantStrengthTable)) {
    if (lowerName.includes(k)) {
      extraMods.push({ target: 'str_set', value: score });
      reqAttune = true;
    }
  }
  if (lowerName.includes('gauntlets of ogre power')) {
    extraMods.push({ target: 'str_set', value: 19 });
    reqAttune = true;
  } else if (lowerName.includes('headband of intellect')) {
    extraMods.push({ target: 'int_set', value: 19 });
    reqAttune = true;
  } else if (lowerName.includes('amulet of health')) {
    extraMods.push({ target: 'con_set', value: 19 });
    reqAttune = true;
  } else {
    const setMatch = desc.match(/your\s+(strength|dexterity|constitution|intelligence|wisdom|charisma)\s+score\s+is\s+(\d+)/i);
    if (setMatch) {
      const map: Record<string, ActiveEffectModifier['target']> = {
        strength: 'str_set',
        dexterity: 'dex_set',
        constitution: 'con_set',
        intelligence: 'int_set',
        wisdom: 'wis_set',
        charisma: 'cha_set',
      };
      extraMods.push({ target: map[setMatch[1].toLowerCase()], value: Number(setMatch[2]) });
    }
  }

  // Resistance items (e.g., Ring of Fire Resistance)
  for (const dt of extractResistances(combined)) {
    extraMods.push({ target: 'resist_add', value: dt });
  }
  const ringRes = lowerName.match(/(?:ring|armor)\s+of\s+(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)\s+resistance/);
  if (ringRes) {
    extraMods.push({ target: 'resist_add', value: ringRes[1] });
  }

  // Charges + Recharge + Linked Spell
  if (!charges) {
    const chMatch = desc.match(/\bhas\s+(\d+)\s+charges\b/i);
    if (chMatch) {
      const max = Number(chMatch[1]);
      const recMatch = desc.match(/regains?\s+(\d+d\d+(?:\s*\+\s*\d+)?)\s+expended\s+charges?\s+(?:daily\s+)?at\s+(dawn|dusk|midnight)/i);
      const recharge = recMatch ? `${recMatch[1].replace(/\s+/g, '')} ${recMatch[2].toLowerCase()}` : 'dawn';
      const spMatch = desc.match(/cast the\s+([a-z][a-z\s'-]{2,32}?)\s+spell/i);
      charges = {
        max,
        recharge,
        linkedSpell: spMatch ? spMatch[1].replace(/\b\w/g, (c) => c.toUpperCase()).trim() : undefined,
      };
    }
  } else if (!charges.linkedSpell) {
    const spMatch = desc.match(/cast the\s+([a-z][a-z\s'-]{2,32}?)\s+spell/i);
    if (spMatch) {
      charges.linkedSpell = spMatch[1].replace(/\b\w/g, (c) => c.toUpperCase()).trim();
    }
  }

  // Healing potions
  if (!consumableEffect?.healDice) {
    if (lowerName.includes('potion of supreme healing')) consumableEffect = { ...consumableEffect, healDice: '10d4+20' };
    else if (lowerName.includes('potion of superior healing')) consumableEffect = { ...consumableEffect, healDice: '8d4+8' };
    else if (lowerName.includes('potion of greater healing')) consumableEffect = { ...consumableEffect, healDice: '4d4+4' };
    else if (lowerName.includes('potion of healing')) consumableEffect = { ...consumableEffect, healDice: '2d4+2' };
    else {
      const potionMatch = desc.match(/regains?\s+(\d+d\d+(?:\s*\+\s*\d+)?)\s+hit\s+points/i);
      if (potionMatch && (item.itemType === 'potion' || item.itemType === 'consumable' || lowerName.includes('potion'))) {
        consumableEffect = { ...consumableEffect, healDice: potionMatch[1].replace(/\s+/g, '') };
      }
    }
  }

  // Weapon extra damage dice (e.g., Flame Tongue +2d6 fire, Frost Brand +1d6 cold)
  if (weapon && !weapon.extraDamageDice) {
    const extraWpnDmg = desc.match(
      /deals?\s+an?\s+extra\s+(\d+d\d+)\s+(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\s+damage/i
    );
    if (extraWpnDmg) {
      weapon.extraDamageDice = extraWpnDmg[1];
      weapon.extraDamageType = extraWpnDmg[2].toLowerCase() as DamageType;
    }
  }

  // Spell attack & Spell Save DC bonus (e.g., Arcane Grimoire, Rod of the Pact Keeper, Wand of the War Mage)
  const spBoth = desc.match(
    /\+(\d)\s+bonus to spell attack rolls?\s+and\s+(?:to\s+)?the saving throw DCs?/i
  );
  if (spBoth) {
    const b = Number(spBoth[1]);
    extraMods.push({ target: 'spell_attack_bonus', value: b }, { target: 'spell_dc_bonus', value: b });
  } else {
    const spAtk = desc.match(/\+(\d)\s+bonus to spell attack rolls?/i);
    if (spAtk) extraMods.push({ target: 'spell_attack_bonus', value: Number(spAtk[1]) });
    const spDc = desc.match(/saving throw DCs?\s+of\s+your[^.]{0,40}\+(\d)/i);
    if (spDc) extraMods.push({ target: 'spell_dc_bonus', value: Number(spDc[1]) });
  }

  // Damage immunities & condition immunities
  const dmgImm = desc.match(/immunity to ([^.;]+)\s+damage/i);
  if (dmgImm) {
    const seg = dmgImm[1].toLowerCase();
    for (const dt of DAMAGE_TYPES) {
      if (seg.includes(dt)) extraMods.push({ target: 'immune_add', value: dt });
    }
  }
  const condImm = desc.match(/immune to (?:the )?(blinded|charmed|deafened|frightened|paralyzed|petrified|poisoned|prone|restrained|stunned)\s+condition/i);
  if (condImm) {
    const condName = condImm[1].charAt(0).toUpperCase() + condImm[1].slice(1).toLowerCase();
    extraMods.push({ target: 'condition_immune_add', value: condName });
  }

  // 2024 PHB Weapon Mastery auto-attach
  if (weapon && !weapon.mastery) {
    const WEAPON_MASTERY_BY_NAME: [string, WeaponMasteryType][] = [
      ['greatsword', 'graze'],
      ['glaive', 'graze'],
      ['halberd', 'cleave'],
      ['greataxe', 'cleave'],
      ['longsword', 'sap'],
      ['mace', 'sap'],
      ['morningstar', 'sap'],
      ['flail', 'sap'],
      ['spear', 'sap'],
      ['war pick', 'sap'],
      ['warhammer', 'push'],
      ['pike', 'push'],
      ['greatclub', 'push'],
      ['heavy crossbow', 'push'],
      ['battleaxe', 'topple'],
      ['maul', 'topple'],
      ['quarterstaff', 'topple'],
      ['trident', 'topple'],
      ['lance', 'topple'],
      ['rapier', 'vex'],
      ['shortsword', 'vex'],
      ['handaxe', 'vex'],
      ['hand crossbow', 'vex'],
      ['shortbow', 'vex'],
      ['dart', 'vex'],
      ['blowgun', 'vex'],
      ['scimitar', 'nick'],
      ['dagger', 'nick'],
      ['light hammer', 'nick'],
      ['sickle', 'nick'],
      ['longbow', 'slow'],
      ['whip', 'slow'],
      ['club', 'slow'],
      ['javelin', 'slow'],
      ['light crossbow', 'slow'],
      ['sling', 'slow'],
      ['musket', 'slow'],
      ['pistol', 'vex'],
    ];
    for (const [wName, mastery] of WEAPON_MASTERY_BY_NAME) {
      if (lowerName.includes(wName)) {
        weapon.mastery = mastery;
        break;
      }
    }
  }

  // Target-type conditional bonus damage (Dragon Slayer, Giant Slayer, Holy Avenger, generic)
  if (weapon && !weapon.conditionalTargetBonus) {
    let targetBonus: ConditionalTargetBonus | undefined;
    if (lowerName.includes('dragon slayer')) {
      targetBonus = { creatureTypes: ['dragon'], extraDice: '3d6', label: 'vs Dragon' };
    } else if (lowerName.includes('giant slayer')) {
      targetBonus = { creatureTypes: ['giant'], extraDice: '2d6', label: 'vs Giant' };
    } else if (lowerName.includes('holy avenger')) {
      targetBonus = {
        creatureTypes: ['fiend', 'undead'],
        extraDice: '2d10',
        damageType: 'radiant',
        label: 'vs Fiend/Undead',
      };
    } else {
      const m = desc.match(
        /extra\s+(\d+d\d+)\s+(?:(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\s+)?damage\s+(?:against|to)\s+(?:an?\s+)?(undead|fiend|dragon|giant|fey|aberration|celestial|construct|elemental)/i
      );
      if (m) {
        targetBonus = {
          creatureTypes: [m[3].toLowerCase()],
          extraDice: m[1],
          damageType: m[2] ? (m[2].toLowerCase() as DamageType) : undefined,
          label: `vs ${m[3].charAt(0).toUpperCase() + m[3].slice(1)}`,
        };
      }
    }
    if (targetBonus) weapon.conditionalTargetBonus = targetBonus;
  }

  return {
    ...item,
    reqAttune,
    weapon,
    armor,
    charges,
    consumableEffect,
    modifiers: mergeModifiers(item.modifiers, extraMods),
  };
}

const markGrant = (name: string, type: DamageType): SpellEffectGrant => ({
  name,
  targetScope: 'targets',
  durationRounds: 600,
  marks: true,
  modifiers: [{ target: 'damage_bonus', value: `+1d6 ${type}`, label: name }],
});

const CURATED_SPELL_BUFFS: Record<string, SpellEffectGrant> = {
  "hunter's mark": markGrant("Hunter's Mark", 'force'),
  hex: markGrant('Hex', 'necrotic'),
  bless: {
    name: 'Bless',
    targetScope: 'targets',
    durationRounds: 10,
    modifiers: [
      { target: 'attack_bonus', value: '+1d4' },
      { target: 'save_bonus', value: '+1d4' },
    ],
  },
  bane: {
    name: 'Bane',
    targetScope: 'targets',
    durationRounds: 10,
    modifiers: [
      { target: 'attack_bonus', value: '-1d4' },
      { target: 'save_bonus', value: '-1d4' },
    ],
  },
  guidance: {
    name: 'Guidance',
    targetScope: 'targets',
    durationRounds: 10,
    modifiers: [{ target: 'check_bonus', value: '+1d4' }],
  },
  'shield of faith': {
    name: 'Shield of Faith (+2 AC)',
    targetScope: 'targets',
    durationRounds: 100,
    modifiers: [{ target: 'ac', value: 2 }],
  },
  shield: {
    name: 'Shield (+5 AC)',
    targetScope: 'self',
    durationRounds: 1,
    modifiers: [{ target: 'ac', value: 5 }],
  },
  haste: {
    name: 'Haste (+2 AC, +30 ft)',
    targetScope: 'targets',
    durationRounds: 10,
    modifiers: [
      { target: 'ac', value: 2 },
      { target: 'speed', value: 30 },
    ],
  },
  'mage armor': {
    name: 'Mage Armor (13 + DEX)',
    targetScope: 'targets',
    durationRounds: 4800,
    modifiers: [{ target: 'ac_set', value: '13+dex' }],
  },
  barkskin: {
    name: 'Barkskin (AC 16)',
    targetScope: 'targets',
    durationRounds: 600,
    modifiers: [{ target: 'ac_set', value: 16 }],
  },
  'divine favor': {
    name: 'Divine Favor (+1d4)',
    targetScope: 'self',
    durationRounds: 10,
    modifiers: [{ target: 'damage_bonus', value: '+1d4' }],
  },
  'spirit shroud': {
    name: 'Spirit Shroud (+1d8)',
    targetScope: 'self',
    durationRounds: 10,
    modifiers: [{ target: 'damage_bonus', value: '+1d8' }],
  },
  'holy weapon': {
    name: 'Holy Weapon (+2d8)',
    targetScope: 'self',
    durationRounds: 600,
    modifiers: [{ target: 'damage_bonus', value: '+2d8' }],
  },
  'elemental weapon': {
    name: 'Elemental Weapon (+1 / +1d4)',
    targetScope: 'self',
    durationRounds: 600,
    modifiers: [
      { target: 'attack_bonus', value: 1 },
      { target: 'damage_bonus', value: '+1d4' },
    ],
  },
  stoneskin: {
    name: 'Stoneskin (Resist B/P/S)',
    targetScope: 'targets',
    durationRounds: 600,
    modifiers: [
      { target: 'resist_add', value: 'bludgeoning' },
      { target: 'resist_add', value: 'piercing' },
      { target: 'resist_add', value: 'slashing' },
    ],
  },
};

/**
 * Enriches a Spell5e (from Starter SRD, Open5e, 5e.tools, or Homebrew) with
 * structured ActiveEffect grants for buff and damage-rider spells.
 */
export function enrichSpellAutomation(spell: Spell5e): Spell5e {
  const lowerName = spell.name.trim().toLowerCase();
  const read = readSpell(spell);
  let nextSpell = read.spell;

  if (!nextSpell.grantsAuraOrZone) {
    const CURATED_AURA_ZONES: Record<string, Spell5e['grantsAuraOrZone']> = {
      'spirit guardians': {
        kind: 'aura',
        name: 'Spirit Guardians',
        source: spell.name,
        radiusFt: 15,
        color: '#f59e0b',
        affects: 'enemies',
        linkedConcentration: spell.name,
        turnTrigger: {
          timing: 'start_of_turn',
          saveAbility: 'wis',
          saveDc: 14,
          damageDice: '3d8',
          damageType: 'radiant',
          halfOnSave: true,
        },
      },
      moonbeam: {
        kind: 'zone',
        name: 'Moonbeam',
        source: spell.name,
        radiusFt: 5,
        color: '#e2e8f0',
        affects: 'all',
        linkedConcentration: spell.name,
        turnTrigger: {
          timing: 'start_of_turn',
          saveAbility: 'con',
          saveDc: 14,
          damageDice: '2d10',
          damageType: 'radiant',
          halfOnSave: true,
        },
      },
      'wall of fire': {
        kind: 'zone',
        name: 'Wall of Fire',
        source: spell.name,
        radiusFt: 20,
        color: '#ef4444',
        affects: 'enemies',
        linkedConcentration: spell.name,
        turnTrigger: {
          timing: 'end_of_turn',
          saveAbility: 'dex',
          saveDc: 14,
          damageDice: '5d8',
          damageType: 'fire',
          halfOnSave: true,
        },
      },
      'cloud of daggers': {
        kind: 'zone',
        name: 'Cloud of Daggers',
        source: spell.name,
        radiusFt: 5,
        color: '#94a3b8',
        affects: 'all',
        linkedConcentration: spell.name,
        turnTrigger: {
          timing: 'start_of_turn',
          saveDc: 0,
          damageDice: '4d4',
          damageType: 'slashing',
        },
      },
    };
    const az = CURATED_AURA_ZONES[lowerName];
    if (az) nextSpell = { ...nextSpell, grantsAuraOrZone: az };
  }

  if (nextSpell.grantsEffect?.marks) return nextSpell;
  const curated = CURATED_SPELL_BUFFS[lowerName];
  if (curated) {
    const grantsEffect = { ...curated, modifiers: [...curated.modifiers] };
    if (!curated.marks) return { ...nextSpell, grantsEffect };
    return {
      ...nextSpell, grantsEffect, saveAbility: undefined, damageDice: undefined, damageType: undefined,
      options: [{ name: `Move ${spell.name}`, cost: 'bonus', movesMark: true }],
    };
  }

  if (nextSpell.grantsAuraOrZone?.passiveModifiers) return nextSpell;
  if (nextSpell.grantsEffect && nextSpell.grantsEffect.modifiers.length > 0) return nextSpell;

  // Spells from other books
  const desc = read.castText;
  const mods: ActiveEffectModifier[] = [];
  const acBonus = desc.match(/\+(\d+)\s+bonus to AC\b/i);
  if (acBonus) mods.push({ target: 'ac', value: Number(acBonus[1]) });

  const extraDmg = desc.match(/extra\s+(\d+d\d+)\s+(?:acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)?\s*damage/i);
  if (extraDmg && !nextSpell.damageDice && !nextSpell.saveAbility) {
    mods.push({ target: 'damage_bonus', value: `+${extraDmg[1]}` });
  }

  for (const dt of extractResistances(desc)) {
    mods.push({ target: 'resist_add', value: dt });
  }

  if (mods.length > 0 && !nextSpell.saveAbility && !nextSpell.attackType) {
    return {
      ...nextSpell,
      grantsEffect: {
        name: nextSpell.name,
        targetScope: /range:\s*self|^\s*self\b/i.test(nextSpell.range) ? 'self' : 'targets',
        durationRounds: nextSpell.concentration ? 10 : undefined,
        ...nextSpell.grantsEffect,
        modifiers: mods,
      },
    };
  }

  return nextSpell;
}

/**
 * Enriches a Class5e (and its Subclasses) from ANY 5e.tools book or SRD with
 * universal resource counters, pre-roll combat toggles, passive modifiers,
 * actions, and quick buff presets.
 */
export function enrichClassAutomation(cls: Class5e): Class5e {
  const clsLower = cls.className.toLowerCase();
  const extraResources: Omit<ResourcePool, 'current'>[] = [];
  const extraToggles: Omit<CombatToggleOption, 'enabled'>[] = [];
  const extraMods: ActiveEffectModifier[] = [];
  const extraActions: MonsterAction[] = [...(cls.grantsActions || [])];
  const buffPresets: BuffPreset[] = [...(cls.buffPresets || [])];

  if (clsLower === 'barbarian') {
    extraResources.push({
      id: 'res-rage',
      name: 'Rage',
      source: 'Class: Barbarian',
      max: 2,
      reset: 'long_rest',
    });
    if (!buffPresets.some((b) => b.id === 'buff-rage')) {
      buffPresets.push({
        id: 'buff-rage',
        name: 'Rage (+2 DMG, Resist B/P/S)',
        durationRounds: 10,
        resourceId: 'res-rage',
        modifiers: [
          { target: 'damage_bonus', value: 2 },
          { target: 'resist_add', value: 'bludgeoning' },
          { target: 'resist_add', value: 'piercing' },
          { target: 'resist_add', value: 'slashing' },
        ],
      });
    }
    extraToggles.push({
      id: 'tog-reckless',
      label: 'Reckless Attack (Adv)',
      source: 'Class: Barbarian',
      kind: 'reckless',
      grantsAdvantage: true,
      appliesTo: 'melee',
      autoResetAfterRoll: true,
    });
  } else if (clsLower === 'rogue') {
    extraToggles.push({
      id: 'tog-sneak-attack',
      label: 'Sneak Attack (+1d6)',
      source: 'Class: Rogue',
      kind: 'sneak_attack',
      damageDice: '1d6',
      appliesTo: 'all',
      critDoubles: true,
      autoResetAfterRoll: true,
    });
  } else if (clsLower === 'paladin') {
    extraResources.push({
      id: 'res-lay-on-hands',
      name: 'Lay on Hands',
      source: 'Class: Paladin',
      max: 5,
      reset: 'long_rest',
    });
    extraResources.push({
      id: 'res-channel-divinity',
      name: 'Channel Divinity',
      source: 'Class: Paladin',
      max: 1,
      reset: 'short_rest',
    });
    extraToggles.push({
      id: 'tog-divine-smite',
      label: 'Divine Smite (+2d8 radiant)',
      source: 'Class: Paladin',
      kind: 'divine_smite',
      damageDice: '2d8',
      damageType: 'radiant',
      appliesTo: 'melee',
      critDoubles: true,
      autoResetAfterRoll: true,
      conditionalTargetBonus: {
        creatureTypes: ['undead', 'fiend'],
        extraDice: '1d8',
        damageType: 'radiant',
        label: 'vs Undead/Fiend',
      },
    });
  } else if (clsLower === 'fighter') {
    extraResources.push({
      id: 'res-second-wind',
      name: 'Second Wind',
      source: 'Class: Fighter',
      max: 1,
      reset: 'short_rest',
    });
    extraResources.push({
      id: 'res-action-surge',
      name: 'Action Surge',
      source: 'Class: Fighter',
      max: 1,
      reset: 'short_rest',
    });
    if (!extraActions.some((a) => a.id === 'cls-second-wind')) {
      extraActions.push({
        id: 'cls-second-wind',
        name: 'Second Wind (Heal)',
        category: 'bonus',
        resourceId: 'res-second-wind',
        healDice: '1d10+1',
        description: 'Regain HP equal to 1d10 + Fighter Level (Bonus Action, Short Rest)',
      });
    }
  } else if (clsLower === 'bard') {
    extraResources.push({
      id: 'res-bardic-insp',
      name: 'Bardic Inspiration',
      source: 'Class: Bard',
      max: 3,
      reset: 'long_rest',
    });
  } else if (clsLower === 'cleric') {
    extraResources.push({
      id: 'res-channel-divinity',
      name: 'Channel Divinity',
      source: 'Class: Cleric',
      max: 1,
      reset: 'short_rest',
    });
  } else if (clsLower === 'druid') {
    extraResources.push({
      id: 'res-wild-shape',
      name: 'Wild Shape',
      source: 'Class: Druid',
      max: 2,
      reset: 'short_rest',
    });
  } else if (clsLower === 'monk') {
    extraResources.push({
      id: 'res-ki-points',
      name: cls.edition === '2024' ? 'Focus Points' : 'Ki Points',
      source: 'Class: Monk',
      max: 2,
      reset: 'short_rest',
    });
  } else if (clsLower === 'sorcerer') {
    extraResources.push({
      id: 'res-sorcery-points',
      name: 'Sorcery Points',
      source: 'Class: Sorcerer',
      max: 2,
      reset: 'long_rest',
    });
  } else if (clsLower === 'artificer') {
    extraResources.push({
      id: 'res-flash-of-genius',
      name: 'Flash of Genius',
      source: 'Class: Artificer',
      max: 3,
      reset: 'long_rest',
    });
  }

  // Generic feature scanner across class features
  for (const feat of cls.features || []) {
    const t = plain5eText(feat.description);
    const fSlug = feat.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (/number of times equal to your proficiency bonus/i.test(t) && !extraResources.some((r) => r.name.toLowerCase() === feat.name.toLowerCase())) {
      extraResources.push({
        id: `res-cls-${fSlug}`,
        name: feat.name,
        source: `Class: ${cls.className}`,
        max: 2,
        scaleWithPb: true,
        reset: /short or long rest|short rest/i.test(t) ? 'short_rest' : 'long_rest',
      });
    } else {
      const restM = t.match(/(\d+)\s+times.*?(short or long rest|short rest|long rest)/i);
      if (restM && !extraResources.some((r) => r.name.toLowerCase() === feat.name.toLowerCase())) {
        extraResources.push({
          id: `res-cls-${fSlug}`,
          name: feat.name,
          source: `Class: ${cls.className}`,
          max: Number(restM[1]),
          reset: /short/i.test(restM[2]) ? 'short_rest' : 'long_rest',
        });
      }
    }
    const extraDmg = t.match(/extra\s+(\d+d\d+)\s+(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\s+damage/i);
    if (extraDmg && !extraToggles.some((tg) => tg.id === `tog-cls-${fSlug}`)) {
      extraToggles.push({
        id: `tog-cls-${fSlug}`,
        label: `${feat.name} (+${extraDmg[1]})`,
        source: `Class: ${cls.className}`,
        kind: 'bonus_dice',
        damageDice: extraDmg[1],
        damageType: extraDmg[2].toLowerCase() as DamageType,
        critDoubles: true,
        appliesTo: 'all',
        autoResetAfterRoll: true,
      });
    }
    if (/critical hit on a roll of 19/i.test(t)) {
      extraMods.push({ target: 'crit_threshold', value: 19 });
    }
    for (const dt of extractLastingResistances(feat.name, t)) {
      extraMods.push({ target: 'resist_add', value: dt });
    }
  }

  // Enrich Subclasses (Battle Master, Champion, and generic subclasses from XGE, TCE, FTD, FRHoF, AU, etc.)
  const nextSubclasses = (cls.subclasses || []).map((sc) => {
    const scLower = sc.name.toLowerCase();
    const scRes: Omit<ResourcePool, 'current'>[] = [...(sc.resources || [])];
    const scTog: Omit<CombatToggleOption, 'enabled'>[] = [...(sc.toggles || [])];
    const scMods: ActiveEffectModifier[] = [...(sc.modifiers || [])];

    if (scLower.includes('battle master')) {
      if (!scRes.some((r) => r.id === 'res-superiority-dice')) {
        scRes.push({
          id: 'res-superiority-dice',
          name: 'Superiority Dice',
          source: `Subclass: ${sc.name}`,
          max: 4,
          reset: 'short_rest',
        });
      }
      if (!scTog.some((tg) => tg.id === 'tog-maneuver')) {
        scTog.push({
          id: 'tog-maneuver',
          label: 'Maneuver (+1d8)',
          source: `Subclass: ${sc.name}`,
          kind: 'bonus_dice',
          damageDice: '1d8',
          usesResourceId: 'res-superiority-dice',
          critDoubles: true,
          appliesTo: 'all',
          autoResetAfterRoll: true,
        });
      }
    }
    if (scLower.includes('champion')) {
      scMods.push({ target: 'crit_threshold', value: 19 });
    }

    for (const sf of sc.features || []) {
      const t = plain5eText(sf.description);
      const sfSlug = sf.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      if (/number of times equal to your proficiency bonus/i.test(t) && !scRes.some((r) => r.id === `res-sc-${sfSlug}`)) {
        scRes.push({
          id: `res-sc-${sfSlug}`,
          name: sf.name,
          source: `Subclass: ${sc.name}`,
          max: 2,
          scaleWithPb: true,
          reset: /short or long rest|short rest/i.test(t) ? 'short_rest' : 'long_rest',
        });
      } else {
        const restM = t.match(/(\d+)\s+times.*?(short or long rest|short rest|long rest)/i);
        if (restM && !scRes.some((r) => r.id === `res-sc-${sfSlug}`)) {
          scRes.push({
            id: `res-sc-${sfSlug}`,
            name: sf.name,
            source: `Subclass: ${sc.name}`,
            max: Number(restM[1]),
            reset: /short/i.test(restM[2]) ? 'short_rest' : 'long_rest',
          });
        }
      }
      const extraDmg = t.match(/extra\s+(\d+d\d+)\s+(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\s+damage/i);
      if (extraDmg && !scTog.some((tg) => tg.id === `tog-sc-${sfSlug}`)) {
        scTog.push({
          id: `tog-sc-${sfSlug}`,
          label: `${sf.name} (+${extraDmg[1]})`,
          source: `Subclass: ${sc.name}`,
          kind: 'bonus_dice',
          damageDice: extraDmg[1],
          damageType: extraDmg[2].toLowerCase() as DamageType,
          critDoubles: true,
          appliesTo: 'all',
          autoResetAfterRoll: true,
        });
      }
      if (/critical hit on a roll of 19/i.test(t)) {
        scMods.push({ target: 'crit_threshold', value: 19 });
      }
      for (const dt of extractLastingResistances(sf.name, t)) {
        scMods.push({ target: 'resist_add', value: dt });
      }
    }

    return {
      ...sc,
      modifiers: mergeModifiers(undefined, scMods),
      resources: scRes.length > 0 ? scRes : undefined,
      toggles: scTog.length > 0 ? scTog : undefined,
    };
  });

  return {
    ...cls,
    modifiers: mergeModifiers(cls.modifiers, extraMods),
    resources: mergeResources(cls.resources, extraResources),
    toggles: mergeToggles(cls.toggles, extraToggles),
    grantsActions: extraActions.length > 0 ? extraActions : undefined,
    buffPresets: buffPresets.length > 0 ? buffPresets : undefined,
    subclasses: nextSubclasses,
  };
}

/**
 * Enriches an OptionalFeature5e (from SRD or 5e.tools optionalfeatures.json) with
 * structured modifiers, resource pools, and pre-roll combat toggles.
 */
export function enrichOptionalFeatureAutomation(opt: OptionalFeature5e): OptionalFeature5e {
  const lower = opt.name.toLowerCase();
  const desc = plain5eText(opt.description);
  const extraMods: ActiveEffectModifier[] = [];
  const extraResources: Omit<ResourcePool, 'current'>[] = [];
  const extraToggles: Omit<CombatToggleOption, 'enabled'>[] = [];

  const isFs = opt.featureType.some((t) => t.toUpperCase().startsWith('FS'));
  const isMv = opt.featureType.some((t) => t.toUpperCase().startsWith('MV'));
  const isMm = opt.featureType.some((t) => t.toUpperCase().startsWith('MM'));

  if (lower.includes('defense') && isFs) {
    extraMods.push({ target: 'ac', value: 1 });
  } else if (lower.includes('dueling') && isFs) {
    extraMods.push({ target: 'damage_bonus', value: 2 });
  } else if (lower.includes('archery') && isFs) {
    extraToggles.push({
      id: 'tog-opt-archery',
      label: 'Archery (+2 Ranged)',
      source: opt.name,
      kind: 'custom',
      attackDelta: 2,
      appliesTo: 'ranged',
      autoResetAfterRoll: false,
    });
  } else if (lower.includes('agonizing blast')) {
    extraToggles.push({
      id: 'tog-opt-agonizing-blast',
      label: 'Agonizing Blast (+CHA)',
      source: opt.name,
      kind: 'bonus_dice',
      damageDelta: 3,
      appliesTo: 'spell',
      autoResetAfterRoll: false,
    });
  } else if (lower.includes('armor of shadows')) {
    extraMods.push({ target: 'ac_set', value: '13+dex' });
  } else if (isMv) {
    extraResources.push({
      id: 'res-superiority-dice',
      name: 'Superiority Dice',
      source: 'Maneuver',
      max: 4,
      reset: 'short_rest',
    });
    if (!(opt.toggles && opt.toggles.length > 0)) {
      extraToggles.push({
        id: `tog-opt-${opt.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        label: `${opt.name} (+1d8)`,
        source: opt.name,
        kind: 'bonus_dice',
        damageDice: '1d8',
        usesResourceId: 'res-superiority-dice',
        appliesTo: 'all',
        critDoubles: true,
        autoResetAfterRoll: true,
      });
    }
  } else if (isMm) {
    extraResources.push({
      id: 'res-sorcery-points',
      name: 'Sorcery Points',
      source: 'Metamagic',
      max: 2,
      reset: 'long_rest',
    });
  }

  // Generic regex fallback for any imported optionalfeature
  const extraDmg = desc.match(/extra\s+(\d+d\d+)\s+(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)?\s*damage/i);
  if (extraDmg && extraToggles.length === 0 && !(opt.toggles && opt.toggles.length > 0)) {
    extraToggles.push({
      id: `tog-opt-${opt.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      label: `${opt.name} (+${extraDmg[1]})`,
      source: opt.name,
      kind: 'bonus_dice',
      damageDice: extraDmg[1],
      damageType: extraDmg[2] ? (extraDmg[2].toLowerCase() as DamageType) : undefined,
      appliesTo: 'all',
      critDoubles: true,
      autoResetAfterRoll: true,
    });
  }

  return {
    ...opt,
    modifiers: mergeModifiers(opt.modifiers, extraMods),
    resources: mergeResources(opt.resources, extraResources),
    toggles: mergeToggles(opt.toggles, extraToggles),
  };
}

