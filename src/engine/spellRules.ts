import type { ActiveEffect, ActorSheet, ActorSpellEntry, DamageType } from '../types/dnd';
import { hitRuleToggleId } from './attackRules';
import { buildEffect, compileFeatures, meets, resolveAmount, type Owned } from './compileFeatures';
import type { SpellRule } from './featureTypes';

/** What a caster's features change about one cast. */
export interface CastPlan {
  spell: ActorSpellEntry;
  healBonus: number;
  /** HP the caster regains for healing someone else. */
  healSelf: number;
  maxHeal?: boolean;
  maxDamage?: boolean;
  /** Added once to one damage roll of the spell. */
  damageBonus: number;
  /** Half damage when the attack misses or the save succeeds. */
  halfOnMiss?: boolean;
  spare: number;
  /** Spared creatures still take the damage of a successful save. */
  spareHalf?: boolean;
  saveDisadvantage?: boolean;
  castAsBonus?: boolean;
  noCounterspell?: boolean;
  doubleDuration?: boolean;
  rerollLowDice: number;
  selfEffects: ActiveEffect[];
  pools: Record<string, number>;
  toggles: string[];
  /** The cast costs no spell slot. */
  free?: boolean;
  extraTargets: number;
  /** Rules that have now been used this turn. */
  onceIds: string[];
  notes: string[];
}

function applies({ it }: Owned<SpellRule>, actor: ActorSheet, spell: ActorSpellEntry, slotLevel: number): boolean {
  if (it.armed && !(actor.combatToggles || []).some((t) => t.enabled && t.id === hitRuleToggleId(it.id))) return false;
  if (!(it.when || []).every((w) => meets(actor, w))) return false;
  const on = it.on || {};
  const damages = Boolean(spell.damageDice);
  return (
    (!on.school || spell.school.toLowerCase() === on.school.toLowerCase()) &&
    (!on.cantrip || spell.level === 0) &&
    (!on.slot || (spell.level > 0 && !spell.atWill && !spell.paidByItemId)) &&
    (on.maxSlot === undefined || slotLevel <= on.maxSlot) &&
    (!on.heals || Boolean(spell.healDice)) &&
    (!on.type || spell.damageType === on.type) &&
    (!on.types || on.types.includes(spell.damageType || '')) &&
    (on.minRangeFt === undefined || (Number(spell.range.match(/^\d+/)?.[0]) || 0) >= on.minRangeFt) &&
    (!on.fromFeature || compileFeatures(actor).prepared.some((p) => p.featureId === on.fromFeature && p.spell.toLowerCase() === spell.name.toLowerCase())) &&
    // A cast without a slot is at the spell's own level.
    (!it.free || slotLevel === spell.level) &&
    (!on.damage || damages) &&
    (!on.name || spell.name.toLowerCase() === on.name.toLowerCase()) &&
    (!on.attack || Boolean(spell.attackType)) &&
    (!on.save || Boolean(spell.saveAbility))
  );
}

const doubled = (range: string): string => {
  if (/^touch/i.test(range)) return '30 ft';
  return range.replace(/^(\d+)/, (n) => String(Number(n) * 2));
};

export function planCast(actor: ActorSheet, cast: ActorSpellEntry, slotLevel: number, turnStamp?: string): CastPlan {
  const plan: CastPlan = { spell: cast, healBonus: 0, healSelf: 0, damageBonus: 0, spare: 0, rerollLowDice: 0, selfEffects: [], pools: {}, toggles: [], extraTargets: 0, onceIds: [], notes: [] };
  const all = compileFeatures(actor).spells;
  if (all.length === 0) return plan;
  // A change of damage type comes first, because other features look at the type.
  const order = [...all].sort((a, b) => Number(Boolean(b.it.changeType)) - Number(Boolean(a.it.changeType)));
  const groupCount = new Map<string, number>();
  const waiver = order.find(
    (o) => o.it.waives && (o.it.when || []).every((w) => meets(actor, w)) && (!turnStamp || actor.turnUsage?.ruleTurns?.[o.it.id] !== turnStamp)
  );
  let waived = false;
  for (const o of order) {
    const { it } = o;
    // A damage type chosen for the feature stands in for "$choice".
    const rule = it.on?.type === '$choice' ? { ...o, it: { ...it, on: { ...it.on, type: o.chosen || 'none' } } } : o;
    if (!applies(rule, actor, plan.spell, slotLevel)) continue;
    if (it.waives) continue;
    if (it.group) {
      const used = groupCount.get(it.group.id) || 0;
      const max = it.group.more?.when.every((w) => meets(actor, w)) ? it.group.more.max : it.group.max;
      if (used >= max) continue;
      groupCount.set(it.group.id, used + 1);
    }
    const extra = { slot: slotLevel };
    const newType = it.changeType === '$choice' ? (o.chosen as DamageType | undefined) : it.changeType;
    if (newType) plan.spell = { ...plan.spell, damageType: newType, damageTypes: undefined };
    if (it.rangeBonus) {
      const bonus = resolveAmount(it.rangeBonus, o, extra);
      plan.spell = { ...plan.spell, range: plan.spell.range.replace(/^\d+/, (n) => String(Number(n) + bonus)) };
    }
    if (it.extraTargets) plan.extraTargets += it.extraTargets;
    plan.free ||= it.free;
    if (it.doubleRange) plan.spell = { ...plan.spell, range: doubled(plan.spell.range) };
    if (it.healBonus) plan.healBonus += resolveAmount(it.healBonus, o, extra);
    if (it.healSelf) plan.healSelf += resolveAmount(it.healSelf, o, extra);
    if (it.damageBonus) plan.damageBonus += resolveAmount(it.damageBonus, o, extra);
    if (it.spareAllies) plan.spare = Math.max(plan.spare, resolveAmount(it.spareAllies, o, extra));
    if (it.rerollLowDice) plan.rerollLowDice = Math.max(plan.rerollLowDice, resolveAmount(it.rerollLowDice, o, extra));
    plan.maxHeal ||= it.maxHeal;
    plan.maxDamage ||= it.maxDamage;
    plan.halfOnMiss ||= it.halfOnMiss;
    plan.spareHalf ||= it.spareSaveOnly;
    plan.saveDisadvantage ||= it.saveDisadvantage;
    plan.castAsBonus ||= it.castAsBonus;
    plan.noCounterspell ||= it.noCounterspell;
    plan.doubleDuration ||= it.doubleDuration;
    if (it.selfEffect) plan.selfEffects.push(buildEffect(it.selfEffect, { actor, vars: { ...o.vars, ...extra }, chosen: o.chosen, name: it.name }));
    if (it.pool && it.armed && !waived && waiver?.it.waives === it.pool) {
      waived = true;
      plan.onceIds.push(waiver.it.id);
      plan.notes.push(waiver.it.name);
    } else if (it.pool) plan.pools[it.pool] = (plan.pools[it.pool] || 0) + resolveAmount(it.poolCost ?? 1, o, extra);
    if (it.armed) plan.toggles.push(hitRuleToggleId(it.id));
    if (it.armed || it.healBonus || it.damageBonus || it.maxHeal || it.halfOnMiss || it.spareAllies) plan.notes.push(it.name);
  }
  return plan;
}

const random = (sides: number) => Math.floor(Math.random() * sides) + 1;

/** Dice for the damage of a cast: all highest, or with a number of low dice rolled again. */
export function damageRng(plan: CastPlan, base: (sides: number) => number = random): (sides: number) => number {
  if (plan.maxDamage) return (sides) => (sides === 20 ? base(sides) : sides);
  let left = plan.rerollLowDice;
  if (left === 0) return base;
  return (sides) => {
    const value = base(sides);
    if (sides === 20 || left === 0 || value > sides / 2) return value;
    left -= 1;
    return base(sides);
  };
}
