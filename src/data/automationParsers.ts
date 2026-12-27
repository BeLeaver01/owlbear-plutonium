import type {
  ActiveEffectModifier,
  CombatToggleOption,
  DamageType,
  Feat5e,
  FeatPrerequisite,
  Item5e,
  MonsterAction,
  Race5e,
  ResourcePool,
  SpeciesSpellGrant,
} from '../types/dnd';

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
  const text = `${race.name} ${race.traits.join(' ')} ${race.description} ${rawText || ''}`;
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
        description: 'Dash เป็น Bonus Action และรับ Temporary HP เท่ากับ Proficiency Bonus (รีเซ็ต Short Rest)',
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
        description: 'สัมผัสสิ่งมีชีวิตเพื่อฟื้นฟู HP เท่ากับ d4 จำนวน Proficiency Bonus ลูก (1/Long Rest)',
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
        ? `พ่นพลัง ${bwDmg} 15-ft Cone (DC = 8 + CON + PB, Half on Save, Scale 1d10→4d10, PB/LR)`
        : `พ่นพลัง ${bwDmg} 15-ft Cone (DC = 8 + CON + PB, Half on Save, Scale 2d6→5d6, 1/SR)`,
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
  const desc = item.description || '';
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
