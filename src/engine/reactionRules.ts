import type { DamageCalcResult } from '../features/combat/combatEngine';
import type { ActorSheet, DamageType, PendingCheckPrompt, ReactionPrompt } from '../types/dnd';
import { canReact } from '../rules/turnRules';
import { compileFeatures, meets, resolveAmount, resolveDice, type Owned } from './compileFeatures';
import type { ReactionRule } from './featureTypes';

const newId = () => `rxn-f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** The reaction for the die from Bardic Inspiration, which is an effect and not a class feature. */
export const INSPIRATION_RULE = 'inspiration-die';

export const reactionRule = (actor: ActorSheet, ruleId: string | undefined): Owned<ReactionRule> | undefined =>
  compileFeatures(actor).reactions.find((o) => o.it.id === ruleId);

function canPay(actor: ActorSheet, o: Owned<ReactionRule>): boolean {
  if (o.it.usesReaction && !canReact(actor)) return false;
  if (!o.it.pool) return true;
  const pool = (actor.resources || []).find((r) => r.id === o.it.pool);
  return Boolean(pool && pool.current >= resolveAmount(o.it.poolCost ?? 1, o));
}

const usesText = (actor: ActorSheet, o: Owned<ReactionRule>): string => {
  const pool = (actor.resources || []).find((r) => r.id === o.it.pool);
  const cost = [o.it.usesReaction ? 'your Reaction' : '', pool ? `${pool.name} (${pool.current}/${pool.max} left)` : ''].filter(Boolean);
  return cost.length > 0 ? `Use ${cost.join(' and ')}` : 'Use it';
};

export const reactionsFor = (actor: ActorSheet, on: ReactionRule['on']): Owned<ReactionRule>[] =>
  compileFeatures(actor).reactions.filter(
    (o) => o.it.on === on && (o.it.when || []).every((w) => meets(actor, w)) && canPay(actor, o)
  );

export const reactionPrompt = (
  actor: ActorSheet,
  tokenId: string,
  o: Owned<ReactionRule>,
  description: string,
  extra: Partial<ReactionPrompt> = {}
): ReactionPrompt => ({
  id: newId(),
  kind: o.it.id === 'uncanny-dodge' ? 'uncanny_dodge' : o.it.id === 'deflect-attacks' ? 'deflect_attacks' : 'feature',
  ruleId: o.it.id,
  tokenId,
  actorId: actor.id,
  actorName: actor.name,
  title: `${o.it.name} (${actor.name})`,
  description: `${description} ${usesText(actor, o)}?`,
  resourceId: o.it.pool,
  createdAt: Date.now(),
  ...extra,
});

/** What a creature's features offer when it takes damage. `before` is the creature as it was before the damage. */
export function damageReactions(
  before: ActorSheet,
  tokenId: string,
  calc: DamageCalcResult,
  damageType: DamageType,
  options: { isAttackDamage?: boolean; attackTags?: string[]; sourceTokenId?: string }
): ReactionPrompt[] {
  if (calc.final <= 0 || before.hp <= 0) return [];
  const shared = {
    incomingDamage: calc.final,
    damageType,
    sourceTokenId: options.sourceTokenId,
    before: { hp: before.hp, tempHp: before.tempHp, hpAfter: calc.newHp, effects: before.activeEffects.filter((e) => e.enabled && e.endsWhen) },
  };
  const tags = new Set(options.attackTags || []);
  const out: ReactionPrompt[] = [];
  if (options.isAttackDamage) {
    for (const o of reactionsFor(before, 'hit')) {
      if (o.it.types && !o.it.types.includes(damageType)) continue;
      if (!(o.it.attack || []).every((t) => tags.has(t))) continue;
      const what = o.it.halve ? `halve it to ${Math.floor(calc.final / 2)}` : `reduce it by ${resolveDice(o.it.reduce || '0', o)}`;
      out.push(reactionPrompt(before, tokenId, o, `Took ${calc.final} ${damageType} damage: ${what}.`, shared));
    }
  }
  for (const o of reactionsFor(before, 'damaged')) {
    if (o.it.types && !o.it.types.includes(damageType)) continue;
    if (o.it.resistType) {
      out.push(reactionPrompt(before, tokenId, o, `Took ${calc.final} ${damageType} damage: halve it to ${Math.floor(calc.final / 2)} and resist ${damageType} ${o.it.resistUntil ? 'for the rest of this turn' : 'until your next turn'}.`, shared));
    } else if (o.it.strikeBack && !calc.droppedToZero && options.sourceTokenId) {
      out.push(reactionPrompt(before, tokenId, o, `Took ${calc.final} ${damageType} damage: strike back.`, shared));
    }
  }
  if (calc.droppedToZero && !calc.died) {
    for (const o of reactionsFor(before, 'dropped')) {
      const text = o.it.stayUp
        ? `Dropped to 0 HP: a DC ${stayUpDc(before, o)} CON save leaves you at ${resolveAmount(o.it.stayUp.hp, o)} HP.`
        : 'Dropped to 0 HP.';
      out.push(reactionPrompt(before, tokenId, o, text, shared));
    }
  }
  return out;
}

/** What nearby creatures may do about an attack that hit: take a die off the roll or off the damage. */
export function helperOffers(
  helper: ActorSheet,
  tokenId: string,
  hit: { attacker: string; target: string; total: number; ac: number; damage: number; isCrit: boolean; gapToAttackerFt: number },
  extra: Partial<ReactionPrompt>
): ReactionPrompt[] {
  return reactionsFor(helper, 'enemy-hits-ally').flatMap((o) => {
    if (o.it.rangeFt !== undefined && hit.gapToAttackerFt > o.it.rangeFt) return [];
    const die = resolveDice(o.it.subtractDie || '', o);
    if (o.it.subtractFrom === 'attack') {
      const most = Number(die.match(/d(\d+)/)?.[1] || 0);
      if (hit.isCrit || hit.total - most >= hit.ac) return [];
      return [reactionPrompt(helper, tokenId, o, `${hit.attacker} hits ${hit.target} (${hit.total} vs AC ${hit.ac}): take ${die} off the attack roll.`, { ...extra, attackTotal: hit.total, targetAc: hit.ac })];
    }
    return hit.damage > 0 ? [reactionPrompt(helper, tokenId, o, `${hit.attacker} hits ${hit.target} for ${hit.damage}: take ${die} off the damage.`, extra)] : [];
  });
}

/** DC 10, and 5 more for each use since the last rest. */
export const stayUpDc = (actor: ActorSheet, o: Owned<ReactionRule>): number => {
  const pool = (actor.resources || []).find((r) => r.id === o.it.stayUp?.pool);
  return 10 + 5 * (pool ? pool.max - pool.current : 0);
};

export const inspirationDie = (actor: ActorSheet): string | undefined =>
  actor.activeEffects.flatMap((e) => (e.enabled ? e.modifiers : [])).find((m) => m.target === 'inspiration_die')?.value as string | undefined;

/** Offers that can turn a failed d20 roll into a success. */
export function failureOffers(
  actor: ActorSheet,
  tokenId: string,
  on: 'save-failed' | 'check-failed' | 'attack-missed' | 'ally-save-failed',
  what: string,
  extra: Partial<ReactionPrompt>,
  about: { conditions?: (string | undefined)[]; tags?: string[] } = {}
): ReactionPrompt[] {
  const fits = ({ it }: Owned<ReactionRule>) =>
    (!it.againstConditions || it.againstConditions.some((c) => about.conditions?.includes(c))) &&
    (it.attack || []).every((t) => about.tags?.includes(t));
  const offers = reactionsFor(actor, on).filter(fits).map((o) => {
    const does = o.it.succeed ? 'succeed instead' : o.it.addDie ? `add ${resolveDice(o.it.addDie, o)}` : 'roll again';
    return reactionPrompt(actor, tokenId, o, `${what}: ${does}.`, extra);
  });
  const die = on === 'ally-save-failed' ? undefined : inspirationDie(actor);
  if (die) {
    offers.push({
      id: newId(), kind: 'feature', ruleId: INSPIRATION_RULE, tokenId, actorId: actor.id, actorName: actor.name,
      title: `Bardic Inspiration (${actor.name})`, description: `${what}: add your ${die}?`, createdAt: Date.now(), ...extra,
    });
  }
  return offers;
}

/** A failed roll after a feature changed it. The d20 and total are the new ones. */
export function improveRoll(
  actor: ActorSheet,
  ruleId: string,
  roll: { d20: number; total: number; otherD20?: number; mode?: string },
  dice: (expr: string) => number
): { d20: number; total: number; text: string } {
  const swap = (d20: number, bonus: number, text: string) => ({ d20, total: roll.total - roll.d20 + d20 + bonus, text });
  if (ruleId === INSPIRATION_RULE) {
    const added = dice(`1${inspirationDie(actor) || 'd6'}`);
    return { d20: roll.d20, total: roll.total + added, text: `+${added}` };
  }
  const o = reactionRule(actor, ruleId);
  if (!o) return { ...roll, text: '' };
  if (o.it.succeed) return swap(20, 0, 'counts as a 20');
  if (o.it.addDie) {
    const added = dice(resolveDice(o.it.addDie, o));
    return { d20: roll.d20, total: roll.total + added, text: `+${added}` };
  }
  const again = o.it.reroll?.advantage ? dice('2d20kh1') : dice('1d20');
  // With Advantage or Disadvantage only one die is rolled again, and the better or worse one still counts.
  const kept =
    roll.otherD20 === undefined ? again : roll.mode === 'dis' ? Math.min(again, roll.otherD20) : Math.max(again, roll.otherD20);
  const bonus = o.it.reroll?.bonus ? resolveAmount(o.it.reroll.bonus, o) : 0;
  return swap(kept, bonus, `rerolled a ${again}${bonus ? ` +${bonus}` : ''}`);
}

export const checkReactionTrigger = (prompt: PendingCheckPrompt): 'save-failed' | 'check-failed' | undefined =>
  prompt.checkType === 'save' || prompt.checkType === 'concentration'
    ? 'save-failed'
    : prompt.checkType === 'ability_check'
      ? 'check-failed'
      : undefined;
