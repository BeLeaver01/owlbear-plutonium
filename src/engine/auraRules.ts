import type { ActiveEffectModifier, ActorSheet, MapAuraOrZone, SceneTokenItem } from '../types/dnd';
import { isTokenAffectedByAura } from '../rules/spatialEngine';
import { compileFeatures, meets, resolveAmount, resolveDice, resolveModifier } from './compileFeatures';

/** Auras that class features give, in the same form as auras from spells. They move with their owner and need no upkeep. */
export function featureAuras(tokens: SceneTokenItem[], actors: Record<string, ActorSheet>): MapAuraOrZone[] {
  return tokens.flatMap((token) => {
    const actor = actors[token.metadata.actorId as string];
    if (!actor || actor.classes.length === 0) return [];
    return compileFeatures(actor).auras.flatMap((o): MapAuraOrZone[] => {
      if (!(o.it.when || []).every((w) => meets(actor, w))) return [];
      return [{
        id: `f-aura-${o.it.id}-${token.id}`,
        kind: 'aura',
        name: o.it.name,
        source: `Class: ${o.className}`,
        ownerTokenId: token.id,
        ownerActorId: actor.id,
        ownerFaction: actor.kind,
        radiusFt: resolveAmount(o.it.radiusFt, o),
        color: '#fbbf24',
        affects: o.it.affects,
        passiveModifiers: (o.it.mods || []).map((m) => resolveModifier(m, o.vars, o.chosen)),
        turnTrigger: o.it.turnSave ? {
          timing: 'start_of_turn',
          saveAbility: o.it.turnSave.ability,
          saveDc: resolveAmount(o.it.turnSave.dc, o),
          conditionOnFail: o.it.turnSave.condition,
        } : o.it.turnDamage && {
          timing: 'start_of_turn',
          saveDc: 0,
          damageDice: resolveDice(o.it.turnDamage.dice, o),
          damageType: o.it.turnDamage.type,
        },
      }];
    });
  });
}

const AURA_EFFECT = 'eff-auras-now';

/** The creature with what nearby auras give it, apart from save bonuses, which are added where saves are rolled. */
export function withAuras(
  actor: ActorSheet,
  tokenId: string,
  scene: { tokens: SceneTokenItem[]; auras: MapAuraOrZone[]; pxPer5Ft: number }
): ActorSheet {
  const token = scene.tokens.find((t) => t.id === tokenId);
  if (!token) return actor;
  const seen = new Set<string>();
  const modifiers: ActiveEffectModifier[] = [];
  for (const aura of scene.auras) {
    const mods = (aura.passiveModifiers || []).filter((m) => m.target !== 'save_bonus');
    // Two auras with the same name do not add up.
    if (mods.length === 0 || seen.has(aura.name)) continue;
    if (!isTokenAffectedByAura(token, actor, aura, scene.tokens, scene.pxPer5Ft)) continue;
    seen.add(aura.name);
    modifiers.push(...mods);
  }
  if (modifiers.length === 0) return actor;
  return { ...actor, activeEffects: [...actor.activeEffects, { id: AURA_EFFECT, name: 'Auras', source: 'Auras', enabled: true, modifiers }] };
}

export const withoutAuras = (actor: ActorSheet): ActorSheet =>
  actor.activeEffects.some((e) => e.id === AURA_EFFECT)
    ? { ...actor, activeEffects: actor.activeEffects.filter((e) => e.id !== AURA_EFFECT) }
    : actor;
