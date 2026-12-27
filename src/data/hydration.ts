import type { ActorSheet, Feat5e, Item5e, Spell5e } from '../types/dnd';
import { db, ensureSeeded } from './db';

/**
 * Hydrates stripped or truncated descriptions on an ActorSheet from local IndexedDB
 * so Token Metadata can remain ultra-compact (< 10 KB) without losing UI lore text.
 */
export async function hydrateActorDescriptions(actor: ActorSheet): Promise<ActorSheet> {
  try {
    await ensureSeeded();
    const needsSpell = actor.spells.some((s) => !s.description || s.description.length <= 65);
    const needsFeat = actor.feats.some((f) => !f.description || f.description.length <= 65);
    const needsItem = actor.inventory.some((i) => !i.description || i.description.length <= 65);

    if (!needsSpell && !needsFeat && !needsItem) return actor;

    const [dbSpells, dbFeats, dbItems] = await Promise.all([
      needsSpell ? db.entities.where('category').equals('spell').toArray() : Promise.resolve([]),
      needsFeat ? db.entities.where('category').equals('feat').toArray() : Promise.resolve([]),
      needsItem ? db.entities.where('category').equals('item').toArray() : Promise.resolve([]),
    ]);

    const spellById = new Map<string, Spell5e>();
    const spellByName = new Map<string, Spell5e>();
    for (const s of dbSpells as unknown as Spell5e[]) {
      spellById.set(s.id, s);
      spellByName.set(s.name.toLowerCase(), s);
    }

    const featById = new Map<string, Feat5e>();
    const featByName = new Map<string, Feat5e>();
    for (const f of dbFeats as unknown as Feat5e[]) {
      featById.set(f.id, f);
      featByName.set(f.name.toLowerCase(), f);
    }

    const itemById = new Map<string, Item5e>();
    const itemByName = new Map<string, Item5e>();
    for (const it of dbItems as unknown as Item5e[]) {
      itemById.set(it.id, it);
      itemByName.set(it.name.toLowerCase(), it);
    }

    let changed = false;

    const spells = actor.spells.map((s) => {
      if (s.description && s.description.length > 65) return s;
      const found = spellById.get(s.spellId) || spellByName.get(s.name.toLowerCase());
      if (found?.description && found.description.length > (s.description?.length || 0)) {
        changed = true;
        return { ...s, description: found.description };
      }
      return s;
    });

    const feats = actor.feats.map((f) => {
      if (f.description && f.description.length > 65) return f;
      const found = featById.get(f.featId) || featByName.get(f.name.toLowerCase());
      if (found?.description && found.description.length > (f.description?.length || 0)) {
        changed = true;
        return { ...f, description: found.description };
      }
      return f;
    });

    const inventory = actor.inventory.map((it) => {
      if (it.description && it.description.length > 65) return it;
      const found = itemById.get(it.itemId) || itemByName.get(it.name.toLowerCase());
      if (found?.description && found.description.length > (it.description?.length || 0)) {
        changed = true;
        return { ...it, description: found.description };
      }
      return it;
    });

    if (!changed) return actor;
    return { ...actor, spells, feats, inventory };
  } catch {
    return actor;
  }
}
