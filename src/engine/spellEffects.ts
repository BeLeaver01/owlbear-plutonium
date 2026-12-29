import type { ActiveEffect, ActorSheet, ActorSpellEntry, MonsterAction, SpellOption, SpellRoll } from '../types/dnd';
import { abilityMod, formatSigned, getEffectiveAbilities, getSpellAttackBonus, getSpellSaveDc } from '../rules/actorMath';
import { recalculateActorAc } from '../rules/inventoryEngine';
import { cantripDiceAtLevel } from '../rules/spellClassRules';
import { compileFeatures, turnLimit } from './compileFeatures';

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** "1d8+2" three times is "3d8+6". */
export function multiplyDice(expr: string, times: number): string {
  return expr
    .replace(/\s+/g, '')
    .replace(/(\d+)d(\d+)|(\d+)/g, (_, count, sides, flat) => (sides ? `${Number(count) * times}d${sides}` : String(Number(flat) * times)));
}

export const spellMod = (caster: ActorSheet): number => abilityMod(getEffectiveAbilities(caster)[caster.spellcastingAbility || 'wis']);

const withMod = (dice: string | undefined, caster: ActorSheet, adds?: boolean) => {
  const mod = adds ? spellMod(caster) : 0;
  return dice && mod ? `${dice}${formatSigned(mod)}` : dice;
};

export const slotSteps = (spell: Pick<ActorSpellEntry, 'level' | 'upcastEvery'>, castLevel: number): number =>
  Math.floor(Math.max(0, castLevel - spell.level) / (spell.upcastEvery || 1));

export const upcastDice = (dice: string | undefined, more: string | undefined, steps: number): string | undefined =>
  dice && more && steps > 0 ? `${dice}+${multiplyDice(more, steps)}` : dice;

/** The spell's damage dice for this slot or character level, with the ability modifier when the spell adds it. */
export function spellDamageDice(caster: ActorSheet, spell: ActorSpellEntry, castLevel: number): string | undefined {
  const dice =
    spell.level > 0
      ? upcastDice(spell.damageDice, spell.upcastDice, slotSteps(spell, castLevel))
      : spell.cantripBeams ? spell.damageDice : cantripDiceAtLevel(spell, caster.level);
  return withMod(dice, caster, spell.damageAddsMod);
}

const hitCondition = (caster: ActorSheet, c: SpellRoll['hitCondition'], rounds?: number): MonsterAction['conditionOnHit'] =>
  c && { name: c.names[0], also: c.names.slice(1), untilTurnOf: turnLimit(caster.id, c.until), rounds: c.until ? undefined : rounds };

/** How many attack rolls one cast makes, or undefined when it makes one against each target. */
export function spellAttackCount(caster: ActorSheet, spell: ActorSpellEntry, castLevel: number): number | undefined {
  if (spell.cantripBeams) return caster.level >= 17 ? 4 : caster.level >= 11 ? 3 : caster.level >= 5 ? 2 : 1;
  if (spell.attacks === undefined && spell.attacksPerSlot === undefined) return undefined;
  return (spell.attacks ?? 1) + (spell.attacksPerSlot ?? 0) * Math.max(0, castLevel - spell.level);
}

/** Shares attack rolls between targets: all at one, or one each and then round again. */
export const spreadAttacks = <T>(targets: T[], count: number | undefined): T[] =>
  count === undefined || targets.length === 0 ? targets : Array.from({ length: count }, (_, i) => targets[i % targets.length]);

export function spellAttackAction(caster: ActorSheet, spell: ActorSpellEntry, castLevel: number): MonsterAction {
  return {
    id: spell.spellId,
    name: spell.name,
    category: 'action',
    attackBonus: getSpellAttackBonus(caster),
    attackType: 'spell',
    damageDice: spellDamageDice(caster, spell, castLevel),
    damageType: spell.damageType || 'force',
    conditionOnHit: hitCondition(caster, spell.hitCondition, spell.conditionDuration),
    ignoresCover: spell.ignoresCover,
    tags: ['spell', `spell:${spell.name.toLowerCase()}`, spell.level === 0 ? 'cantrip' : 'slot-spell', ...(spell.attackType === 'melee' ? ['melee-spell'] : [])],
    description: spell.description,
  };
}

const poolId = (spell: ActorSpellEntry) => `res-spell-${slug(spell.name)}`;

function optionButton(caster: ActorSheet, spell: ActorSpellEntry, o: SpellOption, castLevel: number, index: number): MonsterAction {
  const steps = slotSteps(spell, castLevel);
  const damage = withMod(upcastDice(o.damageDice, o.upcastDice, steps), caster, o.damageAddsMod);
  const base: MonsterAction = {
    id: `sp-${slug(spell.name)}-${index}`,
    name: o.name === spell.name || o.movesMark ? o.name : `${spell.name}: ${o.name}`,
    category: o.cost,
    description: '',
    damageType: o.damageType,
    damageTypes: o.damageTypes,
    resourceId: o.spends ? poolId(spell) : undefined,
  };
  const rule: NonNullable<MonsterAction['rule']> = {
    id: base.id,
    target: 'one',
    rangeFt: o.rangeFt,
    poolCost: o.spends ? 1 : undefined,
    endEffect: o.endsSpell ? spell.name : undefined,
    movesMark: o.movesMark ? spell.name : undefined,
  };
  if (o.attackType) {
    return {
      ...base,
      description: `Spell attack, ${damage} ${o.damageType || ''}`,
      rule: {
        ...rule,
        attacks: {
          count: o.attacks ?? 1,
          action: {
            ...spellAttackAction(caster, { ...spell, damageDice: undefined, damageAddsMod: false, attackType: o.attackType }, spell.level),
            name: base.name, damageDice: damage, damageType: o.damageType || 'force', conditionOnHit: hitCondition(caster, o.hitCondition),
          },
        },
      },
    };
  }
  const dc = o.saveAbility ? getSpellSaveDc(caster) : undefined;
  return {
    ...base,
    description: dc ? `DC ${dc} ${o.saveAbility!.toUpperCase()} Save${damage ? `, ${damage} ${o.damageType || ''}` : ''}` : '',
    damageDice: damage,
    saveAbility: o.saveAbility,
    saveDc: dc,
    halfOnSave: o.halfOnSave,
    healDice: withMod(upcastDice(o.healDice, o.upcastDice, steps), caster, o.healAddsMod),
    autoTriggers: o.conditionOnFail && o.saveAbility
      ? [{ id: `trg-${base.id}`, name: base.name, timing: 'on_hit', checkType: 'save', ability: o.saveAbility, dc: dc!, conditionOnFail: o.conditionOnFail }]
      : undefined,
    rule: { ...rule, target: o.saveAbility ? 'many' : 'one', hits: damage && !o.saveAbility ? { dice: damage, type: o.damageType || 'force' } : undefined },
  };
}

/** The effects a cast leaves on creatures, with the buttons and reactions its caster gets while it lasts. */
export function spellEffects(
  caster: ActorSheet,
  spell: ActorSpellEntry,
  castLevel: number,
  targets: { tokenId: string; actor: ActorSheet }[],
  casterTokenId: string,
  durationFactor = 1
): { targetTokenIds: string[]; effect: ActiveEffect }[] {
  const grant = spell.grantsEffect;
  const options = spell.options || [];
  if (!grant && options.length === 0) return [];
  const rounds = grant?.durationRounds;
  // Some features make the die of one spell larger.
  const die = compileFeatures(caster).spellDice.find((d) => d.spell.toLowerCase() === spell.name.toLowerCase());
  const base: ActiveEffect = {
    id: `eff-sp-${slug(spell.name)}`,
    name: grant?.name || spell.name,
    source: spell.name,
    enabled: true,
    durationRounds: rounds && rounds * durationFactor,
    linkedConcentration: spell.concentration ? spell.name : undefined,
    modifiers: (grant?.modifiers || []).map((m) => (die && typeof m.value === 'string' ? { ...m, value: m.value.replace(die.from, die.to) } : m)),
    ...(grant?.endsWhen ? { endsWhen: grant.endsWhen } : {}),
  };
  const own: Partial<ActiveEffect> = {};
  if (options.length > 0) own.buttons = options.map((o, i) => optionButton(caster, spell, o, castLevel, i));
  if (grant?.reactions) own.reactions = grant.reactions.map((r) => (r.pool === '$charges' ? { ...r, pool: poolId(spell) } : r));
  if (grant?.charges) {
    const { name, count, perSlot = 0 } = grant.charges;
    own.pool = { id: poolId(spell), name: `${spell.name}: ${name}`, max: count + perSlot * Math.max(0, castLevel - spell.level) };
  }
  const hasOwn = Object.keys(own).length > 0;

  if (grant?.marks) {
    const [marked] = targets;
    if (!marked) return [];
    return [
      { targetTokenIds: [casterTokenId], effect: { ...base, ...own, modifiers: base.modifiers.map((m) => ({ ...m, vs: marked.actor.id })) } },
      { targetTokenIds: [marked.tokenId], effect: markOn(caster, base) },
    ];
  }
  if (!grant) return [{ targetTokenIds: [casterTokenId], effect: { ...base, ...own } }];
  const receivers = grant.targetScope === 'self' || targets.length === 0 ? [casterTokenId] : targets.map((t) => t.tokenId);
  if (!hasOwn) return [{ targetTokenIds: receivers, effect: base }];
  const others = receivers.filter((id) => id !== casterTokenId);
  return [
    ...(others.length > 0 ? [{ targetTokenIds: others, effect: base }] : []),
    { targetTokenIds: [casterTokenId], effect: receivers.includes(casterTokenId) ? { ...base, ...own } : { ...base, ...own, name: spell.name, modifiers: [] } },
  ];
}

/** Shows on a creature whose mark it carries. */
export const markOn = (caster: ActorSheet, effect: ActiveEffect): ActiveEffect => ({
  id: `eff-mark-${slug(effect.source)}-${caster.id}`,
  name: `${effect.source} (${caster.name})`,
  source: `${effect.source}|${caster.id}`,
  enabled: true,
  durationRounds: effect.durationRounds,
  linkedConcentration: effect.linkedConcentration,
  modifiers: [],
});

/** Buttons from effects on the creature, such as the later attacks of a spell. */
export const effectButtons = (actor: ActorSheet): MonsterAction[] => actor.activeEffects.flatMap((e) => (e.enabled ? e.buttons || [] : []));

const isSpellPool = (id: string) => id.startsWith('res-spell-');

/** Uses that new effects bring along. */
export function addEffectPools(actor: ActorSheet, effects: ActiveEffect[]): ActorSheet {
  const pools = effects.flatMap((e) => (e.pool ? [e.pool] : []));
  if (pools.length === 0) return actor;
  const ids = new Set(pools.map((p) => p.id));
  return {
    ...actor,
    resources: [
      ...(actor.resources || []).filter((r) => !ids.has(r.id)),
      ...pools.map((p) => ({ ...p, source: 'Spell', current: p.max, reset: 'long_rest' as const })),
    ],
  };
}

/** Ends effects that have nothing left: no Temp HP, or no charges. Uses of an ended effect go with it. */
export function endSpentEffects(actor: ActorSheet): ActorSheet {
  const left = (id: string) => (actor.resources || []).find((r) => r.id === id)?.current ?? 0;
  const isSpent = (e: ActiveEffect) => (e.endsWhen === 'no-temp-hp' && actor.tempHp <= 0) || Boolean(e.pool && left(e.pool.id) <= 0);
  const spent = actor.activeEffects.filter(isSpent);
  const kept = spent.length > 0 ? actor.activeEffects.filter((e) => !isSpent(e)) : actor.activeEffects;
  const used = new Set(kept.map((e) => e.pool?.id));
  const orphan = (actor.resources || []).some((r) => isSpellPool(r.id) && !used.has(r.id));
  if (spent.length === 0 && !orphan) return actor;
  const next: ActorSheet = {
    ...actor,
    activeEffects: kept,
    resources: (actor.resources || []).filter((r) => !isSpellPool(r.id) || used.has(r.id)),
    concentratingOn: spent.some((e) => e.linkedConcentration && e.linkedConcentration === actor.concentratingOn?.spellName) ? undefined : actor.concentratingOn,
  };
  return spent.length > 0 ? { ...next, ac: recalculateActorAc(next) } : next;
}
