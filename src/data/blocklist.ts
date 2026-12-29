import type { AnyEntity5e, BlocklistEntry, BlocklistFile, RulesetMode } from '../types/dnd';

export const EMPTY_BLOCKLIST: BlocklistFile = {
  fileType: 'content-blocklist',
  moduleVersion: '2.2.3',
  blocklist: [],
};

export const BLOCK_2024_PRESET: BlocklistFile = {
  fileType: 'content-blocklist',
  moduleVersion: '2.2.3',
  blocklist: [
    { displayName: '*', hash: '*', category: '*', source: 'XDMG' },
    { displayName: '*', hash: '*', category: '*', source: 'XScreen' },
    { displayName: '*', hash: '*', category: '*', source: 'XMM' },
    { displayName: '*', hash: '*', category: '*', source: 'XPHB' },
  ],
};

export const BLOCK_2014_PRESET: BlocklistFile = {
  fileType: 'content-blocklist',
  moduleVersion: '2.2.3',
  blocklist: [
    { displayName: '*', hash: '*', category: '*', source: 'PHB' },
    { displayName: '*', hash: '*', category: '*', source: 'MM' },
    { displayName: '*', hash: '*', category: '*', source: 'DMG' },
  ],
};

function matchesWildcard(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  return pattern.toLowerCase() === value.toLowerCase();
}

export function isEntityBlocked(
  entity: Pick<AnyEntity5e, 'name' | 'source' | 'category' | 'edition' | 'id'>,
  blocklist: BlocklistFile,
  ruleset: RulesetMode = 'both'
): boolean {
  if (ruleset === '2014' && entity.edition === '2024') return true;
  if (ruleset === '2024' && entity.edition === '2014') return true;

  for (const entry of blocklist.blocklist) {
    const sourceMatch = matchesWildcard(entry.source, entity.source);
    const catMatch = matchesWildcard(entry.category, entity.category);
    const nameMatch = matchesWildcard(entry.displayName, entity.name);
    const hashMatch = matchesWildcard(entry.hash, entity.id);
    if (sourceMatch && catMatch && (nameMatch || (entry.hash !== '*' && hashMatch))) {
      return true;
    }
  }
  return false;
}

export function filterEntitiesByRulesAndBlocklist<T extends AnyEntity5e>(
  entities: T[],
  blocklist: BlocklistFile,
  ruleset: RulesetMode
): T[] {
  return entities.filter((e) => !isEntityBlocked(e, blocklist, ruleset));
}

export function addBlocklistRule(file: BlocklistFile, rule: BlocklistEntry): BlocklistFile {
  const exists = file.blocklist.some(
    (b) =>
      b.source === rule.source &&
      b.category === rule.category &&
      b.displayName === rule.displayName &&
      b.hash === rule.hash
  );
  if (exists) return file;
  return {
    ...file,
    blocklist: [...file.blocklist, rule],
  };
}

export function removeBlocklistRule(file: BlocklistFile, index: number): BlocklistFile {
  return {
    ...file,
    blocklist: file.blocklist.filter((_, i) => i !== index),
  };
}

export function parseBlocklistJson(jsonText: string): BlocklistFile {
  const parsed = JSON.parse(jsonText);
  if (
    !parsed ||
    parsed.fileType !== 'content-blocklist' ||
    !Array.isArray(parsed.blocklist)
  ) {
    throw new Error('The file does not match the Plutonium content-blocklist.json format');
  }
  return {
    fileType: 'content-blocklist',
    moduleVersion: String(parsed.moduleVersion || '2.2.3'),
    blocklist: parsed.blocklist.map((b: Record<string, unknown>) => ({
      displayName: String(b.displayName ?? '*'),
      hash: String(b.hash ?? '*'),
      category: String(b.category ?? '*'),
      source: String(b.source ?? '*'),
    })),
  };
}

export function serializeBlocklistJson(file: BlocklistFile): string {
  return JSON.stringify(file, null, 2);
}
