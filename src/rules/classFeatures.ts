import { importedRulesFor, isBuiltInSummary } from '../data/featureReader';
import { rulesForClass } from '../data/rulebook';
import { SRD_SPELLS } from '../data/srd/spells';
import type { ImportedRules } from '../engine/featureTypes';
import { compileFeatures, type OwnedFeature } from '../engine/compileFeatures';
import { syncFeatures, type SpellLookup } from '../engine/syncFeatures';
import type { ActorSheet, ActorSpellEntry, Class5e, Spell5e } from '../types/dnd';
import { cantripDiceAtLevel, spellToActorEntry } from './spellClassRules';

/** The classes and spells of the installed books. */
export interface FeatureLibrary {
  classes: Class5e[];
  spells: Spell5e[];
}

const same = (a: string | undefined, b: string | undefined) => (a || '').toLowerCase().trim() === (b || '').toLowerCase().trim();

export const withCantripDice = (spell: ActorSpellEntry, level: number): ActorSpellEntry =>
  spell.level === 0 && spell.damageDice ? { ...spell, damageDice: cantripDiceAtLevel(spell, level) } : spell;

function findSpell(actor: ActorSheet, library: FeatureLibrary, name: string): Spell5e | undefined {
  const found = [...library.spells, ...SRD_SPELLS].filter((s) => same(s.name, name));
  return found.find((s) => s.edition === actor.edition) || found[0];
}

const spellLookup = (actor: ActorSheet, library: FeatureLibrary): SpellLookup => (name) => {
  const spell = findSpell(actor, library, name);
  return spell && withCantripDice(spellToActorEntry(spell, { prepared: true }), actor.level);
};

/** Reads the features of this character's classes from the installed books. What no book here has stays as it was saved. */
function rulesFromBooks(actor: ActorSheet, library: FeatureLibrary): ImportedRules[] {
  const edition = actor.edition === '2014' ? '2014' : '2024';
  const out: ImportedRules[] = [];
  for (const c of actor.classes) {
    const book = rulesForClass(c.className, edition);
    const inBook = Boolean(c.subclass && book?.subclasses.some((s) => s.names.some((n) => same(n, c.subclass))));
    const defs = library.classes
      .filter((d) => same(d.className, c.className))
      .sort((a, b) => Number(b.edition === edition) - Number(a.edition === edition));
    const withSubclass = c.subclass && !inBook
      ? defs.find((d) => d.subclasses.some((s) => same(s.name, c.subclass) && !isBuiltInSummary(d, s)))
      : undefined;
    const read = [
      ...(!book && defs[0] ? importedRulesFor(defs[0], undefined, { classRules: false, subclassRules: true }) : []),
      ...(withSubclass ? importedRulesFor(withSubclass, c.subclass, { classRules: true, subclassRules: false }) : []),
    ];
    const saved = (actor.importedRules || []).filter(
      (r) =>
        same(r.className, c.className) &&
        (r.subclass ? !inBook && same(r.subclass, c.subclass) : !book) &&
        !read.some((n) => same(n.subclass, r.subclass))
    );
    out.push(...read, ...saved);
  }
  return out;
}

/**
 * Gives a character exactly the features of its class levels. Call it after a change of class, level, subclass or choice.
 * Everything added by hand stays, and spent uses stay spent.
 */
export function applyClassFeatures(actor: ActorSheet, library: FeatureLibrary, choices?: Record<string, string[]>): ActorSheet {
  const importedRules = rulesFromBooks(actor, library);
  return syncFeatures(
    {
      ...actor,
      importedRules: importedRules.length > 0 ? importedRules : undefined,
      featureChoices: choices ? { ...actor.featureChoices, ...choices } : actor.featureChoices,
    },
    spellLookup(actor, library)
  );
}

/** Open class choices that the character already answered on the Feats & Opts tab, such as a Fighting Style. */
function choicesFromOptions(actor: ActorSheet): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const f of openChoices(actor)) {
    const owned = (f.rule.choice?.options || [])
      .filter((o) => !f.picked.includes(o.id) && (actor.optionalFeatures || []).some((x) => same(x.name, o.name)))
      .map((o) => o.id);
    if (owned.length > 0) out[f.rule.id] = [...f.picked, ...owned].slice(0, f.toPick);
  }
  return out;
}

/** Brings a character made with an older version up to date: features from the books, and the saved copies of its spells. */
export function refreshFeatures(actor: ActorSheet, library: FeatureLibrary): ActorSheet {
  const spells = actor.spells.map((spell) => {
    const def = library.spells.find((s) => s.id === spell.spellId) || findSpell(actor, library, spell.name);
    if (!def || def.level !== spell.level) return spell;
    const { prepared, grantedByDm, freeUsesMax, freeUsesCurrent, freeUsesReset, featureUses, fromFeature, atWill } = spell;
    return withCantripDice(
      { ...spellToActorEntry(def), prepared, grantedByDm, freeUsesMax, freeUsesCurrent, freeUsesReset, featureUses, fromFeature, atWill },
      actor.level
    );
  });
  const current = applyClassFeatures({ ...actor, spells }, library);
  const taken = choicesFromOptions(current);
  return Object.keys(taken).length > 0 ? applyClassFeatures(current, library, taken) : current;
}

/** Features that still need a choice from the player. */
export const openChoices = (actor: ActorSheet): OwnedFeature[] =>
  compileFeatures(actor).features.filter((f) => !f.rule.choiceOf && f.picked.length < f.toPick);
