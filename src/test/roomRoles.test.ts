import { beforeEach, describe, expect, it } from 'vitest';
import { SRD_MONSTERS } from '../data/srd';
import { DEFAULT_ROOM_SETTINGS } from '../obr/metadata';
import { sessionForPlayers } from '../obr/liveSync';
import { createInitialScenes, useAppStore } from '../store/useAppStore';

const store = () => useAppStore.getState();

beforeEach(() => {
  const scene = createInitialScenes()['scene-dragon-lair'];
  useAppStore.setState({
    perspective: 'GM', settings: { ...DEFAULT_ROOM_SETTINGS, alertChimeEnabled: false }, tokens: scene.tokens, actors: scene.actors,
    combat: { active: false, round: 1, turnIndex: 0, order: [], targetsByPlayer: {} }, pendingPrompts: [], pendingReactions: [], logs: [], overrideRequests: [],
  });
});

const pcToken = (name: RegExp) => store().tokens.find((t) => name.test(t.name))!;

describe('E1: GM-only actions', () => {
  it('E1: does nothing when a player calls them', async () => {
    store().rollInitiativeAll();
    store().setPerspective('player-aldric');
    const tokens = store().tokens.length;
    const { settings, combat, logs } = store();
    store().updateSettings({ damageMode: 'confirm', paused: true });
    store().togglePause();
    store().rollInitiativeAll();
    store().clearLogs();
    store().removeFromInitiative(combat.order[0].tokenId);
    store().setInitiativeValue(combat.order[0].tokenId, 99);
    store().toggleLairAction();
    await store().spawnMonsterToken(SRD_MONSTERS[0]);
    expect(store().settings).toEqual(settings);
    expect(store().combat.order).toEqual(combat.order);
    expect(store().logs).toHaveLength(logs.length);
    expect(store().tokens).toHaveLength(tokens);
  });

  it('E1: a player can end only their own turn', () => {
    store().rollInitiativeAll();
    const at = (id: string) => store().combat.order.findIndex((o) => o.tokenId === id);
    store().setPerspective('player-aldric');
    const theirs = at(pcToken(/lyra/i).id);
    useAppStore.setState((s) => ({ combat: { ...s.combat, turnIndex: theirs } }));
    store().nextTurn();
    expect(store().combat.turnIndex).toBe(theirs);
    useAppStore.setState((s) => ({ combat: { ...s.combat, turnIndex: at(pcToken(/aldric/i).id) } }));
    store().nextTurn();
    expect(store().combat.turnIndex).not.toBe(at(pcToken(/aldric/i).id));
  });
});

describe('E2: what players’ browsers receive', () => {
  it('E2: leaves out hidden DCs, monsters’ rolls and GM-only entries', () => {
    const aldric = pcToken(/aldric/i).id;
    const monster = store().tokens.find((t) => t.metadata.kind === 'npc')!.id;
    store().updateSettings({ autoRollNpcSaves: false });
    store().createDmRollPrompt({ checkType: 'save', ability: 'dex', dc: 27, hideDc: true, blindRoll: true, targetTokenIds: [aldric, monster] });
    const s = store();
    const sent = sessionForPlayers(
      { prompts: s.pendingPrompts, reactions: [], logs: s.logs, targetsByPlayer: {} },
      (id) => id === aldric,
      () => true
    );
    expect(sent.prompts).toHaveLength(1);
    expect(sent.prompts[0].targets.map((t) => t.tokenId)).toEqual([aldric]);
    expect(JSON.stringify(sent)).not.toMatch(/\b27\b/);
    expect(s.pendingPrompts[0].dc, 'the GM keeps the DC').toBe(27);
  });
});

describe('E6: spawning', () => {
  it('E6: tokens spawned one by one never share a place', async () => {
    for (let i = 0; i < 6; i++) await store().spawnMonsterToken(SRD_MONSTERS[0]);
    const spots = store().tokens.map((t) => `${t.position.x},${t.position.y}`);
    expect(new Set(spots).size).toBe(spots.length);
  });
});

describe('E7: targeting by clicking tokens', () => {
  it('E7: follows the setting and skips the player’s own token', () => {
    const monster = store().tokens.find((t) => t.metadata.kind === 'npc')!.id;
    store().updateSettings({ autoTargetOnSelect: true });
    store().setPerspective('player-aldric');
    store().setMyTargets([]);
    store().targetFromSelection([monster]);
    expect(store().getMyTargets()).toEqual([monster]);
    store().targetFromSelection([pcToken(/aldric/i).id]);
    expect(store().getMyTargets()).toEqual([monster]);
    store().setPerspective('GM');
    store().updateSettings({ autoTargetOnSelect: false });
    store().setPerspective('player-aldric');
    store().setMyTargets([]);
    store().targetFromSelection([monster]);
    expect(store().getMyTargets()).toEqual([]);
  });
});
