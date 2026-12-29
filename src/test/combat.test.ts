import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SRD_MONSTERS, SRD_SPELLS } from '../data/srd';
import { DEFAULT_ROOM_SETTINGS } from '../obr/metadata';
import { applyDamageToActor, buildTurnTransitionChecks, resolveSpellCast } from '../features/combat/combatEngine';
import { applyPolymorph, monsterToActorSheet } from '../rules/characterBuilders';
import { spellToActorEntry } from '../rules/spellClassRules';
import {
  attacksPerAction,
  checkAttackRange,
  gapFtBetween,
  isWithinSpellRange,
  parseAttackRange,
  spendTurnCost,
} from '../rules/turnRules';
import { createInitialScenes, useAppStore } from '../store/useAppStore';
import type { ActorSheet, MonsterAction, SceneTokenItem } from '../types/dnd';

const store = () => useAppStore.getState();
const actor = (id: string) => store().actors[id];
const SQUARE = 48;

const swing = (extra: Partial<MonsterAction> = {}): MonsterAction => ({
  id: 'swing',
  name: 'Swing',
  category: 'action',
  attackBonus: 50,
  attackType: 'melee',
  reachOrRange: '5 ft',
  damageDice: '1d1+4',
  damageType: 'slashing',
  description: '',
  ...extra,
});

const spell = (name: string) => spellToActorEntry(SRD_SPELLS.find((s) => s.name === name)!);

/** Mira (fighter 1) and Lyra (wizard) stand next to an ogre. It is Mira's turn. */
function setUpFight() {
  const party = createInitialScenes()['scene-dragon-lair'].actors;
  const plain: Partial<ActorSheet> = { activeEffects: [], conditions: [], concentratingOn: undefined, tempHp: 0, inventory: [], feats: [] };
  const mira: ActorSheet = {
    ...party['actor-aldric'], ...plain, id: 'mira', name: 'Mira', ownerPlayerId: 'player-aldric', hp: 40, maxHp: 44, ac: 10, level: 1,
    classes: [{ className: 'Fighter', level: 1, hitDie: 10 }], actions: [swing()],
  };
  const lyra: ActorSheet = { ...party['actor-lyra'], ...plain, id: 'lyra', hp: 32, maxHp: 32, spells: [] };
  const ogre: ActorSheet = {
    ...monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Dire Wolf')!), id: 'ogre', name: 'Ogre', size: 'M', hp: 60, maxHp: 60, ac: 10,
    resources: [], actions: [swing({ id: 'club', name: 'Club' })],
  };
  const token = (id: string, a: ActorSheet, x: number, y: number): SceneTokenItem => ({
    id, name: a.name, imageUrl: '', position: { x, y }, scale: { x: 1, y: 1 }, width: 48, height: 48, layer: 'CHARACTER', visible: true,
    locked: false, metadata: { actorId: a.id, kind: a.kind, ownerPlayerId: a.ownerPlayerId },
  });
  useAppStore.setState({
    perspective: 'GM',
    settings: { ...DEFAULT_ROOM_SETTINGS, alertChimeEnabled: false },
    actors: { mira, lyra, ogre },
    tokens: [token('t-mira', mira, 480, 480), token('t-lyra', lyra, 480, 480 + SQUARE), token('t-ogre', ogre, 480 + SQUARE, 480)],
    combat: {
      active: true, round: 1, turnIndex: 0, targetsByPlayer: {},
      order: ['t-mira', 't-ogre', 't-lyra'].map((tokenId, i) => ({ tokenId, name: tokenId, initiative: 20 - i, dexMod: 0 })),
    },
    logs: [], pendingPrompts: [], pendingReactions: [], overrideRequests: [], mapAuras: [], pendingMapPlacement: null, alertBanner: null,
  });
}

const asPlayer = (id: 'player-aldric' | 'player-lyra' = 'player-aldric') => store().setPerspective(id);
const asGm = () => store().setPerspective('GM');
const target = (...ids: string[]) => store().setMyTargets(ids);
const roll = (face: number, sides = 20) => vi.spyOn(Math, 'random').mockReturnValue((face - 0.5) / sides);
const updateToken = (id: string, position: { x: number; y: number }) =>
  useAppStore.setState((s) => ({ tokens: s.tokens.map((t) => (t.id === id ? { ...t, position } : t)) }));

beforeEach(() => {
  setUpFight();
  roll(11);
});
afterEach(() => {
  vi.restoreAllMocks();
  asGm();
});

describe('C1: automatic damage with Undo, or confirm mode', () => {
  it('C1: applies a player hit on a monster at once, and Undo gives the HP back', () => {
    asPlayer();
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing());
    expect(actor('ogre').hp).toBe(55);
    const attack = store().logs.find((l) => l.attackSummary)!;
    expect(attack.attackSummary?.applied).toBe(true);
    const damage = store().logs.find((l) => l.undoSnapshot)!;
    store().undoCombatLog(damage.id);
    expect(actor('ogre').hp, 'players cannot undo damage on monsters').toBe(55);
    asGm();
    store().undoCombatLog(damage.id);
    expect(actor('ogre').hp).toBe(60);
    store().undoCombatLog(damage.id);
    expect(actor('ogre').hp).toBe(60);
  });

  it('C1: confirm mode waits for the GM and applies only once', () => {
    store().updateSettings({ damageMode: 'confirm' });
    asPlayer();
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing());
    const id = store().logs.find((l) => l.attackSummary)!.id;
    expect(actor('ogre').hp).toBe(60);
    store().applyAttackDamageFromLog(id);
    expect(actor('ogre').hp, 'a player cannot confirm').toBe(60);
    asGm();
    store().applyAttackDamageFromLog(id, 2);
    store().applyAttackDamageFromLog(id, 1);
    expect(actor('ogre').hp).toBe(50);
  });

  it('C1: undoing an older entry keeps damage taken later', () => {
    vi.restoreAllMocks(); // log ids are random too, and must differ here
    store().adjustTokenHp('t-ogre', -10, 'fire');
    const first = store().logs.find((l) => l.undoSnapshot)!.id;
    store().adjustTokenHp('t-ogre', -7, 'fire');
    store().undoCombatLog(first);
    expect(actor('ogre').hp).toBe(53);
  });

  it('C1: applies failed saves by itself, including conditions', () => {
    asPlayer('player-lyra');
    useAppStore.setState((s) => ({ combat: { ...s.combat, turnIndex: 2 } }));
    roll(1);
    target('t-ogre');
    store().castTokenSpell('t-lyra', { ...spell('Hold Person'), damageDice: '2d6', damageType: 'psychic' }, 2);
    expect(actor('ogre').hp).toBeLessThan(60);
    expect(actor('ogre').conditions.map((c) => c.name)).toContain('Paralyzed');
    expect(actor('ogre').conditions[0].repeatSave?.timing).toBe('end_of_turn');
    expect(store().pendingPrompts.every((p) => p.resolved)).toBe(true);
    const undo = store().logs.find((l) => l.kind === 'condition')!;
    asGm();
    store().undoCombatLog(undo.id);
    expect(actor('ogre').conditions).toEqual([]);
  });

  it('C1: holds damage until a Shield reaction is answered', () => {
    const withShield = (a: ActorSheet) => ({ ...a, spells: [spell('Shield')] });
    for (const [accept, hp] of [[true, 32], [false, 27]] as const) {
      setUpFight();
      store().updateActor('lyra', withShield);
      useAppStore.setState((s) => ({ combat: { ...s.combat, turnIndex: 1 } }));
      target('t-lyra');
      store().rollTokenAttack('t-ogre', swing({ attackBonus: 3 }));
      const shield = store().pendingReactions.find((x) => x.kind === 'shield_spell')!;
      expect(shield).toBeDefined();
      expect(actor('lyra').hp).toBe(32);
      store().resolveReactionPrompt(shield.id, accept);
      expect(actor('lyra').hp).toBe(hp);
    }
  });

  it('C1: Magic Missile damage reaches its targets', () => {
    useAppStore.setState((s) => ({ combat: { ...s.combat, turnIndex: 2 } }));
    asPlayer('player-lyra');
    target('t-ogre');
    store().castTokenSpell('t-lyra', spell('Magic Missile'), 1);
    expect(actor('ogre').hp).toBeLessThan(60);
  });

  it('C1: each damage type meets its own resistance', () => {
    const res = applyDamageToActor({ ...actor('ogre'), resist: ['fire'] }, 20, 'slashing', {
      parts: [{ amount: 10, type: 'slashing' }, { amount: 10, type: 'fire' }],
    });
    expect(res.actor.hp).toBe(45);
  });
});

describe('C2: limits', () => {
  it('C2: reads ranges and measures by squares', () => {
    expect(parseAttackRange({ reachOrRange: '5 ft or 20/60 ft', attackType: 'melee' })).toEqual({ reachFt: 5, rangeFt: 20, longRangeFt: 60 });
    expect(checkAttackRange({ reachOrRange: '150/600 ft', attackType: 'ranged' }, 200)).toBe('long');
    expect(checkAttackRange({ reachOrRange: '10 ft', attackType: 'melee' }, 15)).toBe('out');
    const at = (x: number, y: number, size: 'M' | 'L' = 'M') => ({ position: { x, y }, size });
    expect(gapFtBetween(at(0, 0), at(48, 48), 48)).toBe(5);
    expect(gapFtBetween(at(0, 0), at(72, 0, 'L'), 48)).toBe(5);
    expect(isWithinSpellRange('Touch', 5)).toBe(true);
    expect(isWithinSpellRange('60 ft', 70)).toBe(false);
  });

  it('C2: stops a player who is out of range until the GM allows it', () => {
    updateToken('t-ogre', { x: 480 + SQUARE * 6, y: 480 });
    asPlayer();
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing());
    store().rollTokenAttack('t-mira', swing());
    expect(actor('ogre').hp).toBe(60);
    expect(store().overrideRequests).toHaveLength(1);
    expect(store().overrideRequests[0].reasons[0]).toMatch(/30 ft away/);
    store().resolveOverrideRequest(store().overrideRequests[0].id, true);
    expect(actor('ogre').hp, 'a player cannot allow it').toBe(60);
    asGm();
    target();
    store().resolveOverrideRequest(store().overrideRequests[0].id, true);
    expect(actor('ogre').hp).toBe(55);
    expect(store().overrideRequests).toHaveLength(0);
  });

  it('C2: only warns the GM, and only warns players when the room says so', () => {
    updateToken('t-ogre', { x: 480 + SQUARE * 6, y: 480 });
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing());
    expect(actor('ogre').hp).toBe(55);
    expect(store().alertBanner?.text).toMatch(/⚠️.*30 ft away/);
    store().updateSettings({ enforceLimits: false });
    asPlayer();
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing());
    expect(actor('ogre').hp).toBe(50);
  });

  it('C2: rolls at disadvantage beyond normal range', () => {
    updateToken('t-ogre', { x: 480 + SQUARE * 30, y: 480 });
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing({ attackType: 'ranged', reachOrRange: '80/320 ft' }));
    expect(store().logs.find((l) => l.attackSummary)?.roll?.mode).toBe('dis');
  });

  it('C2: counts actions, attacks, bonus actions and reactions', () => {
    asPlayer();
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing());
    store().rollTokenAttack('t-mira', swing());
    expect(actor('ogre').hp).toBe(55);
    expect(store().overrideRequests[0].reasons[0]).toMatch(/1 attack already made/);
    const fighter5 = { ...actor('mira'), turnUsage: undefined, classes: [{ className: 'Fighter' as const, level: 5, hitDie: 10 }] };
    expect(attacksPerAction(fighter5)).toBe(2);
    let a: ActorSheet = fighter5;
    for (const [cost, blocked] of [['attack', false], ['attack', false], ['attack', true], ['bonus', false], ['bonus', true], ['reaction', false], ['reaction', true]] as const) {
      const spent = spendTurnCost(a, cost);
      expect(Boolean(spent.error), cost).toBe(blocked);
      a = { ...a, turnUsage: spent.usage };
    }
    asGm();
    store().nextTurn();
    store().nextTurn();
    store().nextTurn();
    expect(actor('mira').turnUsage, 'a new turn starts fresh').toBeUndefined();
  });

  it('C2: Action Surge gives another action', () => {
    asPlayer();
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing());
    store().useActorResourceAction('t-mira', { id: 'as', name: 'Action Surge', category: 'action', description: '' });
    store().rollTokenAttack('t-mira', swing());
    expect(actor('ogre').hp).toBe(50);
  });

  it('C2: refuses to cast without a slot, and players cannot act off their turn', () => {
    const noSlots = (a: ActorSheet) => ({ ...a, spellSlots: a.spellSlots.map((p) => ({ ...p, current: 0 })) });
    store().updateActor('lyra', noSlots);
    useAppStore.setState((s) => ({ combat: { ...s.combat, turnIndex: 2 } }));
    asPlayer('player-lyra');
    target('t-ogre');
    store().castTokenSpell('t-lyra', spell('Magic Missile'), 1);
    expect(actor('ogre').hp).toBe(60);
    expect(store().overrideRequests[0].reasons).toEqual(['No level 1 spell slot left']);
    useAppStore.setState((s) => ({ overrideRequests: [], combat: { ...s.combat, turnIndex: 0 } }));
    store().castTokenSpell('t-lyra', spell('Fire Bolt'), 0);
    expect(store().overrideRequests[0].reasons[0]).toMatch(/not Lyra's turn/);
  });

  it('C2: asks for a target and spends nothing', () => {
    const slots = JSON.stringify(actor('lyra').spellSlots);
    store().rollTokenAttack('t-mira', swing());
    store().rollTokenAttack('t-ogre', { ...swing(), attackBonus: undefined, saveAbility: 'dex', saveDc: 12 });
    store().castTokenSpell('t-lyra', spell('Hold Person'), 2);
    store().castTokenSpell('t-lyra', spell('Cure Wounds'), 1);
    expect(store().logs).toEqual([]);
    expect(store().pendingPrompts).toEqual([]);
    expect(store().alertBanner?.text).toMatch(/Choose a target/);
    expect(JSON.stringify(actor('lyra').spellSlots)).toBe(slots);
    expect(actor('mira').turnUsage).toBeUndefined();
    store().castTokenSpell('t-lyra', spell('Fireball'), 3);
    expect(store().pendingMapPlacement?.label, 'an area spell asks where').toBe('Fireball');
    expect(JSON.stringify(actor('lyra').spellSlots)).toBe(slots);
  });
});

describe('C3: opportunity attacks', () => {
  const leave = (id: string) => store().moveToken(id, { x: 480 + SQUARE * 5, y: 480 });

  it('C3: leaving reach offers one, and accepting makes the attack and uses the reaction', () => {
    useAppStore.setState((s) => ({ combat: { ...s.combat, turnIndex: 1 } }));
    leave('t-ogre');
    const offers = store().pendingReactions.filter((x) => x.kind === 'opportunity_attack');
    expect(offers.map((o) => o.tokenId).sort()).toEqual(['t-lyra', 't-mira']);
    const mine = offers.find((o) => o.tokenId === 't-mira')!;
    store().resolveReactionPrompt(mine.id, true);
    expect(actor('ogre').hp).toBe(55);
    expect(actor('mira').turnUsage?.reactionUsed).toBe(true);
  });

  it('C3: no offer when moved off turn, disengaged, or the reaction is gone', () => {
    leave('t-ogre');
    expect(store().pendingReactions).toEqual([]);
    setUpFight();
    store().updateActor('mira', (a) => ({
      ...a, activeEffects: [{ id: 'd', name: 'Disengage', source: '', enabled: true, modifiers: [] }],
    }));
    store().moveToken('t-mira', { x: 0, y: 480 });
    expect(store().pendingReactions).toEqual([]);
    setUpFight();
    store().updateActor('ogre', (a) => ({ ...a, turnUsage: { ...spendTurnCost(a, 'reaction').usage } }));
    store().moveToken('t-mira', { x: 0, y: 480 });
    expect(store().pendingReactions).toEqual([]);
  });
});

describe('C4: Weapon Mastery', () => {
  it('C4: a player marks, slows and pushes a monster', () => {
    asPlayer();
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing({ mastery: 'sap', mastered: true }));
    expect(actor('ogre').activeEffects.map((e) => e.name).join()).toMatch(/Sapped/);
    store().updateActor('mira', (a) => ({ ...a, turnUsage: undefined }));
    store().rollTokenAttack('t-mira', swing({ mastery: 'push', mastered: true }));
    expect(store().tokens.find((t) => t.id === 't-ogre')!.position).toEqual({ x: 480 + SQUARE * 3, y: 480 });
    expect(store().pendingReactions, 'being pushed never provokes').toEqual([]);
  });

  it('C4: Vex lasts through the attacker’s next turn', () => {
    target('t-ogre');
    store().rollTokenAttack('t-mira', swing({ mastery: 'vex', mastered: true }));
    const vexed = () => actor('mira').activeEffects.some((e) => /Vexed/.test(e.name));
    for (let i = 0; i < 3; i++) store().nextTurn();
    expect(vexed()).toBe(true);
    store().nextTurn();
    expect(vexed()).toBe(false);
  });
});

describe('C5: healing', () => {
  it('C5: adds the spell modifier and upcasts', () => {
    const cure = spell('Cure Wounds');
    const heal = (level: number) =>
      resolveSpellCast(actor('lyra'), cure, [{ tokenId: 't-mira', actor: actor('mira') }], { slotLevel: level, rng: () => 5 }).logs[0].roll!.total;
    expect(heal(1)).toBe(2 * 5 + 4);
    expect(heal(3)).toBe(6 * 5 + 4);
  });

  it('C5: heals an ally another player owns', () => {
    useAppStore.setState((s) => ({ combat: { ...s.combat, turnIndex: 2 } }));
    store().updateActor('mira', (a) => ({ ...a, hp: 1 }));
    asPlayer('player-lyra');
    target('t-mira');
    store().castTokenSpell('t-lyra', spell('Cure Wounds'), 1);
    expect(actor('mira').hp).toBeGreaterThan(5);
    expect(actor('lyra').spellSlots.find((p) => p.level === 1)!.current).toBe(3);
  });

  it('C5: cantrips and heals read old saved spells without the new flag', () => {
    const old = { ...spell('Cure Wounds'), healAddsMod: undefined };
    const res = resolveSpellCast(actor('lyra'), old, [], { slotLevel: 1, rng: () => 1 });
    expect(res.logs[0].roll!.total).toBe(6);
  });
});

describe('C6: death saves', () => {
  const down = (deathSaves = { successes: 0, failures: 0 }) =>
    store().updateActor('mira', (a) => ({ ...a, hp: 0, conditions: [{ name: 'Unconscious' }], deathSaves }));
  const rollDeathSave = (face: number) => {
    const [prompt] = buildTurnTransitionChecks(actor('mira'), 't-mira', 'start_of_turn').prompts;
    store().publishResults({ prompts: [prompt] });
    roll(face);
    asPlayer();
    store().rollPromptTarget(prompt.id, 't-mira');
    asGm();
  };

  it('C6: natural 1 counts twice', () => {
    down();
    rollDeathSave(1);
    expect(actor('mira').deathSaves).toEqual({ successes: 0, failures: 2 });
  });

  it('C6: natural 20 gets up with 1 HP', () => {
    down({ successes: 1, failures: 2 });
    rollDeathSave(20);
    expect(actor('mira')).toMatchObject({ hp: 1, deathSaves: { successes: 0, failures: 0 }, conditions: [] });
  });

  it('C6: damage at 0 HP is a failure, two on a critical hit, and Undo takes it back', () => {
    down();
    store().adjustTokenHp('t-mira', -5, 'slashing');
    expect(actor('mira').deathSaves.failures).toBe(1);
    store().undoCombatLog(store().logs[0].id);
    expect(actor('mira').deathSaves.failures).toBe(0);
    store().adjustTokenHp('t-mira', -5, 'slashing', { isAttackDamage: true, isCrit: true });
    expect(actor('mira').deathSaves.failures).toBe(2);
  });

  it('C6: no more rolls once stable, and massive damage kills', () => {
    down({ successes: 3, failures: 0 });
    expect(buildTurnTransitionChecks(actor('mira'), 't-mira', 'start_of_turn').prompts).toEqual([]);
    down();
    store().adjustTokenHp('t-mira', -44, 'slashing');
    expect(actor('mira').deathSaves.failures).toBe(3);
  });
});

describe('C7: transformations at 0 HP', () => {
  const beast = { ...SRD_MONSTERS.find((m) => m.name === 'Dire Wolf')!, hp: 10 };

  it('C7: 2014 Wild Shape ends and the rest of the damage carries over', () => {
    const wolf = applyPolymorph({ ...actor('mira'), edition: '2014' }, beast, 'wild_shape');
    expect(wolf.hp).toBe(10);
    const { actor: after, calc } = applyDamageToActor(wolf, 16, 'slashing');
    expect(calc.formEnded).toBe(beast.name);
    expect(after).toMatchObject({ name: 'Mira', hp: 34, maxHp: 44, polymorph: undefined });
    expect(after.conditions).toEqual([]);
  });

  it('C7: 2024 Wild Shape keeps the character’s own HP and adds Temp HP', () => {
    const wolf = applyPolymorph({ ...actor('mira'), edition: '2024', level: 4, classes: [{ className: 'Druid', level: 4, hitDie: 8 }] }, beast, 'wild_shape');
    expect(wolf).toMatchObject({ hp: 40, maxHp: 44, tempHp: 4 });
    expect(applyDamageToActor(wolf, 60, 'slashing').actor).toMatchObject({ name: 'Mira', hp: 0, polymorph: undefined });
  });

  it('C7: Undo brings the form back', () => {
    store().updateActor('mira', (a) => ({ ...a, edition: '2014' }));
    store().polymorphToken('t-mira', beast, 'wild_shape');
    store().adjustTokenHp('t-mira', -16, 'slashing');
    expect(actor('mira')).toMatchObject({ name: 'Mira', hp: 34 });
    store().undoCombatLog(store().logs[0].id);
    expect(actor('mira').polymorph?.formName).toBe(beast.name);
    expect(actor('mira').hp).toBe(10);
  });
});
