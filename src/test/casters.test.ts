import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enrichSpellAutomation } from '../data/automationParsers';
import { SRD_SPELLS } from '../data/srd';
import { compileFeatures, featureActions } from '../engine/compileFeatures';
import { syncFeatures } from '../engine/syncFeatures';
import { applyPolymorph, isWildShapeForm } from '../rules/characterBuilders';
import { getAbilityCheckModifier, getInitiativeModifier, getSkillModifier, getSpellSaveDc } from '../rules/actorMath';
import { buildWeaponActionsFromInventory } from '../rules/inventoryEngine';
import { spellToActorEntry } from '../rules/spellClassRules';
import type { ActorSheet, ActorSpellEntry, Monster5e } from '../types/dnd';
import { accept, actor, arm, character, forceSave, lastAttack, monster, press, roll, room, start, store, swing, uses } from './room';

const spell = (name: string, extra: Partial<ActorSpellEntry> = {}): ActorSpellEntry => ({
  ...spellToActorEntry(enrichSpellAutomation(SRD_SPELLS.find((s) => s.name === name)!)), ...extra,
});
const lookup = (name: string) => {
  const known = SRD_SPELLS.find((s) => s.name === name);
  return known ? spell(name) : { ...spell('Shield'), name, id: name };
};
const slots = [1, 2, 3, 4, 5].map((level) => ({ level, current: 2, max: 2 }));
type Edition = '2014' | '2024';
const hero = (className: string, level: number, subclass?: string, extra: Partial<ActorSheet> = {}) =>
  character('hero', [{ className, level, subclass }], {
    spellSlots: slots, spellcastingAbility: compileAbility[className], edition: '2024' as Edition, ...extra,
  });
const compileAbility: Record<string, 'int' | 'wis' | 'cha'> = { Bard: 'cha', Cleric: 'wis', Druid: 'wis', Sorcerer: 'cha', Warlock: 'cha', Wizard: 'int' };
const cast = (entry: ActorSpellEntry, level: number, ...targets: string[]) =>
  store().castTokenSpell('t-hero', entry, level, { override: true, targetIds: targets.map((t) => `t-${t}`) });
const applyAll = () => store().pendingPrompts.forEach((p) => store().applyPromptResults(p.id));
const undead = (id: string, extra: Partial<ActorSheet> = {}) => monster(id, { type: 'undead', ...extra });
const names = (id: string) => featureActions(actor(id)).map((a) => a.name);
const slotLeft = (level: number) => actor('hero').spellSlots.find((p) => p.level === level)!.current;

beforeEach(() => { roll(11); });
afterEach(() => { vi.restoreAllMocks(); });

describe('Bard', () => {
  it('Bardic Inspiration lends a die, comes back on a Short Rest from level 5, or for a slot', () => {
    start(hero('Bard', 5), character('ally', [{ className: 'Fighter', level: 1 }]));
    press('hero', 'Bardic Inspiration', { override: true, targetIds: ['t-ally'] });
    expect(actor('ally').activeEffects[0].modifiers[0]).toMatchObject({ target: 'inspiration_die', value: 'd8' });
    expect(uses('hero', 'res-bardic-insp')).toBe(2);
    press('hero', 'Spell slot → Bardic Inspiration', { override: true });
    expect([uses('hero', 'res-bardic-insp'), slotLeft(1)]).toEqual([3, 1]);
    press('hero', 'Bardic Inspiration', { override: true, targetIds: ['t-ally'] });
    store().shortRestAll();
    expect(uses('hero', 'res-bardic-insp')).toBe(3);
    start(hero('Bard', 4), character('ally', [{ className: 'Fighter', level: 1 }]));
    press('hero', 'Bardic Inspiration', { override: true, targetIds: ['t-ally'] });
    store().shortRestAll();
    expect(uses('hero', 'res-bardic-insp')).toBe(2);
  });

  it('Jack of All Trades: skills in 2024, every check and initiative in 2014', () => {
    const of = (edition: Edition, level: number) => {
      const b = hero('Bard', level, undefined, { edition });
      return [getSkillModifier(b, 'athletics'), getAbilityCheckModifier(b, 'str'), getInitiativeModifier(b)];
    };
    const base = of('2024', 1);
    expect(of('2024', 9)).toEqual([base[0] + 2, base[1], base[2]]);
    expect(of('2014', 9)).toEqual([base[0] + 2, base[1] + 2, base[2] + 2]);
  });

  it('Cutting Words turns a hit into a miss before damage is dealt, or lowers the damage', () => {
    const lore = () => room([hero('Bard', 5, 'College of Lore'), character('ally', [{ className: 'Fighter', level: 1 }]), monster('foe')], { ally: [2, 0], foe: [3, 0] });
    lore();
    swing('foe', 'ally');
    const before = actor('ally').maxHp;
    expect(actor('ally').hp).toBe(before);
    expect(store().pendingReactions.map((r) => r.ruleId)).toEqual(['cutting-words-attack', 'cutting-words-damage']);
    accept('cutting-words-attack');
    expect(actor('ally').hp).toBe(before);
    expect(lastAttack().hit).toBe(false);
    expect(store().pendingReactions.filter((r) => !r.resolved)).toEqual([]);
    expect(actor('hero').turnUsage?.reactionUsed).toBe(true);

    lore();
    const full = (() => { swing('foe', 'ally'); return lastAttack().damageTotal; })();
    accept('cutting-words-damage');
    store().pendingReactions.filter((r) => !r.resolved).forEach((r) => store().resolveReactionPrompt(r.id, false));
    expect(before - actor('ally').hp).toBe(Math.max(0, full - 5));

    lore();
    swing('foe', 'ally');
    store().pendingReactions.forEach((r) => store().resolveReactionPrompt(r.id, false));
    expect(actor('ally').hp).toBe(before - full);
  });

  it('Countercharm lets an ally roll again with Advantage', () => {
    room([hero('Bard', 7), character('ally', [{ className: 'Fighter', level: 1 }]), monster('foe')]);
    const result = forceSave('ally', { dc: 16, conditionOnFail: 'Frightened' });
    expect(result().passed).toBe(false);
    roll(19);
    accept('countercharm');
    expect(result().passed).toBe(true);
  });

  it('Peerless Skill costs nothing when the roll still fails', () => {
    start(hero('Bard', 14, 'College of Lore'));
    const check = forceSave('hero', { checkType: 'ability_check', ability: 'str', dc: 30 });
    accept('peerless-skill-check-failed');
    expect([check().passed, uses('hero', 'res-bardic-insp')]).toEqual([false, 3]);
  });

  it('Superior Inspiration refills to two in 2024, and to one when empty in 2014', () => {
    const after = (edition: Edition, level: number, left: number) => {
      room([hero('Bard', level, undefined, { edition }), monster('foe')]);
      store().updateActor('hero', (a) => ({ ...a, resources: a.resources!.map((r) => ({ ...r, current: left })) }));
      store().rollInitiativeAll();
      return uses('hero', 'res-bardic-insp');
    };
    expect([after('2024', 18, 0), after('2024', 18, 3), after('2014', 20, 0), after('2014', 20, 1)]).toEqual([2, 3, 1, 1]);
  });
});

describe('Cleric', () => {
  it('Divine Spark heals or harms, and grows', () => {
    start(hero('Cleric', 7, 'Life Domain', { hp: 50 }));
    press('hero', 'Divine Spark: Heal', { override: true, targetIds: ['t-hero'] });
    expect(actor('hero').hp).toBe(50 + 5 + 5 + 3);
    press('hero', 'Divine Spark: Harm', { override: true, targetIds: ['t-foe'], damageType: 'necrotic' });
    expect(store().pendingPrompts[0]).toMatchObject({ damageType: 'necrotic', halfOnSuccess: true });
    expect(uses('hero', 'res-channel-divinity')).toBe(1);
  });

  it('Turn Undead frightens and incapacitates undead only, and Sear Undead does not end it', () => {
    roll(2);
    start(hero('Cleric', 5), undead('ghoul'));
    press('hero', 'Turn Undead');
    applyAll();
    expect(actor('foe').conditions).toEqual([]);
    expect(actor('ghoul').conditions.map((c) => c.name)).toEqual(['Frightened', 'Incapacitated']);
    expect(actor('ghoul').hp).toBeLessThan(200);
    store().adjustTokenHp('t-ghoul', -1, 'fire');
    expect(actor('ghoul').conditions).toEqual([]);
  });

  it('Destroy Undead kills weak undead that fail, and Undo brings them back', () => {
    roll(2);
    start(hero('Cleric', 8, undefined, { edition: '2014' }), undead('ghoul', { cr: '1' }), undead('wight', { cr: '3' }));
    press('hero', 'Turn Undead');
    applyAll();
    expect([actor('ghoul').hp, actor('wight').hp]).toEqual([0, 200]);
    expect(actor('wight').activeEffects.map((e) => e.name)).toEqual(['Turned']);
    store().undoCombatLog(store().logs.find((l) => /destroyed/.test(l.title))!.id);
    expect(actor('ghoul').hp).toBe(200);
  });

  it('Life Domain: more healing, healing for the cleric, and highest dice', () => {
    const cure = (level: number) => {
      start(hero('Cleric', level, 'Life Domain', { hp: 50 }), character('ally', [{ className: 'Fighter', level: 1 }], { hp: 10, maxHp: 100 }));
      cast(spell('Cure Wounds'), 2, 'ally');
      return [actor('ally').hp - 10, actor('hero').hp - 50];
    };
    const [plain] = cure(1);
    expect(cure(3)).toEqual([plain + 4, 0]);
    expect(cure(6)).toEqual([plain + 4, 4]);
    expect(cure(17)).toEqual([4 * 8 + 3 + 4, 4]);
  });

  it('Preserve Life shares its HP and stops at half', () => {
    start(hero('Cleric', 3, 'Life Domain'), character('a', [{ className: 'Fighter', level: 1 }], { hp: 10, maxHp: 100 }), character('b', [{ className: 'Fighter', level: 1 }], { hp: 48, maxHp: 100 }));
    press('hero', 'Preserve Life', { override: true, targetIds: ['t-a', 't-b'] });
    expect([actor('a').hp, actor('b').hp]).toEqual([18, 50]);
  });

  it('Blessed Strikes: the switch stays on, once per turn, with the chosen type', () => {
    start(hero('Cleric', 14, undefined, { featureChoices: { 'blessed-strikes': ['divine-strike'] } }));
    arm('hero', 'divine-strike-necrotic');
    expect([swing('hero', 'foe'), swing('hero', 'foe')]).toEqual([5 + 10, 5]);
    expect(lastAttack().hit).toBe(true);
    store().nextTurn();
    store().nextTurn();
    expect(swing('hero', 'foe')).toBe(15);
    expect(names('hero')).not.toContain('Potent Spellcasting: Temporary HP');
    start(hero('Cleric', 14, undefined, { featureChoices: { 'blessed-strikes': ['potent-spellcasting'] } }));
    press('hero', 'Potent Spellcasting: Temporary HP', { override: true, targetIds: ['t-hero'] });
    expect(actor('hero').tempHp).toBe(6);
  });

  it('Divine Intervention casts at its own level without a slot, once', () => {
    start(hero('Cleric', 10));
    arm('hero', 'divine-intervention');
    cast(spell('Bless'), 1, 'hero');
    expect([slotLeft(1), uses('hero', 'res-divine-intervention')]).toEqual([2, 0]);
    cast(spell('Bless'), 1, 'hero');
    expect(slotLeft(1)).toBe(1);
  });

  it('Thaumaturge helps two skills only', () => {
    const c = (picks: string[]) => hero('Cleric', 1, undefined, { featureChoices: { 'divine-order': picks } });
    const gain = (s: 'arcana' | 'religion' | 'history') => getSkillModifier(c(['thaumaturge']), s) - getSkillModifier(c(['protector']), s);
    expect([gain('arcana'), gain('religion'), gain('history')]).toEqual([3, 3, 0]);
  });
});

describe('Druid', () => {
  const beast = { id: 'm-wolf', name: 'Wolf', type: 'beast', size: 'M', cr: '1/4', ac: 12, hp: 11, speed: '40 ft', abilities: { str: 14, dex: 15, con: 12, int: 3, wis: 12, cha: 6 }, actions: [] } as unknown as Monster5e;

  it('Wild Shape asks for a form, then spends the use; closing the window costs nothing', () => {
    start(hero('Druid', 5));
    press('hero', 'Wild Shape');
    expect([store().polymorphTokenId, uses('hero', 'res-wild-shape')]).toEqual(['t-hero', 2]);
    press('hero', 'Wild Shape', { form: beast });
    expect(actor('hero').polymorph?.formName).toBe('Wolf');
    expect([actor('hero').tempHp, uses('hero', 'res-wild-shape')]).toEqual([5, 1]);
    const limits = (level: number, edition: Edition) => ['1/4', '1/2', '1', '2'].filter((cr) => isWildShapeForm(hero('Druid', level, undefined, { edition }), { ...beast, cr }));
    expect([limits(2, '2024'), limits(4, '2024'), limits(8, '2014')]).toEqual([['1/4'], ['1/4', '1/2'], ['1/4', '1/2', '1']]);
    expect(isWildShapeForm(hero('Druid', 7), { ...beast, speed: '10 ft, fly 60 ft' })).toBe(false);
    expect(isWildShapeForm(hero('Druid', 2, undefined, { edition: '2014' }), { ...beast, speed: '30 ft, swim 30 ft' })).toBe(false);
  });

  it('Primal Strike also counts in Beast form', () => {
    start(hero('Druid', 7, undefined, { featureChoices: { 'elemental-fury': ['primal-strike'] } }));
    store().updateActor('hero', (a) => applyPolymorph(a, beast, 'wild_shape'));
    arm('hero', 'primal-strike-cold');
    const bite = { id: 'bite', name: 'Bite', category: 'action' as const, attackType: 'melee' as const, attackBonus: 5, damageDice: '1d8', damageType: 'piercing' as const, description: '' };
    expect(swing('hero', 'foe', bite)).toBe(10);
  });

  it('Wild Resurgence needs an empty pool, and trades a use for a slot once', () => {
    start(hero('Druid', 5));
    expect(names('hero')).not.toContain('Spell slot → Wild Shape');
    store().updateActor('hero', (a) => ({ ...a, spellSlots: a.spellSlots.map((p) => ({ ...p, current: 1 })) }));
    press('hero', 'Wild Shape → Level 1 slot');
    expect([slotLeft(1), uses('hero', 'res-wild-shape'), uses('hero', 'res-wild-resurgence')]).toEqual([2, 1, 0]);
    store().updateActor('hero', (a) => ({ ...a, resources: a.resources!.map((r) => ({ ...r, current: 0 })) }));
    press('hero', 'Spell slot → Wild Shape');
    expect([slotLeft(1), uses('hero', 'res-wild-shape')]).toEqual([1, 1]);
  });

  it('the land sets the prepared spells and the resistance', () => {
    const d = (level: number, land: string) => syncFeatures(hero('Druid', level, 'Circle of the Land', { featureChoices: { 'circle-spells': [land] } }), lookup);
    expect(d(5, 'polar').spells.map((s) => s.name)).toEqual(['Speak with Animals', 'Fog Cloud', 'Hold Person', 'Ray of Frost', 'Sleet Storm']);
    expect(d(3, 'arid').spells.map((s) => s.name)).toEqual(['Speak with Animals', 'Blur', 'Burning Hands', 'Fire Bolt']);
    const swapped = syncFeatures({ ...d(3, 'arid'), featureChoices: { 'circle-spells': ['tropical'] } }, lookup);
    expect(swapped.spells.map((s) => s.name)).toEqual(['Speak with Animals', 'Acid Splash', 'Ray of Sickness', 'Web']);
    start(d(10, 'polar'));
    store().adjustTokenHp('t-hero', -20, 'cold');
    store().adjustTokenHp('t-hero', -20, 'fire');
    expect(actor('hero').maxHp - actor('hero').hp).toBe(30);
  });

  it("Land's Aid harms enemies and then heals one creature", () => {
    start(hero('Druid', 3, 'Circle of the Land', { hp: 50 }));
    expect(names('hero')).not.toContain("Land's Aid: Heal");
    press('hero', "Land's Aid", { override: true, originOverride: store().tokens.find((t) => t.id === 't-foe')!.position });
    expect(store().pendingPrompts[0].targets.map((t) => t.tokenId)).toEqual(['t-foe']);
    press('hero', "Land's Aid: Heal", { override: true, targetIds: ['t-hero'] });
    expect(actor('hero').hp).toBe(58);
    expect(names('hero')).not.toContain("Land's Aid: Heal");
  });

  it('Natural Recovery: a free Circle Spell, and slots worth half the level', () => {
    start(syncFeatures(hero('Druid', 6, 'Circle of the Land', { featureChoices: { 'circle-spells': ['polar'] } }), lookup));
    arm('hero', 'free-circle-spell');
    cast(spell('Bless'), 1, 'hero');
    expect(slotLeft(1), 'Bless is not a Circle Spell').toBe(1);
    cast(actor('hero').spells.find((s) => s.name === 'Hold Person')!, 2, 'foe');
    expect([slotLeft(2), uses('hero', 'res-free-circle-spell')]).toEqual([2, 0]);
    expect(names('hero')).toContain('Natural Recovery: Level 1 slot');
    expect(names('hero')).not.toContain('Natural Recovery: Level 2 slot');
    press('hero', 'Natural Recovery: Level 1 slot');
    expect([slotLeft(1), uses('hero', 'res-natural-recovery')]).toEqual([2, 2]);
  });

  it('Nature Magician turns uses into one higher slot', () => {
    start(hero('Druid', 20));
    press('hero', 'Nature Magician: Level 4 slot');
    expect([slotLeft(4), uses('hero', 'res-wild-shape')]).toEqual([3, 2]);
  });
});

describe('Sorcerer', () => {
  const blast = spell('Fire Bolt');
  const meta = (level: number, picks: string[], extra: Partial<ActorSheet> = {}, subclass?: string) =>
    hero('Sorcerer', level, subclass, { featureChoices: { metamagic: picks, ...extra.featureChoices }, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'featureChoices')) });

  it('Innate Sorcery raises the DC and gives Advantage on spell attacks only', () => {
    start(hero('Sorcerer', 7));
    const dc = getSpellSaveDc(actor('hero'));
    press('hero', 'Innate Sorcery');
    expect(getSpellSaveDc(actor('hero'))).toBe(dc + 1);
    cast(blast, 0, 'foe');
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('adv');
    swing('hero', 'foe');
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('normal');
    expect(names('hero')).not.toContain('Innate Sorcery (2 Sorcery Points)');
    press('hero', 'Innate Sorcery', { override: true });
    press('hero', 'Innate Sorcery (2 Sorcery Points)', { override: true });
    expect(uses('hero', 'res-sorcery-points')).toBe(5);
  });

  it('Font of Magic trades slots and points both ways', () => {
    start(hero('Sorcerer', 5));
    press('hero', '3 Sorcery Points → Level 2 slot');
    expect([slotLeft(2), uses('hero', 'res-sorcery-points')]).toEqual([3, 2]);
    press('hero', 'Level 2 slot → 2 Sorcery Points');
    expect([slotLeft(2), uses('hero', 'res-sorcery-points')]).toEqual([2, 4]);
    expect(names('hero')).not.toContain('6 Sorcery Points → Level 4 slot');
    store().updateActor('hero', (a) => ({ ...a, resources: a.resources!.map((r) => ({ ...r, current: 5 })) }));
    press('hero', '2 Sorcery Points → Level 1 slot');
    store().longRestAll();
    expect(actor('hero').spellSlots.map((p) => p.current)).toEqual([2, 2, 2, 2, 2]);
  });

  it('one Metamagic option on a spell; two with Sorcery Incarnate; Empowered is extra', () => {
    const spend = (active: boolean, level = 10) => {
      start(meta(level, ['subtle-spell', 'heightened-spell', 'empowered-spell']));
      if (active) press('hero', 'Innate Sorcery');
      ['subtle-spell', 'heightened-spell', 'empowered-spell'].forEach((r) => arm('hero', r));
      const before = uses('hero', 'res-sorcery-points');
      cast(spell('Fireball'), 3, 'foe');
      return before - uses('hero', 'res-sorcery-points');
    };
    expect([spend(false), spend(true)]).toEqual([1 + 1, 1 + 2 + 1]);
  });

  it('Arcane Apotheosis pays for one option each turn', () => {
    start(meta(20, ['subtle-spell']));
    press('hero', 'Innate Sorcery');
    arm('hero', 'subtle-spell');
    cast(blast, 0, 'foe');
    expect(uses('hero', 'res-sorcery-points')).toBe(20);
    arm('hero', 'subtle-spell');
    cast(blast, 0, 'foe');
    expect(uses('hero', 'res-sorcery-points')).toBe(19);
  });

  it('Transmuted Spell changes the type, and Elemental Affinity follows it', () => {
    start(meta(6, ['transmuted-spell'], { featureChoices: { 'elemental-affinity': ['cold'] } }, 'Draconic Sorcery'));
    cast(blast, 0, 'foe');
    const plain = 200 - actor('foe').hp;
    arm('hero', 'transmuted-cold');
    cast(blast, 0, 'foe');
    expect(200 - actor('foe').hp - plain).toBe(plain + 3);
    expect(lastAttack().damageType).toBe('cold');
  });

  it('Seeking Spell rolls a missed spell attack again', () => {
    roll(2);
    start(meta(5, ['seeking-spell']));
    cast(blast, 0, 'foe');
    expect(actor('foe').hp).toBe(200);
    roll(15);
    accept('seeking-spell');
    expect(actor('foe').hp).toBeLessThan(200);
    expect(uses('hero', 'res-sorcery-points')).toBe(4);
  });

  it('Twinned Spell in 2014 costs the spell level and adds a target', () => {
    start(meta(5, ['twinned-spell'], { edition: '2014' }), monster('two'));
    arm('hero', 'twinned-spell');
    cast(blast, 0, 'foe', 'two');
    expect([actor('foe').hp < 200, actor('two').hp < 200, uses('hero', 'res-sorcery-points')]).toEqual([true, true, 4]);
  });

  it('Draconic: HP, AC, wings and presence', () => {
    const plain = syncFeatures(hero('Sorcerer', 5));
    const dragon = syncFeatures(hero('Sorcerer', 5, 'Draconic Sorcery'));
    expect(dragon.maxHp - plain.maxHp).toBe(5);
    expect(dragon.ac).toBeGreaterThan(plain.ac);
    start(hero('Sorcerer', 18, 'Draconic Bloodline', { edition: '2014' }));
    press('hero', 'Draconic Presence (Fear)');
    expect(uses('hero', 'res-sorcery-points')).toBe(13);
    roll(2);
    store().nextTurn();
    expect(store().pendingPrompts[0]).toMatchObject({ ability: 'wis', conditionOnFail: 'Frightened' });
    expect(store().pendingPrompts[0].targets.map((t) => t.tokenId)).toEqual(['t-foe']);
  });
});

describe('Warlock', () => {
  const pact = [{ level: 5, current: 0, max: 3, isPact: true }];
  const lock = (level: number, picks: string[], extra: Partial<ActorSheet> = {}, subclass?: string) =>
    hero('Warlock', level, subclass, { spellSlots: pact, featureChoices: { 'eldritch-invocations': picks }, ...extra });
  const beam = spell('Eldritch Blast');

  it('Agonizing Blast counts for every beam, Repelling Blast pushes, Eldritch Spear reaches further', () => {
    const hit = (picks: string[]) => { start(lock(5, picks)); cast(beam, 0, 'foe'); return 200 - actor('foe').hp; };
    expect(hit(['agonizing-blast']) - hit([])).toBe(2 * 3);
    start(lock(5, ['repelling-blast']));
    const x = store().tokens.find((t) => t.id === 't-foe')!.position.x;
    arm('hero', 'repelling-blast');
    cast(beam, 0, 'foe');
    expect(store().tokens.find((t) => t.id === 't-foe')!.position.x).not.toBe(x);
    expect(compileFeatures(lock(5, ['eldritch-spear'])).spells).toHaveLength(1);
  });

  it('Magical Cunning returns half, and all at level 20', () => {
    const back = (level: number) => { start(lock(level, [])); press('hero', 'Magical Cunning'); return actor('hero').spellSlots[0].current; };
    expect([back(2), back(11), back(20)]).toEqual([1, 2, 3]);
  });

  it('invocations below their level do nothing', () => {
    expect(compileFeatures(lock(4, ['thirsting-blade'])).attacks).toBe(1);
    expect(compileFeatures(lock(5, ['thirsting-blade'])).attacks).toBe(2);
    expect(compileFeatures(lock(12, ['thirsting-blade', 'devouring-blade'])).attacks).toBe(3);
  });

  it('spells at will need no slot, and go when the invocation goes', () => {
    const a = syncFeatures(lock(2, ['armor-of-shadows']), lookup);
    expect(a.spells).toMatchObject([{ name: 'Mage Armor', atWill: true }]);
    expect(syncFeatures({ ...a, featureChoices: {} }, lookup).spells).toEqual([]);
    const known = syncFeatures(lock(2, ['armor-of-shadows'], { spells: [lookup('Mage Armor')] }), lookup);
    expect(known.spells[0].atWill).toBe(true);
    expect(syncFeatures({ ...known, featureChoices: {} }, lookup).spells).toMatchObject([{ name: 'Mage Armor' }]);
    expect(syncFeatures({ ...known, featureChoices: {} }, lookup).spells[0].atWill).toBeUndefined();
  });

  it('the pact weapon uses CHA, and Eldritch Smite spends a pact slot', () => {
    const sword = { instanceId: 's', name: 'Longsword', equipped: true, quantity: 1, weapon: { kind: 'martial', range: 'melee', damageDice: '1d8', damageType: 'slashing', properties: [] } };
    const armed = (picks: string[]) => lock(5, picks, { abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 18 }, inventory: [sword] } as never);
    expect(buildWeaponActionsFromInventory(armed(['pact-of-the-blade']))[0].attackBonus).toBe(buildWeaponActionsFromInventory(armed([]))[0].attackBonus! + 4);
    start(lock(5, ['pact-of-the-blade', 'eldritch-smite'], { spellSlots: [{ level: 3, current: 1, max: 2, isPact: true }] }));
    arm('hero', 'eldritch-smite-3');
    expect(swing('hero', 'foe')).toBe(5 + 4 * 5);
    expect(actor('foe').conditions.map((c) => c.name)).toEqual(['Prone']);
    expect(actor('hero').spellSlots[0].current).toBe(0);
  });

  it("Dark One's Blessing, Own Luck, Resilience and Hurl Through Hell", () => {
    start(lock(14, [], { featureChoices: { 'fiendish-resilience': ['fire'] } }, 'Fiend Patron'), monster('weak', { hp: 1, maxHp: 5 }));
    swing('hero', 'weak');
    expect(actor('hero').tempHp).toBe(17);
    store().updateActor('hero', (a) => ({ ...a, tempHp: 0 }));
    store().adjustTokenHp('t-hero', -20, 'fire');
    expect(actor('hero').maxHp - actor('hero').hp).toBe(10);
    const save = forceSave('hero', { ability: 'str', dc: 15 });
    accept('dark-ones-luck-save-failed');
    expect(save().passed).toBe(true);
    arm('hero', 'hurl-through-hell');
    roll(12);
    swing('hero', 'foe');
    expect(store().pendingPrompts.find((p) => p.sourceName.includes('Hurl'))).toMatchObject({ ability: 'cha', damageDice: '8d10', conditionOnFail: 'Incapacitated' });
    expect(uses('hero', 'res-hurl-through-hell')).toBe(0);
  });

  it('Mystic Arcanum and Signature Spells give free casts of the chosen spells', () => {
    const w = syncFeatures(lock(11, [], { spells: [spell('Disintegrate')], featureChoices: { 'mystic-arcanum-6': ['Disintegrate'] } }), lookup);
    expect(w.spells[0]).toMatchObject({ prepared: true, freeUsesMax: 1 });
    start(syncFeatures(hero('Wizard', 20, undefined, { spells: [spell('Haste')], featureChoices: { 'signature-spells': ['Haste'], 'spell-mastery-1': ['Shield'] } }), lookup));
    cast(actor('hero').spells.find((s) => s.name === 'Haste')!, 3, 'hero');
    expect([slotLeft(3), actor('hero').spells.find((s) => s.name === 'Haste')!.freeUsesCurrent]).toEqual([2, 0]);
    store().shortRestAll();
    expect(actor('hero').spells.find((s) => s.name === 'Haste')!.freeUsesCurrent).toBe(1);
    expect(actor('hero').spells.find((s) => s.name === 'Shield')).toMatchObject({ atWill: true });
  });
});

describe('Wizard', () => {
  const evoker = (level: number, extra: Partial<ActorSheet> = {}) => hero('Wizard', level, 'Evoker', extra);

  it('Potent Cantrip: a miss still hurts in 2024, only saves in 2014', () => {
    const miss = (edition: Edition) => { roll(2); start(evoker(6, { edition })); cast(spell('Fire Bolt'), 0, 'foe'); return actor('foe').hp < 200; };
    expect([miss('2024'), miss('2014')]).toEqual([true, false]);
  });

  it('Sculpt Spells spares allies from an Evocation spell', () => {
    start(evoker(6), character('ally', [{ className: 'Fighter', level: 1 }]));
    const full = actor('ally').hp;
    roll(2);
    cast(spell('Fireball'), 3, 'foe', 'ally');
    store().pendingPrompts.forEach((p) => { store().rollAllPromptTargets(p.id); store().applyPromptResults(p.id); });
    expect(actor('ally').hp).toBe(full);
    expect(actor('foe').hp).toBeLessThan(200);
  });

  it('Empowered Evocation and Overchannel', () => {
    start(evoker(14, { abilities: { str: 10, dex: 14, con: 14, int: 18, wis: 10, cha: 10 } }));
    arm('hero', 'overchannel');
    roll(2);
    cast(spell('Fireball'), 3, 'foe');
    applyAll();
    expect(200 - actor('foe').hp).toBe(8 * 6 + 4);
    expect(uses('hero', 'res-overchannel')).toBe(0);
  });

  it('Arcane Recovery gives back slots up to half the level, none above 5', () => {
    start(evoker(5, { spellSlots: slots.map((p) => ({ ...p, current: 0 })) }));
    press('hero', 'Arcane Recovery: Level 2 slot');
    expect(names('hero').filter((n) => n.startsWith('Arcane Recovery'))).toEqual(['Arcane Recovery: Level 1 slot']);
    expect(slotLeft(2)).toBe(1);
  });
});
