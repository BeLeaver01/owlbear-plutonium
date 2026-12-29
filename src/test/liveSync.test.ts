import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildSessionSnapshots,
  findDuplicateActorIds,
  mergeSessionSnapshot,
  resolveLiveOwnerId,
} from '../obr/liveSync';
import { useAppStore } from '../store/useAppStore';
import type { CombatLogEntry, PendingCheckPrompt } from '../types/dnd';

const log = (id: string, extra: Partial<CombatLogEntry> = {}): CombatLogEntry => ({
  id,
  timestamp: Number(id.replace(/\D/g, '')) || 0,
  actorName: 'A',
  kind: 'system',
  title: id,
  body: '',
  ...extra,
});

const prompt = (id: string, extra: Partial<PendingCheckPrompt> = {}): PendingCheckPrompt => ({
  id,
  title: id,
  sourceName: id,
  checkType: 'save',
  ability: 'dex',
  dc: 10,
  targets: [],
  createdAt: 1,
  ...extra,
});

describe('live character ownership', () => {
  it('gives players their own characters and drops Pretend Room owners for the GM', () => {
    expect(resolveLiveOwnerId('player-aldric', 'PLAYER', 'obr-1')).toBe('obr-1');
    expect(resolveLiveOwnerId(undefined, 'PLAYER', 'obr-1')).toBe('obr-1');
    expect(resolveLiveOwnerId('player-lyra', 'GM', 'obr-gm')).toBeUndefined();
    expect(resolveLiveOwnerId('obr-2', 'GM', 'obr-gm')).toBe('obr-2');
  });
});

describe('copied tokens', () => {
  it('leaves unique actors alone', () => {
    expect(findDuplicateActorIds([{ itemId: 'a', actorId: 'x' }, { itemId: 'b', actorId: 'y' }], new Map()).size).toBe(0);
  });

  it('keeps the original ID on the known token, whatever the item order', () => {
    const entries = [{ itemId: 'a-copy', actorId: 'wolf' }, { itemId: 'z-orig', actorId: 'wolf' }];
    const known = new Map([['z-orig', 'wolf']]);
    const expected = new Map([['a-copy', 'wolf~a-copy']]);
    expect(findDuplicateActorIds(entries, known)).toEqual(expected);
    expect(findDuplicateActorIds([...entries].reverse(), known)).toEqual(expected);
  });

  it('does not grow the ID when a copy is copied again', () => {
    const res = findDuplicateActorIds(
      [{ itemId: 'b', actorId: 'wolf~b' }, { itemId: 'c', actorId: 'wolf~b' }],
      new Map([['b', 'wolf~b']])
    );
    expect(res).toEqual(new Map([['c', 'wolf~c']]));
  });
});

describe('session snapshots for windows that open later', () => {
  const state = {
    prompts: [prompt('p1'), prompt('p2', { resolved: true })],
    reactions: [],
    logs: [log('log-welcome'), log('l2', { isHidden: true }), log('l1')],
    targetsByPlayer: { me: ['wolf'] },
  };

  it('sends open prompts and only shares hidden logs when allowed', () => {
    const [open] = buildSessionSnapshots(state, { includeHiddenLogs: false });
    expect(open.prompts?.map((p) => p.id)).toEqual(['p1']);
    expect(open.logs?.map((l) => l.id)).toEqual(['l1']);
    expect(open.targetsByPlayer).toEqual({ me: ['wolf'] });
    const [full] = buildSessionSnapshots(state, { includeHiddenLogs: true });
    expect(full.logs?.map((l) => l.id)).toEqual(['l2', 'l1']);
  });

  it('splits large state without losing entries', () => {
    const logs = Array.from({ length: 20 }, (_, i) => log(`l${i}`, { body: 'x'.repeat(400) }));
    const parts = buildSessionSnapshots({ ...state, prompts: [], logs }, { includeHiddenLogs: true, maxBytes: 2000 });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => JSON.stringify(p).length <= 2000)).toBe(true);
    expect(parts.flatMap((p) => p.logs || [])).toHaveLength(20);
  });

  it('never overwrites newer local state', () => {
    const local = { prompts: [prompt('p1', { resolved: true })], reactions: [], logs: [log('l3')], targetsByPlayer: { me: [] } };
    const merged = mergeSessionSnapshot(local, { prompts: [prompt('p1')], logs: [log('l1')], targetsByPlayer: { me: ['wolf'], you: ['bat'] } });
    expect(merged.prompts).toEqual(local.prompts);
    expect(merged.logs.map((l) => l.id)).toEqual(['l3', 'l1']);
    expect(merged.targetsByPlayer).toEqual({ me: [], you: ['bat'] });
  });
});

describe('party rests', () => {
  afterEach(() => useAppStore.getState().setPerspective('GM'));

  it('can only be started by the GM', () => {
    const hp = () => useAppStore.getState().actors['actor-aldric'].hp;
    useAppStore.getState().adjustTokenHp('tok-aldric', -5);
    const damaged = hp();
    useAppStore.getState().setPerspective('player-aldric');
    useAppStore.getState().longRestAll();
    expect(hp()).toBe(damaged);
    useAppStore.getState().setPerspective('GM');
    useAppStore.getState().longRestAll();
    expect(hp()).toBe(useAppStore.getState().actors['actor-aldric'].maxHp);
  });
});
