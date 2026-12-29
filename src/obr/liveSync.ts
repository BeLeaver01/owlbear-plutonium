import type { ActorSheet, CombatLogEntry, PendingCheckPrompt, ReactionPrompt } from '../types/dnd';
import type { ObrRole } from '../rules/permissions';

/** Owner IDs that only exist in the Pretend Room and never match a real Owlbear player. */
const PRETEND_PLAYER_IDS = new Set(['player-aldric', 'player-lyra']);

/**
 * Owner to store on a character placed in a live room.
 * - Players always own what they place.
 * - The GM keeps a real owner, but a Pretend Room placeholder becomes "Unassigned".
 */
export function resolveLiveOwnerId(
  currentOwnerId: string | undefined,
  role: ObrRole,
  playerId: string
): string | undefined {
  if (role === 'PLAYER') return playerId;
  return currentOwnerId && !PRETEND_PLAYER_IDS.has(currentOwnerId) ? currentOwnerId : undefined;
}

/**
 * Copy-pasting a token in Owlbear also copies its actor ID, which would make both tokens share one sheet.
 * Returns a new actor ID for every duplicate. The token already known to use the ID keeps it;
 * otherwise the lowest item ID does, so every window reaches the same answer.
 */
export function findDuplicateActorIds(
  entries: { itemId: string; actorId: string }[],
  knownActorIdByItem: Map<string, string>
): Map<string, string> {
  const byActor = new Map<string, string[]>();
  for (const e of entries) byActor.set(e.actorId, [...(byActor.get(e.actorId) || []), e.itemId]);

  const reassigned = new Map<string, string>();
  for (const [actorId, itemIds] of byActor) {
    if (itemIds.length < 2) continue;
    const sorted = [...itemIds].sort();
    const keeper = sorted.find((id) => knownActorIdByItem.get(id) === actorId) || sorted[0];
    const baseId = actorId.split('~')[0];
    for (const itemId of sorted) {
      if (itemId !== keeper) reassigned.set(itemId, `${baseId}~${itemId}`);
    }
  }
  return reassigned;
}

export function withActorId(actor: ActorSheet, id: string | undefined): ActorSheet {
  return id ? { ...actor, id } : actor;
}

export interface LiveSessionState {
  prompts: PendingCheckPrompt[];
  reactions: ReactionPrompt[];
  logs: CombatLogEntry[];
  targetsByPlayer: Record<string, string[]>;
}

const SNAPSHOT_MAX_BYTES = 12_000;
const SNAPSHOT_MAX_LOGS = 30;

/**
 * Splits the open prompts, reactions, targets and recent logs into broadcast-sized parts
 * for a window that opened after they were first announced.
 */
export function buildSessionSnapshots(
  state: LiveSessionState,
  options: { includeHiddenLogs: boolean; maxBytes?: number }
): Partial<LiveSessionState>[] {
  const maxBytes = options.maxBytes ?? SNAPSHOT_MAX_BYTES;
  const parts: Partial<LiveSessionState>[] = [{ targetsByPlayer: state.targetsByPlayer }];
  let bytes = byteLength(parts[0]);

  const add = (key: 'prompts' | 'reactions' | 'logs', entry: unknown) => {
    const size = byteLength(entry) + 16;
    if (bytes + size > maxBytes) {
      parts.push({});
      bytes = 0;
    }
    const part = parts[parts.length - 1] as Record<string, unknown[]>;
    part[key] = [...(part[key] || []), entry];
    bytes += size;
  };

  state.prompts.filter((p) => !p.resolved).forEach((p) => add('prompts', p));
  state.reactions.filter((r) => !r.resolved).forEach((r) => add('reactions', r));
  state.logs
    .filter((l) => l.id !== 'log-welcome' && (options.includeHiddenLogs || !l.isHidden))
    .slice(0, SNAPSHOT_MAX_LOGS)
    .forEach((l) => add('logs', l));
  return parts;
}

/** Adds only what this window does not have yet, so newer local state is never overwritten. */
export function mergeSessionSnapshot(
  current: LiveSessionState,
  incoming: Partial<LiveSessionState>
): LiveSessionState {
  const addMissing = <T extends { id: string }>(have: T[], extra: T[] | undefined, time: (x: T) => number) => {
    const ids = new Set(have.map((x) => x.id));
    const missing = (extra || []).filter((x) => !ids.has(x.id));
    return missing.length === 0 ? have : [...have, ...missing].sort((a, b) => time(b) - time(a));
  };
  return {
    prompts: addMissing(current.prompts, incoming.prompts, (p) => p.createdAt),
    reactions: addMissing(current.reactions, incoming.reactions, (r) => r.createdAt),
    logs: addMissing(current.logs, incoming.logs, (l) => l.timestamp).slice(0, 80),
    targetsByPlayer: { ...incoming.targetsByPlayer, ...current.targetsByPlayer },
  };
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
