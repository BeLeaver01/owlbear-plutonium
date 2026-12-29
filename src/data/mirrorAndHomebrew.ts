import type { AnyEntity5e, HomebrewPack } from '../types/dnd';
import { db, toStoredEntity } from './db';
import { parseFull5eToolsDataset, type Full5eToolsBundle } from './deepParser5e';
import { download5eToolsMirrorBooks, saveGroupedEntitiesAsBooks, scan5eToolsMirror } from './multiBookLoader';

/** Books loaded by the one-click button of the "Blocklist & Mirror" tab. */
const CORE_BOOKS = ['PHB', 'XPHB', 'MM', 'XMM', 'DMG', 'XDMG'];

/** Reads a 5e.tools or homebrew JSON file with the same parser as the Book Shelf. */
export function parse5eToolsJsonBundle(
  json: Record<string, unknown>,
  options: { baseUrl?: string; isHomebrew?: boolean } = {}
): { entities: AnyEntity5e[]; warnings: string[]; metaName?: string; sourceCode?: string; author?: string } {
  const parsed = parseFull5eToolsDataset(json as Full5eToolsBundle, options);
  const warnings = [...parsed.warnings];
  if (parsed.orphanSubclasses.length > 0) {
    const names = parsed.orphanSubclasses.map((o) => `${o.subclass.name} (${o.className})`).join(', ');
    warnings.push(`Not imported, because this file does not contain their class: ${names}. Import it on the Book Shelf after the class.`);
  }
  return {
    entities: parsed.entities,
    warnings,
    metaName: parsed.metaName,
    sourceCode: parsed.sourceCode || (options.isHomebrew ? 'HB' : undefined),
    author: parsed.author,
  };
}

export async function loadFromMirrorUrl(
  baseUrl: string,
  onProgress?: (msg: string) => void
): Promise<{ importedCount: number; warnings?: string[]; error?: string }> {
  const cleanBase = baseUrl.trim().replace(/\/$/, '');
  if (!cleanBase) return { importedCount: 0, error: 'Please enter the URL of a 5e.tools mirror' };

  try {
    let importedCount = 0;
    let warnings: string[] | undefined;
    if (cleanBase.endsWith('.json')) {
      // Pointing directly at a single JSON file also works
      onProgress?.(`Downloading ${cleanBase}...`);
      const res = await fetch(cleanBase);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const parsed = parse5eToolsJsonBundle((await res.json()) as Record<string, unknown>);
      await saveGroupedEntitiesAsBooks(parsed.entities, '5etools_mirror', '5e.tools Mirror');
      importedCount = parsed.entities.length;
      warnings = parsed.warnings;
    } else {
      onProgress?.('Reading the list of books...');
      const scanned = await scan5eToolsMirror(cleanBase);
      const wanted = scanned.sources.filter((s) => CORE_BOOKS.includes(s.toUpperCase()));
      if (scanned.sources.length > 0) {
        const res = await download5eToolsMirrorBooks(scanned, wanted.length > 0 ? wanted : scanned.sources, (msg) => onProgress?.(msg));
        if (res.error) return { importedCount: 0, error: res.error };
        importedCount = res.totalCount;
        warnings = res.warnings;
      }
    }

    if (importedCount === 0) {
      return {
        importedCount: 0,
        warnings,
        error: 'No data found, or the mirror refused access (CORS) — try uploading a JSON file in the Homebrew tab instead',
      };
    }
    await db.mirrors.put({ url: cleanBase, loadedAt: Date.now(), count: importedCount });
    return { importedCount, warnings };
  } catch (err) {
    return {
      importedCount: 0,
      error: `Could not connect to the mirror (${err instanceof Error ? err.message : 'CORS / Network Error'}) — you can use the built-in SRD data or import a JSON file instead`,
    };
  }
}

/** Keeps the ids that earlier versions gave homebrew, so importing a pack again updates it in place. */
function homebrewId(ent: AnyEntity5e): string {
  if (ent.id.startsWith('hb-')) return ent.id;
  const prefix = { monster: 'mon', spell: 'sp', item: 'it' }[ent.category as 'monster' | 'spell' | 'item'];
  return prefix
    ? `hb-${prefix}-${ent.source}-${ent.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    : `hb-${ent.id}`;
}

export async function importHomebrewJsonText(jsonText: string): Promise<HomebrewPack & { warnings: string[] }> {
  const json = JSON.parse(jsonText) as Record<string, unknown>;
  const parsed = parse5eToolsJsonBundle(json, { isHomebrew: true });
  const isExport = Array.isArray(json.entities);
  const entities = isExport ? parsed.entities : parsed.entities.map((e) => ({ ...e, id: homebrewId(e) }));
  if (entities.length === 0) {
    throw new Error(parsed.warnings[0] || 'No monster / spell / item data found in this Homebrew JSON file');
  }
  const pack: HomebrewPack = {
    id: `hb-pack-${Date.now()}`,
    name: parsed.metaName || `Homebrew Pack (${entities.length} items)`,
    sourceCode: parsed.sourceCode || 'HB',
    author: parsed.author,
    entities,
    importedAt: Date.now(),
  };
  await db.homebrew.put(pack);
  await db.entities.bulkPut(entities.map(toStoredEntity));
  return { ...pack, warnings: parsed.warnings };
}
