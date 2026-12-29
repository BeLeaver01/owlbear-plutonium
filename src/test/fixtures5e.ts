/**
 * Small invented entries in the 5e.tools file format, in both 2014 and 2024 markup.
 * They exercise the importer without containing any published book text.
 */
const feet = (amount: number) => ({ type: 'point', distance: { type: 'feet', amount } });
const action = [{ number: 1, unit: 'action' }];
const instant = [{ type: 'instant' }];

export const drake2014 = {
  name: 'Ember Drake',
  source: 'MM',
  size: ['H'],
  type: 'dragon',
  alignment: ['C', 'E'],
  ac: [{ ac: 18, from: ['natural armor'] }],
  hp: { average: 200, formula: '16d12 + 96' },
  speed: { walk: 40, fly: { number: 80, condition: '(hover)' } },
  str: 25, dex: 10, con: 23, int: 14, wis: 12, cha: 19,
  save: { dex: '+5' },
  skill: { perception: '+11' },
  immune: ['fire'],
  resist: [{ resist: ['bludgeoning', 'piercing'], note: 'from nonmagical attacks' }],
  conditionImmune: [{ conditionImmune: ['charmed'], note: 'while awake' }, 'frightened'],
  cr: { cr: '15', lair: '16' },
  trait: [{ name: 'Legendary Resistance (3/Day)', entries: ['It can choose to succeed on a failed save.'] }],
  action: [
    { name: 'Multiattack', entries: ['The drake makes three attacks: one with its bite and two with its claws.'] },
    { name: 'Bite', entries: ['{@atk mw} {@hit 12} to hit, reach 10 ft., one target. {@h}18 ({@damage 2d10 + 7}) piercing damage plus 7 ({@damage 2d6}) fire damage.'] },
    { name: 'Claw', entries: ['{@atk mw} {@hit 12} to hit, reach 5 ft., one target. {@h}14 ({@damage 2d6 + 7}) slashing damage.'] },
    { name: 'Cinder Breath {@recharge 5}', entries: ['It exhales cinders in a 60-foot cone. Each creature there must make a {@dc 19} Dexterity saving throw, taking 56 ({@damage 16d6}) fire damage on a failed save, or half as much damage on a successful one.'] },
  ],
  legendary: [{ name: 'Tail Attack', entries: ['The drake makes a tail attack.'] }],
};

export const drake2024 = {
  name: 'Ember Drake',
  source: 'XMM',
  size: ['H'],
  type: { type: 'dragon', tags: ['chromatic'] },
  ac: [18],
  hp: { average: 200, formula: '16d12 + 96' },
  speed: { walk: 40 },
  str: 25, dex: 10, con: 23, int: 14, wis: 12, cha: 19,
  cr: '15',
  action: [
    { name: 'Multiattack', entries: ['The drake makes three Rend attacks. It can replace one attack with a use of Cinder Breath.'] },
    { name: 'Rend', entries: ['{@atkr m} {@hit 12}, reach 10 ft. {@h}12 ({@damage 1d10 + 7}) Slashing damage plus 5 ({@damage 2d4}) Fire damage.'] },
    { name: 'Cinder Breath {@recharge 5}', entries: ['{@actSave dex} {@dc 19}, each creature in a 60-foot {@variantrule Cone [Area of Effect]|XPHB|Cone}. {@actSaveFail} 56 ({@damage 16d6}) Fire damage. {@actSaveSuccess} Half damage.'] },
    { name: 'Dread Gaze', entries: ['{@actSave wis} {@dc 17}, one creature within 60 feet. {@actSaveFail} The target has the {@condition Frightened|XPHB} condition for 1 minute and repeats the save at the end of each of its turns. {@actSaveSuccess} The target is immune to this gaze.'] },
  ],
  legendaryActions: 4,
  legendary: [{ name: 'Pounce', entries: ['The drake makes one Rend attack.'] }],
  spellcasting: [
    {
      name: 'Spellcasting',
      type: 'spellcasting',
      ability: 'cha',
      headerEntries: ['The drake casts one of the following spells (spell save {@dc 17}, {@hit 9} to hit with spell attacks):'],
      will: ['{@spell Shield|XPHB}'],
      daily: { '1e': ['{@spell Fireball|XPHB}'] },
      displayAs: 'action',
    },
  ],
};

export const hound = {
  name: 'Dusk Hound',
  source: 'XMM',
  size: ['L'],
  type: 'beast',
  ac: [14],
  hp: { average: 22, formula: '3d10 + 6' },
  speed: { walk: 50 },
  str: 17, dex: 15, con: 15, int: 3, wis: 12, cha: 7,
  cr: '1',
  trait: [{ name: 'Pack Sense', entries: ['The hound hunts with other hounds.'] }],
  action: [
    { name: 'Bite', entries: ['{@atkr m} {@hit 5}, reach 5 ft. {@h}8 ({@damage 1d10 + 3}) Piercing damage. If the target is a Large or smaller creature, it has the {@condition Prone|XPHB} condition.'] },
  ],
};

export const houndCopy = {
  name: 'Elder Dusk Hound',
  source: 'MPMM',
  _copy: {
    name: 'Dusk Hound',
    source: 'XMM',
    _mod: {
      '*': { mode: 'replaceTxt', replace: 'hound', with: 'elder', flags: 'i' },
      trait: [
        { mode: 'removeArr', names: 'Pack Sense' },
        { mode: 'appendArr', items: { name: 'Ancient Mind', entries: ['It remembers every hunt.'] } },
      ],
      action: { mode: 'scalarAddHit', scalar: 2 },
      save: { mode: 'setProp', prop: 'wis', value: '+5' },
    },
  },
  hp: { average: 60, formula: '8d10 + 16' },
};

export const orphanCopy = {
  name: 'Lost Shade',
  source: 'MPMM',
  _copy: { name: 'Shade', source: 'VGM', _mod: {} },
};

export const vermin = {
  name: 'Cellar Vermin',
  source: 'MM',
  size: ['T'],
  type: 'beast',
  ac: [10],
  hp: { average: 1, formula: '1d4 - 1' },
  speed: { walk: 20 },
  str: 2, dex: 11, con: 9, int: 2, wis: 10, cha: 4,
  cr: '0',
  action: [{ name: 'Bite', entries: ['{@atk mw} {@hit 0} to hit, reach 5 ft., one target. {@h}1 piercing damage.'] }],
};

export const adept = {
  name: 'Tower Adept',
  source: 'MM',
  size: ['M'],
  type: { type: 'humanoid', tags: ['any race'] },
  ac: [12],
  hp: { average: 40, formula: '9d8' },
  speed: { walk: 30 },
  str: 9, dex: 14, con: 11, int: 17, wis: 12, cha: 11,
  cr: '6',
  spellcasting: [
    {
      name: 'Spellcasting',
      ability: 'int',
      headerEntries: ['The adept is a 9th-level spellcaster (spell save {@dc 14}, {@hit 6} to hit with spell attacks).'],
      spells: {
        '0': { spells: ['{@spell fire bolt}'] },
        '1': { slots: 4, spells: ['{@spell shield}', '{@spell magic missile}'] },
        '3': { slots: 3, spells: ['{@spell fireball}'] },
      },
    },
  ],
  action: [
    { name: 'Dagger', entries: ['{@atk mw,rw} {@hit 5} to hit, reach 5 ft. or range 20/60 ft., one target. {@h}4 ({@damage 1d4 + 2}) piercing damage.'] },
    { name: 'Staff', entries: ['{@atk mw} {@hit 3} to hit, reach 5 ft., one target. {@h}3 ({@damage 1d6}) bludgeoning damage, or 4 ({@damage 1d8}) bludgeoning damage if used with two hands.'] },
  ],
};

export const spells2014 = [
  {
    name: 'Burst of Sparks', source: 'PHB', level: 3, school: 'V', time: action, range: feet(150), components: { v: true, s: true }, duration: instant,
    entries: ['Each creature in a 20-foot-radius sphere must make a Dexterity saving throw. A target takes {@damage 8d6} fire damage on a failed save, or half as much damage on a successful one.'],
    entriesHigherLevel: [{ type: 'entries', name: 'At Higher Levels', entries: ['The damage increases by {@scaledamage 8d6|3-9|1d6} for each slot level above 3rd.'] }],
    savingThrow: ['dexterity'], damageInflict: ['fire'],
  },
  {
    name: 'Mend Wounds', source: 'PHB', level: 1, school: 'V', time: action, range: { type: 'point', distance: { type: 'touch' } }, components: { v: true, s: true }, duration: instant,
    entries: ['A creature you touch regains a number of hit points equal to {@dice 1d8} + your spellcasting ability modifier.'],
    entriesHigherLevel: [{ type: 'entries', name: 'At Higher Levels', entries: ['The healing increases by {@scaledice 1d8|1-9|1d8} for each slot level above 1st.'] }],
  },
  {
    name: 'Grasp Mind', source: 'PHB', level: 2, school: 'E', time: action, range: feet(60), components: { v: true },
    duration: [{ type: 'timed', duration: { type: 'minute', amount: 1 }, concentration: true }],
    entries: ['The target must succeed on a Wisdom saving throw or be {@condition paralyzed} for the duration. At the end of each of its turns, the target can make another Wisdom saving throw.'],
    savingThrow: ['wisdom'], conditionInflict: ['paralyzed'],
  },
];

export const spells2024 = [
  {
    name: 'Burst of Sparks', source: 'XPHB', level: 3, school: 'V', time: action, range: feet(150), components: { v: true, s: true }, duration: instant,
    entries: ['Each creature in a 20-foot-radius {@variantrule Sphere [Area of Effect]|XPHB|Sphere} makes a Dexterity saving throw, taking {@damage 8d6} Fire damage on a failed save or half as much damage on a successful one.'],
    entriesHigherLevel: [{ type: 'entries', name: 'Using a Higher-Level Spell Slot', entries: ['The damage increases by {@scaledamage 8d6|3-9|1d6} for each spell slot level above 3.'] }],
    savingThrow: ['dexterity'], damageInflict: ['fire'],
  },
  {
    name: 'Kind Word', source: 'XPHB', level: 1, school: 'V', time: [{ number: 1, unit: 'bonus' }], range: feet(60), components: { v: true }, duration: instant,
    entries: ['A creature you can see regains Hit Points equal to {@dice 2d4} plus your spellcasting ability modifier.'],
    entriesHigherLevel: ['The healing increases by 2d4 for each spell slot level above 1.'],
  },
  {
    name: 'Hold Fast', source: 'XPHB', level: 2, school: 'E', time: action, range: feet(60), components: { v: true },
    duration: [{ type: 'timed', duration: { type: 'minute', amount: 1 }, concentration: true }],
    entries: ['The target must succeed on a Wisdom saving throw or have the {@condition Paralyzed|XPHB} condition for the duration. At the end of each of its turns, the target repeats the save, ending the spell on itself on a success.'],
    savingThrow: ['wisdom'], conditionInflict: ['paralyzed'],
  },
  {
    name: 'Spark Dart', source: 'XPHB', level: 0, school: 'V', time: action, range: feet(120), components: { v: true, s: true }, duration: instant,
    entries: ['Make a ranged spell attack against the target. On a hit, the target takes {@damage 1d10} Fire damage.'],
    scalingLevelDice: { label: 'Fire damage', scaling: { '1': '1d10', '5': '2d10', '11': '3d10', '17': '4d10' } },
    spellAttack: ['R'], damageInflict: ['fire'],
  },
];

export const spellSources = {
  PHB: {
    'Burst of Sparks': { class: [{ name: 'Sorcerer', source: 'PHB' }, { name: 'Wizard', source: 'PHB' }] },
    'Mend Wounds': { class: [{ name: 'Cleric', source: 'PHB' }] },
    'Grasp Mind': { class: [{ name: 'Wizard', source: 'PHB' }] },
  },
  XPHB: {
    'Burst of Sparks': { class: [{ name: 'Wizard', source: 'XPHB' }] },
    'Kind Word': { class: [{ name: 'Bard', source: 'XPHB' }] },
    'Hold Fast': { class: [{ name: 'Wizard', source: 'XPHB' }] },
    'Spark Dart': { class: [{ name: 'Wizard', source: 'XPHB' }] },
  },
};

export const baseItems = [
  { name: 'Rapier', source: 'XPHB', type: 'M|XPHB', rarity: 'none', weight: 2, value: 2500, weaponCategory: 'martial', property: ['F|XPHB'], mastery: ['Vex|XPHB'], dmg1: '1d8', dmgType: 'P' },
  { name: 'Greatsword', source: 'PHB', type: 'M', rarity: 'none', weight: 6, value: 5000, weaponCategory: 'martial', property: ['H', '2H'], dmg1: '2d6', dmgType: 'S' },
  { name: 'Longbow', source: 'XPHB', type: 'R|XPHB', rarity: 'none', weight: 2, value: 5000, weaponCategory: 'martial', property: ['A|XPHB', 'H|XPHB', '2H|XPHB'], range: '150/600', dmg1: '1d8', dmgType: 'P' },
  { name: 'Longsword', source: 'XPHB', type: 'M|XPHB', rarity: 'none', weaponCategory: 'martial', property: ['V|XPHB'], dmg1: '1d8', dmg2: '1d10', dmgType: 'S' },
  { name: 'Shield', source: 'XPHB', type: 'S|XPHB', rarity: 'none', weight: 6, value: 1000, ac: 2 },
  { name: 'Chain Mail', source: 'XPHB', type: 'HA|XPHB', rarity: 'none', weight: 55, value: 7500, ac: 16, strength: '13', stealth: true },
];

export const items = [
  { name: 'Ring of Warding', source: 'DMG', type: 'RG', rarity: 'rare', reqAttune: true, bonusAc: '+1', bonusSavingThrow: '+1', entries: ['You gain a +1 bonus to AC and saving throws while wearing it.'] },
  { name: 'Healing Draught', source: 'XDMG', type: 'P|XPHB', rarity: 'common', entries: ['You regain {@dice 4d4 + 4} Hit Points when you drink this.'] },
  { name: 'Riding Pony', source: 'PHB', type: 'MNT', rarity: 'none', value: 3000 },
  { name: 'Wand of Sparks', source: 'DMG', type: 'WD|DMG', rarity: 'rare', reqAttune: 'by a spellcaster', charges: 7, recharge: 'dawn', rechargeAmount: '{@dice 1d6 + 1}', attachedSpells: ['fireball'], entries: ['It has 7 charges. You can expend 1 or more of its charges to cast {@spell fireball}.'] },
];

const classFile = (name: string, source: string, faces: number, saves: string[], extra: Record<string, unknown>, feature: string) => ({
  class: [
    {
      name, source, hd: { number: 1, faces }, proficiency: saves,
      startingProficiencies: {
        armor: ['light', 'medium', '{@item shield|phb|shields}'],
        weapons: ['simple', 'martial'],
        skills: [{ choose: { from: ['athletics', 'insight', 'sleight of hand'], count: 2 } }],
      },
      ...extra,
    },
  ],
  classFeature: [{ name: feature, source, className: name, classSource: source, level: 1, entries: ['A first-level feature.'] }],
});

export const classFiles: Record<string, Record<string, unknown>> = {
  'class-paladin.json': classFile('Paladin', 'PHB', 10, ['wis', 'cha'], {
    spellcastingAbility: 'cha', casterProgression: '1/2', multiclassing: { requirements: { str: 13, cha: 13 } },
  }, 'Lay on Hands'),
  'class-warlock.json': classFile('Warlock', 'PHB', 8, ['wis', 'cha'], {
    spellcastingAbility: 'cha', casterProgression: 'pact', multiclassing: { requirements: { cha: 13 } },
  }, 'Pact Magic'),
  'class-fighter.json': {
    ...classFile('Fighter', 'PHB', 10, ['str', 'con'], { multiclassing: { requirements: { or: [{ str: 13, dex: 13 }] } } }, 'Second Wind'),
    subclass: [
      { name: 'Banner Lord', shortName: 'Banner Lord', source: 'PHB', className: 'Fighter', classSource: 'PHB' },
      { name: 'Storm Blade', shortName: 'Storm Blade', source: 'XGE', className: 'Fighter', classSource: 'PHB' },
    ],
    subclassFeature: [
      { name: 'Rally', source: 'PHB', className: 'Fighter', classSource: 'PHB', subclassShortName: 'Banner Lord', subclassSource: 'PHB', level: 3, entries: ['Rally your allies.'] },
      { name: 'Thunder Step', source: 'XGE', className: 'Fighter', classSource: 'PHB', subclassShortName: 'Storm Blade', subclassSource: 'XGE', level: 3, entries: ['Step with thunder.'] },
    ],
  },
};

export const races = {
  race: [
    {
      name: 'Dwarf', source: 'PHB', size: ['M'], speed: 25, ability: [{ con: 2 }], darkvision: 60, resist: ['poison'],
      languageProficiencies: [{ common: true, dwarvish: true }],
      entries: [{ name: 'Dwarven Resilience', type: 'entries', entries: ['You have advantage on saving throws against poison.'] }],
    },
  ],
  subrace: [
    {
      name: 'Hill', source: 'PHB', raceName: 'Dwarf', raceSource: 'PHB', ability: [{ wis: 1 }],
      entries: [{ name: 'Dwarven Toughness', type: 'entries', entries: ['Your hit point maximum increases by 1, and it increases by 1 every time you gain a level.'] }],
    },
  ],
};

export const backgrounds = {
  background: [
    {
      name: 'Temple Ward', source: 'PHB', skillProficiencies: [{ insight: true, religion: true }], languageProficiencies: [{ anyStandard: 2 }],
      startingEquipment: [{ _: [{ special: 'a prayer book' }, { item: 'pouch|phb', containsValue: 1500 }] }], entries: ['You served in a temple.'],
    },
    {
      name: 'Temple Ward', source: 'XPHB', skillProficiencies: [{ insight: true, religion: true }],
      ability: [{ choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [2, 1] } } }],
      feats: [{ 'magic initiate; cleric|xphb': true }], toolProficiencies: [{ "calligrapher's supplies": true }],
      startingEquipment: [{ A: [{ item: 'book|xphb' }, { value: 800 }], B: [{ value: 5000 }] }], entries: ['You served in a temple.'],
    },
  ],
};

export const tables = {
  table: [
    { name: 'Hoard', source: 'DMG', colLabels: ['d100', 'Item'], rows: [['01–50', 'Nothing'], ['51–99', '{@item Gem|DMG}'], ['00', 'Crown']] },
    { name: 'Weather', source: 'DMG', colLabels: ['2d6', 'Sky'], rows: [[{ type: 'cell', roll: { min: 2, max: 7 } }, 'Clear'], [{ type: 'cell', roll: { min: 8, max: 12 } }, 'Rain']] },
    { name: 'Names', source: 'DMG', rows: [['Asha'], ['Borin'], ['Cale']] },
  ],
};

/** Every file of a small 5e.tools mirror, keyed by path below the mirror address. */
export const mirrorFiles: Record<string, unknown> = {
  'data/bestiary/index.json': { MM: 'bestiary-mm.json', XMM: 'bestiary-xmm.json', MPMM: 'bestiary-mpmm.json' },
  'data/bestiary/bestiary-mm.json': { monster: [drake2014, vermin, adept] },
  'data/bestiary/bestiary-xmm.json': { monster: [drake2024, hound] },
  'data/bestiary/bestiary-mpmm.json': { monster: [houndCopy, orphanCopy] },
  'data/spells/index.json': { PHB: 'spells-phb.json', XPHB: 'spells-xphb.json' },
  'data/spells/sources.json': spellSources,
  'data/spells/spells-phb.json': { spell: spells2014 },
  'data/spells/spells-xphb.json': { spell: spells2024 },
  'data/class/index.json': { fighter: 'class-fighter.json', paladin: 'class-paladin.json', warlock: 'class-warlock.json' },
  ...Object.fromEntries(Object.entries(classFiles).map(([f, json]) => [`data/class/${f}`, json])),
  'data/items-base.json': { baseitem: baseItems },
  'data/items.json': { item: items },
  'data/feats.json': { feat: [] },
  'data/races.json': races,
  'data/backgrounds.json': backgrounds,
  'data/optionalfeatures.json': { optionalfeature: [] },
  'data/tables.json': tables,
  'data/books.json': { book: ['PHB', 'MM', 'XPHB', 'XMM', 'DMG', 'XDMG', 'XGE', 'MPMM'].map((id) => ({ id, source: id })) },
};
