import Dexie, { type Table } from 'dexie';
import type {
  AnyEntity5e,
  CampaignBackupFile,
  CharacterVaultEntry,
  EntityCategory,
  HomebrewPack,
  InstalledBookRecord,
  JournalEntry,
  RoomSettings,
  SavedEncounter, Spell5e } from '../types/dnd';
import { ALL_SRD_ENTITIES } from './srd';

export type StoredEntity = AnyEntity5e & {
  searchText: string;
};

export interface MirrorMeta {
  url: string;
  loadedAt: number;
  count: number;
}

import {
  enrichClassAutomation,
  enrichFeatAutomation,
  enrichMagicItemAutomation,
  enrichOptionalFeatureAutomation,
  enrichSpeciesAutomation,
  enrichSpellAutomation,
} from './automationParsers';
import { detectEdition } from './deepParser5e';
import { getOfficialBookTitle } from './sourceRegistry';

const STARTER_SEED_VERSION = 'starter_v2.1.0-en';

class PlutoniumDB extends Dexie {
  entities!: Table<StoredEntity, string>;
  homebrew!: Table<HomebrewPack, string>;
  vault!: Table<CharacterVaultEntry, string>;
  journals!: Table<JournalEntry, string>;
  mirrors!: Table<MirrorMeta, string>;
  books!: Table<InstalledBookRecord, string>;
  meta!: Table<{ key: string; value: string }, string>;
  encounters!: Table<SavedEncounter, string>;

  constructor() {
    super('PlutoniumOBRDB');
    this.version(1).stores({
      entities: 'id, category, source, edition, name',
      homebrew: 'id, sourceCode, name',
      vault: 'id, name, level, ownerPlayerId, updatedAt',
      journals: 'id, category, sharedWithPlayers, updatedAt',
      mirrors: 'url',
    });
    this.version(2).stores({
      entities: 'id, category, source, edition, name',
      homebrew: 'id, sourceCode, name',
      vault: 'id, name, level, ownerPlayerId, updatedAt',
      journals: 'id, category, sharedWithPlayers, updatedAt',
      mirrors: 'url',
      books: 'id, sourceCode, origin, enabled',
    });
    this.version(3).stores({
      entities: 'id, category, source, edition, name',
      homebrew: 'id, sourceCode, name',
      vault: 'id, name, level, ownerPlayerId, updatedAt',
      journals: 'id, category, sharedWithPlayers, updatedAt',
      mirrors: 'url',
      books: 'id, sourceCode, origin, enabled',
      meta: 'key',
    });
    this.version(4).stores({
      entities: 'id, category, source, edition, name',
      homebrew: 'id, sourceCode, name',
      vault: 'id, name, level, ownerPlayerId, updatedAt',
      journals: 'id, category, sharedWithPlayers, updatedAt',
      mirrors: 'url',
      books: 'id, sourceCode, origin, enabled',
      meta: 'key',
      encounters: 'id, name, updatedAt',
    });
  }
}

export const db = new PlutoniumDB();

export function toStoredEntity(entity: AnyEntity5e): StoredEntity {
  return {
    ...entity,
    searchText: `${entity.name} ${entity.source} ${entity.category} ${entity.edition}`.toLowerCase(),
  } as StoredEntity;
}

export function computeCountsByCategory(
  entities: Pick<AnyEntity5e, 'category'>[]
): Partial<Record<EntityCategory, number>> {
  const counts: Partial<Record<EntityCategory, number>> = {};
  for (const e of entities) {
    counts[e.category] = (counts[e.category] || 0) + 1;
  }
  return counts;
}

/** Finds installed spells by name (exact, any letter case). Returns an empty list when nothing is installed. */
export async function findSpellsByName(names: string[] | undefined): Promise<Spell5e[]> {
  if (!names || names.length === 0) return [];
  try {
    const rows = await db.entities
      .where('name')
      .anyOfIgnoreCase(names)
      .filter((e) => e.category === 'spell')
      .toArray();
    return rows as unknown as Spell5e[];
  } catch {
    return [];
  }
}

let seeded = false;

export async function ensureSeeded(): Promise<void> {
  if (seeded) return;
  try {
    const count = await db.entities.count();
    const versionRow = await db.meta.get('starterSeedVersion');
    if (count === 0 || versionRow?.value !== STARTER_SEED_VERSION) {
      // Upsert updated Starter SRD v1.3.0 without touching user-installed Open5e/5e.tools books
      await db.entities.bulkPut(ALL_SRD_ENTITIES.map(toStoredEntity));
      const starterCounts = computeCountsByCategory(ALL_SRD_ENTITIES);
      await db.books.put({
        id: 'book-starter-srd',
        sourceCode: 'STARTER-SRD',
        title: 'Plutonium Starter SRD (2014 + 2024)',
        origin: 'srd',
        license: 'CC-BY-4.0',
        edition: '2024',
        counts: starterCounts,
        totalCount: ALL_SRD_ENTITIES.length,
        enabled: true,
        installedAt: Date.now(),
      });
      await db.meta.put({ key: 'starterSeedVersion', value: STARTER_SEED_VERSION });
    }
    const journalCount = await db.journals.count();
    if (journalCount === 0) {
      await db.journals.bulkPut([
        {
          id: 'jrn-starter-1',
          title: 'Adventure Log: The Crimson Flame Dungeon',
          category: 'encounter',
          sharedWithPlayers: true,
          updatedAt: Date.now(),
          content:
            'The party enters an underground stone hall and finds a {@creature Goblin Boss} and a {@creature Dire Wolf} guarding the entrance to the lair of a {@creature Young Red Dragon}!\n\nOpening the treasure chest to the north may reveal a {@creature Mimic}, or yield a {@item Cloak of Protection} and a {@item Potion of Healing}\n\nBeware the {@spell Fireball} magic trap ({@dc 15} DEX Save, {@damage 8d6} fire)',
        },
        {
          id: 'jrn-starter-2',
          title: 'Quick Rules: Book Shelf & Combat Automation',
          category: 'handout',
          sharedWithPlayers: true,
          updatedAt: Date.now(),
          content:
            '• Open the Book Shelf tab to install the Full SRD 5.1 (322 monsters / 319 spells / 292 items) + 16 more Open5e books in 1 click\n• Press "Re-Parse Installed Books" to upgrade automation for older Species/Feats/Magic Items without downloading them again\n• You can use Avrae commands in the dice box, such as !r 4d6kh3, !c perception adv -b 1d4, !s dex -dc 15\n• The GM can press Pause to freeze all players temporarily, just like Foundry VTT',
        },
      ]);
    }
    seeded = true;
  } catch {
    seeded = true;
  }
}

export async function reparseInstalledBooks(): Promise<{ scanned: number; upgraded: number }> {
  await ensureSeeded();
  const targets = await db.entities
    .filter(
      (e) =>
        e.category === 'race' ||
        e.category === 'feat' ||
        e.category === 'item' ||
        e.category === 'spell' ||
        e.category === 'class' ||
        e.category === 'optionalfeature'
    )
    .toArray();

  const updated: StoredEntity[] = [];
  for (const row of targets) {
    const before = JSON.stringify(row);
    let next: AnyEntity5e = row;
    if (row.category === 'race') {
      next = enrichSpeciesAutomation(row);
    } else if (row.category === 'feat') {
      next = enrichFeatAutomation(row);
    } else if (row.category === 'item') {
      next = enrichMagicItemAutomation(row);
    } else if (row.category === 'spell') {
      next = enrichSpellAutomation(row);
    } else if (row.category === 'class') {
      next = enrichClassAutomation(row);
    } else if (row.category === 'optionalfeature') {
      next = enrichOptionalFeatureAutomation(row);
    }
    const stored = toStoredEntity(next);
    if (JSON.stringify(stored) !== before) {
      updated.push(stored);
    }
  }

  if (updated.length > 0) {
    await db.entities.bulkPut(updated);
  }

  // Also refresh official book titles and 2014/2024 editions for previously imported 5e.tools/campaign packs
  const books = await db.books.toArray();
  for (const b of books) {
    if (b.origin === '5etools_mirror' || b.origin === '5etools_local' || b.origin === 'campaign_pack') {
      const nextTitle = getOfficialBookTitle(b.sourceCode);
      const nextEdition = detectEdition(b.sourceCode);
      if (b.title !== nextTitle || b.edition !== nextEdition) {
        await db.books.update(b.id, { title: nextTitle, edition: nextEdition });
      }
    }
  }

  return { scanned: targets.length, upgraded: updated.length };
}

export async function listInstalledBooks(): Promise<InstalledBookRecord[]> {
  try {
    await ensureSeeded();
    return await db.books.toArray();
  } catch {
    return [];
  }
}

export async function saveInstalledBook(book: InstalledBookRecord): Promise<void> {
  await db.books.put(book);
}

export async function toggleBookEnabled(id: string, enabled: boolean): Promise<void> {
  await db.books.update(id, { enabled });
}

export async function uninstallBookBySource(sourceCode: string, bookId?: string): Promise<number> {
  const lower = sourceCode.toLowerCase();
  const toDelete = await db.entities
    .filter((e) => e.source.toLowerCase() === lower)
    .primaryKeys();
  if (toDelete.length > 0) {
    await db.entities.bulkDelete(toDelete as string[]);
  }
  if (bookId) {
    await db.books.delete(bookId);
  } else {
    const matches = await db.books
      .filter((b) => b.sourceCode.toLowerCase() === lower)
      .primaryKeys();
    if (matches.length > 0) await db.books.bulkDelete(matches as string[]);
  }
  return toDelete.length;
}

export async function getDisabledSourceCodes(): Promise<Set<string>> {
  try {
    const books = await db.books.toArray();
    const disabled = new Set<string>();
    for (const b of books) {
      if (!b.enabled) {
        if (b.sourceCode === 'STARTER-SRD') {
          ['PHB', 'MM', 'DMG', 'XPHB', 'XMM', 'XDMG'].forEach((c) => disabled.add(c.toLowerCase()));
        } else {
          disabled.add(b.sourceCode.toLowerCase());
        }
      }
    }
    return disabled;
  } catch {
    return new Set();
  }
}

export async function saveCharacterToVault(entry: CharacterVaultEntry): Promise<void> {
  await db.vault.put(entry);
}

export async function deleteCharacterFromVault(id: string): Promise<void> {
  await db.vault.delete(id);
}

export async function listVaultCharacters(): Promise<CharacterVaultEntry[]> {
  try {
    return await db.vault.orderBy('updatedAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function saveJournal(entry: JournalEntry): Promise<void> {
  await db.journals.put(entry);
}

export async function deleteJournal(id: string): Promise<void> {
  await db.journals.delete(id);
}

export async function listJournals(): Promise<JournalEntry[]> {
  try {
    return await db.journals.orderBy('updatedAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function deduplicateEntities(): Promise<number> {
  const all = await db.entities.toArray();
  const seen = new Map<string, string>();
  const toDelete: string[] = [];
  for (const item of all) {
    const key = `${item.category}:${item.name.toLowerCase()}:${item.source.toLowerCase()}`;
    if (seen.has(key)) {
      toDelete.push(item.id);
    } else {
      seen.set(key, item.id);
    }
  }
  if (toDelete.length > 0) {
    await db.entities.bulkDelete(toDelete);
  }
  return toDelete.length;
}

export async function saveEncounter(enc: SavedEncounter): Promise<void> {
  await db.encounters.put(enc);
}

export async function deleteEncounter(id: string): Promise<void> {
  await db.encounters.delete(id);
}

export async function listEncounters(): Promise<SavedEncounter[]> {
  try {
    return await db.encounters.orderBy('updatedAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function exportCampaignBackup(
  settings?: Partial<RoomSettings>
): Promise<CampaignBackupFile> {
  const [vault, encounters, journals] = await Promise.all([
    listVaultCharacters(),
    listEncounters(),
    listJournals(),
  ]);
  return {
    schemaVersion: 2,
    exportedAt: Date.now(),
    vault,
    encounters,
    journals,
    settings,
  };
}

export async function importCampaignBackup(
  file: CampaignBackupFile
): Promise<{
  vaultCount: number;
  encounterCount: number;
  journalCount: number;
  settings?: Partial<RoomSettings>;
}> {
  if (!file || typeof file !== 'object') {
    throw new Error('Invalid Campaign Backup file');
  }
  const vault = Array.isArray(file.vault) ? file.vault : [];
  const encounters = Array.isArray(file.encounters) ? file.encounters : [];
  const journals = Array.isArray(file.journals) ? file.journals : [];

  if (vault.length > 0) await db.vault.bulkPut(vault);
  if (encounters.length > 0) await db.encounters.bulkPut(encounters);
  if (journals.length > 0) await db.journals.bulkPut(journals);

  return {
    vaultCount: vault.length,
    encounterCount: encounters.length,
    journalCount: journals.length,
    settings: file.settings,
  };
}
