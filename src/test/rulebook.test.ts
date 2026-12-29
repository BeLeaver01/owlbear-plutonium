import { describe, expect, it } from 'vitest';
import { RULEBOOK } from '../data/rulebook';
import { armedRules } from '../engine/attackRules';
import { compileFeatures, featureActions, resolveAmount } from '../engine/compileFeatures';
import type { FeatureRule } from '../engine/featureTypes';
import type { ActorSheet } from '../types/dnd';
import { character } from './room';

const LEVELS = Array.from({ length: 20 }, (_, i) => i + 1);
const at = (className: string, edition: '2014' | '2024', level: number, subclass?: string, extra: Partial<ActorSheet> = {}) =>
  character('hero', [{ className, level, subclass }], { edition, ...extra });
const poolMax = (a: ActorSheet, id: string) => a.resources!.find((r) => r.id === id)?.max;

/** First choice of every feature that asks for one, so that chosen options are checked as well. */
const firstPicks = (rules: FeatureRule[]) =>
  Object.fromEntries(rules.filter((r) => r.choice).map((r) => {
    const { options, from, list } = r.choice!;
    const all = options?.map((o) => o.id) || list || (from === 'my-spells' ? ['Shield', 'Haste'] : from === 'damage-types' ? ['fire', 'cold', 'acid', 'thunder'] : ['stealth', 'perception', 'arcana', 'athletics']);
    return [r.id, all.slice(0, 20)];
  }));

describe.each(RULEBOOK.map((c) => [`${c.className} ${c.edition}`, c] as const))('Rulebook: %s', (_, book) => {
  const lists = [book.features, ...book.subclasses.map((s) => s.features)];

  it('gives every feature a status, and a reason when it is manual', () => {
    for (const list of lists) {
      for (const f of list) {
        expect(['auto', 'ask', 'manual'], f.id).toContain(f.status);
        expect(f.text, f.id).toBeTruthy();
        if (f.status === 'manual') expect(f.reason, f.id).toBeTruthy();
        expect(f.level, f.id).toBeGreaterThanOrEqual(1);
        expect(f.level, f.id).toBeLessThanOrEqual(20);
      }
      expect(new Set(list.map((f) => f.id)).size, 'ids are unique').toBe(list.length);
    }
  });

  it('works out at every level, with nothing early', () => {
    for (const sub of [undefined, ...book.subclasses]) {
      const rules = [...book.features, ...(sub?.features || [])];
      for (const level of LEVELS) {
        const hero = at(book.className, book.edition, level, sub?.names[0], { featureChoices: firstPicks(rules) });
        const { features, missingSubclasses, pools, turns, auras, initiative } = compileFeatures(hero);
        expect(missingSubclasses).toEqual([]);
        expect(features.every((f) => f.rule.level <= level)).toBe(true);
        const replaced = new Set(rules.filter((r) => r.level <= level).flatMap((r) => r.replaces || []));
        expect(features.length).toBe(rules.filter((r) => r.level <= level && !replaced.has(r.id)).length);
        const ids = new Set(pools.map((p) => p.it.id));
        for (const b of featureActions(hero)) {
          expect(b.damageDice || '', b.id).not.toMatch(/NaN|\{|undefined/);
          if (b.resourceId) expect(ids, `${b.id} at ${level}`).toContain(b.resourceId);
          if (b.saveAbility) expect(b.saveDc, b.id).toBeGreaterThan(9);
        }
        armedRules(hero).forEach((t) => expect(t.label).not.toMatch(/NaN|undefined/));
        for (const o of turns) if (o.it.heal) expect(resolveAmount(o.it.heal, o)).toBeGreaterThan(0);
        for (const o of auras) expect(resolveAmount(o.it.radiusFt, o)).toBeGreaterThan(0);
        for (const o of initiative) expect(resolveAmount(o.it.upTo, o)).toBeGreaterThan(0);
      }
    }
  });
});

/** Values of the class tables at levels 1 to 20. */
const table = (className: string, edition: '2014' | '2024', pool: string, subclass?: string) =>
  LEVELS.map((l) => poolMax(at(className, edition, l, subclass), pool) ?? 0);
const attacks = (className: string, edition: '2014' | '2024') => LEVELS.map((l) => compileFeatures(at(className, edition, l)).attacks);
const steps = (...pairs: [number, number][]) => LEVELS.map((l) => pairs.reduce((v, [from, n]) => (l >= from ? n : v), 0));

describe('Class tables', () => {
  it('number of attacks', () => {
    for (const edition of ['2014', '2024'] as const) {
      expect(attacks('Fighter', edition)).toEqual(steps([1, 1], [5, 2], [11, 3], [20, 4]));
      for (const c of ['Barbarian', 'Monk', 'Paladin', 'Ranger']) expect(attacks(c, edition)).toEqual(steps([1, 1], [5, 2]));
      for (const c of ['Rogue', 'Bard', 'Cleric', 'Druid', 'Sorcerer', 'Warlock', 'Wizard']) expect(attacks(c, edition), c).toEqual(steps([1, 1]));
    }
  });

  it('uses of the martial classes', () => {
    expect(table('Barbarian', '2024', 'res-rage')).toEqual(steps([1, 2], [3, 3], [6, 4], [12, 5], [17, 6]));
    expect(table('Barbarian', '2014', 'res-rage').slice(0, 19)).toEqual(steps([1, 2], [3, 3], [6, 4], [12, 5], [17, 6]).slice(0, 19));
    expect(table('Fighter', '2024', 'res-second-wind')).toEqual(steps([1, 2], [4, 3], [10, 4]));
    expect(table('Fighter', '2014', 'res-second-wind')).toEqual(steps([1, 1]));
    for (const edition of ['2014', '2024'] as const) {
      expect(table('Fighter', edition, 'res-action-surge')).toEqual(steps([2, 1], [17, 2]));
      expect(table('Fighter', edition, 'res-indomitable')).toEqual(steps([9, 1], [13, 2], [17, 3]));
      expect(table('Monk', edition, 'res-ki-points')).toEqual([0, ...LEVELS.slice(1)]);
      expect(table('Rogue', edition, 'res-stroke-of-luck')).toEqual(steps([20, 1]));
    }
  });

  it('uses of the half and full casters', () => {
    const half = LEVELS.map((l) => Math.ceil(l / 2));
    for (const edition of ['2014', '2024'] as const) {
      expect(table('Paladin', edition, 'res-lay-on-hands')).toEqual(LEVELS.map((l) => l * 5));
      expect(table('Sorcerer', edition, 'res-sorcery-points')).toEqual([0, ...LEVELS.slice(1)]);
      expect(table('Wizard', edition, 'res-arcane-recovery')).toEqual(half);
      expect(table('Bard', edition, 'res-bardic-insp')).toEqual(steps([1, 3]));
    }
    expect(table('Paladin', '2024', 'res-channel-divinity-paladin')).toEqual(steps([3, 2], [11, 3]));
    expect(table('Paladin', '2014', 'res-channel-divinity-paladin', 'Oath of Devotion')).toEqual(steps([3, 1]));
    expect(table('Cleric', '2024', 'res-channel-divinity')).toEqual(steps([2, 2], [6, 3], [18, 4]));
    expect(table('Cleric', '2014', 'res-channel-divinity')).toEqual(steps([2, 1], [6, 2], [18, 3]));
    expect(table('Druid', '2024', 'res-wild-shape')).toEqual(steps([2, 2], [6, 3], [17, 4]));
    expect(table('Druid', '2014', 'res-wild-shape').slice(0, 19)).toEqual(steps([2, 2]).slice(0, 19));
    expect(table('Sorcerer', '2024', 'res-innate-sorcery')).toEqual(steps([1, 2]));
  });

  it('choices grow with the level', () => {
    const picks = (className: string, edition: '2014' | '2024', id: string) =>
      LEVELS.map((l) => compileFeatures(at(className, edition, l)).features.find((f) => f.rule.id === id)?.toPick ?? 0);
    expect(picks('Warlock', '2024', 'eldritch-invocations')).toEqual(steps([1, 1], [2, 3], [5, 5], [7, 6], [9, 7], [12, 8], [15, 9], [18, 10]));
    expect(picks('Warlock', '2014', 'eldritch-invocations')).toEqual(steps([2, 2], [5, 3], [7, 4], [9, 5], [12, 6], [15, 7], [18, 8]));
    expect(picks('Sorcerer', '2024', 'metamagic')).toEqual(steps([2, 2], [10, 4], [17, 6]));
    expect(picks('Sorcerer', '2014', 'metamagic')).toEqual(steps([3, 2], [10, 3], [17, 4]));
    expect(picks('Bard', '2024', 'expertise')).toEqual(steps([2, 2], [9, 4]));
    expect(picks('Bard', '2014', 'expertise')).toEqual(steps([3, 2], [10, 4]));
    expect(picks('Ranger', '2014', 'favored-enemy')).toEqual(steps([1, 1], [6, 2], [14, 3]));
  });

  it('has all twelve classes with their free subclass in both editions', () => {
    expect(RULEBOOK).toHaveLength(24);
    for (const c of RULEBOOK) expect(c.subclasses, `${c.className} ${c.edition}`).toHaveLength(1);
  });
});
