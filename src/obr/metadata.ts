import LZString from 'lz-string';
import type { ActorSheet, CombatState, RoomSettings } from '../types/dnd';
import { EMPTY_BLOCKLIST } from '../data/blocklist';

export const EXT_ID = 'com.plutonium.obr';
export const ACTOR_META_KEY = `${EXT_ID}/actor`;
export const ROOM_SETTINGS_KEY = `${EXT_ID}/settings`;
export const COMBAT_STATE_KEY = `${EXT_ID}/combat`;
export const BROADCAST_CHANNEL = `${EXT_ID}/events`;
export const SAFE_METADATA_BYTES = 14 * 1024; // stay safely under OBR 16KB limit

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  ruleset: 'both',
  mirrorUrl: '',
  playerVisibilityMode: 'bar_only',
  metricMode: false,
  streamerMode: false,
  autoTargetOnSelect: true,
  autoRollMultiattack: true,
  paused: false,
  blocklist: EMPTY_BLOCKLIST,
};

export const DEFAULT_COMBAT_STATE: CombatState = {
  active: true,
  round: 1,
  turnIndex: 0,
  order: [],
  targetsByPlayer: {},
};

export interface CompressedMetaPayload {
  v: 1;
  lz: string;
}

/**
 * Compresses an ActorSheet using LZ-String UTF16 and strips bulky narrative descriptions
 * if needed so the serialized payload always stays safely under Owlbear Rodeo's ~16KB limit.
 */
export function encodeActorMetadata(actor: ActorSheet): {
  payload: CompressedMetaPayload;
  byteSize: number;
  trimmed: boolean;
} {
  let trimmed = false;
  let candidate: ActorSheet = actor;
  let compressed = LZString.compressToBase64(JSON.stringify(candidate));
  let byteSize = compressed.length;

  if (byteSize > SAFE_METADATA_BYTES) {
    trimmed = true;
    candidate = {
      ...actor,
      notes: actor.notes?.slice(0, 300),
      actions: actor.actions.map((a) => ({ ...a, description: a.description.slice(0, 140) })),
      spells: actor.spells.map((s) => ({ ...s, description: s.description.slice(0, 100) })),
      feats: actor.feats.map((f) => ({ ...f, description: f.description.slice(0, 100) })),
      inventory: actor.inventory.map((i) => ({ ...i, description: i.description?.slice(0, 80) })),
    };
    compressed = LZString.compressToBase64(JSON.stringify(candidate));
    byteSize = compressed.length;
  }

  return {
    payload: { v: 1, lz: compressed },
    byteSize,
    trimmed,
  };
}

export function decodeActorMetadata(raw: unknown): ActorSheet | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.lz === 'string') {
    const json = LZString.decompressFromBase64(obj.lz);
    if (!json) return null;
    try {
      return JSON.parse(json) as ActorSheet;
    } catch {
      return null;
    }
  }
  if (obj.id && obj.name && obj.abilities) {
    return obj as unknown as ActorSheet;
  }
  return null;
}

export function getHealthStatusLabel(hp: number, maxHp: number): {
  label: string;
  color: string;
  pct: number;
} {
  const pct = maxHp > 0 ? Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100))) : 0;
  if (hp <= 0) return { label: 'Defeated', color: '#64748b', pct: 0 };
  if (pct <= 25) return { label: 'Critical', color: '#ef4444', pct };
  if (pct <= 50) return { label: 'Bloodied', color: '#f97316', pct };
  if (pct < 100) return { label: 'Injured', color: '#eab308', pct };
  return { label: 'Healthy', color: '#22c55e', pct: 100 };
}
