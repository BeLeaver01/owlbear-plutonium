import { unzipSync, strFromU8 } from 'fflate';
import type { AnyEntity5e, InstalledBookRecord } from '../types/dnd';
import { computeCountsByCategory, db, saveInstalledBook, toStoredEntity } from './db';
import {
  detectEdition,
  parseFull5eToolsDataset,
  type Full5eToolsBundle,
  type SpellSourcesMap,
} from './deepParser5e';
import { getOfficialBookTitle } from './sourceRegistry';

export interface ScannedMirror {
  baseUrl: string;
  bestiaryIndex: Record<string, string>;
  spellsIndex: Record<string, string>;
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
      ...Object.keys(classIndex),
      ...bookIds,
    ])
  ).sort();

  return { baseUrl: clean, bestiaryIndex, spellsIndex, classIndex, sources };
}

function mergeBundles(target: Full5eToolsBundle, incoming: Record<string, unknown>): void {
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

async function saveGroupedEntitiesAsBooks(
  entities: AnyEntity5e[],
  origin: InstalledBookRecord['origin'],
  labelPrefix?: string
): Promise<InstalledBookRecord[]> {
  if (entities.length === 0) return [];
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
): Promise<{ books: InstalledBookRecord[]; totalCount: number; error?: string }> {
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

    const urls: string[] = [];
    for (const src of selectedSources) {
      if (scanned.bestiaryIndex[src]) urls.push(`${clean}/data/bestiary/${scanned.bestiaryIndex[src]}`);
      if (scanned.spellsIndex[src]) urls.push(`${clean}/data/spells/${scanned.spellsIndex[src]}`);
      if (scanned.classIndex[src]) urls.push(`${clean}/data/class/${scanned.classIndex[src]}`);
    }
    // Shared single-file categories (filtered to selectedSources)
    for (const shared of ['items.json', 'items-base.json', 'feats.json', 'races.json', 'backgrounds.json', 'optionalfeatures.json', 'tables.json']) {
      urls.push(`${clean}/data/${shared}`);
    }

    for (let i = 0; i < urls.length; i++) {
      const u = urls[i];
      onProgress?.(`Downloading ${u.split('/').pop()}...`, Math.round(((i + 1) / urls.length) * 85));
      try {
        const res = await fetch(u);
        if (!res.ok) continue;
        const json = (await res.json()) as Record<string, unknown>;
        mergeBundles(merged, json);
      } catch {
        // skip unreachable optional file
      }
    }

    onProgress?.('Running Deep Automation Parser...', 92);
    const parsed = parseFull5eToolsDataset(merged, {
      baseUrl: clean,
      spellSourcesMap,
      allowedSources: upperSet.size > 0 ? upperSet : undefined,
    });
    const books = await saveGroupedEntitiesAsBooks(parsed.entities, '5etools_mirror', '5e.tools Mirror');
    onProgress?.(`Imported ${parsed.entities.length} entries from ${books.length} books!`, 100);
    return { books, totalCount: parsed.entities.length };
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
): Promise<{ books: InstalledBookRecord[]; totalCount: number; error?: string }> {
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
    if (parsed.entities.length === 0) {
      return {
        books: [],
        totalCount: 0,
        error: 'No monster / spell / item / feat / class data found in the imported files',
      };
    }

    const books = await saveGroupedEntitiesAsBooks(
      parsed.entities,
      '5etools_local',
      parsed.metaName || '5e.tools Local'
    );
    onProgress?.(`Imported ${parsed.entities.length} entries from ${books.length} books!`, 100);
    return { books, totalCount: parsed.entities.length };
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
