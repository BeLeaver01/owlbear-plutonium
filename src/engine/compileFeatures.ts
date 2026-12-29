import type {
  AbilityKey,
  AbilityScores,
  ActiveEffect,
  ActiveEffectModifier,
  ActorSheet,
  AutoTriggerEffect,
  DamageType,
  MonsterAction,
  TurnLimit,
} from '../types/dnd';
import { rulesForClass } from '../data/rulebook';
import { amountOf, diceOf, evalFormula, type Amount, type DiceText, type FormulaVars } from './formula';
import type {
  AuraRule, FeatureRule, HitRule, ReactionRule, RuleButton, RuleCondition, RuleEffect, RuleModifier, RuleOption, RuleParts,
  RulePool, RuleSave, SpellRule, TurnRule,
} from './featureTypes';

/** One rule a character has, with the numbers it depends on. */
export interface Owned<T> {
  it: T;
  vars: FormulaVars;
  chosen?: string;
  /** Every choice made for the feature; `chosen` is the first. */
  picks?: string[];
  className: string;
}

export interface OwnedFeature {
  rule: FeatureRule;
  className: string;
  subclass?: string;
  classLevel: number;
  imported: boolean;
  /** Choices already made. */
  picked: string[];
  /** How many choices the feature asks for at this level. */
  toPick: number;
}

export interface PreparedSpell {
  spell: string;
  featureId: string;
  freeCasts?: number;
  atWill?: boolean;
  reset?: 'short_rest';
}

export interface CompiledFeatures {
  features: OwnedFeature[];
  /** Subclasses whose rules are in neither the rulebook nor an imported book. */
  missingSubclasses: { className: string; subclass: string }[];
  mods: ActiveEffectModifier[];
  pools: Owned<RulePool>[];
  buttons: Owned<RuleButton>[];
  hits: Owned<HitRule>[];
  spells: Owned<SpellRule>[];
  reactions: Owned<ReactionRule>[];
  turns: Owned<TurnRule>[];
  auras: Owned<AuraRule>[];
  initiative: Owned<NonNullable<RuleParts['initiative']>[number]>[];
  onKill: Owned<NonNullable<RuleParts['onKill']>>[];
  spellDice: NonNullable<RuleParts['spellDie']>[];
  steadySpells: string[];
  prepared: PreparedSpell[];
  whenHit: Owned<NonNullable<RuleParts['whenHit']>>[];
  attacks: number;
  hp: number;
}

const EMPTY: CompiledFeatures = {
  features: [], missingSubclasses: [], mods: [], pools: [], buttons: [], hits: [], spells: [], reactions: [], turns: [], auras: [],
  initiative: [], onKill: [], spellDice: [], steadySpells: [], prepared: [], whenHit: [], attacks: 1, hp: 0,
};

const ABILITIES: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const mod = (score: number) => Math.floor((score - 10) / 2);
const same = (a: string | undefined, b: string | undefined) => (a || '').toLowerCase().trim() === (b || '').toLowerCase().trim();

const wears = (actor: ActorSheet, test: (kind: string) => boolean) =>
  actor.inventory.some((i) => i.equipped && i.armor && test(i.armor.kind));
const isDown = (actor: ActorSheet) =>
  actor.hp <= 0 ||
  actor.conditions.some((c) => ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious'].includes(c.name.toLowerCase()));
export const hasEffect = (actor: ActorSheet, name: string) => actor.activeEffects.some((e) => e.enabled && same(e.name, name));

/** Conditions about the character itself. Conditions about an attack are checked when it is rolled. */
export function meets(actor: ActorSheet, condition: RuleCondition): boolean {
  if (condition.startsWith('effect:')) return hasEffect(actor, condition.slice(7));
  if (condition.startsWith('no-effect:')) return !hasEffect(actor, condition.slice(10));
  const left = (id: string) => (actor.resources || []).find((r) => r.id === id)?.current ?? 0;
  if (condition.startsWith('empty:')) return left(condition.slice(6)) === 0;
  if (condition.startsWith('pool:')) {
    const [, id, amount] = condition.split(':');
    return left(id) >= Number(amount);
  }
  if (condition.startsWith('slot-spent:')) return actor.spellSlots.some((p) => p.level === Number(condition.slice(11)) && !p.isPact && p.current < p.max);
  if (condition.startsWith('slot:')) return actor.spellSlots.some((p) => p.level === Number(condition.slice(5)) && !p.isPact && p.current > 0);
  if (condition.startsWith('level:')) {
    const [, className, level] = condition.split(':');
    return actor.classes.some((c) => same(c.className, className) && c.level >= Number(level));
  }
  if (condition.startsWith('chose:')) {
    const [, featureId, option] = condition.split(':');
    return (actor.featureChoices?.[featureId] || []).includes(option);
  }
  switch (condition) {
    case 'conscious': return actor.hp > 0 && !actor.conditions.some((c) => c.name.toLowerCase() === 'unconscious');
    case 'no-armor': return !wears(actor, (k) => k !== 'shield');
    case 'armored': return wears(actor, (k) => k !== 'shield');
    case 'no-heavy-armor': return !wears(actor, (k) => k === 'heavy');
    case 'no-shield': return !wears(actor, (k) => k === 'shield');
    case 'bloodied': return actor.hp * 2 <= actor.maxHp;
    case 'above-0': return actor.hp > 0;
    case 'can-act': return !isDown(actor);
    default: return true;
  }
}

const usesEdition = (actor: ActorSheet): '2014' | '2024' => (actor.edition === '2014' ? '2014' : '2024');

/** Every feature the character's class levels give, in the order they were gained. */
function ownedFeatures(actor: ActorSheet): Pick<CompiledFeatures, 'features' | 'missingSubclasses'> {
  const features: OwnedFeature[] = [];
  const missingSubclasses: CompiledFeatures['missingSubclasses'] = [];
  const choices = actor.featureChoices || {};
  for (const c of actor.classes) {
    const book = rulesForClass(c.className, usesEdition(actor));
    const imported = (actor.importedRules || []).filter((r) => same(r.className, c.className));
    const add = (rules: FeatureRule[], subclass: string | undefined, isImported: boolean) => {
      const has = rules.filter((r) => r.level <= c.level);
      const replaced = new Set(has.flatMap((r) => r.replaces || []));
      for (const rule of has) {
        if (replaced.has(rule.id)) continue;
        const toPick = rule.choice ? amountOf(rule.choice.count, { lv: c.level, pb: actor.proficiencyBonus }) : 0;
        const picked = (choices[rule.choiceOf || rule.id] || []).slice(0, rule.choiceOf ? undefined : toPick);
        features.push({ rule, className: c.className, subclass, classLevel: c.level, imported: isImported, picked, toPick });
      }
    };
    const ownClass = imported.find((r) => !r.subclass);
    if (book) add(book.features, undefined, false);
    else if (ownClass) add(ownClass.features, undefined, true);
    if (c.subclass) {
      const known = book?.subclasses.find((s) => s.names.some((n) => same(n, c.subclass)));
      const fromBook = imported.find((r) => same(r.subclass, c.subclass));
      if (known) add(known.features, c.subclass, false);
      else if (fromBook) add(fromBook.features, c.subclass, true);
      else missingSubclasses.push({ className: c.className, subclass: c.subclass });
    }
  }
  return { features, missingSubclasses };
}

export const optionOf = (rule: FeatureRule, id: string): RuleOption | undefined => rule.choice?.options?.find((o) => o.id === id);

/** The rule itself and the options chosen for it. */
function partsOf(f: OwnedFeature): { parts: RuleParts; chosen?: string }[] {
  const out: { parts: RuleParts; chosen?: string }[] = [{ parts: f.rule, chosen: f.picked[0] }];
  for (const id of f.picked) {
    const option = optionOf(f.rule, id);
    if (option && (option.minLevel ?? 0) <= f.classLevel) out.push({ parts: option, chosen: id });
  }
  return out;
}

/** Ability score increases from features, such as Primal Champion. They never depend on other numbers. */
export function featureAbilityMods(actor: ActorSheet): ActiveEffectModifier[] {
  if (actor.classes.length === 0) return [];
  const cached = abilityCache.get(actor);
  if (cached) return cached;
  const mods = ownedFeatures(actor).features.flatMap((f) =>
    (f.rule.mods || []).filter((m) => /^(str|dex|con|int|wis|cha)_add$/.test(m.target)) as ActiveEffectModifier[]
  );
  abilityCache.set(actor, mods);
  return mods;
}
const abilityCache = new WeakMap<ActorSheet, ActiveEffectModifier[]>();

export function withAbilityMods(scores: AbilityScores, mods: ActiveEffectModifier[]): AbilityScores {
  const out = { ...scores };
  for (const m of mods) {
    const set = m.target.match(/^(str|dex|con|int|wis|cha)_(set|add)$/);
    if (!set) continue;
    const key = set[1] as AbilityKey;
    const value = Number(m.value) || 0;
    if (set[2] === 'set') out[key] = Math.max(out[key], value);
    else out[key] = Math.max(out[key], Math.min(m.cap ?? Number.MAX_SAFE_INTEGER, out[key] + value));
  }
  return out;
}

function varsFor(actor: ActorSheet, scores: AbilityScores, className: string, level: number): FormulaVars {
  const vars: FormulaVars = { lv: level, tl: actor.level, pb: actor.proficiencyBonus };
  for (const a of ABILITIES) vars[a] = mod(scores[a]);
  vars.cast = vars[castingAbilityOf(actor, className)];
  return vars;
}

const CLASS_CASTING: Record<string, AbilityKey> = {
  bard: 'cha', cleric: 'wis', druid: 'wis', paladin: 'cha', ranger: 'wis', sorcerer: 'cha', warlock: 'cha', wizard: 'int', artificer: 'int', monk: 'wis',
};
export const castingAbilityOf = (actor: ActorSheet, className: string): AbilityKey =>
  CLASS_CASTING[className.toLowerCase()] || actor.spellcastingAbility || 'int';

const isFormula = (text: string) => /^[-+*/(),.\d\s]*(?:(?:lv|tl|pb|str|dex|con|int|wis|cha|cast|max|min|ceil|floor)[-+*/(),.\d\s]*)+$/.test(text);

/** Here "wis" is the name of an ability, not a number. */
const ABILITY_NAMED = new Set<string>(['save_prof', 'weapon_ability']);

/** Turns a rule's modifier into the plain kind that effects and items use. */
export function resolveModifier(m: RuleModifier, vars: FormulaVars, chosen?: string): ActiveEffectModifier {
  const { when: _when, value, ...rest } = m;
  if (value === '$choice') return { ...rest, value: chosen || '' };
  if (Array.isArray(value)) {
    const step = value.reduce<number | string>((found, [from, v]) => (vars.lv >= from ? v : found), 0);
    return resolveModifier({ ...m, value: step }, vars, chosen);
  }
  if (typeof value === 'string' && value.includes('{')) return { ...rest, value: diceOf(value, vars) };
  if (typeof value === 'string' && !ABILITY_NAMED.has(m.target) && isFormula(value)) return { ...rest, value: amountOf(value, vars) };
  return { ...rest, value };
}

/** A rule paid with a spell slot becomes one rule for each slot level the character has. */
function perSlotLevel(actor: ActorSheet, rule: HitRule): HitRule[] {
  if (!rule.slotDice) return [rule];
  const levels = actor.spellSlots.filter((p) => p.max > 0 && (!rule.slotDice!.pact || p.isPact)).map((p) => p.level);
  return [...new Set(levels)].sort((a, b) => a - b).map((slotLevel) => ({
    ...rule, id: `${rule.id}-${slotLevel}`, slotLevel, group: { id: rule.id, max: 1 },
  }));
}

/** Dice a rule adds when it is paid with a slot of this level. */
export function slotDiceAt(slotDice: NonNullable<HitRule['slotDice']>, level: number): string {
  const [, base, sides] = slotDice.base.match(/^(\d+)d(\d+)$/)!;
  const count = Number(base) + parseInt(slotDice.perLevel, 10) * (level - 1);
  return `${slotDice.max ? Math.min(parseInt(slotDice.max, 10), count) : count}d${sides}`;
}

const cache = new WeakMap<ActorSheet, CompiledFeatures>();

/** Whether a class feature already gives this style, metamagic or invocation, so an older copy of it must not count too. */
export const isChosenOption = (features: OwnedFeature[], name: string): boolean =>
  features.some((f) => f.rule.choice?.options?.some((o) => same(o.name, name) && f.picked.includes(o.id)));

/** What the character's class features do right now. Worked out from class levels, so it can never be out of date. */
export function compileFeatures(actor: ActorSheet): CompiledFeatures {
  const lent = actor.activeEffects.flatMap((e) => (e.enabled ? e.reactions || [] : []));
  if (actor.classes.length === 0 && lent.length === 0) return EMPTY;
  const cached = cache.get(actor);
  if (cached) return cached;
  const { features, missingSubclasses } = ownedFeatures(actor);
  const out: CompiledFeatures = {
    ...EMPTY, features, missingSubclasses, mods: [], pools: [], buttons: [], hits: [], spells: [], reactions: [], turns: [], auras: [],
    initiative: [], onKill: [], spellDice: [], steadySpells: [], prepared: [], whenHit: [],
  };
  cache.set(actor, out);
  const baseMods = [
    ...actor.activeEffects.filter((e) => e.enabled).flatMap((e) => e.modifiers),
    ...actor.inventory.filter((i) => i.equipped && i.modifiers && (!i.reqAttune || i.attuned)).flatMap((i) => i.modifiers!),
    ...actor.feats.flatMap((f) => f.modifiers || []),
    ...(actor.optionalFeatures || []).filter((o) => !isChosenOption(features, o.name)).flatMap((o) => o.modifiers || []),
  ];
  const scores = withAbilityMods(withAbilityMods(actor.abilities, baseMods), featureAbilityMods(actor));

  for (const f of features) {
    const vars = varsFor(actor, scores, f.className, f.classLevel);
    // Skills and damage types are themselves the value of a modifier, once for each pick.
    const picks = f.rule.choice?.from || f.rule.choice?.list || f.rule.choiceOf ? f.picked : [];
    for (const { parts, chosen } of partsOf(f)) {
      const own = <T,>(it: T): Owned<T> => ({ it, vars, chosen, picks: f.picked, className: f.className });
      for (const m of parts.mods || []) {
        if (/^(str|dex|con|int|wis|cha)_add$/.test(m.target)) continue;
        if (m.when && !m.when.every((w) => meets(actor, w))) continue;
        // Growing values start at the level of their first step.
        if (Array.isArray(m.value) && f.classLevel < m.value[0][0]) continue;
        if (m.value === '$choice' && picks.length > 0) picks.forEach((p) => out.mods.push(resolveModifier(m, vars, p)));
        else if (m.value !== '$choice' || chosen) out.mods.push(resolveModifier(m, vars, chosen));
      }
      out.pools.push(...(parts.pools || []).map(own).filter((p) => amountOf(p.it.max, vars) > 0));
      out.buttons.push(...(parts.buttons || []).map(own));
      out.hits.push(...(parts.hits || []).flatMap((h) => perSlotLevel(actor, h)).map(own));
      if (parts.whenHit) out.whenHit.push(own(parts.whenHit));
      out.spells.push(...(parts.spells || []).map(own));
      out.reactions.push(...(parts.reactions || []).map(own));
      out.turns.push(...(parts.turns || []).map(own));
      out.auras.push(...(parts.auras || []).map(own));
      out.initiative.push(...(parts.initiative || []).map(own));
      if (parts.onKill) out.onKill.push(own(parts.onKill));
      if (parts.spellDie) out.spellDice.push(parts.spellDie);
      if (parts.steadySpell) out.steadySpells.push(parts.steadySpell);
      if (parts.attacks) out.attacks = Math.max(out.attacks, amountOf(parts.attacks, vars));
      if (parts.hpPerLevel) out.hp += parts.hpPerLevel * f.classLevel;
      for (const [level, names] of Object.entries(parts.prepared || {})) {
        if (Number(level) > f.classLevel) continue;
        for (const spell of names) {
          const free = parts.freeCasts?.[spell];
          out.prepared.push({ spell, featureId: f.rule.id, freeCasts: free === undefined ? undefined : amountOf(free, vars) });
        }
      }
      out.prepared.push(...(parts.atWill || []).map((spell) => ({ spell, featureId: f.rule.id, atWill: true })));
      if (parts.chosenSpells) out.prepared.push(...f.picked.map((spell) => ({ spell, featureId: f.rule.id, ...parts.chosenSpells })));
    }
  }
  out.reactions.push(...lent.map((it) => ({ it, vars: varsFor(actor, scores, '', actor.level), className: '' })));
  // A later, better version of the same rule counts once.
  const keepLast = <T extends { it: { id: string } }>(list: T[]) => [...new Map(list.map((x) => [x.it.id, x])).values()];
  out.pools = keepLast(out.pools);
  out.buttons = keepLast(out.buttons);
  out.hits = keepLast(out.hits);
  out.reactions = keepLast(out.reactions);
  out.auras = keepLast(out.auras);
  // A higher CON from a feature also adds HP for every level.
  out.hp += (mod(scores.con) - mod(withAbilityMods(actor.abilities, baseMods).con)) * actor.level;
  return out;
}

export const turnLimit = (actorId: string, at: RuleEffect['untilMyTurn']): TurnLimit | undefined =>
  at && (at === 'next-end' ? { actorId, at: 'end', next: true } : { actorId, at });

export function buildEffect(
  effect: RuleEffect,
  source: { actor: ActorSheet; vars: FormulaVars; chosen?: string; name: string }
): ActiveEffect {
  return {
    id: `eff-f-${effect.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: effect.name,
    source: source.name,
    enabled: true,
    durationRounds: effect.rounds,
    modifiers: effect.mods.filter((m) => (m.when || []).every((w) => meets(source.actor, w))).map((m) => resolveModifier(m, source.vars, source.chosen)),
    once: effect.once,
    endsWhen: effect.endsWhen,
    untilTurnOf: turnLimit(source.actor.id, effect.untilMyTurn),
  };
}

export const saveTrigger = (save: RuleSave, name: string, vars: FormulaVars, chosen?: string, weaponType?: DamageType): AutoTriggerEffect => ({
  id: `trg-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  name,
  timing: 'on_hit',
  checkType: 'save',
  ability: save.ability,
  dc: amountOf(save.dc, vars),
  damageDice: save.dice ? diceOf(save.dice, vars) : undefined,
  damageType: save.type === '$choice' ? (chosen as DamageType) : save.type === 'weapon' ? weaponType : save.type,
  halfOnSuccess: save.half,
  conditionOnFail: save.condition,
  conditionDuration: save.rounds,
  repeatSaveEndOfTurn: save.repeat,
});

const label = (name: string, dice: string) => (dice ? `${name} (+${dice})` : name);

/** The switch label of an armed rule, e.g. "Divine Strike (+1d8)". */
export function armedLabel(o: Owned<HitRule | SpellRule>): string {
  const hit = o.it as HitRule;
  const parts: string[] = [];
  if (hit.dice) parts.push(diceOf(hit.dice, o.vars));
  // Some costs depend on the slot the spell will be cast with.
  const bySlot = typeof o.it.poolCost === 'string' && /slot/.test(o.it.poolCost);
  const cost = bySlot ? 0 : o.it.poolCost ? amountOf(o.it.poolCost, o.vars) : o.it.pool ? 1 : 0;
  if (hit.takesDice) parts.push(`-${hit.takesDice.dice}d6`);
  if (hit.slotDice) parts.push(slotDiceAt(hit.slotDice, hit.slotLevel || 1));
  const name = label(o.it.name, parts.filter((p) => !p.startsWith('-')).join('+'));
  const paid = [bySlot ? 'points equal to the spell level' : '', cost ? `${cost} ${cost === 1 ? 'use' : 'points'}` : '', hit.slotLevel ? `level ${hit.slotLevel} slot` : '', hit.usesBonus ? 'Bonus Action' : '', ...parts.filter((p) => p.startsWith('-'))].filter(Boolean);
  return paid.length > 0 ? `${name} • ${paid.join(', ')}` : name;
}

function saveButtonText(save: RuleSave, vars: FormulaVars): string {
  const dc = amountOf(save.dc, vars);
  const dice = save.dice ? diceOf(save.dice, vars) : '';
  return `DC ${dc} ${save.ability.toUpperCase()} Save${dice ? `, ${dice} ${save.type || ''}` : ''}${save.half ? ' (half on a success)' : ''}${save.condition ? `, ${save.condition} on a failure` : ''}`;
}

/** An Unarmed Strike with the character's own damage die and best ability. */
export function unarmedStrike(actor: ActorSheet, scores: AbilityScores, options: { name?: string; category?: MonsterAction['category'] } = {}): MonsterAction {
  const mods = compileFeatures(actor).mods;
  const monkDie = mods.filter((m) => m.target === 'monk_die').map((m) => String(m.value))[0];
  const die = monkDie || mods.filter((m) => m.target === 'unarmed_die').map((m) => String(m.value))[0];
  const usesDex = Boolean(monkDie) && mod(scores.dex) > mod(scores.str);
  const ability = Math.max(mod(scores.str), usesDex ? mod(scores.dex) : -5);
  const bonus = ability >= 0 ? `+${ability}` : String(ability);
  const damage = die ? `${die}${ability === 0 ? '' : bonus}` : String(Math.max(0, 1 + ability));
  return {
    id: options.category === 'bonus' ? 'f-unarmed-bonus' : 'f-unarmed',
    name: options.name || 'Unarmed Strike',
    category: options.category || 'action',
    attackBonus: actor.proficiencyBonus + ability,
    attackType: 'melee',
    reachOrRange: '5 ft',
    damageDice: damage,
    damageType: 'bludgeoning',
    usesFinesseOrMental: usesDex,
    tags: ['unarmed', 'melee', usesDex ? 'dex' : 'str', ...(monkDie ? ['monk'] : [])],
    description: `Unarmed Strike — ${damage} bludgeoning`,
  };
}

/** "2d8+3" stays as it is, or becomes "19" when every die counts as its highest number. */
function healingText(dice: string, maxed: boolean): string {
  if (!maxed) return dice;
  return String(evalFormula(dice.replace(/(\d+)d(\d+)/g, '$1*$2'), {}));
}

const buttonCache = new WeakMap<ActorSheet, MonsterAction[]>();

/** Conditions a player can change, and how a button that needs one explains itself. */
const ARMOR_REASON: Record<string, string> = {
  'no-heavy-armor': 'Not possible in Heavy armor',
  'no-armor': 'Not possible in armor',
  'no-shield': 'Not possible with a shield',
};

/** The buttons a character's features give, in the same form as every other action. */
export function featureActions(actor: ActorSheet): MonsterAction[] {
  if (actor.classes.length === 0) return [];
  const cached = buttonCache.get(actor);
  if (cached) return cached;
  const compiled = compileFeatures(actor);
  const scores = withAbilityMods(actor.abilities, featureAbilityMods(actor));
  const out: MonsterAction[] = [];
  for (const { it: b, vars, chosen } of compiled.buttons) {
    // Something the player can change is shown with its reason. Anything else just is not offered.
    const unmet = (b.when || []).filter((w) => !meets(actor, w));
    if (unmet.some((w) => !ARMOR_REASON[w])) continue;
    const effect = b.effect && buildEffect(b.effect, { actor, vars, chosen, name: b.name });
    const strikes = b.unarmedStrikes ? amountOf(b.unarmedStrikes, vars) : 0;
    const poolCost = b.pool ? amountOf(b.poolCost ?? 1, vars) : undefined;
    out.push({
      id: `f-${b.id}`,
      name: b.name,
      category: b.cost === 'none' ? 'trait' : b.cost,
      resourceId: b.pool,
      healDice: b.heal ? healingText(diceOf(b.heal, vars), Boolean(b.healMaxedBy && compiled.features.some((f) => f.rule.id === b.healMaxedBy))) : undefined,
      tempHpDice: b.tempHp ? diceOf(b.tempHp, vars) : undefined,
      damageDice: b.save?.dice ? diceOf(b.save.dice, vars) : b.roll ? diceOf(b.roll, vars) : undefined,
      damageTypes: b.types,
      damageType: b.types ? b.types[0] : b.save?.type === '$choice' ? (chosen as DamageType) : (b.save?.type as DamageType | undefined),
      saveAbility: b.save?.ability,
      saveDc: b.save ? amountOf(b.save.dc, vars) : undefined,
      halfOnSave: b.save?.half,
      aoe: b.aoe,
      autoTriggers: b.save ? [saveTrigger(b.save, b.name, vars, chosen)] : undefined,
      description: [b.save ? saveButtonText(b.save, vars) : '', b.note || ''].filter(Boolean).join('. '),
      rule: {
        id: b.id,
        poolCost,
        alsoPool: b.alsoPool,
        slotLevel: b.slotLevel,
        anySlot: b.anySlot,
        target: b.target ?? (b.save || b.strikeEach ? 'many' : 'self'),
        maxTargets: b.maxTargets ? Math.max(1, amountOf(b.maxTargets, vars)) : undefined,
        blocked: unmet[0] && ARMOR_REASON[unmet[0]],
        rangeFt: b.rangeFt,
        askAmount: b.askAmount,
        share: b.share,
        toHalf: b.toHalf,
        effect: effect && { ...effect, on: b.effect!.on || 'self' },
        endConditions: b.endConditions,
        endOne: b.endOne,
        endEffect: b.endEffect,
        regain: b.regain && { poolId: b.regain.pool, amount: amountOf(b.regain.amount, vars) },
        regainSlot: b.regainSlot,
        overMax: b.overMax,
        regainPact: b.regainPact === undefined ? undefined : amountOf(b.regainPact, vars),
        extraAction: b.extraAction,
        extraAttack: b.extraAttack,
        strikeEach: b.strikeEach,
        opensForms: b.opensForms,
        hits: b.damage && { dice: diceOf(b.damage.dice, vars), type: b.damage.type },
        alsoConditions: b.save?.also,
        destroysCr: b.save?.destroysCr === undefined ? undefined : amountOf(b.save.destroysCr, vars),
        attacks: strikes ? { count: strikes, action: { ...unarmedStrike(actor, scores), name: `${b.name} (Unarmed Strike)` } } : undefined,
        onlyTypes: b.onlyTypes,
        sparesAllies: b.sparesAllies,
        note: b.note,
        addsTag: b.addsTag,
        fromSelf: b.fromSelf,
        oncePerTurn: b.oncePerTurn,
        onFail: b.save?.effect && buildEffect(b.save.effect, { actor, vars, chosen, name: b.name }),
        onPass: b.save?.passEffect && buildEffect(b.save.passEffect, { actor, vars, chosen, name: b.name }),
        pushFt: b.save?.pushFt,
        untilTurnOf: turnLimit(actor.id, b.save?.untilMyTurn),
        endsOnDamage: b.save?.endsOnDamage,
      },
    });
  }
  buttonCache.set(actor, out);
  return out;
}

export const resolveAmount = (amount: Amount, o: Owned<unknown>, extra: FormulaVars = {}): number => amountOf(amount, { ...o.vars, ...extra });
export const resolveDice = (dice: DiceText, o: Owned<unknown>, extra: FormulaVars = {}): string => diceOf(dice, { ...o.vars, ...extra });
