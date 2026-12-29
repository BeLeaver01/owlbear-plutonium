import { describe, expect, it } from 'vitest';
import { readFeature, readFeatures } from '../data/featureReader';
import { rulesForClass } from '../data/rulebook';
import { SRD_CLASSES } from '../data/srd';
import type { FeatureRule } from '../engine/featureTypes';
import { compileFeatures } from '../engine/compileFeatures';
import { applyClassFeatures } from '../rules/classFeatures';
import type { Class5e, Subclass5e } from '../types/dnd';
import { character } from './room';

/** Invented features, written the way the books word them. */
const read = (description: string, extra: { level?: number; className?: string; name?: string } = {}) =>
  readFeature({ level: extra.level ?? 3, name: extra.name ?? 'Test Feature', description }, extra.className ?? 'Fighter');

describe('reader: always-on features', () => {
  it.each([
    ['You have Resistance to Cold and Fire damage.', [{ target: 'resist_add', value: 'cold' }, { target: 'resist_add', value: 'fire' }]],
    ['Starting at 3rd level, you have immunity to poison damage and the poisoned condition.', [{ target: 'immune_add', value: 'poison' }, { target: 'condition_immune_add', value: 'Poisoned' }]],
    ['You gain a Fly Speed equal to your Speed.', [{ target: 'fly_speed', value: 'speed' }]],
    ['You have Advantage on Wisdom saving throws.', [{ target: 'advantage_on', value: 'save_wis' }]],
    ['You gain proficiency in Charisma saving throws.', [{ target: 'save_prof', value: 'cha' }]],
    ['You gain proficiency in the Stealth and Survival skills.', [{ target: 'skill_prof', value: 'stealth' }, { target: 'skill_prof', value: 'survival' }]],
    ['Your Speed increases by 10 feet while you aren\'t wearing Heavy armor.', [{ target: 'speed', value: 10, when: ['no-heavy-armor'] }]],
    ['While your Rage is active, you have Resistance to Psychic damage.', [{ target: 'resist_add', value: 'psychic', when: ['effect:Rage'] }]],
  ])('%s', (text, mods) => {
    const rule = read(text);
    expect(rule).toMatchObject({ status: 'auto', mods });
    expect(rule.reason).toBeUndefined();
  });

  it('says so when only a part is understood, and keeps scenery out of it', () => {
    expect(read('The storm answers your call. You have Resistance to Thunder damage.').reason).toBeUndefined();
    expect(read('You have Resistance to Thunder damage. Your voice can be heard up to 600 feet away.').reason).toMatch(/part/);
  });
});

describe('reader: never guesses', () => {
  it.each([
    'While you are standing in moonlight, you have Resistance to Radiant damage.',
    'You have Resistance to Radiant damage while you are standing in moonlight.',
    'While raging in a forest, you gain the following benefits:\n• You have Resistance to Cold damage.\n• You have Advantage on Strength saving throws.',
    'You have Resistance to Fire damage. You lose this resistance if you wear metal armor.',
    'When you hit a creature that is cursed by you with a weapon attack, you deal an extra 2d6 Necrotic damage.',
    'As a Magic action, you can call a spirit that heals your friends. It restores Hit Points equal to its courage.',
    'You can speak with crows.',
  ])('%s', (text) => {
    const rule = read(text);
    expect(rule.status).toBe('manual');
    expect(rule.reason).toBeTruthy();
    expect(rule.mods ?? rule.hits ?? rule.buttons).toBeUndefined();
  });
});

describe('reader: extra damage', () => {
  it('limits it to the named attacks, once per turn, and lets it grow', () => {
    const rule = read(
      'Once per turn when you hit a creature with a weapon attack, you can deal an extra 1d6 Cold damage to the target. The extra damage increases to 2d6 when you reach level 11.'
    );
    expect(rule.hits).toEqual([{ id: 'test-feature', name: 'Test Feature', dice: [[3, '1d6'], [11, '2d6']], type: 'cold', attack: ['weapon'], oncePerTurn: true }]);
    expect(rule.status).toBe('auto');
  });

  it('asks first when it costs something', () => {
    const paid = read('When you hit a creature with a melee weapon attack, you can expend one use of your Channel Divinity to deal an extra 3d8 Radiant damage to the target.', { className: 'Paladin' });
    expect(paid).toMatchObject({ status: 'ask', hits: [{ armed: true, pool: 'res-channel-divinity-paladin', attack: ['weapon', 'melee'] }] });
    const limited = read(
      'When you hit a creature with a weapon, you can deal an extra 1d10 Force damage to it. You can use this feature a number of times equal to your Charisma modifier (minimum of once), and you regain all expended uses when you finish a Long Rest.'
    );
    expect(limited.pools).toEqual([{ id: 'res-f-test-feature', name: 'Test Feature', max: 'max(1,cha)', reset: 'long_rest' }]);
    expect(limited.hits![0]).toMatchObject({ armed: true, pool: 'res-f-test-feature' });
  });
});

describe('reader: buttons', () => {
  it('an area with a save, damage, a condition and uses', () => {
    const rule = read(
      'As a Magic action, you unleash a howl. Each creature of your choice in a 20-foot Emanation originating from you must make a Constitution saving throw (DC 8 plus your Wisdom modifier and Proficiency Bonus). On a failed save, a creature takes 4d6 Thunder damage and has the Stunned condition until the end of your next turn. On a successful save, a creature takes half as much damage only. Once you use this feature, you can\'t use it again until you finish a Short or Long Rest.',
      { name: 'Howl' }
    );
    expect(rule).toMatchObject({
      status: 'ask',
      buttons: [{
        id: 'howl', cost: 'action', pool: 'res-f-howl', aoe: { shape: 'sphere', sizeFt: 20 }, fromSelf: true, sparesAllies: true,
        save: { ability: 'con', dc: '8+wis+pb', dice: '4d6', type: 'thunder', half: true, condition: 'Stunned', untilMyTurn: 'next-end' },
      }],
      pools: [{ max: 1, reset: 'short_rest' }],
    });
  });

  it('healing, Temporary Hit Points and a buff with a length', () => {
    expect(read('As a Bonus Action, you regain Hit Points equal to 1d8 plus your Fighter level.').buttons).toEqual([
      { id: 'test-feature', name: 'Test Feature', cost: 'bonus', heal: '1d8+{lv}' },
    ]);
    const buff = read('As a Bonus Action, you can wrap yourself in bark. The bark lasts for 1 minute. For the duration, you have Resistance to Piercing damage.');
    expect(buff.buttons![0].effect).toEqual({ name: 'Test Feature', rounds: 10, mods: [{ target: 'resist_add', value: 'piercing' }] });
  });

  it('counts the uses of a feature it does not understand', () => {
    const rule = read('You can ask the wind a question. You can use this feature twice. You regain all expended uses when you finish a Long Rest.');
    expect(rule).toMatchObject({ status: 'ask', reason: expect.any(String), pools: [{ max: 2, reset: 'long_rest' }] });
    expect(rule.buttons).toBeUndefined();
  });
});

describe('reader: choices and reactions', () => {
  it('named options become a choice', () => {
    const rule = read('You gain one of the following options of your choice.\nIce Skin: You have Resistance to Cold damage.\nLong Stride: Your Speed increases by 10 feet.');
    expect(rule).toMatchObject({ status: 'ask', choice: { count: 1, options: [{ id: 'ice-skin', mods: [{ value: 'cold' }] }, { id: 'long-stride', mods: [{ value: 10 }] }] } });
  });

  it('halves damage as a reaction, but not when the text adds a condition', () => {
    expect(read('When you take damage, you can take a Reaction to halve the damage.').reactions).toEqual([{ id: 'test-feature', name: 'Test Feature', on: 'damaged', usesReaction: true, halve: true }]);
    expect(read('When you take damage from a dragon, you can take a Reaction to halve the damage.').status).toBe('manual');
  });
});

/**
 * Text from the System Reference Document 5.2.1 (Wizards of the Coast LLC, Creative Commons Attribution 4.0).
 * Reading it must give the same rules as the hand-checked rulebook.
 */
describe('reader: agrees with the hand-checked rules', () => {
  const known = (className: string, id: string): FeatureRule => {
    const c = rulesForClass(className, '2024')!;
    return [...c.features, ...c.subclasses.flatMap((s) => s.features)].find((f) => f.id === id)!;
  };
  it.each([
    ['Fighter', 'improved-critical', 3, 'mods', 'Your attack rolls with weapons and Unarmed Strikes can score a Critical Hit on a roll of 19 or 20 on the d20.'],
    ['Fighter', 'remarkable-athlete', 3, 'mods', 'Thanks to your athleticism, you have Advantage on Initiative rolls and Strength (Athletics) checks.'],
    ['Barbarian', 'mindless-rage', 6, 'mods', 'You have Immunity to the Charmed and Frightened conditions while your Rage is active.'],
    ['Barbarian', 'retaliation', 10, 'reactions', 'When you take damage from a creature that is within 5 feet of you, you can take a Reaction to make one melee attack against that creature, using a weapon or an Unarmed Strike.'],
    ['Wizard', 'empowered-evocation', 10, 'spells', 'Whenever you cast a Wizard spell from the Evocation school, you can add your Intelligence modifier to one damage roll of that spell.'],
    ['Paladin', 'radiant-strikes', 11, 'hits', 'Your strikes now carry supernatural power. When you hit a target with an attack roll using a Melee weapon or an Unarmed Strike, the target takes an extra 1d8 Radiant damage.'],
  ] as const)('%s %s', (className, id, level, key, text) => {
    const hand = known(className, id);
    const rule = readFeature({ level, name: hand.name, description: text }, className);
    const plain = (x: unknown) => JSON.parse(JSON.stringify(x), (k, v) => (k === 'attack' ? [...v].sort() : v));
    expect(plain(rule[key])).toEqual(plain(hand[key]));
  });
});

describe('an imported subclass on a character', () => {
  const crow: Subclass5e = {
    name: 'Oath of the Crow', source: 'HB', edition: '2024', level: 3, description: '',
    preparedSpells: { 3: ['Shield'], 5: ['Fireball'] },
    features: [
      { level: 3, name: 'Black Wings', description: 'As a Bonus Action, you can grow wings. The wings last for 10 minutes. For the duration, you have a Fly Speed of 30 feet. Once you use this feature, you can\'t use it again until you finish a Long Rest.' },
      { level: 7, name: 'Cold Feathers', description: 'You have Resistance to Cold damage.' },
    ],
  };
  const paladin = SRD_CLASSES.find((c) => c.className === 'Paladin')!;
  const library = { classes: [{ ...paladin, subclasses: [...paladin.subclasses, crow] } as Class5e], spells: [] };
  const at = (level: number) => applyClassFeatures(character('p', [{ className: 'Paladin', level, subclass: crow.name }]), library);

  it('gives each feature and spell at its own level', () => {
    expect(at(2).resources!.some((r) => r.id === 'res-f-black-wings')).toBe(false);
    expect(at(3).resources!.find((r) => r.id === 'res-f-black-wings')).toMatchObject({ max: 1, current: 1 });
    expect(at(3).spells.map((s) => s.name)).toEqual(['Shield']);
    expect(at(5).spells.map((s) => s.name)).toEqual(['Shield', 'Fireball']);
    expect(compileFeatures(at(6)).mods.some((m) => m.value === 'cold')).toBe(false);
    expect(compileFeatures(at(7)).mods.some((m) => m.value === 'cold')).toBe(true);
    expect(compileFeatures(at(7)).missingSubclasses).toEqual([]);
  });

  it('keeps working on a computer without the book', () => {
    const elsewhere = applyClassFeatures({ ...at(3), level: 7, classes: [{ className: 'Paladin', level: 7, subclass: crow.name, hitDie: 10 }] }, { classes: SRD_CLASSES, spells: [] });
    expect(compileFeatures(elsewhere).mods.some((m) => m.value === 'cold')).toBe(true);
  });

  it('a built-in summary without its book stays unautomated and is reported', () => {
    const vengeance = paladin.subclasses.find((s) => /vengeance/i.test(s.name))!;
    const a = applyClassFeatures(character('p', [{ className: 'Paladin', level: 7, subclass: vengeance.name }]), { classes: SRD_CLASSES, spells: [] });
    expect(compileFeatures(a).missingSubclasses).toEqual([{ className: 'Paladin', subclass: vengeance.name }]);
    expect(a.importedRules).toBeUndefined();
  });

  it('skips choices the level-up window already asks for', () => {
    expect(readFeatures('Paladin', [{ level: 4, name: 'Ability Score Improvement', description: 'You gain a feat.' }])).toEqual([]);
  });
});
