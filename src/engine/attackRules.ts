import type { ActiveEffect, ActorSheet, DamageType, MonsterAction, PendingCheckPrompt } from '../types/dnd';
import { armedLabel, buildEffect, compileFeatures, meets, resolveAmount, resolveDice, saveTrigger, slotDiceAt, turnLimit, type Owned } from './compileFeatures';
import type { HitRule, RuleCondition } from './featureTypes';

/** What the attack engine knows about the moment of an attack. */
export interface AttackMoment {
  /** Names this turn, so "once per turn" also counts on other creatures' turns. */
  turnStamp?: string;
  ownTurn?: boolean;
  /** Another enemy of the target stands within 5 ft of it and can act. */
  allyByTarget?: boolean;
  gapFt?: number;
  /** The extra attack of a Light weapon. */
  offhand?: boolean;
  opportunity?: boolean;
}

export function attackTags(action: MonsterAction, moment: AttackMoment = {}, who?: { attacker: ActorSheet; target: ActorSheet }): Set<string> {
  const type = action.attackType || 'melee';
  const tags = new Set(action.tags || [type, ...(type === 'spell' ? [] : ['weapon'])]);
  tags.add(type);
  if (tags.has('weapon') || tags.has('unarmed')) tags.add('weapon-or-unarmed');
  if (action.mastery && action.mastered) tags.add('mastered');
  // Outside combat every attack counts as made on the creature's own turn.
  if (moment.ownTurn !== false) tags.add('own-turn');
  if (moment.offhand) tags.add('offhand');
  if (moment.opportunity) tags.add('opportunity');
  if (who) {
    if (markedBy(who.attacker, who.target)) tags.add('marked');
    // Lets protections name the attackers they work against, e.g. "by:fiend".
    (who.attacker.type || '').toLowerCase().match(/[a-z]+/g)?.forEach((word) => tags.add(`by:${word}`));
  }
  return tags;
}

export const hitRuleToggleId = (ruleId: string) => `f:${ruleId}`;

export interface AttackState {
  attacker: ActorSheet;
  target: ActorSheet;
  action: MonsterAction;
  tags: Set<string>;
  hasAdvantage: boolean;
  hasDisadvantage: boolean;
  moment: AttackMoment;
}

function conditionHolds(c: RuleCondition, a: AttackState, picks: string[] = []): boolean {
  if (c.startsWith('target:')) {
    const types = c.slice(7).split(',');
    return types.some((t) => (a.target.type || '').toLowerCase().includes(t));
  }
  switch (c) {
    case 'own-turn': return a.tags.has('own-turn');
    case 'advantage': return a.hasAdvantage;
    case 'advantage-or-ally': return a.hasAdvantage || (Boolean(a.moment.allyByTarget) && !a.hasDisadvantage);
    case 'target-hurt': return a.target.hp < a.target.maxHp;
    case 'finesse-or-ranged': return a.tags.has('finesse') || a.tags.has('ranged');
    case 'target-chosen': return picks.some((t) => (a.target.type || '').toLowerCase().includes(t.toLowerCase()));
    case 'target-marked': return markedBy(a.attacker, a.target);
    default: return meets(a.attacker, c);
  }
}

/** Whether the target carries this attacker's Hunter's Mark. */
export const markedBy = (attacker: ActorSheet, target: ActorSheet): boolean =>
  target.activeEffects.some((e) => e.enabled && /hunter.s mark/i.test(e.source) && e.source.endsWith(`|${attacker.id}`));

const SIZES = ['T', 'S', 'M', 'L', 'H', 'G'];

const isArmed = (actor: ActorSheet, rule: HitRule) =>
  (actor.combatToggles || []).some((t) => t.enabled && t.id === hitRuleToggleId(rule.id));

const usedThisTurn = (actor: ActorSheet, ruleId: string, stamp?: string) =>
  Boolean(stamp) && actor.turnUsage?.ruleTurns?.[ruleId] === stamp;

const canPay = (actor: ActorSheet, o: Owned<HitRule>): boolean => {
  if (o.it.usesBonus && actor.turnUsage?.bonusUsed) return false;
  if (o.it.slotDice) return actor.spellSlots.some((p) => p.level === o.it.slotLevel && p.current > 0 && (!o.it.slotDice!.pact || p.isPact));
  if (!o.it.pool) return true;
  const pool = (actor.resources || []).find((r) => r.id === o.it.pool);
  return Boolean(pool && pool.current >= resolveAmount(o.it.poolCost ?? 1, o));
};

/** Rules that could take part in this attack, before the roll. */
export function rulesForAttack(a: AttackState, on: 'hit' | 'miss' = 'hit'): Owned<HitRule>[] {
  const all = compileFeatures(a.attacker).hits.filter(({ it }) => Boolean(it.onMiss) === (on === 'miss'));
  const groupCount = new Map<string, number>();
  const usable = all.filter((o) => {
    const { it } = o;
    if (it.armed && !isArmed(a.attacker, it)) return false;
    if (!(it.attack || []).every((t) => a.tags.has(t))) return false;
    if (!(it.when || []).every((c) => conditionHolds(c, a, o.picks))) return false;
    if (it.maxSize && SIZES.indexOf(a.target.size) > SIZES.indexOf(it.maxSize)) return false;
    if (it.oncePerTurn && usedThisTurn(a.attacker, it.group?.id || it.id, a.moment.turnStamp)) return false;
    if (!canPay(a.attacker, o)) return false;
    if (it.group) {
      const count = groupCount.get(it.group.id) || 0;
      if (count >= resolveAmount(it.group.max, o)) return false;
      groupCount.set(it.group.id, count + 1);
    }
    return true;
  });
  const ids = new Set(usable.flatMap((o) => (o.it.group ? [o.it.id, o.it.group.id] : [o.it.id])));
  return usable.filter((o) => (!o.it.needs || ids.has(o.it.needs)) && (!o.it.takesDice || ids.has(o.it.takesDice.from)));
}

export interface HitOutcome {
  damage: { expr: string; type?: DamageType; label: string }[];
  /** Replaces the damage type of the attack itself. */
  changeType?: DamageType;
  notes: string[];
  prompts: PendingCheckPrompt[];
  targetEffects: ActiveEffect[];
  selfEffects: ActiveEffect[];
  pushFt?: number;
  condition?: { name: string; rounds?: number };
  selfTempHp?: string;
  /** Paid by the attacker once the attack has been resolved. */
  spent: { pools: Record<string, number>; slotLevel?: number; bonus?: boolean; onceIds: string[]; toggles: string[] };
}

const lessDice = (expr: string, dice: number) =>
  expr.replace(/^(\d+)d/, (_, n) => `${Math.max(0, Number(n) - dice)}d`);

/** Works out what the rules add to a hit (or, for a few, to a miss). */
export function applyHitRules(
  rules: Owned<HitRule>[],
  a: AttackState,
  options: { targetTokenId: string; attackerTokenId?: string; makePrompt: (trigger: ReturnType<typeof saveTrigger>) => PendingCheckPrompt }
): HitOutcome {
  const out: HitOutcome = {
    damage: [], notes: [], prompts: [], targetEffects: [], selfEffects: [], spent: { pools: {}, onceIds: [], toggles: [] },
  };
  const given = new Map<string, number>();
  for (const o of rules) if (o.it.takesDice) given.set(o.it.takesDice.from, (given.get(o.it.takesDice.from) || 0) + o.it.takesDice.dice);
  const groupsPaid = new Set<string>();

  for (const o of rules) {
    const { it } = o;
    const type = it.type === '$choice' ? (o.chosen as DamageType) : it.type;
    if (it.dice) {
      const expr = lessDice(resolveDice(it.dice, o), given.get(it.id) || 0);
      if (expr && !/^0d/.test(expr)) out.damage.push({ expr, type, label: it.name });
    } else if (type) out.changeType = type;
    if (it.flat) {
      const flat = resolveAmount(it.flat, o);
      if (flat) out.damage.push({ expr: String(flat), type, label: it.name });
    }
    if (it.group?.dice && !groupsPaid.has(it.group.id)) {
      groupsPaid.add(it.group.id);
      out.damage.push({ expr: resolveDice(it.group.dice, o), label: it.name });
    }
    if (it.slotDice) {
      out.damage.push({ expr: slotDiceAt(it.slotDice, it.slotLevel!), type, label: it.name });
      out.spent.slotLevel = it.slotLevel;
    }
    if (it.usesBonus) out.spent.bonus = true;
    if (it.bonusVs?.types.some((t) => (a.target.type || '').toLowerCase().includes(t))) {
      out.damage.push({ expr: it.bonusVs.dice, type, label: `${it.name} vs ${a.target.type}` });
    }
    if (it.save) {
      const prompt = options.makePrompt(saveTrigger(it.save, it.name, o.vars, o.chosen, a.action.damageType));
      prompt.conditionUntilTurnOf = turnLimit(a.attacker.id, it.save.untilMyTurn);
      prompt.conditionEndsOnDamage = it.save.endsOnDamage;
      prompt.pushOnFailFt = it.save.pushFt;
      prompt.alsoOnFail = it.save.also;
      const effect = (e: typeof it.effect) => e && buildEffect(e, { actor: a.attacker, vars: o.vars, chosen: o.chosen, name: it.name });
      prompt.effectOnFail = effect(it.save.effect);
      prompt.effectOnPass = effect(it.save.passEffect);
      out.prompts.push(prompt);
    }
    if (it.effect) {
      const built = buildEffect(it.effect, { actor: a.attacker, vars: o.vars, chosen: o.chosen, name: it.name });
      if (it.effect.againstTarget) built.modifiers = built.modifiers.map((m) => ({ ...m, vs: a.target.id }));
      (it.effect.on === 'targets' ? out.targetEffects : out.selfEffects).push(built);
    }
    if (it.pushFt) out.pushFt = Math.max(out.pushFt || 0, it.pushFt);
    if (it.condition) out.condition = it.condition;
    if (it.tempHp) out.selfTempHp = resolveDice(it.tempHp, o);
    if (it.pool) out.spent.pools[it.pool] = (out.spent.pools[it.pool] || 0) + resolveAmount(it.poolCost ?? 1, o);
    if (it.oncePerTurn) out.spent.onceIds.push(it.group?.id || it.id);
    // Free options stay switched on until the player changes them.
    if (it.armed && !it.staysOn && (it.pool || it.slotDice || it.takesDice || it.group || it.save)) out.spent.toggles.push(hitRuleToggleId(it.id));
    if (it.armed || it.dice || it.flat) out.notes.push(it.name);
  }
  return out;
}

/** The switches a character needs for rules that wait for the player. */
export const armedRules = (actor: ActorSheet) => {
  const { hits, spells } = compileFeatures(actor);
  return [
    ...hits.filter((o) => o.it.armed).map((o) => ({ id: hitRuleToggleId(o.it.id), label: armedLabel(o), appliesTo: 'all' as const, className: o.className })),
    ...spells.filter((o) => o.it.armed).map((o) => ({ id: hitRuleToggleId(o.it.id), label: armedLabel(o), appliesTo: 'spell' as const, className: o.className })),
  ];
};
