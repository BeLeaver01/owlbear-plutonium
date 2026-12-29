import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enrichSpellAutomation } from '../data/automationParsers';
import { SRD_SPELLS } from '../data/srd';
import { armedRules } from '../engine/attackRules';
import { missingPreparedSpells, syncFeatures } from '../engine/syncFeatures';
import { getSkillModifier, getSpeedText } from '../rules/actorMath';
import { spellToActorEntry } from '../rules/spellClassRules';
import type { ActorSheet } from '../types/dnd';
import { accept, actor, arm, character, forceSave, lastAttack, monster, press, roll, room, start, store, swing, uses, weapon } from './room';

const slots = [1, 2, 3, 4, 5].map((level) => ({ level, current: 2, max: 2 }));
const paladin = (level: number, extra: Partial<ActorSheet> = {}, subclass = 'Oath of Devotion') =>
  character('pal', [{ className: 'Paladin', level, subclass }], { spellSlots: slots, spellcastingAbility: 'cha', ...extra });
const ranger = (level: number, extra: Partial<ActorSheet> = {}) =>
  character('ran', [{ className: 'Ranger', level, subclass: 'Hunter' }], { spellSlots: slots, spellcastingAbility: 'wis', ...extra });
const mark = spellToActorEntry(enrichSpellAutomation(SRD_SPELLS.find((s) => s.name === "Hunter's Mark")!));
const castMark = (id: string) => store().castTokenSpell('t-ran', mark, 1, { override: true, targetIds: [`t-${id}`] });

beforeEach(() => { roll(11); });
afterEach(() => { vi.restoreAllMocks(); });

describe('Paladin', () => {
  it('Divine Smite spends the slot that was chosen, and grows with it', () => {
    start(paladin(5));
    expect(armedRules(actor('pal')).map((t) => t.label)).toContain('Divine Smite (+3d8) • level 2 slot, Bonus Action');
    arm('pal', 'divine-smite-3');
    expect(swing('pal', 'foe')).toBe(5 + 4 * 5);
    expect(actor('pal').spellSlots.map((p) => p.current)).toEqual([2, 2, 1, 2, 2]);
    expect(actor('pal').turnUsage?.bonusUsed).toBe(true);
    arm('pal', 'divine-smite-1');
    expect(swing('pal', 'foe'), 'the Bonus Action is gone').toBe(5);
  });

  it('Divine Smite in 2014 needs no Bonus Action, stops at 5d8 and hits undead harder', () => {
    start(paladin(17, { edition: '2014' }), monster('ghoul', { type: 'undead' }));
    arm('pal', 'divine-smite-5');
    expect(swing('pal', 'ghoul')).toBe(5 + 5 * 5 + 5 + 5);
    expect(actor('pal').turnUsage?.bonusUsed).toBeFalsy();
  });

  it('Lay On Hands heals the amount asked for and ends Poisoned for 5 points', () => {
    start(paladin(3), character('ally', [{ className: 'Fighter', level: 1 }], { hp: 50, conditions: [{ name: 'Poisoned' }] }));
    press('pal', 'Lay On Hands: Heal', { override: true, amount: 7, targetIds: ['t-ally'] });
    expect(actor('ally').hp).toBe(57);
    press('pal', 'Lay On Hands: End Poisoned', { override: true, targetIds: ['t-ally'] });
    expect(actor('ally').conditions).toEqual([]);
    expect(uses('pal', 'res-lay-on-hands')).toBe(3);
  });

  it('auras protect allies nearby, grow at level 18 and stop with the paladin', () => {
    const ally = character('ally', [{ className: 'Fighter', level: 1 }]);
    const save = () => forceSave('ally', { dc: 30, conditionOnFail: 'Frightened' })().total;
    room([paladin(10), ally]);
    expect(save()).toBe(11 + 3 + 3);
    store().applyPromptResults(store().pendingPrompts[0].id);
    expect(actor('ally').conditions).toEqual([]);
    room([paladin(10), ally], { ally: [4, 0] });
    expect(save()).toBe(14);
    room([paladin(18), ally], { ally: [4, 0] });
    expect(save()).toBe(17);
    store().updateActor('pal', (a) => ({ ...a, conditions: [{ name: 'Stunned' }] }));
    expect(save()).toBe(14);
  });

  it('Abjure Foes frightens until the creature is hurt', () => {
    start(paladin(9), monster('two'));
    roll(2);
    press('pal', 'Abjure Foes', { targetIds: ['t-foe', 't-two'] });
    store().pendingPrompts.forEach((p) => store().applyPromptResults(p.id));
    expect(actor('foe').conditions.map((c) => c.name)).toEqual(['Frightened']);
    store().adjustTokenHp('t-foe', -1, 'fire');
    expect(actor('foe').conditions).toEqual([]);
    expect(uses('pal', 'res-channel-divinity-paladin')).toBe(1);
  });

  it('Sacred Weapon helps only that kind of attack, and Smite of Protection gives cover', () => {
    start(paladin(15));
    press('pal', 'Sacred Weapon');
    swing('pal', 'foe');
    expect(lastAttack().attackTotal).toBe(11 + 5 + 3);
    arm('pal', 'divine-smite-1');
    swing('pal', 'foe');
    swing('foe', 'pal');
    expect(lastAttack().targetAc).toBe(15);
    store().nextTurn();
    store().nextTurn();
    swing('foe', 'pal');
    expect(lastAttack().targetAc).toBe(13);
  });

  it('Holy Nimbus burns enemies at the start of their turn, and a level 5 slot restores it', () => {
    start(paladin(20));
    press('pal', 'Holy Nimbus');
    store().nextTurn();
    expect(actor('foe').hp).toBe(200 - 9);
    press('pal', 'Restore Holy Nimbus', { override: true });
    expect(uses('pal', 'res-holy-nimbus')).toBe(1);
    expect(actor('pal').spellSlots[4].current).toBe(1);
  });

  it('Purity of Spirit hampers fiends and not beasts', () => {
    start(paladin(15, { edition: '2014' }), monster('imp', { type: 'fiend (devil)' }));
    swing('foe', 'pal');
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('normal');
    swing('imp', 'pal');
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('dis');
  });

  it('always-prepared spells arrive at their level', () => {
    const lookup = (name: string) => spellToActorEntry({ ...SRD_SPELLS[0], name, level: 1 });
    expect(syncFeatures(paladin(4), lookup).spells.map((s) => s.name)).toEqual(['Protection from Evil and Good', 'Shield of Faith']);
    expect(syncFeatures(paladin(5), lookup).spells.find((s) => s.name === 'Find Steed')).toMatchObject({ prepared: true, freeUsesMax: 1 });
    expect(missingPreparedSpells(paladin(3))).toEqual(['Protection from Evil and Good', 'Shield of Faith']);
  });
});

describe('Ranger', () => {
  it("Hunter's Mark: free casts, d10 at level 20, Advantage at 17, and damage does not end it", () => {
    start(ranger(20));
    castMark('foe');
    expect(swing('ran', 'foe')).toBe(5 + 6);
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('adv');
    store().adjustTokenHp('t-ran', -30, 'fire');
    expect(store().pendingPrompts).toEqual([]);
    expect(actor('ran').concentratingOn?.spellName).toBe("Hunter's Mark");
    start(ranger(5));
    castMark('foe');
    expect(swing('ran', 'foe')).toBe(5 + 4);
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('normal');
    store().adjustTokenHp('t-ran', -30, 'fire');
    expect(store().pendingPrompts).toHaveLength(1);
    const lookup = () => mark;
    expect([1, 5, 9, 13, 17].map((l) => syncFeatures(ranger(l), lookup).spells[0].freeUsesMax)).toEqual([2, 3, 4, 5, 6]);
  });

  it('Colossus Slayer needs a hurt target, once per turn', () => {
    start(ranger(3, { featureChoices: { 'hunters-prey': ['colossus-slayer'] } }));
    expect(swing('ran', 'foe')).toBe(5);
    expect(swing('ran', 'foe')).toBe(5 + 5);
    expect(swing('ran', 'foe')).toBe(5);
  });

  it('Horde Breaker gives one more attack this turn, not two', () => {
    start(ranger(3, { featureChoices: { 'hunters-prey': ['horde-breaker'] } }), monster('two'));
    store().updateSettings({ actionLimits: 'enforce' } as never);
    const hit = () => store().rollTokenAttack('t-ran', weapon(), 'normal', { targetIds: ['t-foe'] });
    hit();
    expect(actor('ran').turnUsage?.attacksLeft).toBe(0);
    press('ran', 'Horde Breaker: Extra attack');
    expect(actor('ran').turnUsage?.attacksLeft).toBe(1);
    hit();
    expect(actor('ran').turnUsage).toMatchObject({ attacksLeft: 0, actionsUsed: 1 });
  });

  it('Multiattack Defense works against that attacker, this turn only', () => {
    const attack = (edition: '2014' | '2024') => {
      start(ranger(7, { edition, featureChoices: { 'defensive-tactics': ['multiattack-defense'] } }), monster('two'));
      store().nextTurn();
      swing('foe', 'ran');
      swing('foe', 'ran');
      const second = { mode: store().logs.find((l) => l.attackSummary)!.roll!.mode, ac: lastAttack().targetAc };
      swing('two', 'ran');
      const other = { mode: store().logs.find((l) => l.attackSummary)!.roll!.mode, ac: lastAttack().targetAc };
      store().nextTurn();
      expect(actor('ran').activeEffects).toEqual([]);
      return [second, other];
    };
    expect(attack('2024')).toEqual([{ mode: 'dis', ac: 13 }, { mode: 'normal', ac: 13 }]);
    expect(attack('2014')).toEqual([{ mode: 'normal', ac: 17 }, { mode: 'normal', ac: 13 }]);
  });

  it("Superior Hunter's Defense halves the damage and lasts for this turn", () => {
    start(ranger(15));
    store().nextTurn();
    store().adjustTokenHp('t-ran', -20, 'fire', { sourceTokenId: 't-foe' });
    accept('superior-hunters-defense');
    expect(actor('ran').hp).toBe(90);
    store().adjustTokenHp('t-ran', -20, 'fire');
    expect(actor('ran').hp).toBe(80);
    store().nextTurn();
    store().adjustTokenHp('t-ran', -20, 'fire');
    expect(actor('ran').hp).toBe(60);
  });

  it('Giant Killer answers large attackers even when they miss', () => {
    start(ranger(3, { edition: '2014', featureChoices: { 'hunters-prey': ['giant-killer'] } }), monster('ogre', { size: 'L' }));
    room([actor('ran'), monster('ogre', { size: 'L' }), monster('foe')], { ran: [1, 0], ogre: [2, 0], foe: [0, 0] });
    roll(2);
    swing('foe', 'ran');
    expect(store().pendingReactions).toEqual([]);
    swing('ogre', 'ran');
    roll(11);
    accept('giant-killer');
    expect(actor('ogre').hp).toBeLessThan(200);
  });

  it('Whirlwind Attack strikes everyone once; Foe Slayer counts against favored enemies', () => {
    room([ranger(20, { edition: '2014', featureChoices: { multiattack: ['whirlwind-attack'], 'favored-enemy': ['Undead'] } }), monster('foe'), monster('ghoul', { type: 'undead' })], { ran: [1, 0], foe: [0, 0], ghoul: [2, 0] });
    press('ran', 'Whirlwind Attack', { targetIds: ['t-foe', 't-ghoul'] });
    expect([actor('foe').hp, actor('ghoul').hp]).toEqual([195, 195 - 3]);
  });

  it('Roving, Camouflage and Expertise change the sheet', () => {
    expect(getSpeedText(ranger(6))).toMatch(/climb \d+ ft, swim \d+ ft/);
    start(ranger(10, { edition: '2014' }));
    const before = getSkillModifier(actor('ran'), 'stealth');
    press('ran', 'Camouflage');
    expect(getSkillModifier(actor('ran'), 'stealth')).toBe(before + 10);
    press('ran', 'End Camouflage');
    expect(getSkillModifier(actor('ran'), 'stealth')).toBe(before);
  });
});
