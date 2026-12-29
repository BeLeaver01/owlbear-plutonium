import 'fake-indexeddb/auto';
import { readFeatures } from '../data/featureReader';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnyEntity5e, Background5e, Class5e, Item5e, Monster5e, Race5e, Spell5e, Table5e } from '../types/dnd';
import { db } from '../data/db';
import { extractActionAutomation, parseFull5eToolsDataset, type Full5eToolsBundle } from '../data/deepParser5e';
import { importHomebrewJsonText, loadFromMirrorUrl } from '../data/mirrorAndHomebrew';
import { download5eToolsMirrorBooks, importLocal5eToolsFiles, scan5eToolsMirror } from '../data/multiBookLoader';
import { plain5eText } from '../data/tagParser';
import { monsterToActorSheet } from '../rules/characterBuilders';
import { buildWeaponActionsFromInventory, item5eToInventory, recalculateActorAc } from '../rules/inventoryEngine';
import { getSpellSlotsForClassLevels } from '../rules/spellClassRules';
import { getSpellAttackBonus, getSpellSaveDc } from '../rules/actorMath';
import { rollTableRow } from '../rules/tableRules';
import * as fx from './fixtures5e';

const parse = (bundle: unknown, options = {}) => parseFull5eToolsDataset(bundle as Full5eToolsBundle, options);
const pick = <T extends AnyEntity5e>(entities: AnyEntity5e[], category: T['category'], name: string, source?: string): T => {
  const found = entities.find((e) => e.category === category && e.name === name && (!source || e.source === source));
  if (!found) throw new Error(`${category} ${name} (${source || 'any'}) was not imported`);
  return found as T;
};
const file = (name: string, json: unknown) => ({ name, bytes: new TextEncoder().encode(JSON.stringify(json)) });

const MIRROR = 'https://mirror.example';
function mockMirror(files: Record<string, unknown> = fx.mirrorFiles): string[] {
  const requested: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const path = String(url).replace(`${MIRROR}/`, '');
    requested.push(path);
    const body = files[path];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => JSON.parse(JSON.stringify(body)) };
  });
  return requested;
}

beforeEach(async () => {
  await db.entities.clear();
  await db.books.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('B1: mirror downloads include classes', () => {
  it('finds class files by class name and installs the ticked books only', async () => {
    mockMirror();
    const scanned = await scan5eToolsMirror(`${MIRROR}/`);
    expect(scanned.sources).toContain('PHB');
    expect(scanned.sources).not.toContain('fighter');

    const res = await download5eToolsMirrorBooks(scanned, ['PHB']);
    expect(res.error).toBeUndefined();
    const saved = (await db.entities.toArray()) as unknown as AnyEntity5e[];
    expect(saved.filter((e) => e.category === 'class').map((e) => e.name).sort()).toEqual(['Fighter', 'Paladin', 'Warlock']);
    expect(saved.every((e) => e.source === 'PHB')).toBe(true);
    expect(pick<Class5e>(saved, 'class', 'Fighter').subclasses.map((s) => s.name)).toEqual(['Banner Lord']);
  });

  it('adds subclasses from a later book to the class that is already installed, and keeps them on re-import', async () => {
    mockMirror();
    const scanned = await scan5eToolsMirror(MIRROR);
    const alone = await download5eToolsMirrorBooks(scanned, ['XGE']);
    expect(alone.warnings!.join(' ')).toMatch(/Storm Blade.*Fighter/);

    await download5eToolsMirrorBooks(scanned, ['PHB']);
    const res = await download5eToolsMirrorBooks(scanned, ['XGE']);
    expect(res.totalCount).toBe(1);
    await download5eToolsMirrorBooks(scanned, ['PHB']);
    const fighter = (await db.entities.get('cls-phb-fighter')) as unknown as Class5e;
    expect(fighter.subclasses.map((s) => s.name).sort()).toEqual(['Banner Lord', 'Storm Blade']);
  });

  it('reports a mirror that answers nothing instead of claiming success', async () => {
    mockMirror({});
    const res = await download5eToolsMirrorBooks(
      { baseUrl: MIRROR, bestiaryIndex: { MM: 'bestiary-mm.json' }, spellsIndex: {}, classIndex: {}, sources: ['MM'] },
      ['MM']
    );
    expect(res.error).toMatch(/did not return any files/);
  });
});

describe('B2: 2024 wording keeps its automation', () => {
  const { entities } = parse({ monster: [fx.drake2024, fx.drake2014, fx.hound], spell: fx.spells2024 });
  const drake = pick<Monster5e>(entities, 'monster', 'Ember Drake', 'XMM');

  it('reads attacks, saves, half damage and areas from 2024 stat blocks', () => {
    expect(drake.actions.find((a) => a.name === 'Rend')).toMatchObject({
      attackType: 'melee', attackBonus: 12, damageDice: '1d10+7', damageType: 'slashing',
      secondaryDamageDice: '2d4', secondaryDamageType: 'fire', reachOrRange: '10 ft',
    });
    expect(drake.actions.find((a) => a.name === 'Cinder Breath')).toMatchObject({
      saveAbility: 'dex', saveDc: 19, halfOnSave: true, damageDice: '16d6', damageType: 'fire',
      aoe: { shape: 'cone', sizeFt: 60 }, recharge: '5-6',
    });
    const gaze = drake.actions.find((a) => a.name === 'Dread Gaze')!;
    expect(gaze).toMatchObject({ saveAbility: 'wis', saveDc: 17, halfOnSave: false });
    expect(gaze.autoTriggers?.[0]).toMatchObject({ conditionOnFail: 'Frightened', conditionDuration: 10, repeatSaveEndOfTurn: true });
  });

  it('rolls only the attacks a 2024 Multiattack really makes', () => {
    expect(drake.actions.find((a) => a.name === 'Multiattack')?.multiattackRefs).toEqual(['Rend', 'Rend', 'Rend']);
    const pickOne = extractActionAutomation('Multiattack', 'The guard makes two attacks, using Longsword or Longbow in any combination.', ['Multiattack', 'Longsword', 'Longbow']);
    expect(pickOne.multiattackRefs).toEqual(['Longsword', 'Longsword']);
  });

  it('keeps conditions that land with the hit', () => {
    expect(pick<Monster5e>(entities, 'monster', 'Dusk Hound').actions[0].conditionOnHit).toMatchObject({ name: 'Prone' });
  });

  it('still reads 2014 stat blocks', () => {
    const old = pick<Monster5e>(entities, 'monster', 'Ember Drake', 'MM');
    expect(old.actions.map((a) => a.name)).toEqual(['Multiattack', 'Bite', 'Claw', 'Cinder Breath']);
    expect(old.actions[0].multiattackRefs).toEqual(['Bite', 'Claw', 'Claw']);
    expect(old.actions[1]).toMatchObject({ attackBonus: 12, damageDice: '2d10+7', secondaryDamageDice: '2d6', secondaryDamageType: 'fire' });
    expect(old.actions[3]).toMatchObject({ saveDc: 19, halfOnSave: true, damageDice: '16d6', aoe: { shape: 'cone', sizeFt: 60 } });
  });

  it('reads the save, half damage and area of a 2024 spell', () => {
    expect(pick<Spell5e>(entities, 'spell', 'Burst of Sparks')).toMatchObject({
      saveAbility: 'dex', halfOnSave: true, damageDice: '8d6', damageType: 'fire', aoe: { shape: 'sphere', sizeFt: 20 },
    });
  });

  it('separates poison saved against from damage dealt by the hit', () => {
    const sting = extractActionAutomation('Sting', '{@atk mw} {@hit 5} to hit, reach 5 ft., one creature. {@h}5 ({@damage 1d6 + 2}) piercing damage, and the target must make a {@dc 11} Constitution saving throw, taking 10 ({@damage 3d6}) poison damage on a failed save, or half as much damage on a successful one.');
    expect(sting.damageDice).toBe('1d6+2');
    expect(sting.secondaryDamageDice).toBeUndefined();
    expect(sting.autoTriggers?.[0]).toMatchObject({ ability: 'con', dc: 11, damageDice: '3d6', damageType: 'poison', halfOnSuccess: true });
  });

  it('turns every kind of tag into plain words', () => {
    expect(plain5eText('{@atkr m,r} {@hit 5}, reach 5 ft. {@h}{@damage 1d6} {@b {@condition Prone|XPHB}}')).toBe(
      'Melee or Ranged Attack Roll: +5, reach 5 ft. Hit: 1d6 Prone'
    );
  });
});

describe('B3: copied monsters', () => {
  it('keep the original stats and apply every change', () => {
    const { entities, warnings } = parse({ monster: [fx.hound, fx.houndCopy] });
    const elder = pick<Monster5e>(entities, 'monster', 'Elder Dusk Hound');
    expect(elder).toMatchObject({ ac: 14, hp: 60, size: 'L', cr: '1', saves: { wis: 5 } });
    expect(elder.abilities.str).toBe(17);
    expect(elder.traits.map((t) => t.name)).toEqual(['Ancient Mind']);
    expect(elder.actions[0]).toMatchObject({ name: 'Bite', attackBonus: 7, damageDice: '1d10+3' });
    expect(warnings).toEqual([]);
  });

  it('warn by name when the base book is missing, and are not saved as empty stat blocks', async () => {
    const res = await importLocal5eToolsFiles([file('bestiary-mpmm.json', { monster: [fx.houndCopy, fx.orphanCopy, fx.vermin] })]);
    expect(res.totalCount).toBe(1);
    expect(res.warnings!.join('\n')).toMatch(/Elder Dusk Hound \(needs Dusk Hound\).*Monster Manual/);
    expect(res.warnings!.join('\n')).toMatch(/Lost Shade \(needs Shade\).*Volo/);
  });

  it('a mirror import reads the missing base book by itself without installing it', async () => {
    mockMirror();
    const res = await download5eToolsMirrorBooks(await scan5eToolsMirror(MIRROR), ['MPMM']);
    const saved = (await db.entities.toArray()) as unknown as AnyEntity5e[];
    expect(saved.map((e) => e.name)).toEqual(['Elder Dusk Hound']);
    expect(res.warnings!.join('\n')).toMatch(/Lost Shade/);
  });
});

describe('B4: monster details', () => {
  const { entities } = parse({ monster: [fx.drake2024, fx.drake2014, fx.vermin, fx.adept] });

  it('fills legendary actions, XP, armor notes, immunities and clean names', () => {
    const d14 = pick<Monster5e>(entities, 'monster', 'Ember Drake', 'MM');
    const d24 = pick<Monster5e>(entities, 'monster', 'Ember Drake', 'XMM');
    expect(d14).toMatchObject({ legendaryMax: 3, xp: 13000, acNotes: 'natural armor', conditionImmune: ['Charmed', 'Frightened'], speed: '40 ft, fly 80 ft' });
    expect(d14.resist).toEqual(['bludgeoning', 'piercing']);
    expect(d24.legendaryMax).toBe(4);
    expect([...d14.actions, ...d24.actions].every((a) => !a.name.includes('{@'))).toBe(true);
    const sheet = monsterToActorSheet(d14);
    expect(sheet).toMatchObject({ legendaryMax: 3, legendaryCurrent: 3, proficiencyBonus: 5 });
  });

  it('keeps flat damage and ignores two-handed alternatives', () => {
    expect(pick<Monster5e>(entities, 'monster', 'Cellar Vermin').actions[0]).toMatchObject({ damageDice: '1', damageType: 'piercing' });
    const staff = pick<Monster5e>(entities, 'monster', 'Tower Adept').actions.find((a) => a.name === 'Staff')!;
    expect(staff.damageDice).toBe('1d6');
    expect(staff.secondaryDamageDice).toBeUndefined();
  });

  it('gives casters their spells, slots, save DC and attack bonus', () => {
    const sheet = monsterToActorSheet(pick<Monster5e>(entities, 'monster', 'Tower Adept'));
    expect(sheet.spells.map((s) => s.name)).toEqual(['Fire Bolt', 'Shield', 'Magic Missile', 'Fireball']);
    expect(sheet.spellSlots).toEqual([{ level: 1, max: 4, current: 4 }, { level: 3, max: 3, current: 3 }]);
    expect(getSpellSaveDc(sheet)).toBe(14);
    expect(getSpellAttackBonus(sheet)).toBe(6);
  });

  it('gives innate casters daily uses and at-will spells', () => {
    const sheet = monsterToActorSheet(pick<Monster5e>(entities, 'monster', 'Ember Drake', 'XMM'));
    expect(sheet.spellSlots).toEqual([]);
    expect(sheet.spells.find((s) => s.name === 'Fireball')).toMatchObject({ freeUsesMax: 1, freeUsesCurrent: 1 });
    expect(sheet.spells.find((s) => s.name === 'Shield')).toMatchObject({ atWill: true });
    expect(getSpellSaveDc(sheet)).toBe(17);
  });
});

describe('B5: items', () => {
  const { entities } = parse({ baseitem: fx.baseItems, item: fx.items });
  const item = (name: string) => pick<Item5e>(entities, 'item', name);

  it('sorts items into the right types', () => {
    expect(Object.fromEntries(['Rapier', 'Shield', 'Chain Mail', 'Ring of Warding', 'Healing Draught', 'Riding Pony', 'Wand of Sparks'].map((n) => [n, item(n).itemType]))).toEqual({
      Rapier: 'weapon', Shield: 'shield', 'Chain Mail': 'armor', 'Ring of Warding': 'ring', 'Healing Draught': 'potion', 'Riding Pony': 'gear', 'Wand of Sparks': 'wand',
    });
  });

  it('finesse, heavy, range and shield AC work on a character', () => {
    expect(item('Rapier').weapon).toMatchObject({ properties: ['Finesse'], mastery: 'vex' });
    expect(item('Longsword').weapon?.properties).toEqual(['Versatile (1d10)']);
    const equip = (names: string[]) => {
      const sheet = monsterToActorSheet(pick<Monster5e>(parse({ monster: [fx.vermin] }).entities, 'monster', 'Cellar Vermin'));
      const actor = {
        ...sheet, kind: 'pc' as const, acBaseOverride: undefined, abilities: { ...sheet.abilities, str: 10, dex: 18 },
        inventory: names.map((n) => item5eToInventory(item(n), 1, { equipped: true })),
      };
      return actor;
    };
    const [rapier, sword, bow] = buildWeaponActionsFromInventory(equip(['Rapier', 'Greatsword', 'Longbow']));
    expect(rapier).toMatchObject({ damageDice: '1d8+4', reachOrRange: '5 ft' });
    expect(sword.isHeavyWeapon).toBe(true);
    expect(bow.reachOrRange).toBe('150/600 ft');
    expect(recalculateActorAc(equip(['Shield']))).toBe(16);
    expect(recalculateActorAc(equip(['Chain Mail', 'Shield']))).toBe(18);
  });

  it('keeps healing dice, charges and magic bonuses', () => {
    expect(item('Healing Draught').consumableEffect?.healDice).toBe('4d4+4');
    expect(item('Wand of Sparks').charges).toMatchObject({ max: 7, recharge: '1d6+1 dawn', linkedSpell: 'Fireball' });
    expect(item('Ring of Warding').modifiers).toEqual([{ target: 'ac', value: 1 }, { target: 'save_bonus', value: 1 }]);
  });
});

describe('B6: spells', () => {
  const { entities } = parse({ spell: [...fx.spells2014, ...fx.spells2024] }, { spellSourcesMap: fx.spellSources });
  const spell = (name: string, source?: string) => pick<Spell5e>(entities, 'spell', name, source);

  it('imports healing with the modifier and higher-slot scaling in both editions', () => {
    expect(spell('Mend Wounds')).toMatchObject({ healDice: '1d8', healAddsMod: true, upcastDice: '1d8', castingTime: '1 Action', range: 'Touch' });
    expect(spell('Kind Word')).toMatchObject({ healDice: '2d4', healAddsMod: true, upcastDice: '2d4', castingTime: '1 Bonus Action', range: '60 ft' });
    expect(spell('Mend Wounds').damageDice).toBeUndefined();
    expect(spell('Burst of Sparks', 'PHB').upcastDice).toBe('1d6');
    expect(spell('Burst of Sparks', 'XPHB').upcastDice).toBe('1d6');
  });

  it('imports durations and repeat saves', () => {
    for (const name of ['Grasp Mind', 'Hold Fast']) {
      expect(spell(name)).toMatchObject({ saveAbility: 'wis', conditionOnFail: 'Paralyzed', conditionDuration: 10, concentration: true, duration: 'Concentration, 1 minute' });
    }
    expect(spell('Hold Fast').autoTriggers?.[0]).toMatchObject({ timing: 'end_of_turn', ability: 'wis', repeatSaveEndOfTurn: true });
    expect(spell('Grasp Mind').autoTriggers?.[0]).toMatchObject({ repeatSaveEndOfTurn: true });
  });

  it('imports cantrip attacks with their level steps, and class lists', () => {
    expect(spell('Spark Dart')).toMatchObject({ attackType: 'ranged', damageDice: '1d10', cantripDice: { 1: '1d10', 5: '2d10', 11: '3d10', 17: '4d10' } });
    expect(spell('Mend Wounds').classes).toEqual(['Cleric']);
  });
});

describe('B7: classes, backgrounds and species', () => {
  const { entities } = parse({
    class: Object.values(fx.classFiles).flatMap((f) => f.class as unknown[]),
    ...fx.races,
    ...fx.backgrounds,
  });

  it('classes keep proficiencies, skill choices and caster type', () => {
    const paladin = pick<Class5e>(entities, 'class', 'Paladin');
    expect(paladin).toMatchObject({
      savingThrows: ['wis', 'cha'], armorProficiencies: ['Light', 'Medium', 'Shields'], weaponProficiencies: ['Simple', 'Martial'],
      skillChoices: { count: 2, from: ['athletics', 'insight', 'sleight of hand'] }, spellcastingType: 'half', spellcastingAbility: 'cha',
      multiclassRequirement: { all: { str: 13, cha: 13 } },
    });
    expect(pick<Class5e>(entities, 'class', 'Warlock').spellcastingType).toBe('pact');
    expect(pick<Class5e>(entities, 'class', 'Fighter')).toMatchObject({ spellcastingType: 'none', multiclassRequirement: { any: { str: 13, dex: 13 } } });
    expect(getSpellSlotsForClassLevels([{ className: 'Runecaster' as never, level: 5, hitDie: 8, spellcastingType: 'half' }]).map((p) => p.max)).toEqual([4, 2]);
  });

  it('backgrounds keep skills, tools, origin feat, abilities and gold', () => {
    expect(pick<Background5e>(entities, 'background', 'Temple Ward', 'PHB')).toMatchObject({ skills: ['insight', 'religion'], languages: 2, startingGoldGp: 15 });
    expect(pick<Background5e>(entities, 'background', 'Temple Ward', 'XPHB')).toMatchObject({
      skills: ['insight', 'religion'], originFeat: 'Magic Initiate (Cleric)', abilityOptions: ['int', 'wis', 'cha'], startingGoldGp: 8,
    });
  });

  it('subraces are joined to their species', () => {
    const hill = pick<Race5e>(entities, 'race', 'Dwarf (Hill)');
    expect(hill).toMatchObject({ speed: 25, darkvision: 60, abilityBonuses: { con: 2, wis: 1 }, languages: ['Common', 'Dwarvish'] });
    expect(hill.resist).toContain('poison');
    expect(hill.modifiers).toContainEqual({ target: 'hp_max_per_level', value: 1 });
  });

  it('a temporary resistance in a class feature is not made permanent', () => {
    const cls = parse({
      class: [{ name: 'Monk', source: 'PHB', hd: { faces: 8 }, proficiency: ['str', 'dex'] }],
      classFeature: [{ name: 'Battle Fury', className: 'Monk', classSource: 'PHB', level: 1, entries: ['While raging, you have resistance to bludgeoning damage.'] }],
    }).entities[0] as Class5e;
    const [fury] = readFeatures('Monk', cls.features);
    expect(fury.mods).toEqual([{ target: 'resist_add', value: 'bludgeoning', when: ['effect:Rage'] }]);
    const [other] = readFeatures('Monk', [{ ...cls.features[0], description: 'While your fury lasts, you have resistance to bludgeoning damage.' }]);
    expect(other).toMatchObject({ status: 'manual', reason: expect.any(String) });
    expect(other.mods).toBeUndefined();
  });
});

describe('B8: the Blocklist & Mirror tab and Homebrew use the Book Shelf importer', () => {
  it('loads core books from a mirror with full automation and book records', async () => {
    mockMirror();
    const res = await loadFromMirrorUrl(MIRROR);
    expect(res.error).toBeUndefined();
    const drake = (await db.entities.get('mon-xmm-ember-drake')) as unknown as Monster5e;
    expect(drake.actions.find((a) => a.name === 'Rend')?.attackBonus).toBe(12);
    expect((await db.entities.get('cls-phb-fighter'))?.name).toBe('Fighter');
    expect((await db.books.toArray()).map((b) => b.sourceCode)).toEqual(expect.arrayContaining(['PHB', 'XMM', 'XPHB']));
  });

  it('imports homebrew files with every category and keeps earlier ids', async () => {
    const pack = await importHomebrewJsonText(
      JSON.stringify({
        _meta: { sources: [{ json: 'HBK', full: 'House Book', authors: ['GM'] }] },
        monster: [{ ...fx.drake2024, source: 'HBK' }],
        class: [{ name: 'Runner', source: 'HBK', hd: { faces: 8 }, proficiency: ['dex'] }],
        table: [{ ...fx.tables.table[0], source: 'HBK' }],
      })
    );
    expect(pack.name).toBe('House Book');
    expect(pack.entities.map((e) => e.category).sort()).toEqual(['class', 'monster', 'table']);
    const drake = pick<Monster5e>(pack.entities, 'monster', 'Ember Drake');
    expect(drake.id).toBe('hb-mon-HBK-ember-drake');
    expect(drake.edition).toBe('homebrew');
    expect(drake.actions.find((a) => a.name === 'Cinder Breath')?.saveDc).toBe(19);
  });
});

describe('E8: rollable tables respect ranges', () => {
  const { entities } = parse(fx.tables);
  const table = (name: string) => pick<Table5e>(entities, 'table', name);

  it('imports ranges, two-dice tables and plain lists', () => {
    expect(table('Hoard')).toMatchObject({ dice: '1d100', rows: [{ min: 1, max: 50, result: 'Nothing' }, { min: 51, max: 99 }, { min: 100, max: 100, result: 'Crown' }] });
    expect(table('Weather')).toMatchObject({ dice: '2d6', rows: [{ min: 2, max: 7, result: 'Clear' }, { min: 8, max: 12, result: 'Rain' }] });
    expect(table('Names')).toMatchObject({ dice: '1d3', rows: [{ min: 1, max: 1, result: 'Asha' }, { min: 2 }, { min: 3 }] });
  });

  it('picks the row whose range holds the roll', () => {
    expect(rollTableRow(table('Hoard'), () => 50)).toMatchObject({ total: 50, row: { result: 'Nothing' } });
    expect(rollTableRow(table('Hoard'), () => 51).row?.result).toContain('Gem');
    expect(rollTableRow(table('Hoard'), () => 100).row?.result).toBe('Crown');
    expect(rollTableRow(table('Weather'), () => 4)).toMatchObject({ total: 8, row: { result: 'Rain' } });
  });
});
