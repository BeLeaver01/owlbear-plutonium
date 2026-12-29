import type { AbilityKey, AbilityScores, ActorFeatEntry, ActorSheet, Feat5e } from '../types/dnd';
import { SRD_CLASSES } from '../data/srd/classesRacesBackgrounds';
import { SRD_SPELLS } from '../data/srd/spells';
import { ABILITY_LABELS, abilityMod, getEffectiveAbilities } from './actorMath';
import { spellToActorEntry } from './spellClassRules';

export interface FeatEvaluationResult {
  feat: Feat5e;
  eligible: boolean;
  unmetReasons: string[];
}

export function actorHasSpellcasting(actor: ActorSheet): boolean {
  if (actor.spellSlots.length > 0 || actor.spells.length > 0) return true;
  return actor.classes.some((cl) => {
    const def = SRD_CLASSES.find((c) => c.className === cl.className);
    return def && def.spellcastingType !== 'none';
  });
}

export function actorHasArmorProficiency(actor: ActorSheet, kind: string): boolean {
  const lower = kind.toLowerCase();
  return actor.classes.some((cl) => {
    const def = SRD_CLASSES.find((c) => c.className === cl.className);
    return def?.armorProficiencies.some((p) => p.toLowerCase() === lower);
  });
}

/**
 * Strictly validates all feat prerequisites against the actor sheet.
 */
export function evaluateFeatPrerequisites(actor: ActorSheet, feat: Feat5e): FeatEvaluationResult {
  const unmetReasons: string[] = [];
  const p = feat.prerequisite;
  if (!p) {
    return { feat, eligible: true, unmetReasons };
  }

  if (typeof p.minLevel === 'number' && actor.level < p.minLevel) {
    unmetReasons.push(`Requires Level ${p.minLevel}+ (current: Lv ${actor.level})`);
  }

  const effAbilities = getEffectiveAbilities(actor);
  if (p.abilities) {
    for (const [k, minVal] of Object.entries(p.abilities) as [AbilityKey, number][]) {
      if (effAbilities[k] < minVal) {
        unmetReasons.push(`Requires ${ABILITY_LABELS[k]} ${minVal}+ (current: ${effAbilities[k]})`);
      }
    }
  }

  if (p.abilitiesAny) {
    const entries = Object.entries(p.abilitiesAny) as [AbilityKey, number][];
    const anyMet = entries.some(([k, minVal]) => effAbilities[k] >= minVal);
    if (!anyMet) {
      const desc = entries.map(([k, v]) => `${ABILITY_LABELS[k]} ${v}+`).join(' or ');
      unmetReasons.push(`Requires ${desc}`);
    }
  }

  if (p.spellcasting && !actorHasSpellcasting(actor)) {
    unmetReasons.push('Requires the ability to cast spells (Spellcasting / Pact Magic)');
  }

  if (p.armorProficiency && !actorHasArmorProficiency(actor, p.armorProficiency)) {
    unmetReasons.push(`Requires ${p.armorProficiency} Armor Proficiency`);
  }

  if (p.classes && p.classes.length > 0) {
    const hasClass = actor.classes.some((c) => p.classes!.includes(c.className));
    if (!hasClass) {
      unmetReasons.push(`${p.classes.join(' / ')} only`);
    }
  }

  if (p.races && p.races.length > 0) {
    const actorRace = (actor.race || '').toLowerCase();
    const ok = p.races.some((r) => actorRace.includes(r.toLowerCase()));
    if (!ok) {
      unmetReasons.push(`${p.races.join(' / ')} only (current: ${actor.race || 'Not specified'})`);
    }
  }

  return {
    feat,
    eligible: unmetReasons.length === 0,
    unmetReasons,
  };
}

/** Sets new ability scores. A higher CON modifier adds HP for every level the character already has. */
export function withAbilities(actor: ActorSheet, abilities: AbilityScores): ActorSheet {
  const extraHp = (abilityMod(abilities.con) - abilityMod(actor.abilities.con)) * actor.level;
  return { ...actor, abilities, maxHp: actor.maxHp + extraHp, hp: actor.hp + extraHp };
}

/**
 * Adds a feat to an actor, applying ASI, HP/level bonus (Tough), and granted spells.
 * If grantedByDm=true, bypasses prerequisite checks and flags the feat as DM-granted.
 */
export function applyFeatToActor(
  actor: ActorSheet,
  feat: Feat5e,
  options: { grantedByDm?: boolean } = {}
): ActorSheet {
  const alreadyHas = actor.feats.some((f) => f.featId === feat.id || f.name.toLowerCase() === feat.name.toLowerCase());
  if (alreadyHas && !feat.repeatable) return actor;

  const newEntry: ActorFeatEntry = {
    featId: feat.id,
    name: feat.name,
    featCategory: feat.featCategory,
    grantedByDm: options.grantedByDm,
    description: feat.description,
    modifiers: feat.modifiers,
    grantsSpells: feat.grantsSpells,
  };

  const nextAbilities = { ...actor.abilities };
  if (feat.abilityIncrease) {
    for (const [k, delta] of Object.entries(feat.abilityIncrease) as [AbilityKey, number][]) {
      nextAbilities[k] = Math.min(30, nextAbilities[k] + delta);
    }
  }

  let { maxHp: nextMaxHp, hp: nextHp } = withAbilities(actor, nextAbilities);
  const hpPerLevel = feat.modifiers?.find((m) => m.target === 'hp_max_per_level');
  if (hpPerLevel && typeof hpPerLevel.value === 'number') {
    const bonus = hpPerLevel.value * actor.level;
    nextMaxHp += bonus;
    nextHp += bonus;
  }

  let nextSpells = [...actor.spells];
  if (feat.grantsSpells && feat.grantsSpells.length > 0) {
    for (const spellName of feat.grantsSpells) {
      const spDef = SRD_SPELLS.find((s) => s.name.toLowerCase() === spellName.toLowerCase());
      if (spDef && !nextSpells.some((s) => s.name.toLowerCase() === spDef.name.toLowerCase())) {
        nextSpells.push(
          spellToActorEntry(spDef, {
            prepared: true,
            grantedByDm: options.grantedByDm,
            freeUsesMax: spDef.level > 0 ? 1 : undefined,
          })
        );
      }
    }
  }

  const nextSaveProfs = [...actor.saveProficiencies];
  if (feat.name.toLowerCase().includes('resilient (con)') && !nextSaveProfs.includes('con')) {
    nextSaveProfs.push('con');
  }

  const nextResources = [...(actor.resources || [])];
  if (feat.resources && feat.resources.length > 0) {
    for (const r of feat.resources) {
      if (!nextResources.some((x) => x.id === r.id)) {
        const max = r.scaleWithPb ? Math.max(1, actor.proficiencyBonus) : r.max;
        nextResources.push({ ...r, max, current: max });
      }
    }
  }

  const nextToggles = [...(actor.combatToggles || [])];
  if (feat.toggles && feat.toggles.length > 0) {
    for (const t of feat.toggles) {
      if (!nextToggles.some((x) => x.id === t.id)) {
        nextToggles.push({ ...t, enabled: false });
      }
    }
  }

  return {
    ...actor,
    abilities: nextAbilities,
    maxHp: nextMaxHp,
    hp: nextHp,
    feats: [...actor.feats, newEntry],
    spells: nextSpells,
    saveProficiencies: nextSaveProfs,
    resources: nextResources,
    combatToggles: nextToggles,
    updatedAt: Date.now(),
  };
}
