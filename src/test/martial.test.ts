import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { featureActions } from '../engine/compileFeatures';
import { hitRuleToggleId } from '../engine/attackRules';
import { getSaveProficiencies, getSpeedText } from '../rules/actorMath';
import type { ActorSheet, MonsterAction } from '../types/dnd';
import { actor, character, monster, roll, room, store, target, weapon } from './room';

const press = (id: string, name: string, options = {}) => {
  const action = featureActions(actor(id)).find((b) => b.name === name);
  if (!action) throw new Error(`No button "${name}": ${featureActions(actor(id)).map((b) => b.name).join(', ')}`);
  store().useActorResourceAction(`t-${id}`, action, options);
};
const arm = (id: string, rule: string) => store().updateActor(id, (a) => ({
  ...a, combatToggles: a.combatToggles!.map((t) => (t.id === hitRuleToggleId(rule) ? { ...t, enabled: true } : t)),
}));
const uses = (id: string, pool: string) => actor(id).resources!.find((r) => r.id === pool)!.current;
const swing = (id: string, targetId: string, action: MonsterAction = weapon(), mode: 'normal' | 'adv' | 'dis' = 'normal') => {
  const before = actor(targetId).hp;
  store().rollTokenAttack(`t-${id}`, action, mode, { override: true, targetIds: [`t-${targetId}`] });
  return before - actor(targetId).hp;
};
const lastAttack = () => store().logs.find((l) => l.attackSummary)!.attackSummary!;
const accept = (ruleId: string) => {
  const offer = store().pendingReactions.find((r) => r.ruleId === ruleId && !r.resolved);
  if (!offer) throw new Error(`No offer "${ruleId}": ${store().pendingReactions.map((r) => r.ruleId || r.kind).join(', ')}`);
  store().resolveReactionPrompt(offer.id, true);
};
const forceSave = (id: string, extra: object = {}) => {
  const prompt = store().createDmRollPrompt({ targetTokenIds: [`t-${id}`], checkType: 'save', ability: 'wis', dc: 15, ...extra } as never)!;
  store().rollAllPromptTargets(prompt.id);
  return () => store().pendingPrompts.find((p) => p.id === prompt.id)!.targets[0];
};
const start = (hero: ActorSheet, ...others: ActorSheet[]) => room([hero, monster('foe'), ...others]);
const dagger = weapon({ tags: ['weapon', 'melee', 'finesse', 'dex'] });
const fist = weapon({ name: 'Fist', tags: ['unarmed', 'melee', 'str', 'monk'] });

beforeEach(() => { roll(11); });
afterEach(() => { vi.restoreAllMocks(); });

describe('Barbarian', () => {
  it('Rage spends a use, adds damage to STR attacks, resists, and comes back on rests', () => {
    start(character('bo', [{ className: 'Barbarian', level: 9 }]));
    expect(swing('bo', 'foe')).toBe(5);
    press('bo', 'Rage');
    expect(uses('bo', 'res-rage')).toBe(3);
    expect(actor('bo').turnUsage?.bonusUsed).toBe(true);
    expect(swing('bo', 'foe')).toBe(8);
    expect(swing('bo', 'foe', dagger)).toBe(5);
    expect(swing('foe', 'bo')).toBe(2);
    expect(featureActions(actor('bo')).some((b) => b.name === 'Rage')).toBe(false);
    store().shortRestAll();
    expect(uses('bo', 'res-rage')).toBe(4);
  });

  it('Reckless Attack gives Advantage both ways until the next turn, and Frenzy adds dice once per turn', () => {
    start(character('bo', [{ className: 'Barbarian', level: 9, subclass: 'Path of the Berserker' }]));
    press('bo', 'Rage');
    press('bo', 'Reckless Attack');
    const first = swing('bo', 'foe');
    expect(first).toBe(8 + 3 * 4);
    expect(swing('bo', 'foe')).toBe(8);
    swing('foe', 'bo');
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('adv');
    store().nextTurn();
    store().nextTurn();
    expect(actor('bo').activeEffects.map((e) => e.name)).toEqual(['Rage']);
    store().useActorResourceAction('t-bo', featureActions(actor('bo')).find((b) => b.name === 'Reckless Attack')!);
    expect(swing('bo', 'foe')).toBe(20);
  });

  it('Relentless Rage keeps the character up, and the DC grows', () => {
    start(character('bo', [{ className: 'Barbarian', level: 11 }], { hp: 10 }));
    press('bo', 'Rage');
    store().adjustTokenHp('t-bo', -40, 'fire', { sourceTokenId: 't-foe' });
    expect(actor('bo').hp).toBe(0);
    accept('relentless-rage');
    expect(actor('bo').hp).toBe(22);
    expect(actor('bo').conditions).toEqual([]);
    expect(actor('bo').activeEffects.map((e) => e.name)).toEqual(['Rage']);
    store().adjustTokenHp('t-bo', -40, 'fire', { sourceTokenId: 't-foe' });
    expect(store().pendingReactions.find((r) => !r.resolved)!.description).toContain('DC 15');
  });

  it('Primal Champion raises STR and CON, with HP for the CON', () => {
    const hero = character('bo', [{ className: 'Barbarian', level: 20 }]);
    expect(hero.maxHp).toBe(100 + 40);
    expect(getSpeedText(hero)).toContain(String(parseInt(String(hero.speed), 10) + 10));
  });

  it('Retaliation strikes back at a creature within 5 feet only', () => {
    start(character('bo', [{ className: 'Barbarian', level: 14, subclass: 'Berserker' }]), monster('archer'));
    swing('archer', 'bo', weapon({ attackType: 'ranged', reachOrRange: '80/320 ft', tags: ['weapon', 'ranged'] }));
    expect(store().pendingReactions).toEqual([]);
    swing('foe', 'bo');
    accept('retaliation');
    expect(actor('foe').hp).toBe(195);
    expect(actor('bo').turnUsage?.reactionUsed).toBe(true);
  });
});

describe('Fighter', () => {
  it('Action Surge and Second Wind spend their uses', () => {
    start(character('fi', [{ className: 'Fighter', level: 5 }], { hp: 50 }));
    press('fi', 'Second Wind');
    expect(actor('fi').hp).toBe(50 + 6 + 5);
    press('fi', 'Action Surge');
    expect(uses('fi', 'res-action-surge')).toBe(0);
    expect(actor('fi').turnUsage?.extraActions).toBe(1);
  });

  it('Indomitable rolls a failed save again with the level as a bonus', () => {
    start(character('fi', [{ className: 'Fighter', level: 9 }]));
    roll(2);
    const result = forceSave('fi');
    expect(result().passed).toBe(false);
    roll(5);
    accept('indomitable');
    expect(result().total).toBe(5 + 3 + 9);
    expect(result().passed).toBe(true);
    expect(uses('fi', 'res-indomitable')).toBe(0);
  });

  it('Tactical Mind is only spent when it helps', () => {
    start(character('fi', [{ className: 'Fighter', level: 2 }]));
    roll(2);
    const result = forceSave('fi', { checkType: 'ability_check', dc: 30 });
    accept('tactical-mind');
    expect(result().passed).toBe(false);
    expect(uses('fi', 'res-second-wind')).toBe(2);
  });

  it('Champion crits on 19 from level 3 and on 18 from level 15', () => {
    const crit = (level: number, face: number) => {
      start(character('fi', [{ className: 'Fighter', level, subclass: 'Champion' }]));
      roll(face);
      swing('fi', 'foe');
      return lastAttack().isCrit;
    };
    expect([crit(2, 19), crit(3, 19), crit(3, 18), crit(15, 18), crit(15, 17)]).toEqual([false, true, false, true, false]);
  });

  it('Studied Attacks gives Advantage against the creature that was missed, once', () => {
    start(character('fi', [{ className: 'Fighter', level: 13 }]), monster('other'));
    roll(1);
    swing('fi', 'foe');
    roll(11);
    swing('fi', 'other');
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('normal');
    swing('fi', 'foe');
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('adv');
    swing('fi', 'foe');
    expect(store().logs.find((l) => l.attackSummary)!.roll!.mode).toBe('normal');
  });

  it('Fighting Styles are chosen and count for the right weapons', () => {
    const archer = (picked: string[]) => {
      start(character('fi', [{ className: 'Fighter', level: 1 }], { featureChoices: { 'fighting-style': picked } }));
      swing('fi', 'foe', weapon({ attackType: 'ranged', reachOrRange: '80/320 ft', tags: ['weapon', 'ranged', 'dex'] }), 'adv');
      const ranged = lastAttack().attackTotal;
      swing('fi', 'foe');
      return [ranged, lastAttack().attackTotal];
    };
    expect(archer([])).toEqual([16, 16]);
    expect(archer(['archery'])).toEqual([18, 16]);
  });

  it('Survivor heals at the start of the turn only while Bloodied', () => {
    start(character('fi', [{ className: 'Fighter', level: 18, subclass: 'Champion' }], { hp: 40 }));
    store().nextTurn();
    store().nextTurn();
    expect(actor('fi').hp).toBe(48);
    store().updateActor('fi', (a) => ({ ...a, hp: 60 }));
    store().nextTurn();
    store().nextTurn();
    expect(actor('fi').hp).toBe(60);
  });
});

describe('Rogue', () => {
  it('Sneak Attack needs Advantage or an ally next to the target, and lands once per turn', () => {
    start(character('ro', [{ className: 'Rogue', level: 5 }]));
    expect(swing('ro', 'foe', dagger)).toBe(5);
    expect(swing('ro', 'foe', weapon(), 'adv')).toBe(5);
    expect(swing('ro', 'foe', dagger, 'adv')).toBe(5 + 3 * 4);
    expect(swing('ro', 'foe', dagger, 'adv')).toBe(5);
    room([character('ro', [{ className: 'Rogue', level: 5 }]), monster('foe'), character('pal', [{ className: 'Fighter', level: 1 }])]);
    expect(swing('ro', 'foe', dagger)).toBe(17);
    store().nextTurn();
    expect(swing('ro', 'foe', dagger, 'dis')).toBe(5);
    expect(swing('ro', 'foe', dagger), 'also on another turn').toBe(17);
  });

  it('Cunning Strike pays with Sneak Attack dice and asks for the save', () => {
    start(character('ro', [{ className: 'Rogue', level: 5 }]));
    arm('ro', 'cunning-trip');
    roll(5);
    expect(swing('ro', 'foe', weapon({ ...dagger, attackBonus: 20 }), 'adv')).toBe(5 + 2 * 2);
    expect(actor('foe').conditions.map((c) => c.name)).toEqual(['Prone']);
    expect(actor('ro').combatToggles!.find((t) => t.id === 'f:cunning-trip')!.enabled).toBe(false);
  });

  it('Uncanny Dodge halves an attack, Evasion and Slippery Mind count for saves', () => {
    start(character('ro', [{ className: 'Rogue', level: 15 }]));
    swing('foe', 'ro', weapon({ damageDice: '1d1+20', attackBonus: 20 }));
    accept('uncanny-dodge');
    expect(actor('ro').hp).toBe(90);
    expect(getSaveProficiencies(actor('ro'))).toEqual(expect.arrayContaining(['wis', 'cha']));
  });

  it('Stroke of Luck turns a miss into a hit', () => {
    start(character('ro', [{ className: 'Rogue', level: 20 }]));
    roll(2);
    expect(swing('ro', 'foe')).toBe(0);
    accept('stroke-of-luck-attack-missed');
    expect(actor('foe').hp).toBeLessThan(200);
    expect(uses('ro', 'res-stroke-of-luck')).toBe(0);
  });
});

describe('Monk', () => {
  it('Flurry of Blows spends a point and strikes; Stunning Strike asks for a save', () => {
    start(character('mo', [{ className: 'Monk', level: 5 }]));
    target('t-foe');
    press('mo', 'Flurry of Blows');
    expect(uses('mo', 'res-ki-points')).toBe(4);
    expect(store().logs.filter((l) => l.attackSummary)).toHaveLength(2);
    expect(lastAttack().damageDice).toBe('1d8+3');
    arm('mo', 'stunning-strike');
    roll(5);
    swing('mo', 'foe', { ...fist, attackBonus: 20 });
    expect(uses('mo', 'res-ki-points')).toBe(3);
    expect(actor('foe').conditions.map((c) => c.name)).toContain('Stunned');
    store().nextTurn();
    store().nextTurn();
    expect(actor('foe').conditions).toEqual([]);
  });

  it('Deflect Attacks reduces the damage by its roll', () => {
    start(character('mo', [{ className: 'Monk', level: 4 }]));
    swing('foe', 'mo', weapon({ damageDice: '1d1+19', attackBonus: 20 }));
    expect(actor('mo').hp).toBe(80);
    accept('deflect-attacks');
    expect(actor('mo').hp).toBe(80 + 6 + 3 + 4);
  });

  it('Self-Restoration ends a condition at the end of the turn, and Perfect Focus refills on Initiative', () => {
    start(character('mo', [{ className: 'Monk', level: 15 }], { conditions: [{ name: 'Charmed' }, { name: 'Poisoned' }] }));
    store().nextTurn();
    expect(actor('mo').conditions.map((c) => c.name)).toEqual(['Poisoned']);
    store().adjustActorResource('mo', 'res-ki-points', -14);
    store().rollInitiativeAll();
    expect(uses('mo', 'res-ki-points')).toBe(4);
  });
});

describe('Rules for everyone', () => {
  it('a player cannot use a feature with no uses left; the GM only gets a warning', () => {
    start(character('fi', [{ className: 'Fighter', level: 2 }], { hp: 20 }));
    store().adjustActorResource('fi', 'res-second-wind', -2);
    store().setPerspective('player-aldric');
    press('fi', 'Second Wind');
    expect(actor('fi').hp).toBe(20);
    expect(store().overrideRequests).toHaveLength(1);
    store().setPerspective('GM');
    press('fi', 'Second Wind');
    expect(actor('fi').hp).toBeGreaterThan(20);
  });

  it('feature damage waits for the GM in confirm mode and can be undone', () => {
    start(character('ro', [{ className: 'Rogue', level: 5 }]));
    store().updateSettings({ damageMode: 'confirm' });
    expect(swing('ro', 'foe', dagger, 'adv')).toBe(0);
    const log = store().logs.find((l) => l.attackSummary)!;
    store().applyAttackDamageFromLog(log.id);
    expect(actor('foe').hp).toBe(200 - 17);
    store().undoCombatLog(store().logs.find((l) => l.undoSnapshot)!.id);
    expect(actor('foe').hp).toBe(200);
  });

  it('several classes each use their own level', () => {
    const hero = character('mix', [{ className: 'Rogue', level: 3 }, { className: 'Barbarian', level: 2 }, { className: 'Fighter', level: 5 }]);
    start(hero);
    expect(uses('mix', 'res-rage')).toBe(2);
    expect(swing('mix', 'foe', dagger, 'adv')).toBe(5 + 2 * 4);
    press('mix', 'Second Wind');
    expect(store().logs.find((l) => l.kind === 'heal')!.body).toContain('11 HP');
  });
});
