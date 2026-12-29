import { applyHealToActor, damageAfterSave } from '../features/combat/combatEngine';
import { rollDiceExpression } from '../features/dice/avraeParser';
import { getSaveModifier } from '../rules/actorMath';
import { recalculateActorAc } from '../rules/inventoryEngine';
import { bestMeleeAttack } from '../rules/turnRules';
import type { ActiveEffect, ActorSheet, CombatLogEntry, GmCommand, MonsterAction, PendingCheckPrompt, PendingCheckTarget, ReactionPrompt, VirtualDiceRoll } from '../types/dnd';
import { resolveAmount, resolveDice, unarmedStrike } from '../engine/compileFeatures';
import { improveRoll, INSPIRATION_RULE, reactionRule, stayUpDc } from '../engine/reactionRules';

/** What a class feature's reaction needs from the store. */
export interface ReactionTools {
  update: (actorId: string, change: (a: ActorSheet) => ActorSheet) => void;
  spendPool: (actorId: string, poolId: string, amount: number) => void;
  showRoll: (roll: VirtualDiceRoll) => void;
  log: (tokenId: string, actor: ActorSheet, kind: CombatLogEntry['kind'], title: string, body: string, roll?: VirtualDiceRoll) => void;
  toast: (tokenId: string, text: string, color: 'green' | 'amber' | 'red' | 'cyan') => void;
  command: (command: GmCommand) => void;
  attackAgain: (rxn: ReactionPrompt, settled: { d20: number; bonus: number }) => void;
  strike: (tokenId: string, action: MonsterAction, targetTokenId: string) => void;
  findPrompt: (promptId: string) => PendingCheckPrompt | undefined;
  changeTarget: (promptId: string, tokenId: string, change: (t: PendingCheckTarget) => PendingCheckTarget) => void;
  creature: (tokenId: string) => ActorSheet | undefined;
  /** Whose turn it is. */
  turnOf: () => string | undefined;
  /** Takes this much off the damage that is waiting for the answer. */
  reduceHeld: (rxn: ReactionPrompt, amount: number) => void;
  /** Marks the attack in the log as a miss after all. */
  markMissed: (rxn: ReactionPrompt) => void;
  /** Ends an effect of the character, and the spell it belongs to. */
  endEffect: (actorId: string, name: string) => void;
  /** Closes the other offers about the same roll. */
  closeOffers: (isSame: (rxn: ReactionPrompt) => boolean) => void;
}

/** Carries out an accepted offer of a class feature. Returns true when what was held back must not happen any more. */
export function runFeatureReaction(rxn: ReactionPrompt, actor: ActorSheet, tools: ReactionTools): boolean {
  const rule = reactionRule(actor, rxn.ruleId);
  const isInspiration = rxn.ruleId === INSPIRATION_RULE;
  if (!rule && !isInspiration) return false;
  const name = rule?.it.name || 'Bardic Inspiration';
  const { tokenId } = rxn;

  const pay = () => {
    if (rule?.it.endsEffect) tools.endEffect(actor.id, rule.it.endsEffect);
    if (rule?.it.pool) tools.spendPool(actor.id, rule.it.pool, resolveAmount(rule.it.poolCost ?? 1, rule));
    if (isInspiration) {
      tools.update(actor.id, (a) => ({
        ...a,
        activeEffects: a.activeEffects.filter((e) => !e.modifiers.some((m) => m.target === 'inspiration_die')),
        updatedAt: Date.now(),
      }));
    }
  };
  const roll = (expr: string) => {
    const result = rollDiceExpression(expr, { label: name, actorName: actor.name, actorId: actor.id });
    tools.showRoll(result);
    return result;
  };

  if (rxn.retry) {
    const { retry } = rxn;
    const better = improveRoll(actor, rxn.ruleId!, retry, (e) => roll(e).total);
    pay();
    tools.closeOffers((x) => Boolean(x.retry) && x.castId === rxn.castId);
    tools.log(tokenId, actor, 'attack', `${actor.name} uses ${name}`, `${retry.action.name}: ${retry.total} → ${better.total} (${better.text})`);
    tools.attackAgain(rxn, { d20: better.d20, bonus: better.total - retry.total - (better.d20 - retry.d20) });
    return true;
  }

  if (rxn.promptId && rxn.promptTargetTokenId) {
    const prompt = tools.findPrompt(rxn.promptId);
    const target = prompt?.targets.find((t) => t.tokenId === rxn.promptTargetTokenId);
    if (!prompt || !target || target.passed || target.applied) return false;
    const better = improveRoll(actor, rxn.ruleId!, { d20: target.d20 ?? 1, total: target.total ?? 0 }, (e) => roll(e).total);
    const passed = better.total >= target.dc;
    if (passed || !rule?.it.freeOnFailure) pay();
    tools.changeTarget(rxn.promptId, target.tokenId, (t) => ({
      ...t,
      d20: better.d20,
      total: better.total,
      passed,
      damageToApply: damageAfterSave(prompt, tools.creature(target.tokenId) || actor, t.ability, passed),
      conditionToApply: passed ? undefined : t.conditionToApply,
    }));
    if (passed) tools.closeOffers((x) => x.promptId === rxn.promptId && x.promptTargetTokenId === rxn.promptTargetTokenId);
    tools.toast(tokenId, `${name}: ${passed ? 'PASS' : 'still fails'}`, passed ? 'green' : 'red');
    tools.log(tokenId, actor, 'save', `${actor.name} uses ${name}`, `${target.total} → ${better.total} (${better.text})${prompt.hideDc ? '' : ` vs DC ${target.dc}: ${passed ? 'PASS' : 'FAIL'}`}`);
    return false;
  }

  if (!rule) return false;
  const { it } = rule;

  if (it.subtractDie) {
    pay();
    const taken = roll(resolveDice(it.subtractDie, rule));
    if (it.subtractFrom === 'attack') {
      const total = (rxn.attackTotal || 0) - taken.total;
      const missed = total < (rxn.targetAc || 0);
      if (missed) tools.markMissed(rxn);
      tools.toast(tokenId, `${name}: ${missed ? 'MISS' : 'still hits'}`, missed ? 'green' : 'red');
      tools.log(tokenId, actor, 'system', `${actor.name} uses ${name}`, `Attack ${rxn.attackTotal} → ${total} vs AC ${rxn.targetAc}: ${missed ? 'MISS' : 'still hits'}`, taken);
      return missed;
    }
    tools.reduceHeld(rxn, taken.total);
    tools.toast(tokenId, `${name}: -${taken.total} damage`, 'green');
    tools.log(tokenId, actor, 'system', `${actor.name} uses ${name}`, `Damage reduced by ${taken.total}`, taken);
    return false;
  }

  if (it.stayUp) {
    const dc = stayUpDc(actor, rule);
    const mod = getSaveModifier(actor, 'con');
    const result = roll(`1d20${mod >= 0 ? '+' : ''}${mod}`);
    tools.spendPool(actor.id, it.stayUp.pool, 1);
    const hp = resolveAmount(it.stayUp.hp, rule);
    if (result.total >= dc) {
      tools.update(actor.id, (a) => {
        const up = { ...applyHealToActor(a, hp), conditions: a.conditions.filter((c) => c.name !== 'Unconscious' && c.name !== 'Prone') };
        const kept = new Set(up.activeEffects.map((e) => e.id));
        const next = { ...up, activeEffects: [...up.activeEffects, ...(rxn.before?.effects || []).filter((e) => !kept.has(e.id))] };
        return { ...next, ac: recalculateActorAc(next) };
      });
    }
    tools.toast(tokenId, result.total >= dc ? `${name}: ${hp} HP` : `${name} fails`, result.total >= dc ? 'green' : 'red');
    tools.log(tokenId, actor, 'save', `${actor.name} uses ${name}`, `CON save ${result.total} vs DC ${dc}: ${result.total >= dc ? `stays up with ${hp} HP` : 'falls'}`, result);
    return false;
  }

  if (it.halve || it.reduce || it.resistType) {
    const incoming = rxn.incomingDamage || 0;
    const rolled = it.reduce ? roll(resolveDice(it.reduce, rule)) : undefined;
    const left = it.halve || it.resistType ? Math.floor(incoming / 2) : Math.max(0, incoming - (rolled?.total || 0));
    pay();
    if (it.resistType && rxn.damageType) {
      const resists: ActiveEffect = {
        id: `eff-resist-${rxn.damageType}`, name: `${name}: ${rxn.damageType}`, source: name, enabled: true,
        modifiers: [{ target: 'resist_add', value: rxn.damageType }], untilTurnOf: it.resistUntil ? { actorId: tools.turnOf() || actor.id, at: 'end' } : { actorId: actor.id, at: 'start' },
      };
      tools.update(actor.id, (a) => ({ ...a, activeEffects: [...a.activeEffects.filter((e) => e.id !== resists.id), resists] }));
    }
    let saved = 0;
    tools.update(actor.id, (a) => {
      const { hp, tempHp, hpAfter } = rxn.before || { hp: a.hp + incoming, tempHp: 0, hpAfter: a.hp };
      // Works out what the smaller damage would have done, and gives back the difference.
      const should = Math.max(0, hp - Math.max(0, left - tempHp));
      saved = Math.max(0, should - hpAfter);
      const tempBack = saved === 0 && hpAfter === hp ? Math.min(tempHp, incoming) - Math.min(tempHp, left) : 0;
      const healed = applyHealToActor(a, saved);
      return {
        ...healed,
        tempHp: a.tempHp + tempBack,
        conditions: a.hp === 0 && healed.hp > 0 ? healed.conditions.filter((c) => c.name !== 'Prone') : healed.conditions,
      };
    });
    tools.toast(tokenId, `${name}: -${incoming - left} damage`, 'green');
    tools.log(tokenId, actor, 'heal', `${actor.name} uses ${name}`, `Damage ${incoming} → ${left}${left === 0 && it.reduce ? '. Nothing is left, so the attack can be redirected' : ''}`, rolled);
    return false;
  }

  if (it.strikeBack) {
    pay();
    const attack = bestMeleeAttack(actor) || unarmedStrike(actor, actor.abilities);
    if (rxn.sourceTokenId) tools.strike(tokenId, attack, rxn.sourceTokenId);
    return false;
  }

  pay();
  const gained: string[] = [];
  if (it.regain) {
    tools.spendPool(actor.id, it.regain.pool, -resolveAmount(it.regain.amount, rule));
    gained.push((actor.resources || []).find((r) => r.id === it.regain!.pool)?.name || 'uses');
  }
  if (it.heal) {
    const healed = roll(resolveDice(it.heal, rule));
    tools.command({ op: 'heal', tokenId, amount: healed.total });
    gained.push(`${healed.total} HP`);
  }
  tools.toast(tokenId, `${name}!`, 'cyan');
  tools.log(tokenId, actor, 'system', `${actor.name} uses ${name}`, gained.length ? `Regained ${gained.join(' and ')}` : '');
  return false;
}
