import { beforeEach, describe, expect, it } from 'vitest';
import { SRD_BACKGROUNDS, SRD_CLASSES, SRD_FEATS, SRD_RACES, SRD_SPELLS } from '../data/srd';
import { compileFeatures, resolveDice } from '../engine/compileFeatures';
import { resolveSpellCast } from '../features/combat/combatEngine';
import { buildCharacterFromWizard, type BuildCharacterInput } from '../rules/characterBuilders';
import { applyLevelUpToActor } from '../rules/levelUpEngine';
import { missingMulticlassRequirements } from '../rules/multiclassRules';
import { describeSpell } from '../rules/spellClassRules';
import { createInitialScenes, useAppStore } from '../store/useAppStore';
import type { ActorSheet, ClassName } from '../types/dnd';

const cls = (name: ClassName) => SRD_CLASSES.find((c) => c.className === name)!;
const build = (className: ClassName, level: number, extra: Partial<BuildCharacterInput> = {}): ActorSheet =>
  buildCharacterFromWizard({
    name: 'Test', level, classDef: cls(className), raceDef: SRD_RACES.find((r) => r.id.includes('human'))!,
    bgDef: SRD_BACKGROUNDS[3], abilities: { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 },
    selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [], startingGoldGp: 0, edition: '2024', ...extra,
  });
const levelUp = (a: ActorSheet, className: ClassName, asiChoice?: Parameters<typeof applyLevelUpToActor>[1]['asiChoice']) =>
  applyLevelUpToActor(a, { classDef: cls(className), hpMode: 'average', asiChoice });
const uses = (a: ActorSheet, id: string) => a.resources?.find((r) => r.id === id);
const sneak = (a: ActorSheet) => compileFeatures(a).hits.filter((h) => h.it.id === 'sneak-attack').map((h) => resolveDice(h.it.dice!, h))[0];

describe('D1: skill choices', () => {
  it('D1: adds chosen class skills to those of the background, once each', () => {
    const a = build('Rogue', 1, { chosenSkills: ['stealth', 'perception', SRD_BACKGROUNDS[3].skills[0]] });
    expect(a.skillProficiencies).toEqual(expect.arrayContaining(['stealth', 'perception', ...SRD_BACKGROUNDS[3].skills]));
    expect(new Set(a.skillProficiencies).size).toBe(a.skillProficiencies.length);
  });

  it('D1: every class offers a real choice', () => {
    for (const c of SRD_CLASSES) expect(c.skillChoices.from.length, c.name).toBeGreaterThan(c.skillChoices.count);
  });
});

describe('D2: cantrips', () => {
  const fireBolt = SRD_SPELLS.find((s) => s.name === 'Fire Bolt')!;
  it('D2: scale when a character starts above level 1', () => {
    for (const [level, dice] of [[1, '1d10'], [5, '2d10'], [11, '3d10'], [17, '4d10']] as const) {
      const wizard = build('Wizard', level, { selectedSpellDefs: [fireBolt] });
      expect(wizard.spells.find((s) => s.name === 'Fire Bolt')!.damageDice).toBe(dice);
    }
    const wizard = build('Wizard', 5, { selectedSpellDefs: [fireBolt] });
    const res = resolveSpellCast(wizard, wizard.spells[0], [{ tokenId: 't', actor: { ...build('Fighter', 1), ac: 5 } }], { rng: (sides) => (sides === 20 ? 15 : 6) });
    expect(res.logs[0].attackSummary?.damageTotal).toBe(12);
  });

  it('D2: the sheet text shows the scaled dice', () => {
    const [entry] = build('Wizard', 1, { selectedSpellDefs: [fireBolt] }).spells;
    expect(entry.description).toMatch(/1d10/);
    expect(describeSpell(entry, 5)).toMatch(/2d10/);
  });

  it('D2: scale again on level up', () => {
    const wizard = build('Wizard', 4, { selectedSpellDefs: [fireBolt] });
    expect(levelUp(wizard, 'Wizard').actor.spells[0].damageDice).toBe('2d10');
  });
});

describe('D3: class features grow with class level', () => {
  it('D3: Focus Points and Sneak Attack at creation and on level up', () => {
    expect(uses(build('Monk', 1), 'res-ki-points')).toBeUndefined();
    let monk = build('Monk', 5);
    expect(uses(monk, 'res-ki-points')!.max).toBe(5);
    monk = { ...monk, resources: monk.resources!.map((r) => (r.id === 'res-ki-points' ? { ...r, current: 1 } : r)) };
    expect(uses(levelUp(monk, 'Monk').actor, 'res-ki-points')).toMatchObject({ max: 6, current: 2 });
    expect(sneak(build('Rogue', 5))).toBe('3d6');
    expect(sneak(levelUp(build('Rogue', 2), 'Rogue').actor)).toBe('2d6');
  });

  it('D3: a multiclass counts only its own levels', () => {
    const mixed = levelUp(build('Fighter', 9), 'Rogue').actor;
    expect(sneak(mixed)).toBe('1d6');
    expect(uses(levelUp(build('Fighter', 5), 'Barbarian').actor, 'res-rage')!.max).toBe(2);
  });

  it('D3: follows the edition for Channel Divinity and Wild Shape', () => {
    expect(uses(build('Cleric', 6), 'res-channel-divinity')!.max).toBe(3);
    expect(uses(build('Cleric', 6, { edition: '2014' }), 'res-channel-divinity')!.max).toBe(2);
    expect(uses(build('Druid', 6), 'res-wild-shape')!.max).toBe(3);
    expect(uses(build('Druid', 6, { edition: '2014' }), 'res-wild-shape')!.max).toBe(2);
  });
});

describe('D4: raising CON', () => {
  it('D4: adds HP for earlier levels too', () => {
    const wizard7 = { ...build('Barbarian', 7), maxHp: 45, hp: 40, abilities: { ...build('Barbarian', 7).abilities, con: 15 } };
    const plain = levelUp(wizard7, 'Barbarian');
    const raised = levelUp(wizard7, 'Barbarian', { type: 'asi', increases: { con: 1, str: 1 } });
    expect(plain.hpGained).toBe(9);
    expect(raised.hpGained).toBe(9 + 8);
    expect(raised.actor).toMatchObject({ maxHp: 62, hp: 57 });
  });

  it('D4: works through feats, and matches a character built with that CON', () => {
    const base = { str: 14, dex: 14, con: 15, int: 14, wis: 14, cha: 14 };
    const viaAsi = levelUp(build('Fighter', 7, { abilities: base }), 'Fighter', { type: 'asi', increases: { con: 1 } }).actor;
    expect(viaAsi.maxHp).toBe(build('Fighter', 8, { abilities: { ...base, con: 16 } }).maxHp);
    const feat = { ...SRD_FEATS[0], id: 'f-con', name: 'Hearty', modifiers: [], abilityIncrease: { con: 1 } };
    expect(levelUp(build('Fighter', 7, { abilities: base }), 'Fighter', { type: 'feat', feat }).actor.maxHp).toBe(viaAsi.maxHp);
  });

  it('D4: counts Tough and Hill Dwarf once for each level', () => {
    const tough = SRD_FEATS.find((f) => f.name.startsWith('Tough'))!;
    expect(levelUp(build('Fighter', 3, { selectedFeatDefs: [tough] }), 'Fighter').hpGained).toBe(6 + 2 + 2);
    const dwarf = SRD_RACES.filter((r) => /dwarf/i.test(r.name));
    for (const raceDef of dwarf) expect(levelUp(build('Fighter', 3, { raceDef }), 'Fighter').hpGained, raceDef.name).toBe(6 + 2 + 1);
  });
});

describe('D5: multiclass requirements', () => {
  it('D5: checks the new class and the current ones', () => {
    const weak = build('Fighter', 3, { abilities: { str: 8, dex: 13, con: 14, int: 10, wis: 12, cha: 12 } });
    expect(missingMulticlassRequirements(weak, cls('Fighter'))).toEqual([]);
    expect(missingMulticlassRequirements(weak, cls('Rogue'))).toEqual([]);
    expect(missingMulticlassRequirements(weak, cls('Paladin'))[0]).toMatch(/STR 13 \(has 8\) and CHA 13/);
    const clumsy = { ...weak, abilities: { ...weak.abilities, dex: 8, int: 16 } };
    expect(missingMulticlassRequirements(clumsy, cls('Wizard'))).toEqual([expect.stringMatching(/^Fighter multiclassing needs STR 13.* or DEX 13/)]);
    const imported = { ...cls('Wizard'), multiclassRequirement: { all: { int: 17 } } };
    expect(missingMulticlassRequirements({ ...clumsy, abilities: { ...clumsy.abilities, dex: 14 } }, imported)).toHaveLength(1);
  });

  describe('in play', () => {
    const store = () => useAppStore.getState();
    beforeEach(() => {
      const scene = createInitialScenes()['scene-dragon-lair'];
      const pc: ActorSheet = { ...build('Fighter', 3, { abilities: { str: 16, dex: 8, con: 14, int: 8, wis: 8, cha: 8 } }), id: 'pc', ownerPlayerId: 'player-aldric' };
      const token = { ...scene.tokens[0], id: 't', metadata: { actorId: 'pc', kind: 'pc' as const, ownerPlayerId: 'player-aldric' } };
      useAppStore.setState((s) => ({ actors: { pc }, tokens: [token], overrideRequests: [], perspective: 'GM', settings: { ...s.settings, enforceLimits: true, paused: false } }));
    });
    const input = { classDef: cls('Wizard'), hpMode: 'average' as const };

    it('D5: a player waits for the GM; the GM is only warned', () => {
      store().setPerspective('player-aldric');
      expect(store().levelUpActor('pc', input).ok).toBe(false);
      expect(store().actors.pc.level).toBe(3);
      store().setPerspective('GM');
      store().resolveOverrideRequest(store().overrideRequests[0].id, true);
      store().setPerspective('player-aldric');
      expect(store().levelUpActor('pc', input).ok).toBe(true);
      expect(store().actors.pc.classes.map((c) => c.className)).toEqual(['Fighter', 'Wizard']);
      store().setPerspective('GM');
      expect(store().levelUpActor('pc', { ...input, classDef: cls('Bard') }).ok).toBe(true);
      expect(store().alertBanner?.text).toMatch(/Bard multiclassing needs CHA 13/);
    });
  });
});
