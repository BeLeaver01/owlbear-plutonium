import type {
  ActorSheet,
  DamageType,
  MapAuraOrZone,
  PendingCheckPrompt,
  SceneTokenItem,
} from '../types/dnd';
import { rollDiceExpression } from '../features/dice/avraeParser';

/** Pretend Room grid scale (48 px = 5 ft). Live OBR passes actual gridDpi. */
export const DEFAULT_PX_PER_5FT = 48;

export function distanceFtBetweenPoints(
  a: { x: number; y: number },
  b: { x: number; y: number },
  pxPer5Ft = DEFAULT_PX_PER_5FT
): number {
  const safeScale = pxPer5Ft > 0 ? pxPer5Ft : DEFAULT_PX_PER_5FT;
  return (Math.hypot(b.x - a.x, b.y - a.y) / safeScale) * 5;
}

export function distanceFtBetweenTokens(
  t1: Pick<SceneTokenItem, 'position'>,
  t2: Pick<SceneTokenItem, 'position'>,
  pxPer5Ft = DEFAULT_PX_PER_5FT
): number {
  return distanceFtBetweenPoints(t1.position, t2.position, pxPer5Ft);
}

export function pushTokenPositionAway(
  attackerPos: { x: number; y: number },
  targetPos: { x: number; y: number },
  distanceFt: number,
  pxPer5Ft = DEFAULT_PX_PER_5FT
): { x: number; y: number } {
  const dx = targetPos.x - attackerPos.x;
  const dy = targetPos.y - attackerPos.y;
  const len = Math.hypot(dx, dy);
  const ux = len > 0.01 ? dx / len : 1;
  const uy = len > 0.01 ? dy / len : 0;
  const pxDist = (distanceFt / 5) * (pxPer5Ft > 0 ? pxPer5Ft : DEFAULT_PX_PER_5FT);
  return {
    x: Math.round(targetPos.x + ux * pxDist),
    y: Math.round(targetPos.y + uy * pxDist),
  };
}

export function getAuraCenter(
  aura: MapAuraOrZone,
  tokens: SceneTokenItem[]
): { x: number; y: number } | null {
  if (aura.kind === 'zone' && aura.origin) {
    return aura.origin;
  }
  const owner = tokens.find((t) => t.id === aura.ownerTokenId);
  return owner ? owner.position : aura.origin || null;
}

export function isTokenAffectedByAura(
  tok: SceneTokenItem,
  actor: ActorSheet,
  aura: MapAuraOrZone,
  tokens: SceneTokenItem[],
  pxPer5Ft = DEFAULT_PX_PER_5FT
): boolean {
  const center = getAuraCenter(aura, tokens);
  if (!center) return false;
  const distFt = distanceFtBetweenPoints(center, tok.position, pxPer5Ft);
  // +2.5 ft half-grid forgiveness for token edges
  if (distFt > aura.radiusFt + 2.5) return false;

  if (aura.affects === 'all') return true;
  if (aura.affects === 'allies') return actor.kind === aura.ownerFaction;
  return actor.kind !== aura.ownerFaction;
}

/**
 * Computes passive save bonuses granted by nearby Map Auras (e.g. Paladin Aura of Protection +CHA).
 * Identical aura names do not stack — the highest bonus applies.
 */
export function getAuraSaveBonusForToken(
  tokenId: string,
  tokens: SceneTokenItem[],
  actors: Record<string, ActorSheet>,
  mapAuras: MapAuraOrZone[],
  pxPer5Ft = DEFAULT_PX_PER_5FT
): { bonus: number; sources: string[] } {
  const tok = tokens.find((t) => t.id === tokenId);
  const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
  if (!tok || !actor || mapAuras.length === 0) return { bonus: 0, sources: [] };

  const bestByName = new Map<string, number>();
  for (const aura of mapAuras) {
    if (!aura.passiveModifiers || aura.passiveModifiers.length === 0) continue;
    if (!isTokenAffectedByAura(tok, actor, aura, tokens, pxPer5Ft)) continue;
    let sumForAura = 0;
    for (const m of aura.passiveModifiers) {
      if (m.target === 'save_bonus' && typeof m.value === 'number') {
        sumForAura += m.value;
      }
    }
    if (sumForAura > 0) {
      const prev = bestByName.get(aura.name) ?? 0;
      if (sumForAura > prev) bestByName.set(aura.name, sumForAura);
    }
  }

  let bonus = 0;
  const sources: string[] = [];
  for (const [name, val] of bestByName.entries()) {
    bonus += val;
    sources.push(`${name} (+${val})`);
  }
  return { bonus, sources };
}

export function evaluateAurasForTurn(
  tokenId: string,
  timing: 'start_of_turn' | 'end_of_turn',
  tokens: SceneTokenItem[],
  actors: Record<string, ActorSheet>,
  mapAuras: MapAuraOrZone[],
  pxPer5Ft = DEFAULT_PX_PER_5FT,
  rng?: (sides: number) => number
): {
  prompts: PendingCheckPrompt[];
  tempHpGrants: { tokenId: string; amount: number; source: string }[];
  /** Damage that needs no save. */
  damage: { amount: number; damageType: DamageType; sourceTokenId: string; source: string }[];
} {
  const tok = tokens.find((t) => t.id === tokenId);
  const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
  if (!tok || !actor || mapAuras.length === 0) return { prompts: [], tempHpGrants: [], damage: [] };

  const prompts: PendingCheckPrompt[] = [];
  const tempHpGrants: { tokenId: string; amount: number; source: string }[] = [];
  const damage: { amount: number; damageType: DamageType; sourceTokenId: string; source: string }[] = [];

  for (const aura of mapAuras) {
    const trig = aura.turnTrigger;
    if (!trig || trig.timing !== timing) continue;
    if (!isTokenAffectedByAura(tok, actor, aura, tokens, pxPer5Ft)) continue;

    if (trig.saveAbility) {
      const rolledDamage = trig.damageDice
        ? rollDiceExpression(trig.damageDice, { label: aura.name, rng }).total
        : undefined;
      prompts.push({
        id: `aura-p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `${aura.name} (DC ${trig.saveDc} ${trig.saveAbility.toUpperCase()} Save)`,
        sourceName: aura.name,
        sourceTokenId: aura.ownerTokenId,
        checkType: 'save',
        dc: trig.saveDc,
        ability: trig.saveAbility,
        damageDice: trig.damageDice,
        rolledDamage,
        damageType: trig.damageType,
        halfOnSuccess: trig.halfOnSave,
        conditionOnFail: trig.conditionOnFail,
        targets: [
          {
            tokenId: tok.id,
            tokenName: actor.name,
            ability: trig.saveAbility,
            dc: trig.saveDc,
            damageType: trig.damageType,
            conditionToApply: trig.conditionOnFail,
          },
        ],
        createdAt: Date.now(),
      });
    } else if (trig.tempHpDice) {
      const amount = rollDiceExpression(trig.tempHpDice, { label: aura.name, rng }).total;
      tempHpGrants.push({ tokenId: tok.id, amount, source: aura.name });
    } else if (trig.damageDice && !trig.saveAbility) {
      const amount = rollDiceExpression(trig.damageDice, { label: aura.name, rng }).total;
      damage.push({ amount, damageType: trig.damageType || 'force', sourceTokenId: aura.ownerTokenId, source: aura.name });
    }
  }

  return { prompts, tempHpGrants, damage };
}

/**
 * The square closest to `start` that no token stands on, searched in growing rings.
 * `cells` is the width of the new token in squares.
 */
export function findFreePosition(
  start: { x: number; y: number },
  cells: number,
  occupied: { x: number; y: number; cells: number }[],
  cellPx: number,
  isAllowed: (p: { x: number; y: number }) => boolean = () => true
): { x: number; y: number } {
  const isFree = (p: { x: number; y: number }) =>
    isAllowed(p) &&
    occupied.every((o) => {
      const minGap = ((o.cells + cells) / 2) * cellPx - 1;
      return Math.abs(o.x - p.x) >= minGap || Math.abs(o.y - p.y) >= minGap;
    });
  for (let ring = 0; ring <= 30; ring++) {
    for (let row = -ring; row <= ring; row++) {
      for (let col = -ring; col <= ring; col++) {
        if (Math.max(Math.abs(row), Math.abs(col)) !== ring) continue;
        const p = { x: Math.round(start.x + col * cellPx), y: Math.round(start.y + row * cellPx) };
        if (isFree(p)) return p;
      }
    }
  }
  return start;
}
