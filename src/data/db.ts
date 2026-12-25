import Dexie, { type Table } from 'dexie';
import type {
  AnyEntity5e,
  CharacterVaultEntry,
  HomebrewPack,
  JournalEntry,
} from '../types/dnd';
import { ALL_SRD_ENTITIES } from './srd';

export type StoredEntity = AnyEntity5e & {
  searchText: string;
};

export interface MirrorMeta {
  url: string;
  loadedAt: number;
  count: number;
}

class PlutoniumDB extends Dexie {
  entities!: Table<StoredEntity, string>;
  homebrew!: Table<HomebrewPack, string>;
  vault!: Table<CharacterVaultEntry, string>;
  journals!: Table<JournalEntry, string>;
  mirrors!: Table<MirrorMeta, string>;

  constructor() {
    super('PlutoniumOBRDB');
    this.version(1).stores({
      entities: 'id, category, source, edition, name',
      homebrew: 'id, sourceCode, name',
      vault: 'id, name, level, ownerPlayerId, updatedAt',
      journals: 'id, category, sharedWithPlayers, updatedAt',
      mirrors: 'url',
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

let seeded = false;

export async function ensureSeeded(): Promise<void> {
  if (seeded) return;
  try {
    const count = await db.entities.count();
    if (count === 0) {
      await db.entities.bulkPut(ALL_SRD_ENTITIES.map(toStoredEntity));
    }
    const journalCount = await db.journals.count();
    if (journalCount === 0) {
      await db.journals.bulkPut([
        {
          id: 'jrn-starter-1',
          title: 'บันทึกการผจญภัย: ดันเจี้ยนเพลิงแดง',
          category: 'encounter',
          sharedWithPlayers: true,
          updatedAt: Date.now(),
          content:
            'กลุ่มนักผจญภัยเข้าสู่โถงหินใต้ดิน พบ {@creature Goblin Boss} และ {@creature Dire Wolf} กำลังเฝ้าทางเข้าสู่รังของ {@creature Young Red Dragon}!\n\nหากเปิดหีบสมบัติทางทิศเหนืออาจพบ {@creature Mimic} หรือได้รับ {@item Cloak of Protection} และ {@item Potion of Healing}\n\nระวังกับดักเวทมนตร์ {@spell Fireball} ({@dc 15} DEX Save, {@damage 8d6} fire)',
        },
        {
          id: 'jrn-starter-2',
          title: 'กฎย่อ Combat Automation & Pause',
          category: 'handout',
          sharedWithPlayers: true,
          updatedAt: Date.now(),
          content:
            '• กดปุ่ม 🎯 Target บน Token เพื่อเล็งเป้าก่อนโจมตีหรือร่ายเวท\n• เมื่อ {@creature Dire Wolf} กัดโดน จะเด้ง {@dc 13} STR Save อัตโนมัติ\n• ใช้คำสั่ง Avrae ในช่องเต๋าได้ เช่น !r 4d6kh3, !c perception adv -b 1d4, !s dex -dc 15\n• GM สามารถกด Pause เกมเพื่อหยุดผู้เล่นทั้งหมดชั่วคราวได้เหมือน Foundry VTT',
        },
      ]);
    }
    seeded = true;
  } catch {
    // Fallback silently if IndexedDB unavailable in restricted environments
    seeded = true;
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
