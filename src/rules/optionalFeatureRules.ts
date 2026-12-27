import type { ActiveEffect, ActorSheet, CombatToggleOption, OptionalFeature5e, ResourcePool } from '../types/dnd';
import { enrichOptionalFeatureAutomation } from '../data/automationParsers';
import { recalculateActorAc } from './inventoryEngine';

export function applyOptionalFeatureToActor(
  actor: ActorSheet,
  rawOpt: OptionalFeature5e
): ActorSheet {
  const opt = enrichOptionalFeatureAutomation(rawOpt);
  const existing = actor.optionalFeatures || [];
  if (existing.some((o) => o.featureId === opt.id)) return actor;

  const nextOptionalFeatures = [
    ...existing,
    {
      featureId: opt.id,
      name: opt.name,
      featureType: opt.featureType,
      source: opt.source,
      description: opt.description,
      modifiers: opt.modifiers,
    },
  ];

  const nextActiveEffects: ActiveEffect[] = [...actor.activeEffects];

  const nextResources: ResourcePool[] = [...(actor.resources || [])];
  for (const r of opt.resources || []) {
    if (!nextResources.some((x) => x.id === r.id)) {
      const max = r.scaleWithPb ? Math.max(1, actor.proficiencyBonus) : r.max;
      nextResources.push({ ...r, max, current: max });
    }
  }

  const nextToggles: CombatToggleOption[] = [...(actor.combatToggles || [])];
  for (const tg of opt.toggles || []) {
    if (!nextToggles.some((x) => x.id === tg.id)) {
      nextToggles.push({ ...tg, enabled: false });
    }
  }

  const nextActor: ActorSheet = {
    ...actor,
    optionalFeatures: nextOptionalFeatures,
    activeEffects: nextActiveEffects,
    resources: nextResources,
    combatToggles: nextToggles,
    senses:
      opt.name.toLowerCase().includes("devil's sight")
        ? 'Darkvision 120 ft (Magical)'
        : actor.senses,
    updatedAt: Date.now(),
  };

  return { ...nextActor, ac: recalculateActorAc(nextActor) };
}

export function removeOptionalFeatureFromActor(
  actor: ActorSheet,
  featureId: string
): ActorSheet {
  const nextOptionalFeatures = (actor.optionalFeatures || []).filter((o) => o.featureId !== featureId);
  const removed = (actor.optionalFeatures || []).find((o) => o.featureId === featureId);
  const nextActiveEffects = actor.activeEffects.filter((e) => e.id !== `eff-opt-${featureId}`);
  const nextToggles = removed
    ? (actor.combatToggles || []).filter((t) => !t.source.toLowerCase().includes(removed.name.toLowerCase()) && t.id !== `tog-opt-${removed.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`)
    : actor.combatToggles;

  const nextActor: ActorSheet = {
    ...actor,
    optionalFeatures: nextOptionalFeatures,
    activeEffects: nextActiveEffects,
    combatToggles: nextToggles,
    updatedAt: Date.now(),
  };
  return { ...nextActor, ac: recalculateActorAc(nextActor) };
}
