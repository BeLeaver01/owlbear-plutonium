import type { ActorSheet, CreatureSize } from '../../types/dnd';
import { getSpellAttackBonus, getSpellSaveDc } from '../../rules/actorMath';

export interface SummonPreset {
  id: string;
  name: string;
  subtitle: string;
  size: CreatureSize;
  type: string;
  speed: string;
  tokenKey: 'beast' | 'fey' | 'undead' | 'default' | 'fiend';
}

export const SUMMON_PRESETS: SummonPreset[] = [
  {
    id: 'owl-familiar',
    name: 'Owl Familiar',
    subtitle: 'Tiny Fey • Flyby, Help Action',
    size: 'T',
    type: 'Fey',
    speed: '5 ft, fly 60 ft',
    tokenKey: 'fey',
  },
  {
    id: 'steel-defender',
    name: 'Steel Defender',
    subtitle: 'Medium Construct • Scales w/ Artificer INT/Lv',
    size: 'M',
    type: 'Construct',
    speed: '40 ft',
    tokenKey: 'default',
  },
  {
    id: 'wildfire-spirit',
    name: 'Wildfire Spirit',
    subtitle: 'Small Elemental • Scales w/ Druid Lv/PB',
    size: 'S',
    type: 'Elemental',
    speed: '30 ft, fly 30 ft (hover)',
    tokenKey: 'fiend',
  },
  {
    id: 'beast-of-land',
    name: 'Beast of the Land',
    subtitle: 'Medium Beast • Scales w/ Ranger Lv/PB',
    size: 'M',
    type: 'Beast',
    speed: '40 ft, climb 40 ft',
    tokenKey: 'beast',
  },
  {
    id: 'spiritual-weapon',
    name: 'Spiritual Weapon',
    subtitle: 'Floating Force Weapon • Scales w/ Spell Atk',
    size: 'S',
    type: 'Construct',
    speed: '20 ft (fly)',
    tokenKey: 'default',
  },
  {
    id: 'skeleton',
    name: 'Skeleton',
    subtitle: 'Medium Undead • Animate Dead',
    size: 'M',
    type: 'Undead',
    speed: '30 ft',
    tokenKey: 'undead',
  },
];

export function buildSummonActor(owner: ActorSheet, presetId: string): ActorSheet {
  const preset = SUMMON_PRESETS.find((p) => p.id === presetId) || SUMMON_PRESETS[0];
  const pb = owner.proficiencyBonus || 2;
  const ownerLv = owner.level || 1;
  const spellAtk = getSpellAttackBonus(owner);
  const spellDc = getSpellSaveDc(owner);

  const base: ActorSheet = {
    id: `summon-${preset.id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    name: `${preset.name} (${owner.name})`,
    kind: owner.kind,
    ownerPlayerId: owner.ownerPlayerId,
    summonOwnerId: owner.id,
    size: preset.size,
    type: preset.type,
    alignment: owner.alignment || 'Unaligned',
    edition: owner.edition,
    level: ownerLv,
    classes: [],
    speed: preset.speed,
    abilities: { str: 10, dex: 12, con: 12, int: 4, wis: 12, cha: 6 },
    hp: 10,
    maxHp: 10,
    tempHp: 0,
    ac: 12,
    proficiencyBonus: pb,
    saveProficiencies: [],
    skillProficiencies: [],
    skillExpertise: [],
    resist: [],
    immune: [],
    vulnerable: [],
    conditionImmune: [],
    hitDice: { die: 8, max: 1, current: 1 },
    deathSaves: { successes: 0, failures: 0 },
    actions: [],
    spells: [],
    spellSlots: [],
    feats: [],
    inventory: [],
    currency: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
    activeEffects: [],
    conditions: [],
    updatedAt: Date.now(),
  };

  if (preset.id === 'owl-familiar') {
    base.hp = 1;
    base.maxHp = 1;
    base.ac = 11;
    base.abilities = { str: 3, dex: 13, con: 8, int: 2, wis: 12, cha: 7 };
    base.skillProficiencies = ['perception', 'stealth'];
    base.actions = [
      {
        id: 'sum-help',
        name: 'Help (Advantage)',
        category: 'action',
        description: 'Flyby! Grants Advantage on the next attack of an ally within 5 ft without provoking an Opportunity Attack',
      },
    ];
  } else if (preset.id === 'steel-defender') {
    const intMod = Math.floor((owner.abilities.int - 10) / 2);
    const maxHp = Math.max(10, 2 + Math.max(0, intMod) + 5 * ownerLv);
    base.hp = maxHp;
    base.maxHp = maxHp;
    base.ac = 15;
    base.immune = ['poison'];
    base.conditionImmune = ['Charmed', 'Exhaustion', 'Poisoned'];
    base.abilities = { str: 14, dex: 12, con: 14, int: 4, wis: 10, cha: 6 };
    base.actions = [
      {
        id: 'sum-sd-rend',
        name: 'Force-Empowered Rend',
        category: 'action',
        attackBonus: spellAtk,
        attackType: 'melee',
        reachOrRange: '5 ft',
        damageDice: `1d8+${pb}`,
        damageType: 'force',
        description: `Melee Spell Attack: +${spellAtk} to hit, 1d8+${pb} force damage.`,
      },
      {
        id: 'sum-sd-repair',
        name: 'Repair (3/Day)',
        category: 'action',
        healDice: `2d8+${pb}`,
        description: `Repair a Construct or itself, restoring 2d8+${pb} HP`,
      },
    ];
    base.resources = [{ id: 'res-sd-repair', name: 'Repair', source: 'Steel Defender', current: 3, max: 3, reset: 'long_rest' }];
  } else if (preset.id === 'wildfire-spirit') {
    const maxHp = Math.max(10, 5 + 5 * ownerLv);
    base.hp = maxHp;
    base.maxHp = maxHp;
    base.ac = 13;
    base.immune = ['fire'];
    base.conditionImmune = ['Charmed', 'Frightened', 'Grappled', 'Prone', 'Restrained'];
    base.abilities = { str: 10, dex: 14, con: 14, int: 13, wis: 15, cha: 11 };
    base.actions = [
      {
        id: 'sum-wf-seed',
        name: 'Flame Seed',
        category: 'action',
        attackBonus: spellAtk,
        attackType: 'ranged',
        reachOrRange: '60 ft',
        damageDice: `1d6+${pb}`,
        damageType: 'fire',
        description: `Ranged Spell Attack: +${spellAtk} to hit, 1d6+${pb} fire damage.`,
      },
      {
        id: 'sum-wf-tp',
        name: 'Fiery Teleportation',
        category: 'action',
        saveAbility: 'dex',
        saveDc: spellDc,
        damageDice: `1d6+${pb}`,
        damageType: 'fire',
        aoe: { shape: 'sphere', sizeFt: 10 },
        description: `Teleport an ally within 5 ft up to 15 ft away and deal damage: DC ${spellDc} DEX Save (1d6+${pb} fire).`,
      },
    ];
  } else if (preset.id === 'beast-of-land') {
    const maxHp = Math.max(10, 5 + 5 * ownerLv);
    base.hp = maxHp;
    base.maxHp = maxHp;
    base.ac = 13 + pb;
    base.abilities = { str: 14, dex: 14, con: 15, int: 8, wis: 14, cha: 11 };
    base.actions = [
      {
        id: 'sum-bl-maul',
        name: 'Maul',
        category: 'action',
        attackBonus: spellAtk,
        attackType: 'melee',
        reachOrRange: '5 ft',
        damageDice: `1d8+${2 + pb}`,
        damageType: 'slashing',
        description: `Melee Weapon Attack: +${spellAtk} to hit, 1d8+${2 + pb} slashing damage.`,
      },
    ];
  } else if (preset.id === 'spiritual-weapon') {
    base.hp = 99;
    base.maxHp = 99;
    base.ac = 20;
    base.actions = [
      {
        id: 'sum-sw-hit',
        name: 'Spiritual Strike',
        category: 'bonus',
        attackBonus: spellAtk,
        attackType: 'spell',
        reachOrRange: '5 ft',
        damageDice: `1d8+${Math.max(1, Math.floor((owner.abilities[owner.spellcastingAbility || 'wis'] - 10) / 2))}`,
        damageType: 'force',
        description: `Melee Spell Attack: +${spellAtk} to hit, 1d8+Mod force damage.`,
      },
    ];
  } else {
    // Skeleton
    base.hp = 13;
    base.maxHp = 13;
    base.ac = 13;
    base.vulnerable = ['bludgeoning'];
    base.immune = ['poison'];
    base.conditionImmune = ['Exhaustion', 'Poisoned'];
    base.abilities = { str: 10, dex: 14, con: 15, int: 6, wis: 8, cha: 5 };
    base.actions = [
      {
        id: 'sum-sk-blade',
        name: 'Shortsword',
        category: 'action',
        attackBonus: 4,
        attackType: 'melee',
        damageDice: '1d6+2',
        damageType: 'piercing',
        description: '+4 to hit, 1d6+2 piercing damage.',
      },
      {
        id: 'sum-sk-bow',
        name: 'Shortbow',
        category: 'action',
        attackBonus: 4,
        attackType: 'ranged',
        reachOrRange: '80/320 ft',
        damageDice: '1d6+2',
        damageType: 'piercing',
        description: '+4 to hit, 1d6+2 piercing damage.',
      },
    ];
  }

  return base;
}
