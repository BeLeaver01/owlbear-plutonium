import { recalculateActorAc } from '../rules/inventoryEngine';
import type { ActorSheet, ActorSpellEntry, ResourcePool } from '../types/dnd';
import { RULEBOOK } from '../data/rulebook';
import { armedRules } from './attackRules';
import { compileFeatures, isChosenOption, resolveAmount, type PreparedSpell } from './compileFeatures';
import type { RuleParts } from './featureTypes';

/** Switches made by older versions for things the feature engine now does. */
const OLD_CLASS_TOGGLE = /^tog-(sneak-attack|divine-smite|reckless$|cls-)/;

/** Whether the feature engine has taken over what this switch did. */
export function isReplacedToggle(actor: ActorSheet, toggleId: string): boolean {
  if (actor.classes.length === 0) return false;
  const { features, missingSubclasses } = compileFeatures(actor);
  if (features.length === 0) return false;
  if (OLD_CLASS_TOGGLE.test(toggleId)) return true;
  const label = (actor.combatToggles || []).find((t) => t.id === toggleId)?.label || '';
  if (toggleId.startsWith('tog-opt-')) return isChosenOption(features, label.replace(/\s*\(.*$/, ''));
  // The switches of a subclass without rules are all it has, so they stay.
  return /^tog-(sc-|maneuver$)/.test(toggleId) && missingSubclasses.length === 0;
}

const poolIdsOf = (parts: RuleParts & { choice?: { options?: RuleParts[] } }): string[] => [
  ...(parts.pools || []).map((p) => p.id),
  ...(parts.choice?.options || []).flatMap(poolIdsOf),
];
let bookPools: Set<string> | undefined;
const isBookPool = (id: string) => {
  bookPools ??= new Set(RULEBOOK.flatMap((c) => [...c.features, ...c.subclasses.flatMap((s) => s.features)]).flatMap(poolIdsOf));
  return bookPools.has(id) || id.startsWith('res-f-');
};

function syncPools(actor: ActorSheet): ResourcePool[] {
  const { pools, missingSubclasses, features } = compileFeatures(actor);
  const wanted = new Map(
    pools.map((o) => [
      o.it.id,
      {
        id: o.it.id,
        name: o.it.name,
        source: `Class: ${o.className}`,
        max: resolveAmount(o.it.max, o),
        reset: o.it.reset,
        ...(o.it.shortRestGain ? { shortRestGain: resolveAmount(o.it.shortRestGain, o) } : {}),
      },
    ])
  );
  const isOld = (r: ResourcePool) =>
    !wanted.has(r.id) &&
    features.length > 0 &&
    (isBookPool(r.id) || r.id.startsWith('res-cls-') || (r.id.startsWith('res-sc-') && missingSubclasses.length === 0));
  const kept = (actor.resources || [])
    .filter((r) => !isOld(r))
    .map((r): ResourcePool => {
      const pool = wanted.get(r.id);
      wanted.delete(r.id);
      // What was already spent stays spent.
      return pool ? { ...pool, current: Math.max(0, Math.min(pool.max, r.current + pool.max - r.max)) } : r;
    });
  return [...kept, ...[...wanted.values()].map((p): ResourcePool => ({ ...p, current: p.max }))];
}

const definedOf = (p: PreparedSpell): PreparedSpell => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as unknown as PreparedSpell;

export type SpellLookup = (name: string) => ActorSpellEntry | undefined;

function syncSpells(actor: ActorSheet, lookup: SpellLookup): ActorSpellEntry[] {
  const wanted = new Map<string, PreparedSpell>();
  // Free casts from one feature stay when another feature also prepares the spell.
  for (const p of compileFeatures(actor).prepared) wanted.set(p.spell.toLowerCase(), { ...wanted.get(p.spell.toLowerCase()), ...definedOf(p) });
  const out: ActorSpellEntry[] = [];
  for (const spell of actor.spells) {
    const rule = wanted.get(spell.name.toLowerCase());
    if (!rule) {
      if (!spell.fromFeature) {
        const { featureUses, atWill: _a, freeUsesMax: _m, freeUsesCurrent: _c, freeUsesReset: _r, ...plain } = spell;
        out.push(featureUses ? plain : spell);
      }
      continue;
    }
    wanted.delete(spell.name.toLowerCase());
    out.push(withFeature(spell, rule));
  }
  for (const rule of wanted.values()) {
    const spell = lookup(rule.spell);
    if (spell) out.push({ ...withFeature(spell, rule), fromFeature: rule.featureId });
  }
  return out;
}

const withFeature = (spell: ActorSpellEntry, rule: PreparedSpell): ActorSpellEntry => {
  if (rule.atWill) return { ...spell, prepared: true, atWill: true, featureUses: true };
  if (rule.freeCasts === undefined) return spell.prepared ? spell : { ...spell, prepared: true };
  const spent = (spell.freeUsesMax ?? rule.freeCasts) - (spell.freeUsesCurrent ?? rule.freeCasts);
  return { ...spell, prepared: true, featureUses: true, freeUsesMax: rule.freeCasts, freeUsesCurrent: Math.max(0, rule.freeCasts - spent), ...(rule.reset ? { freeUsesReset: rule.reset } : {}) };
};

/** Always-prepared spells that no installed book has. */
export const missingPreparedSpells = (actor: ActorSheet): string[] => {
  const known = new Set(actor.spells.map((s) => s.name.toLowerCase()));
  return [...new Set(compileFeatures(actor).prepared.map((p) => p.spell))].filter((n) => !known.has(n.toLowerCase()));
};

/** Whether the stored parts of class features do not match the class levels, as on a character from an older version. */
export function needsSync(actor: ActorSheet): boolean {
  const compiled = compileFeatures(actor);
  if (compiled.features.length === 0) return false;
  const pools = new Set((actor.resources || []).map((r) => r.id));
  const switches = new Set((actor.combatToggles || []).map((t) => t.id));
  return (
    compiled.pools.some((p) => !pools.has(p.it.id)) ||
    armedRules(actor).some((t) => !switches.has(t.id)) ||
    [...switches].some((id) => isReplacedToggle(actor, id))
  );
}

/**
 * Brings the stored parts of class features (uses, switches, always-prepared spells, extra HP, AC) in line with the
 * character's class levels. Replaces only what the extension made itself; spent uses stay spent.
 */
export function syncFeatures(actor: ActorSheet, lookup: SpellLookup = () => undefined): ActorSheet {
  const compiled = compileFeatures(actor);
  if (compiled.features.length === 0) return actor;

  const switchedOn = new Set((actor.combatToggles || []).filter((t) => t.enabled).map((t) => t.id));
  const names = new Set(compiled.features.map((f) => f.rule.name.toLowerCase()));
  const hpChange = compiled.hp - (actor.featureHp ?? 0);
  const next: ActorSheet = {
    ...actor,
    resources: syncPools(actor),
    combatToggles: [
      ...(actor.combatToggles || []).filter((t) => t.kind !== 'feature' && !isReplacedToggle(actor, t.id)),
      ...armedRules(actor).map(({ className, ...t }) => ({
        ...t, source: `Class: ${className}`, kind: 'feature' as const, enabled: switchedOn.has(t.id),
      })),
    ],
    // Copies of feature text saved by older versions. Text the engine does not know stays.
    actions: actor.actions.filter(
      (a) => a.id !== 'cls-second-wind' && !(a.id.startsWith('feat-act-') && names.has(a.name.toLowerCase()))
    ),
    activeEffects: actor.activeEffects.filter((e) => !(e.id.startsWith('eff-class-traits') && compiled.missingSubclasses.length === 0)),
    spells: syncSpells(actor, lookup),
    featureHp: compiled.hp || undefined,
    maxHp: actor.maxHp + hpChange,
    hp: actor.hp > 0 ? Math.max(1, actor.hp + hpChange) : actor.hp,
    updatedAt: Date.now(),
  };
  return { ...next, ac: recalculateActorAc(next) };
}
