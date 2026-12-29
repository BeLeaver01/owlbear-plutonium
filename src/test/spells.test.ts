import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSpell5e } from '../data/deepParser5e';
import { SRD_SPELLS } from '../data/srd';
import { enrichSpellAutomation } from '../data/automationParsers';
import { effectButtons } from '../engine/spellEffects';
import { spellToActorEntry } from '../rules/spellClassRules';
import type { ActorSheet, ActorSpellEntry } from '../types/dnd';
import { actor, character, monster, roll, room, store, target } from './room';

const minute = (amount: number, concentration = false, type = 'minute') => [{ type: 'timed', duration: { type, amount }, concentration }];
const book = (raw: Record<string, unknown>): ActorSpellEntry =>
  spellToActorEntry(parseSpell5e({ source: 'HB', school: 'V', time: [{ number: 1, unit: 'action' }], range: { type: 'point', distance: { type: 'self' } }, duration: [{ type: 'instant' }], ...raw }));
const higher = (text: string) => [{ type: 'entries', name: 'Using a Higher-Level Spell Slot', entries: [text] }];
const option = (name: string, text: string) => ({ type: 'item', name, entries: [text] });

const thornCoat = book({
  name: 'Coat of Barbs', level: 2, range: { type: 'point', distance: { type: 'touch' } }, duration: minute(1, false, 'hour'),
  entries: ['For the duration, barbs cover one creature you touch. The target has Advantage on Death Saving Throws, and once per turn, when a creature within 5 feet of the target hits it with a melee attack roll, the attacker takes {@damage 2d4} Necrotic damage.'],
});
const veil = book({
  name: 'Veil of Dawn', level: 5, duration: minute(1, true),
  entries: [
    'For the duration, dawn light fills a 20-foot Emanation originating from you with Dim Light. While in that area, you and your allies have Half Cover and Resistance to Cold and Radiant damage.',
    'While the spell lasts, you can use one of the following options, ending the spell immediately:',
    { type: 'list', items: [
      option('Slip Free', 'When you fail a saving throw to avoid or end the Frightened, Grappled, or Restrained condition, you can take a Reaction to succeed on the save instead.'),
      option('Mend', 'As a Magic action, you or an ally within the area regains Hit Points equal to {@dice 4d10} plus your spellcasting ability modifier.'),
    ] },
  ],
});
const star = book({
  name: 'Watching Star', level: 8, time: [{ number: 1, unit: 'bonus' }], duration: minute(1, true), damageInflict: ['force', 'radiant'], spellAttack: ['R'],
  entries: [
    'You create a mote that hovers above you for the duration.',
    'When you cast this spell and as a Bonus Action on later turns, you can throw a bolt from the mote, targeting one creature within 120 feet of yourself. Make a ranged spell attack. On a hit, the target takes Force or Radiant damage (your choice) equal to {@dice 4d10} plus your spellcasting ability modifier.',
    'In addition, while the mote is present, you have Three-Quarters Cover.',
  ],
});
const orbs = book({
  name: 'Circling Orbs', level: 6, duration: minute(1, false, 'hour'), damageInflict: ['acid', 'cold', 'fire'], spellAttack: ['R'],
  entries: [
    'Six coloured orbs orbit you for the duration.', 'While the orbs are present, you can expend orbs to create the following effects:',
    { type: 'list', items: [
      option('Soak', 'When you take Acid, Cold, or Fire damage, you can take a Reaction to expend one orb and give yourself Resistance to the triggering damage type until the start of your next turn.'),
      option('Blast', 'As a Bonus Action, you send one orb toward a target within 120 feet of yourself. Make a ranged spell attack. On a hit, the target takes {@damage 3d6} Acid, Cold, or Fire damage (your choice). Regardless of whether you hit, the orb is expended.'),
    ] },
    'The spell ends early if you have no more orbs remaining.',
  ],
  entriesHigherLevel: higher('The number of orbs increases by 1 for every spell slot level above 6.'),
});
const serpent = book({
  name: 'Coiled Serpent', level: 3, time: [{ number: 1, unit: 'bonus' }], duration: minute(1, false, 'hour'),
  damageInflict: ['force'], conditionInflict: ['poisoned', 'incapacitated'], spellAttack: ['R'],
  entries: [
    'A ghostly snake coils around you for the duration. You gain 15 Temporary Hit Points; the spell ends early if you have no Temporary Hit Points left.',
    'While the spell is active, you gain the following benefits:',
    { type: 'list', items: [
      option('Climbing', 'You gain a Climb Speed equal to your Speed.'),
      option('Bite', 'As a Magic action, you can make a ranged spell attack using the snake against one creature within 50 feet. On a hit, the target takes {@damage 1d6} Force damage and has the Poisoned condition until the start of your next turn. While Poisoned, the target has the Incapacitated condition.'),
    ] },
  ],
  entriesHigherLevel: higher('For each spell slot level above 3, the number of Temporary Hit Points you gain from this spell increases by 5, and the damage of Bite increases by {@dice 1d6}.'),
});
const flare = book({
  name: 'Sun Flare', level: 1, range: { type: 'point', distance: { type: 'feet', amount: 60 } }, damageInflict: ['radiant'], spellAttack: ['R'],
  entries: ['Make a ranged spell attack against a target within range; a target gains no benefit from Half Cover or Three-Quarters Cover for this attack roll. On a hit, the target takes {@damage 2d10} Radiant damage.'],
  entriesHigherLevel: higher('You create one additional blast for each spell slot level above 1. Make a separate attack roll for each blast.'),
});

const slots = [1, 2, 3, 5, 6, 7, 8].map((level) => ({ level, current: 2, max: 2 }));
const caster = (extra: Partial<ActorSheet> = {}) => character('cass', [{ className: 'Wizard', level: 17 }], { spellSlots: slots, spellcastingAbility: 'int', ...extra });
const hurt = (id: string, by: string, amount: number, type: 'fire' | 'cold' = 'fire') =>
  store().adjustTokenHp(`t-${id}`, -amount, type, { sourceTokenId: `t-${by}` });
const button = (name: string) => effectButtons(actor('cass')).find((b) => b.name.includes(name))!;
const freshTurn = () => store().updateActor('cass', (a) => ({ ...a, turnUsage: undefined }));

beforeEach(() => {
  roll(11);
  room([caster(), character('ally', [{ className: 'Fighter', level: 1 }]), monster('foe'), monster('far')], { far: [9, 9] });
});
afterEach(() => vi.restoreAllMocks());

describe('Spells that do more than one roll', () => {
  it('a thorn spell protects its target and hurts who hits it in melee, once on each turn', () => {
    target('t-ally');
    store().castTokenSpell('t-cass', thornCoat);
    expect(actor('ally').hp).toBe(100);
    expect(actor('ally').activeEffects.some((e) => e.name === 'Coat of Barbs')).toBe(true);
    target('t-ally');
    store().rollTokenAttack('t-foe', actor('foe').actions[0], 'normal', { override: true });
    expect(actor('ally').hp).toBe(95);
    const after = actor('foe').hp;
    expect(after).toBeLessThan(200);
    store().rollTokenAttack('t-foe', actor('foe').actions[0], 'normal', { override: true });
    expect(actor('foe').hp).toBe(after);
    store().rollTokenAttack('t-foe', { ...actor('foe').actions[0], attackType: 'ranged', tags: ['weapon', 'ranged'] }, 'normal', { override: true });
    expect(actor('foe').hp).toBe(after);
  });

  it('a sheltering spell gives resistance and cover at once; healing is a later button that ends it', () => {
    hurt('cass', 'foe', 50);
    store().castTokenSpell('t-cass', veil);
    expect(actor('cass').hp).toBe(50);
    hurt('ally', 'foe', 20, 'cold');
    expect(actor('ally').hp).toBe(90);
    target('t-ally');
    store().rollTokenAttack('t-foe', actor('foe').actions[0], 'normal', { override: true });
    expect(store().logs.find((l) => l.attackSummary)!.attackSummary!.targetAc).toBe(actor('ally').ac + 2);
    freshTurn();
    target('t-cass');
    store().useActorResourceAction('t-cass', button('Mend'));
    expect(actor('cass').hp).toBeGreaterThan(70);
    expect(actor('cass').concentratingOn).toBeUndefined();
    expect(effectButtons(actor('cass'))).toEqual([]);
    expect(store().mapAuras).toEqual([]);
  });

  it('the escape is offered only for the conditions it names', () => {
    store().castTokenSpell('t-cass', veil);
    roll(1);
    const frighten = (condition: string) => store().castTokenSpell('t-foe', spellToActorEntry({
      ...SRD_SPELLS.find((s) => s.name === 'Hold Person')!, conditionOnFail: condition, concentration: false,
    }), 2, { override: true, targetIds: ['t-cass'] });
    frighten('Charmed');
    store().rollAllPromptTargets(store().pendingPrompts[0].id);
    expect(store().pendingReactions.some((r) => r.ruleId === 'spell-slip-free')).toBe(false);
    frighten('Restrained');
    store().rollAllPromptTargets(store().pendingPrompts[0].id);
    const offer = store().pendingReactions.find((r) => r.ruleId === 'spell-slip-free')!;
    store().resolveReactionPrompt(offer.id, true);
    expect(actor('cass').conditions.some((c) => c.name === 'Restrained')).toBe(false);
    expect(actor('cass').concentratingOn).toBeUndefined();
  });

  it('a bolt spell adds the ability modifier and repeats as a Bonus Action without a slot', () => {
    target('t-foe');
    store().castTokenSpell('t-cass', star, 8, { damageType: 'radiant' });
    const first = store().logs.find((l) => l.attackSummary)!.attackSummary!;
    expect(first.damageType).toBe('radiant');
    expect(first.damageDice).toBe('4d10+3');
    expect(actor('foe').hp).toBe(200 - first.damageTotal);
    freshTurn();
    target('t-foe');
    store().useActorResourceAction('t-cass', button('Watching Star'));
    expect(actor('foe').hp).toBe(200 - 2 * first.damageTotal);
    expect(actor('cass').spellSlots.find((p) => p.level === 8)!.current).toBe(1);
    expect(actor('cass').turnUsage?.bonusUsed).toBe(true);
  });

  it('orbs are counted, higher slots add orbs, and the last one ends the spell', () => {
    store().castTokenSpell('t-cass', orbs, 7);
    const pool = () => actor('cass').resources!.find((r) => r.id.startsWith('res-spell-'));
    expect(pool()).toMatchObject({ current: 7, max: 7 });
    expect(actor('foe').hp).toBe(200);
    target('t-foe');
    store().useActorResourceAction('t-cass', button('Blast'), { damageType: 'cold' });
    const hit = store().logs.find((l) => l.attackSummary)!.attackSummary!;
    expect([hit.damageDice, hit.damageType]).toEqual(['3d6', 'cold']);
    expect(pool()!.current).toBe(6);
    hurt('cass', 'foe', 30);
    store().resolveReactionPrompt(store().pendingReactions.find((r) => r.ruleId === 'spell-soak')!.id, true);
    expect(actor('cass').hp).toBe(85);
    expect(pool()!.current).toBe(5);
    hurt('cass', 'foe', 10);
    expect(actor('cass').hp).toBe(80);
    store().adjustActorResource('cass', pool()!.id, -5);
    expect(pool()).toBeUndefined();
    expect(effectButtons(actor('cass'))).toEqual([]);
  });

  it('a guardian spell gives Temp HP, bites as an action and ends with the Temp HP', () => {
    store().castTokenSpell('t-cass', serpent, 5);
    expect(actor('cass').tempHp).toBe(25);
    expect(actor('foe').hp).toBe(200);
    target('t-foe');
    store().useActorResourceAction('t-cass', button('Bite'));
    expect(store().logs.find((l) => l.attackSummary)!.attackSummary!.damageDice).toBe('1d6+2d6');
    expect(actor('foe').conditions.map((c) => c.name).sort()).toEqual(['Incapacitated', 'Poisoned']);
    for (let i = 0; i < 4; i++) store().nextTurn();
    expect(actor('foe').conditions).toEqual([]);
    hurt('cass', 'foe', 25);
    expect(effectButtons(actor('cass'))).toEqual([]);
  });

  it('higher slots add blasts with their own targets and attack rolls', () => {
    target('t-foe', 't-ally');
    store().updateActor('foe', (a) => ({ ...a, cover: 'three_quarters' }));
    store().castTokenSpell('t-cass', flare, 3, { override: true });
    const shots = store().logs.filter((l) => l.attackSummary);
    expect(shots).toHaveLength(3);
    expect(shots.every((l) => l.attackSummary!.damageDice === '2d10')).toBe(true);
    expect(shots.filter((l) => l.attackSummary!.targetTokenId === 't-foe')).toHaveLength(2);
    expect(shots.find((l) => l.attackSummary!.targetTokenId === 't-foe')!.attackSummary!.targetAc).toBe(10);
  });

  it('Eldritch Blast makes one attack for each beam', () => {
    target('t-foe');
    store().castTokenSpell('t-cass', spellToActorEntry(enrichSpellAutomation(SRD_SPELLS.find((s) => s.name === 'Eldritch Blast')!)));
    const beams = store().logs.filter((l) => l.attackSummary);
    expect(beams).toHaveLength(4);
    expect(beams[0].attackSummary!.damageDice).toBe('1d10');
  });

  it("Hunter's Mark counts only against its target, and moves as a Bonus Action", () => {
    const mark = spellToActorEntry(enrichSpellAutomation(SRD_SPELLS.find((s) => s.name === "Hunter's Mark")!));
    target('t-foe');
    store().castTokenSpell('t-cass', mark);
    const hits = (id: string) => {
      const before = actor(id).hp;
      store().rollTokenAttack('t-cass', actor('cass').actions[0], 'normal', { override: true, targetIds: [`t-${id}`] });
      return before - actor(id).hp;
    };
    expect(hits('foe')).toBe(9);
    expect(hits('far')).toBe(5);
    store().useActorResourceAction('t-cass', button('Move'), { override: true, targetIds: ['t-far'] });
    expect(hits('foe')).toBe(5);
    expect(hits('far')).toBe(9);
    expect(actor('foe').activeEffects).toEqual([]);
  });
});
