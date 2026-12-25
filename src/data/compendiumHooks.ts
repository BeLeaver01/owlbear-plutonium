import { useEffect, useState } from 'react';
import type { AnyEntity5e, EntityCategory, InstalledBookRecord } from '../types/dnd';
import { db, ensureSeeded, getDisabledSourceCodes, listInstalledBooks } from './db';
import { filterEntitiesByRulesAndBlocklist } from './blocklist';
import { ALL_SRD_ENTITIES } from './srd';
import { useAppStore } from '../store/useAppStore';

export interface CompendiumCategoryResult<T extends AnyEntity5e> {
  items: T[];
  allCount: number;
  sources: string[];
  loading: boolean;
}

/**
 * Reactively reads all entities of a category from IndexedDB (including Starter SRD,
 * Open5e books, 5e.tools Mirror/Local imports, and Homebrew), respecting enabled books,
 * World Content Blocklist, and Ruleset (2014/2024/both).
 */
export function useCompendiumCategory<T extends AnyEntity5e>(
  category: EntityCategory,
  options: { ignoreBlocklist?: boolean } = {}
): CompendiumCategoryResult<T> {
  const entitiesVersion = useAppStore((s) => s.entitiesVersion);
  const blocklist = useAppStore((s) => s.settings.blocklist);
  const ruleset = useAppStore((s) => s.settings.ruleset);

  const [raw, setRaw] = useState<T[]>(
    () => ALL_SRD_ENTITIES.filter((e) => e.category === category) as T[]
  );
  const [disabledSources, setDisabledSources] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    ensureSeeded()
      .then(async () => {
        const [rows, disabled] = await Promise.all([
          db.entities.where('category').equals(category).toArray(),
          getDisabledSourceCodes(),
        ]);
        if (!alive) return;
        const typed = (rows.length > 0
          ? rows
          : ALL_SRD_ENTITIES.filter((e) => e.category === category)) as unknown as T[];
        setRaw(typed);
        setDisabledSources(disabled);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [category, entitiesVersion]);

  const enabledRows = raw.filter((e) => !disabledSources.has(e.source.toLowerCase()));
  const items = options.ignoreBlocklist
    ? enabledRows
    : filterEntitiesByRulesAndBlocklist(enabledRows, blocklist, ruleset);

  const sources = Array.from(new Set(enabledRows.map((e) => e.source))).sort();

  return { items, allCount: raw.length, sources, loading };
}

export function useInstalledBooks(): { books: InstalledBookRecord[]; loading: boolean } {
  const entitiesVersion = useAppStore((s) => s.entitiesVersion);
  const [books, setBooks] = useState<InstalledBookRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    listInstalledBooks().then((list) => {
      if (!alive) return;
      setBooks(list.sort((a, b) => b.installedAt - a.installedAt));
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [entitiesVersion]);

  return { books, loading };
}
