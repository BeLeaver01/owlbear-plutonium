import type {
  ActorSheet,
  ActorSpellEntry,
  CombatState,
  CreatureSize,
  MonsterAction,
  RoomSettings,
  SceneTokenItem,
  TurnUsage,
} from '../types/dnd';
import { compileFeatures } from '../engine/compileFeatures';
import { collectActiveModifiers, hasCondition } from './actorMath';
import { buildWeaponActionsFromInventory } from './inventoryEngine';
import { DEFAULT_PX_PER_5FT } from './spatialEngine';

/** How far a token may sit off the grid and still count as standing in its square. */
const GRID_TOLERANCE_FT = 2;

const FRESH_TURN: TurnUsage = { actionsUsed: 0, extraActions: 0, attacksLeft: 0, bonusUsed: false, reactionUsed: false };

export const getTurnUsage = (actor: ActorSheet): TurnUsage => ({ ...FRESH_TURN, ...actor.turnUsage });

const SIZE_FT: Record<CreatureSize, number> = { T: 5, S: 5, M: 5, L: 10, H: 15, G: 20 };

/** Grid distance between the nearest squares of two creatures: 5 ft means they stand next to each other. */
export function gapFtBetween(
  a: { position: { x: number; y: number }; size?: CreatureSize },
  b: { position: { x: number; y: number }; size?: CreatureSize },
  pxPer5Ft = DEFAULT_PX_PER_5FT
): number {
  const scale = pxPer5Ft > 0 ? pxPer5Ft : DEFAULT_PX_PER_5FT;
  const centers =
    (Math.max(Math.abs(a.position.x - b.position.x), Math.abs(a.position.y - b.position.y)) / scale) * 5;
  const edges = (SIZE_FT[a.size || 'M'] + SIZE_FT[b.size || 'M']) / 2;
  return Math.max(0, centers - edges + 5);
}

export interface AttackRange {
  reachFt?: number;
  rangeFt?: number;
  longRangeFt?: number;
}

/** Reads "10 ft", "150/600 ft" and "5 ft or 20/60 ft". Undefined parts mean the text gives no limit. */
export function parseAttackRange(action: Pick<MonsterAction, 'reachOrRange' | 'attackType'>): AttackRange {
  const text = action.reachOrRange || '';
  const out: AttackRange = {};
  const pair = text.match(/(\d+)\s*\/\s*(\d+)/);
  if (pair) {
    out.rangeFt = Number(pair[1]);
    out.longRangeFt = Number(pair[2]);
  }
  const single = text.replace(/\d+\s*\/\s*\d+/g, '').match(/(\d+)/);
  if (single) {
    if (action.attackType === 'melee' || pair) out.reachFt = Number(single[1]);
    else out.rangeFt = Number(single[1]);
  }
  if (out.reachFt === undefined && out.rangeFt === undefined && action.attackType === 'melee') out.reachFt = 5;
  return out;
}

export type RangeResult = 'ok' | 'long' | 'out';

export function checkAttackRange(action: Pick<MonsterAction, 'reachOrRange' | 'attackType'>, gapFt: number): RangeResult {
  const { reachFt, rangeFt, longRangeFt } = parseAttackRange(action);
  const within = (limit: number | undefined) => limit !== undefined && gapFt <= limit + GRID_TOLERANCE_FT;
  if (reachFt === undefined && rangeFt === undefined) return 'ok';
  if (within(reachFt) || within(rangeFt)) return 'ok';
  return within(longRangeFt) ? 'long' : 'out';
}

export function spellRangeFt(range: string | undefined): number | undefined {
  const text = (range || '').toLowerCase();
  if (text.startsWith('touch')) return 5;
  // "Self (120 ft)" is a spell on the caster whose attack reaches that far.
  const fromSelf = text.match(/^self \((\d+) ft\)$/);
  if (fromSelf) return Number(fromSelf[1]);
  if (text.startsWith('self') || !text) return undefined;
  const miles = text.match(/([\d.]+)\s*mile/);
  if (miles) return Number(miles[1]) * 5280;
  const feet = text.match(/(\d+)\s*(?:ft|feet|foot)/);
  return feet ? Number(feet[1]) : undefined;
}

export const isWithinSpellRange = (range: string | undefined, gapFt: number): boolean => {
  const limit = spellRangeFt(range);
  return limit === undefined || gapFt <= limit + GRID_TOLERANCE_FT;
};

/** Attacks made with one Attack action: Extra Attack for characters, the Multiattack count for monsters. */
export function attacksPerAction(actor: ActorSheet): number {
  let best = compileFeatures(actor).attacks;
  for (const a of actor.actions) {
    if (/^extra attack/i.test(a.name)) best = Math.max(best, 2);
    if (a.multiattackRefs) best = Math.max(best, a.multiattackRefs.length);
  }
  return best;
}

export type ActionCost = 'action' | 'attack' | 'bonus' | 'reaction' | 'legendary' | 'none';

export function costOfAction(action: MonsterAction): ActionCost {
  if (action.category === 'bonus') return 'bonus';
  if (action.category === 'reaction') return 'reaction';
  if (action.category === 'legendary') return 'legendary';
  if (action.category === 'trait') return 'none';
  return action.attackBonus !== undefined && !action.multiattackRefs ? 'attack' : 'action';
}

export function costOfSpell(spell: Pick<ActorSpellEntry, 'castingTime'>): ActionCost {
  const time = (spell.castingTime || '').toLowerCase();
  if (time.includes('bonus')) return 'bonus';
  if (time.includes('reaction')) return 'reaction';
  return 'action';
}

const hasteActions = (actor: ActorSheet) =>
  actor.activeEffects.some((e) => e.enabled && /^haste\b/i.test(e.name)) ? 1 : 0;

/**
 * Spends one action, attack, bonus action or reaction from this turn.
 * `error` says what has already been used; the usage is still advanced so a GM override is counted.
 */
export function spendTurnCost(
  actor: ActorSheet,
  cost: ActionCost,
  options: { attacks?: number; light?: boolean; nick?: boolean; melee?: boolean } = {}
): { usage: TurnUsage; error?: string } {
  const usage = getTurnUsage(actor);
  const actionsAllowed = 1 + usage.extraActions + hasteActions(actor);
  if (cost === 'none' || cost === 'legendary') return { usage };
  if (cost === 'bonus') {
    return { usage: { ...usage, bonusUsed: true }, error: usage.bonusUsed ? 'Bonus action already used this turn' : undefined };
  }
  if (cost === 'reaction') {
    return { usage: { ...usage, reactionUsed: true }, error: usage.reactionUsed ? 'Reaction already used this round' : undefined };
  }
  if (cost === 'action') {
    return {
      usage: { ...usage, actionsUsed: usage.actionsUsed + 1 },
      error: usage.actionsUsed >= actionsAllowed ? 'Action already used this turn' : undefined,
    };
  }

  const perAction = attacksPerAction(actor);
  // Some features allow one more attack as a Bonus Action, such as the 2014 Frenzy.
  const bonusAttack =
    options.light || collectActiveModifiers(actor).some((m) => m.target === 'bonus_attack' && (m.value !== 'melee' || options.melee));
  let next = usage;
  let error: string | undefined;
  for (let i = 0; i < (options.attacks ?? 1); i++) {
    if (next.attacksLeft > 0) next = { ...next, attacksLeft: next.attacksLeft - 1 };
    else if (next.actionsUsed < actionsAllowed) {
      next = { ...next, actionsUsed: next.actionsUsed + 1, attacksLeft: perAction - 1 };
    } else if (options.nick && !next.nickUsed) next = { ...next, nickUsed: true };
    else if (bonusAttack && !next.bonusUsed) next = { ...next, bonusUsed: true };
    else error = `All ${perAction * actionsAllowed} attack${perAction * actionsAllowed === 1 ? '' : 's'} already made this turn`;
  }
  return { usage: next, error };
}

/** Turns are only counted for creatures in the initiative order. */
export const isTrackedInCombat = (combat: CombatState, tokenId: string): boolean =>
  combat.active && combat.order.some((o) => o.tokenId === tokenId);

export function cannotActReason(actor: ActorSheet): string | undefined {
  if (actor.hp <= 0) return `${actor.name} is at 0 HP`;
  const blocker = ['Incapacitated', 'Paralyzed', 'Petrified', 'Stunned', 'Unconscious'].find((c) => hasCondition(actor, c));
  return blocker ? `${actor.name} is ${blocker}` : undefined;
}

export const canReact = (actor: ActorSheet): boolean =>
  !cannotActReason(actor) &&
  !actor.turnUsage?.reactionUsed &&
  !collectActiveModifiers(actor).some((m) => m.target === 'no_opportunity' && m.value === 'all');

export const areLimitsEnforced = (settings: RoomSettings, role: 'GM' | 'PLAYER'): boolean =>
  role === 'PLAYER' && settings.enforceLimits !== false;

const spellSlotSteps = (spell: ActorSpellEntry) => (spell.level === 0 || spell.atWill ? 0 : spell.level);

/** Slot levels this caster could spend on the spell now, lowest first. */
export function usableSlotLevels(actor: ActorSheet, spell: ActorSpellEntry): number[] {
  if (spellSlotSteps(spell) === 0) return [];
  return Array.from(new Set(actor.spellSlots.filter((p) => p.level >= spell.level && p.current > 0).map((p) => p.level))).sort(
    (a, b) => a - b
  );
}

/** Every slot level the caster owns for the spell, used or not. */
export function knownSlotLevels(actor: ActorSheet, spell: ActorSpellEntry): number[] {
  if (spellSlotSteps(spell) === 0) return [];
  return Array.from(new Set(actor.spellSlots.filter((p) => p.level >= spell.level && p.max > 0).map((p) => p.level))).sort(
    (a, b) => a - b
  );
}

/** Why this cast is not paid for, or undefined when a slot, daily use or cantrip covers it. */
export function missingSlotReason(actor: ActorSheet, spell: ActorSpellEntry, slotLevel: number): string | undefined {
  if (spellSlotSteps(spell) === 0) return undefined;
  if (spell.paidByItemId || (spell.freeUsesCurrent ?? 0) > 0) return undefined;
  if (actor.spellSlots.some((p) => p.level === slotLevel && p.current > 0)) return undefined;
  if (spell.freeUsesMax && actor.spellSlots.length === 0) return `No uses of ${spell.name} left today`;
  return `No level ${slotLevel} spell slot left`;
}

/** The attack a creature makes when something leaves its reach: its best melee attack. */
export const bestMeleeAttack = (actor: ActorSheet): MonsterAction | undefined => strongestAttack(actor, 'melee');

export function strongestAttack(actor: ActorSheet, kind: 'melee' | 'ranged'): MonsterAction | undefined {
  const averageDamage = (a: MonsterAction) => {
    const m = (a.damageDice || '').match(/(\d+)d(\d+)(?:\+(\d+))?/);
    return m ? (Number(m[1]) * (Number(m[2]) + 1)) / 2 + Number(m[3] || 0) : Number(a.damageDice) || 0;
  };
  return [...actor.actions, ...buildWeaponActionsFromInventory(actor)]
    .filter((a) => a.attackBonus !== undefined && a.attackType === kind && !a.multiattackRefs && a.category !== 'legendary')
    .sort((a, b) => averageDamage(b) - averageDamage(a))[0];
}

export interface OpportunityAttack {
  reactorTokenId: string;
  reactor: ActorSheet;
  reachFt: number;
}

/**
 * Creatures whose melee reach a token left by moving. Only the creature whose turn it is provokes,
 * so being pushed, or the GM rearranging tokens, does not. Disengaged creatures never provoke.
 */
export function findOpportunityAttacks(
  mover: SceneTokenItem,
  from: { x: number; y: number },
  to: { x: number; y: number },
  scene: { tokens: SceneTokenItem[]; actors: Record<string, ActorSheet>; combat: CombatState; pxPer5Ft: number }
): OpportunityAttack[] {
  const { tokens, actors, combat, pxPer5Ft } = scene;
  if (!combat.active || combat.order[combat.turnIndex]?.tokenId !== mover.id) return [];
  const moverActor = actors[mover.metadata.actorId as string];
  if (!moverActor || moverActor.hp <= 0) return [];
  if (moverActor.activeEffects.some((e) => e.enabled && /disengage/i.test(e.name))) return [];
  const cannotStrike = (a: ActorSheet) => collectActiveModifiers(a).some((m) => m.target === 'no_opportunity');

  const found: OpportunityAttack[] = [];
  for (const other of tokens) {
    const reactor = actors[other.metadata.actorId as string];
    if (other.id === mover.id || !reactor || reactor.kind === moverActor.kind || !canReact(reactor) || cannotStrike(reactor)) continue;
    const attack = bestMeleeAttack(reactor);
    if (!attack) continue;
    const reachFt = Math.max(
      ...[...reactor.actions, ...buildWeaponActionsFromInventory(reactor)]
        .filter((a) => a.attackBonus !== undefined && a.attackType === 'melee')
        .map((a) => parseAttackRange(a).reachFt ?? 5)
    );
    const gapAt = (position: { x: number; y: number }) =>
      gapFtBetween({ position, size: moverActor.size }, { position: other.position, size: reactor.size }, pxPer5Ft);
    if (gapAt(from) <= reachFt + GRID_TOLERANCE_FT && gapAt(to) > reachFt + GRID_TOLERANCE_FT) {
      found.push({ reactorTokenId: other.id, reactor, reachFt });
    }
  }
  return found;
}
