import { afterEach, describe, expect, it, vi } from 'vitest';
import { RULEBOOK } from '../data/rulebook';
import { SRD_BACKGROUNDS, SRD_CLASSES, SRD_RACES, SRD_SPELLS } from '../data/srd';
import { compileFeatures, featureActions } from '../engine/compileFeatures';
import type { ImportedRules } from '../engine/featureTypes';
import { needsSync, syncFeatures } from '../engine/syncFeatures';
import { readFeatures } from '../data/featureReader';
import { decodeActorMetadata, encodeActorMetadata, SAFE_METADATA_BYTES } from '../obr/metadata';
import { buildCharacterFromWizard } from '../rules/characterBuilders';
import { applyClassFeatures, openChoices, refreshFeatures } from '../rules/classFeatures';
import { collectActiveModifiers } from '../rules/actorMath';
import { applyOptionalFeatureToActor } from '../rules/optionalFeatureRules';
import { SRD_OPTIONAL_FEATURES } from '../data/srd/optionalFeatures';
import { applyLevelUpToActor } from '../rules/levelUpEngine';
import { spellToActorEntry } from '../rules/spellClassRules';
import { useAppStore } from '../store/useAppStore';
import type { ActorSheet, ClassName } from '../types/dnd';
import { actor, character, monster, press, roll, room, store, target } from './room';

afterEach(() => vi.restoreAllMocks());
const library = { classes: SRD_CLASSES, spells: SRD_SPELLS };
const cls = (name: string) => SRD_CLASSES.find((c) => c.className === name)!;
const build = (className: string, level: number, edition: '2014' | '2024', subclassName?: string, featureChoices?: Record<string, string[]>) =>
  buildCharacterFromWizard({
    name: 'Test', level, classDef: cls(className), subclassName, raceDef: SRD_RACES.find((r) => r.id.includes('human'))!, bgDef: SRD_BACKGROUNDS[3],
    abilities: { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 }, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
    startingGoldGp: 0, edition, library, featureChoices,
  });
const shape = (a: ActorSheet) => ({
  features: compileFeatures(a).features.map((f) => f.rule.id).sort(),
  pools: (a.resources || []).map((r) => `${r.id}:${r.max}`).sort(),
  switches: (a.combatToggles || []).map((t) => t.id).sort(),
  spells: a.spells.map((s) => s.name).sort(),
});

describe('creation and level-up', () => {
  it.each(RULEBOOK.map((c) => [c.className, c.edition, c.subclasses[0]] as const))('%s %s: level by level gives the same as starting at that level', (className, edition, sub) => {
    const name = sub.names[0];
    const starts = sub.features.reduce((n, f) => Math.min(n, f.level), 20);
    let a = build(className, 1, edition, starts <= 1 ? name : undefined);
    for (let level = 2; level <= 20; level++) {
      a = applyLevelUpToActor(a, { classDef: cls(className), hpMode: 'average', library, subclassName: level >= starts ? name : undefined }).actor;
      const direct = build(className, level, edition, level >= starts ? name : undefined);
      expect(shape(a), `level ${level}`).toEqual(shape(direct));
      expect(a.maxHp, `HP at level ${level}`).toBe(direct.maxHp);
      expect(needsSync(a)).toBe(false);
    }
  });

  it('a choice made at creation counts at once, and open ones are reported', () => {
    const open = build('Fighter', 1, '2024');
    expect(openChoices(open).map((f) => f.rule.id)).toContain('fighting-style');
    const picked = build('Fighter', 1, '2024', undefined, { 'fighting-style': ['archery'] });
    expect(openChoices(picked).map((f) => f.rule.id)).not.toContain('fighting-style');
    expect(compileFeatures(picked).mods.some((m) => m.target === 'attack_bonus')).toBe(true);
  });

  it('a multiclass keeps both classes apart', () => {
    let a = build('Barbarian', 5, '2024');
    for (let i = 0; i < 3; i++) a = applyLevelUpToActor(a, { classDef: cls('Paladin'), hpMode: 'average', library }).actor;
    const max = (id: string) => a.resources!.find((r) => r.id === id)?.max;
    expect([max('res-rage'), max('res-lay-on-hands'), max('res-channel-divinity-paladin')]).toEqual([3, 15, 2]);
    expect(compileFeatures(a).attacks).toBe(2);
  });
});

describe('Refresh features on a character from an older version', () => {
  const old = (): ActorSheet => ({
    ...character('old', [{ className: 'Barbarian', level: 5 }, { className: 'Rogue', level: 3 }]),
    resources: [
      { id: 'res-rage', name: 'Rage', source: 'Class: Barbarian', max: 2, current: 1, reset: 'long_rest' },
      { id: 'res-custom-luck', name: 'My luck', source: 'Custom', max: 4, current: 2, reset: 'short_rest' },
    ],
    combatToggles: [
      { id: 'tog-sneak-attack', label: 'Sneak Attack (+2d6)', source: 'Class: Rogue', kind: 'sneak_attack', enabled: true, damageDice: '2d6', appliesTo: 'all' },
      { id: 'tog-custom-poison', label: 'Poison', source: 'Custom', kind: 'bonus_dice', enabled: true, damageDice: '1d4', appliesTo: 'all' },
    ],
    actions: [
      { id: 'feat-act-0', name: 'Rage', category: 'trait', description: 'old text' },
      { id: 'mine', name: 'Shin Kick', category: 'action', description: 'by hand' },
    ],
    activeEffects: [{ id: 'eff-custom-x', name: 'Blessing', source: 'GM', enabled: true, modifiers: [{ target: 'ac', value: 1 }] }],
    spells: [{ ...spellToActorEntry(SRD_SPELLS.find((s) => s.name === 'Fireball')!), damageDice: '1d6', prepared: false }, { ...spellToActorEntry(SRD_SPELLS[0]), spellId: 'own', name: 'My Own Spell' }],
  });

  it('replaces what the extension made and keeps the rest', () => {
    expect(needsSync(old())).toBe(true);
    const a = refreshFeatures(old(), library);
    expect(needsSync(a)).toBe(false);
    expect(a.resources!.find((r) => r.id === 'res-rage'), 'one Rage was spent').toMatchObject({ max: 3, current: 2 });
    expect(a.resources!.find((r) => r.id === 'res-custom-luck')).toMatchObject({ max: 4, current: 2 });
    expect(a.combatToggles!.map((t) => t.id)).toContain('tog-custom-poison');
    expect(a.combatToggles!.map((t) => t.id)).not.toContain('tog-sneak-attack');
    expect(a.actions.map((x) => x.name)).toEqual(['Shin Kick']);
    expect(a.activeEffects.map((e) => e.name)).toContain('Blessing');
    expect(a.spells.find((s) => s.name === 'Fireball')).toMatchObject({ damageDice: '8d6', prepared: false });
    expect(a.spells.some((s) => s.name === 'My Own Spell')).toBe(true);
  });

  it('a style taken on the Feats & Opts tab becomes the class choice and counts once', () => {
    const opt = (id: string) => SRD_OPTIONAL_FEATURES.find((o) => o.id === id)!;
    const plain = character('f', [{ className: 'Fighter', level: 5 }], { edition: '2014' });
    for (const [id, target, choice] of [['opt-phb-fs-dueling', 'damage_bonus', 'dueling'], ['opt-phb-fs-archery', 'attack_bonus', 'archery']] as const) {
      const a = refreshFeatures(applyOptionalFeatureToActor(plain, opt(id)), library);
      expect(a.featureChoices?.['fighting-style']).toEqual([choice]);
      expect(collectActiveModifiers(a).filter((m) => m.target === target)).toHaveLength(1);
      expect(a.combatToggles!.some((t) => t.id === 'tog-opt-archery')).toBe(false);
      expect(a.optionalFeatures, 'the entry itself is not deleted').toHaveLength(1);
    }
  });

  it('a second refresh changes nothing', () => {
    const once = refreshFeatures(old(), library);
    const twice = refreshFeatures(once, library);
    expect({ ...twice, updatedAt: 0 }).toEqual({ ...once, updatedAt: 0 });
  });
});

describe('limits and confirm mode with feature buttons', () => {
  const setup = (extra: Partial<ActorSheet> = {}) => {
    room([character('pc', [{ className: 'Paladin', level: 5 }], extra), monster('wolf')]);
    target('t-pc');
  };
  it('a player cannot use a feature off their turn, and the GM is asked', () => {
    setup({ hp: 50 });
    useAppStore.setState((s) => ({ perspective: 'player-aldric', combat: { ...s.combat, turnIndex: 1 } }));
    target('t-pc');
    press('pc', 'Lay On Hands: Heal', { amount: 5 });
    expect(actor('pc').hp).toBe(50);
    expect(store().overrideRequests).toHaveLength(1);
  });
  it.each([['auto', true], ['confirm', false]] as const)('damage mode %s: a feature hurts at once = %s', (damageMode, atOnce) => {
    room([character('pc', [{ className: 'Cleric', level: 5 }]), monster('ghoul')]);
    store().updateSettings({ damageMode });
    target('t-ghoul');
    roll(1);
    press('pc', featureActions(actor('pc')).find((n) => /spark/i.test(n.name) && n.saveAbility)!.name);
    for (const p of store().pendingPrompts) store().rollAllPromptTargets(p.id);
    expect(actor('ghoul').hp < 200).toBe(atOnce);
    for (const p of store().pendingPrompts) store().applyPromptResults(p.id);
    expect(actor('ghoul').hp).toBeLessThan(200);
  });
});

describe('sheet rolls', () => {
  it('ability and save buttons use what features give', () => {
    room([character('pc', [{ className: 'Barbarian', level: 2 }]), monster('wolf')]);
    const save = store().rollAvrae('!s dex', 't-pc')!;
    expect(save.mode, 'Danger Sense').toBe('adv');
    press('pc', 'Rage');
    expect(store().rollAvrae('!c str', 't-pc')!.mode, 'Rage').toBe('adv');
    expect(store().rollAvrae('!c int', 't-pc')!.mode).toBe('normal');
  });
});

describe('token size', () => {
  it('a level 20 multiclass with imported rules stays under the safe limit', () => {
    const long = 'As a Bonus Action, you regain Hit Points equal to 1d8 plus your Wisdom modifier. Once you use this feature, you can\'t use it again until you finish a Long Rest. '.repeat(3);
    const names = ['Bard', 'Cleric', 'Druid', 'Wizard'] as ClassName[];
    const importedRules: ImportedRules[] = names.map((className) => ({
      className, subclass: 'Homemade', features: readFeatures(className, [3, 3, 6, 10, 14, 17].map((level, i) => ({ level, name: `${className} gift ${i} of the ancient order`, description: long }))),
    }));
    const base = character('big', names.map((className) => ({ className, level: 5, subclass: 'Homemade' })), {
      importedRules, spells: SRD_SPELLS.map((s) => spellToActorEntry(s)),
    });
    const a = applyClassFeatures(syncFeatures(base), library);
    const { byteSize, payload } = encodeActorMetadata(a);
    expect(byteSize).toBeLessThan(SAFE_METADATA_BYTES);
    const saved = decodeActorMetadata(payload)!;
    const rules = (x: ActorSheet) => x.importedRules!.map((r) => r.features.map(({ text: _text, ...rule }) => rule));
    expect(rules(saved), 'only texts get shorter').toEqual(rules(a));
  });
});

describe('Rage in Heavy armor', () => {
  it('stays visible with the reason, and does not start', () => {
    const plate = { instanceId: 'plate', itemId: 'plate', name: 'Plate Armor', type: 'HA', quantity: 1, weight: 65, equipped: true, attuned: false, armor: { baseAc: 18, dexCap: 0, kind: 'heavy' } };
    room([character('pc', [{ className: 'Barbarian', level: 3 }], { inventory: [plate as unknown as ActorSheet['inventory'][number]] }), monster('wolf')]);
    expect(featureActions(actor('pc')).find((a) => a.name === 'Rage')?.rule?.blocked).toBe('Not possible in Heavy armor');
    useAppStore.setState({ perspective: 'player-aldric' });
    press('pc', 'Rage');
    expect(actor('pc').activeEffects).toHaveLength(0);
  });
});
