import { vi } from 'vitest';
import { SRD_MONSTERS } from '../data/srd';
import { hitRuleToggleId } from '../engine/attackRules';
import { featureActions } from '../engine/compileFeatures';
import { effectButtons } from '../engine/spellEffects';
import { syncFeatures } from '../engine/syncFeatures';
import { DEFAULT_ROOM_SETTINGS } from '../obr/metadata';
import { monsterToActorSheet } from '../rules/characterBuilders';
import { createInitialScenes, useAppStore } from '../store/useAppStore';
import type { ActorSheet, MonsterAction, SceneTokenItem } from '../types/dnd';

export const store = () => useAppStore.getState();
export const actor = (id: string) => store().actors[id];
export const SQUARE = 48;
export const target = (...ids: string[]) => store().setMyTargets(ids);

/** Every d20 lands on this face; other dice land in the same place on their own range. */
export const roll = (face: number, sides = 20) => vi.spyOn(Math, 'random').mockReturnValue((face - 0.5) / sides);

export const weapon = (extra: Partial<MonsterAction> = {}): MonsterAction => ({
  id: 'blade', name: 'Blade', category: 'action', attackBonus: 5, attackType: 'melee', reachOrRange: '5 ft', damageDice: '1d1+4',
  damageType: 'slashing', description: '', tags: ['weapon', 'melee', 'str'], ...extra,
});

type ClassSetup = { className: string; level: number; subclass?: string; hitDie?: number };

/** A plain character with every score at 16 (+3), whose class features are up to date. */
export function character(id: string, classes: ClassSetup[], extra: Partial<ActorSheet> = {}): ActorSheet {
  const level = classes.reduce((n, c) => n + c.level, 0);
  const base = createInitialScenes()['scene-dragon-lair'].actors['actor-aldric'];
  return syncFeatures({
    ...base,
    id, name: id, ownerPlayerId: 'player-aldric', saveProficiencies: [], skillProficiencies: [], skillExpertise: [], edition: '2024', level, proficiencyBonus: Math.ceil(level / 4) + 1,
    abilities: { str: 16, dex: 16, con: 16, int: 16, wis: 16, cha: 16 },
    classes: classes.map((c) => ({ hitDie: 8, ...c })) as ActorSheet['classes'],
    hp: 100, maxHp: 100, tempHp: 0, ac: 13, activeEffects: [], conditions: [], concentratingOn: undefined, inventory: [], feats: [], spells: [],
    spellSlots: [], resources: [], combatToggles: [], actions: [weapon()], optionalFeatures: [], featureChoices: {}, featureHp: undefined,
    ...extra,
  });
}

export const monster = (id: string, extra: Partial<ActorSheet> = {}): ActorSheet => ({
  ...monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Dire Wolf')!), id, name: id, size: 'M', hp: 200, maxHp: 200, ac: 10,
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, resources: [], actions: [weapon({ id: 'claw', name: 'Claw' })], ...extra,
});

/** Puts creatures on the map, five feet apart in a row unless a square is given, with the first one's turn. */
export function room(creatures: ActorSheet[], squares: Record<string, [number, number]> = {}): void {
  const token = (a: ActorSheet, i: number): SceneTokenItem => {
    const [x, y] = squares[a.id] || [i, 0];
    return {
      id: `t-${a.id}`, name: a.name, imageUrl: '', position: { x: 480 + x * SQUARE, y: 480 + y * SQUARE }, scale: { x: 1, y: 1 },
      width: 48, height: 48, layer: 'CHARACTER', visible: true, locked: false,
      metadata: { actorId: a.id, kind: a.kind, ownerPlayerId: a.ownerPlayerId },
    };
  };
  useAppStore.setState({
    perspective: 'GM',
    settings: { ...DEFAULT_ROOM_SETTINGS, alertChimeEnabled: false },
    actors: Object.fromEntries(creatures.map((a) => [a.id, a])),
    tokens: creatures.map(token),
    combat: {
      active: true, round: 1, turnIndex: 0, targetsByPlayer: {},
      order: creatures.map((a, i) => ({ tokenId: `t-${a.id}`, name: a.name, initiative: 20 - i, dexMod: 0 })),
    },
    logs: [], pendingPrompts: [], pendingReactions: [], overrideRequests: [], mapAuras: [], pendingMapPlacement: null, alertBanner: null,
  });
}

export const press = (id: string, name: string, options = {}) => {
  const all = [...featureActions(actor(id)), ...effectButtons(actor(id))];
  const action = all.find((b) => b.name === name);
  if (!action) throw new Error(`No button "${name}": ${all.map((b) => b.name).join(', ')}`);
  store().useActorResourceAction(`t-${id}`, action, options);
};
export const arm = (id: string, rule: string) => store().updateActor(id, (a) => ({
  ...a, combatToggles: a.combatToggles!.map((t) => (t.id === hitRuleToggleId(rule) ? { ...t, enabled: true } : t)),
}));
export const uses = (id: string, pool: string) => actor(id).resources!.find((r) => r.id === pool)!.current;
export const swing = (id: string, targetId: string, action: MonsterAction = weapon(), mode: 'normal' | 'adv' | 'dis' = 'normal') => {
  const before = actor(targetId).hp;
  store().rollTokenAttack(`t-${id}`, action, mode, { override: true, targetIds: [`t-${targetId}`] });
  return before - actor(targetId).hp;
};
export const lastAttack = () => store().logs.find((l) => l.attackSummary)!.attackSummary!;
export const accept = (ruleId: string) => {
  const offer = store().pendingReactions.find((r) => r.ruleId === ruleId && !r.resolved);
  if (!offer) throw new Error(`No offer "${ruleId}": ${store().pendingReactions.map((r) => r.ruleId || r.kind).join(', ')}`);
  store().resolveReactionPrompt(offer.id, true);
};
export const forceSave = (id: string, extra: object = {}) => {
  const prompt = store().createDmRollPrompt({ targetTokenIds: [`t-${id}`], checkType: 'save', ability: 'wis', dc: 15, ...extra } as never)!;
  store().rollAllPromptTargets(prompt.id);
  return () => store().pendingPrompts.find((p) => p.id === prompt.id)!.targets[0];
};
export const start = (hero: ActorSheet, ...others: ActorSheet[]) => room([hero, monster('foe'), ...others]);
export const dagger = weapon({ tags: ['weapon', 'melee', 'finesse', 'dex'] });
export const fist = weapon({ name: 'Fist', tags: ['unarmed', 'melee', 'str', 'monk'] });
