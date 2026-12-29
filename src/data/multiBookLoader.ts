import { unzipSync, strFromU8 } from 'fflate';
import type { AnyEntity5e, Class5e, InstalledBookRecord } from '../types/dnd';
import { computeCountsByCategory, db, saveInstalledBook, toStoredEntity } from './db';
import { enrichClassAutomation } from './automationParsers';
import { copyKey } from './copyResolver';
import {
  detectEdition,
  parseFull5eToolsDataset,
  slugifyId,
  type Full5eToolsBundle,
  type OrphanSubclass,
  type SpellSourcesMap,
} from './deepParser5e';
import { getOfficialBookTitle } from './sourceRegistry';

export interface ScannedMirror {
  baseUrl: string;
  bestiaryIndex: Record<string, string>;
  spellsIndex: Record<string, string>;
  /** Keyed by lower-case class name ("fighter"), not by book code. */
  classIndex: Record<string, string>;
  sources: string[];
}

export async function scan5eToolsMirror(baseUrl: string): Promise<ScannedMirror> {
  const clean = baseUrl.trim().replace(/\/$/, '');
  const tryFetchJson = async (url: string): Promise<Record<string, string>> => {
    try {
      const r = await fetch(url);
      if (!r.ok) return {};
      return (await r.json()) as Record<string, string>;
    } catch {
      return {};
    }
  };

  const [bestiaryIndex, spellsIndex, classIndex, booksJson] = await Promise.all([
    tryFetchJson(`${clean}/data/bestiary/index.json`),
    tryFetchJson(`${clean}/data/spells/index.json`),
    tryFetchJson(`${clean}/data/class/index.json`),
    fetch(`${clean}/data/books.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);

  const bookIds: string[] = [];
  if (booksJson && Array.isArray((booksJson as { book?: unknown[] }).book)) {
    for (const b of (booksJson as { book: Record<string, unknown>[] }).book) {
      const code = String(b.id || b.source || '').trim();
      if (code) bookIds.push(code);
    }
  }

  const sources = Array.from(
    new Set([
      ...Object.keys(bestiaryIndex),
      ...Object.keys(spellsIndex),
      ...bookIds,
    ])
  ).sort();

  return { baseUrl: clean, bestiaryIndex, spellsIndex, classIndex, sources };
}

export interface BookImportResult {
  books: InstalledBookRecord[];
  totalCount: number;
  /** Things the user should know about, e.g. a missing base book. */
  warnings?: string[];
  error?: string;
}

function mergeBundles(target: Full5eToolsBundle, incoming: Record<string, unknown>): void {
  if (incoming._meta && !target._meta) target._meta = incoming._meta as Full5eToolsBundle['_meta'];
  const keys: (keyof Full5eToolsBundle)[] = [
    'monster',
    'spell',
    'item',
    'baseitem',
    'class',
    'subclass',
    'classFeature',
    'subclassFeature',
    'race',
    'subrace',
    'background',
    'feat',
    'optionalfeature',
    'table',
    'condition',
    'entities',
  ];
  for (const k of keys) {
    const arr = incoming[k];
    if (Array.isArray(arr)) {
      const existing = (target[k] as unknown[]) || [];
      (target as Record<string, unknown>)[k] = [...existing, ...arr];
    }
  }
}

/** Subclasses added from other books stay on a class when that class is imported again. */
async function keepSubclassesFromOtherBooks(entities: AnyEntity5e[]): Promise<AnyEntity5e[]> {
  return Promise.all(
    entities.map(async (ent) => {
      if (ent.category !== 'class') return ent;
      const stored = (await db.entities.get(ent.id)) as unknown as Class5e | undefined;
      const extra = (stored?.subclasses || []).filter(
        (old) => !ent.subclasses.some((sc) => copyKey(sc.name, sc.source) === copyKey(old.name, old.source))
      );
      return extra.length > 0 ? { ...ent, subclasses: [...ent.subclasses, ...extra] } : ent;
    })
  );
}

/** Adds subclasses to classes that an earlier import already saved. Returns a warning for those left over. */
async function attachSubclasses(orphans: OrphanSubclass[]): Promise<{ attached: number; warnings: string[] }> {
  let attached = 0;
  const lost = new Map<string, string[]>();
  for (const o of orphans) {
    const stored = (await db.entities.get(slugifyId('cls', o.classSource, o.className))) as unknown as Class5e | undefined;
    if (!stored) {
      const key = `${o.className} from ${getOfficialBookTitle(o.classSource)}`;
      lost.set(key, [...(lost.get(key) || []), o.subclass.name]);
      continue;
    }
    const others = stored.subclasses.filter(
      (sc) => copyKey(sc.name, sc.source) !== copyKey(o.subclass.name, o.subclass.source)
    );
    await db.entities.put(toStoredEntity(enrichClassAutomation({ ...stored, subclasses: [...others, o.subclass] })));
    attached++;
  }
  const warnings = Array.from(lost.entries()).map(
    ([cls, names]) => `Not imported, because the class is missing: ${names.join(', ')}. Import ${cls} first, then this book again.`
  );
  return { attached, warnings };
}

export async function saveGroupedEntitiesAsBooks(
  parsedEntities: AnyEntity5e[],
  origin: InstalledBookRecord['origin'],
  labelPrefix?: string
): Promise<InstalledBookRecord[]> {
  if (parsedEntities.length === 0) return [];
  const entities = await keepSubclassesFromOtherBooks(parsedEntities);
  await db.entities.bulkPut(entities.map(toStoredEntity));

  const bySource = new Map<string, AnyEntity5e[]>();
  for (const ent of entities) {
    const code = ent.source.toUpperCase();
    const list = bySource.get(code) || [];
    list.push(ent);
    bySource.set(code, list);
  }

  const books: InstalledBookRecord[] = [];
  for (const [sourceCode, list] of bySource.entries()) {
    const book: InstalledBookRecord = {
      id: `book-${origin}-${sourceCode.toLowerCase()}`,
      sourceCode,
      title: getOfficialBookTitle(sourceCode, labelPrefix),
      origin,
      edition: detectEdition(sourceCode, origin === 'homebrew'),
      counts: computeCountsByCategory(list),
      totalCount: list.length,
      enabled: true,
      installedAt: Date.now(),
    };
    await saveInstalledBook(book);
    books.push(book);
  }
  return books;
}

export async function download5eToolsMirrorBooks(
  scanned: ScannedMirror,
  selectedSources: string[],
  onProgress?: (msg: string, pct?: number) => void
): Promise<BookImportResult> {
  const clean = scanned.baseUrl.replace(/\/$/, '');
  const upperSet = new Set(selectedSources.map((s) => s.toUpperCase()));
  const merged: Full5eToolsBundle = {};
  let spellSourcesMap: SpellSourcesMap | undefined;

  try {
    onProgress?.('Fetching spells/sources.json (spell class map)...', 5);
    try {
      const sr = await fetch(`${clean}/data/spells/sources.json`);
      if (sr.ok) spellSourcesMap = (await sr.json()) as SpellSourcesMap;
    } catch {
      // optional
    }

    const failed: string[] = [];
    const seen = new Set<string>();
    let done = 0;
    let total = 0;
    const fetchAll = async (urls: string[]): Promise<number> => {
      const fresh = urls.filter((u) => !seen.has(u));
      fresh.forEach((u) => seen.add(u));
      total += fresh.length;
      let loaded = 0;
      for (let i = 0; i < fresh.length; i += 6) {
        const batch = await Promise.all(
          fresh.slice(i, i + 6).map(async (u) => {
            try {
              const res = await fetch(u);
              return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
            } catch {
              return null;
            }
          })
        );
        batch.forEach((json, j) => {
          if (json) {
            mergeBundles(merged, json);
            loaded++;
          } else failed.push(fresh[i + j].split('/').pop()!);
        });
        done += batch.length;
        onProgress?.(`Downloading books (${done} of ${total} files)...`, Math.round((done / total) * 85));
      }
      return loaded;
    };

    const bookFiles = (codes: string[]) => {
      const pick = (index: Record<string, string>, code: string) =>
        index[code] ?? index[Object.keys(index).find((k) => k.toUpperCase() === code.toUpperCase()) ?? ''];
      return codes.flatMap((src) => [
        ...(pick(scanned.bestiaryIndex, src) ? [`${clean}/data/bestiary/${pick(scanned.bestiaryIndex, src)}`] : []),
        ...(pick(scanned.spellsIndex, src) ? [`${clean}/data/spells/${pick(scanned.spellsIndex, src)}`] : []),
      ]);
    };
    // Class files hold every book's version of one class, so all of them are read and then filtered.
    // The other shared files work the same way.
    let loaded = await fetchAll([
      ...bookFiles(selectedSources),
      ...Object.values(scanned.classIndex).map((f) => `${clean}/data/class/${f}`),
      ...['items.json', 'items-base.json', 'feats.json', 'races.json', 'backgrounds.json', 'optionalfeatures.json', 'tables.json'].map(
        (f) => `${clean}/data/${f}`
      ),
    ]);
    if (loaded === 0) {
      return { books: [], totalCount: 0, error: 'The mirror did not return any files (it may be offline or blocked by CORS)' };
    }

    // Creatures copied from a book that was not ticked: read that book for its stats, but do not install it.
    for (let round = 0; round < 4 && loaded > 0; round++) {
      const have = new Set([...(merged.monster || []), ...(merged.spell || [])].map((e) => copyKey(e.name, e.source)));
      const needed = new Set<string>();
      for (const e of [...(merged.monster || []), ...(merged.spell || [])]) {
        const copy = e._copy as Record<string, unknown> | undefined;
        if (copy && !have.has(copyKey(copy.name, copy.source))) needed.add(String(copy.source));
      }
      if (needed.size === 0) break;
      loaded = await fetchAll(bookFiles(Array.from(needed)));
    }

    onProgress?.('Running Deep Automation Parser...', 92);
    const parsed = parseFull5eToolsDataset(merged, {
      baseUrl: clean,
      spellSourcesMap,
      allowedSources: upperSet.size > 0 ? upperSet : undefined,
    });
    const books = await saveGroupedEntitiesAsBooks(parsed.entities, '5etools_mirror', '5e.tools Mirror');
    const subs = await attachSubclasses(parsed.orphanSubclasses);
    const warnings = [...parsed.warnings, ...subs.warnings];
    if (failed.length > 0) warnings.push(`Could not download: ${failed.join(', ')}`);
    onProgress?.(`Imported ${parsed.entities.length + subs.attached} entries from ${books.length} books!`, 100);
    return { books, totalCount: parsed.entities.length + subs.attached, warnings };
  } catch (err) {
    return {
      books: [],
      totalCount: 0,
      error: err instanceof Error ? err.message : 'Could not load books from the mirror (possibly blocked by CORS)',
    };
  }
}

export interface LocalImportFile {
  name: string;
  bytes: Uint8Array;
}

function isBrowserFile(item: File | LocalImportFile): item is File {
  return typeof File !== 'undefined' && item instanceof File;
}

/**
 * Zero-CORS client-side importer for 5e.tools `.json` files, whole `/data` folders, or `.zip` archives!
 */
export async function importLocal5eToolsFiles(
  inputs: File[] | LocalImportFile[],
  onProgress?: (msg: string, pct?: number) => void
): Promise<BookImportResult> {
  const jsonEntries: { name: string; text: string }[] = [];

  try {
    for (const item of inputs) {
      const name = isBrowserFile(item) ? item.webkitRelativePath || item.name : item.name;
      const bytes: Uint8Array = isBrowserFile(item) ? new Uint8Array(await item.arrayBuffer()) : item.bytes;

      if (name.toLowerCase().endsWith('.zip')) {
        onProgress?.(`Extracting ${name}...`, 20);
        const unzipped = unzipSync(bytes);
        for (const [innerPath, content] of Object.entries(unzipped)) {
          if (innerPath.toLowerCase().endsWith('.json') && !innerPath.includes('__MACOSX')) {
            jsonEntries.push({ name: innerPath, text: strFromU8(content) });
          }
        }
      } else if (name.toLowerCase().endsWith('.json')) {
        jsonEntries.push({ name, text: strFromU8(bytes) });
      }
    }

    if (jsonEntries.length === 0) {
      return { books: [], totalCount: 0, error: 'No .json files found in the selected file or folder' };
    }

    let spellSourcesMap: SpellSourcesMap | undefined;
    const merged: Full5eToolsBundle = {};

    // First pass: capture spells/sources.json
    for (const entry of jsonEntries) {
      if (entry.name.toLowerCase().endsWith('sources.json')) {
        try {
          spellSourcesMap = JSON.parse(entry.text) as SpellSourcesMap;
        } catch {
          // ignore
        }
      }
    }

    // Second pass: merge all entity bundles
    for (let i = 0; i < jsonEntries.length; i++) {
      const entry = jsonEntries[i];
      if (entry.name.toLowerCase().endsWith('index.json') || entry.name.toLowerCase().endsWith('sources.json')) {
        continue;
      }
      onProgress?.(`Reading ${entry.name.split('/').pop()}...`, 25 + Math.round((i / jsonEntries.length) * 45));
      try {
        const json = JSON.parse(entry.text) as Record<string, unknown>;
        mergeBundles(merged, json);
      } catch {
        // skip invalid JSON file
      }
    }

    onProgress?.('Processing _copy, Multiattack, Save DC and Auto-Triggers...', 82);
    const parsed = parseFull5eToolsDataset(merged, { spellSourcesMap });
    if (parsed.entities.length === 0 && parsed.orphanSubclasses.length === 0) {
      return {
        books: [],
        totalCount: 0,
        warnings: parsed.warnings,
        error: parsed.warnings[0] || 'No monster / spell / item / feat / class data found in the imported files',
      };
    }

    const books = await saveGroupedEntitiesAsBooks(
      parsed.entities,
      '5etools_local',
      parsed.metaName || '5e.tools Local'
    );
    const subs = await attachSubclasses(parsed.orphanSubclasses);
    const totalCount = parsed.entities.length + subs.attached;
    onProgress?.(`Imported ${totalCount} entries from ${books.length} books!`, 100);
    return { books, totalCount, warnings: [...parsed.warnings, ...subs.warnings] };
  } catch (err) {
    return {
      books: [],
      totalCount: 0,
      error: err instanceof Error ? err.message : 'An error occurred while importing the files',
    };
  }
}

export async function exportCampaignBookPack(sourceCodes?: string[]): Promise<string> {
  const all = await db.entities.toArray();
  const filterSet = sourceCodes && sourceCodes.length > 0 ? new Set(sourceCodes.map((s) => s.toUpperCase())) : null;
  const selected = filterSet ? all.filter((e) => filterSet.has(e.source.toUpperCase())) : all;
  const pack = {
    fileType: 'plutonium-obr-campaign-pack',
    version: '1.2.0',
    exportedAt: Date.now(),
    count: selected.length,
    entities: selected.map(({ searchText: _omit, ...rest }) => rest),
  };
  return JSON.stringify(pack);
}

export async function importCampaignBookPack(jsonText: string): Promise<{ books: InstalledBookRecord[]; totalCount: number }> {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (
    parsed.fileType === 'plutonium-obr-campaign-pack' &&
    Array.isArray(parsed.entities) &&
    parsed.entities.length > 0
  ) {
    const entities = parsed.entities as AnyEntity5e[];
    const books = await saveGroupedEntitiesAsBooks(entities, 'campaign_pack', 'Campaign Pack');
    return { books, totalCount: entities.length };
  }
  const res = parseFull5eToolsDataset(parsed as Full5eToolsBundle);
  if (res.entities.length === 0) {
    throw new Error('No data found in the Campaign Book Pack file');
  }
  const books = await saveGroupedEntitiesAsBooks(res.entities, 'campaign_pack', 'Campaign Pack');
  return { books, totalCount: res.entities.length };
}
