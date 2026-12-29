import LZString from 'lz-string';
import type { ActorSheet, CombatState, MapAuraOrZone, RoomSettings } from '../types/dnd';
import { EMPTY_BLOCKLIST } from '../data/blocklist';

export const EXT_ID = 'com.plutonium.obr';
export const ACTOR_META_KEY = `${EXT_ID}/actor`;
export const ROOM_SETTINGS_KEY = `${EXT_ID}/room`;
export const SCENE_COMBAT_KEY = `${EXT_ID}/scene-combat`;
/** @deprecated Use SCENE_COMBAT_KEY for per-map combat state */
export const COMBAT_STATE_KEY = SCENE_COMBAT_KEY;
export const BROADCAST_CHANNEL = `${EXT_ID}/events`;
export const SAFE_METADATA_BYTES = 14 * 1024; // stay safely under OBR 16KB item limit
export const COMPACT_METADATA_TARGET_BYTES = 10 * 1024; // keep loaded PCs under 10KB

/** Owlbear Rodeo enforces a shared 16 KB quota across ALL extensions in Room Metadata */
export const OBR_ROOM_QUOTA_BYTES = 16 * 1024;
export const ROOM_META_WARN_BYTES = 8 * 1024;
export const ROOM_META_HARD_LIMIT_BYTES = 12 * 1024;

export interface SceneCombatMetadata {
  combat: CombatState;
  lockedBeforePause?: Record<string, boolean>;
  mapAuras?: MapAuraOrZone[];
}

export interface MetadataBudgetReport {
  bytes: number;
  quotaBytes: number;
  pct: number;
  status: 'ok' | 'warn' | 'exceeded';
  error?: string;
}

export function measureJsonBytes(data: unknown): number {
  const serialized = JSON.stringify(data ?? null);
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(serialized).length;
  }
  return serialized.length;
}

export function validateRoomMetadataBudget(
  settings: RoomSettings,
  existingRoomBytes = 0
): MetadataBudgetReport {
  // Keep lockedBeforePause in Scene Metadata, not Room Metadata
  const roomOnlySettings = { ...settings, lockedBeforePause: undefined };
  const bytes = existingRoomBytes + measureJsonBytes({ [ROOM_SETTINGS_KEY]: roomOnlySettings });
  const pct = Math.min(100, Math.round((bytes / OBR_ROOM_QUOTA_BYTES) * 100));
  if (bytes > ROOM_META_HARD_LIMIT_BYTES) {
    return {
      bytes,
      quotaBytes: OBR_ROOM_QUOTA_BYTES,
      pct,
      status: 'exceeded',
      error: `Room Metadata exceeds the safe quota (${(bytes / 1024).toFixed(2)} KB / 12 KB max, leaving space for other extensions in the 16 KB room limit)`,
    };
  }
  if (bytes > ROOM_META_WARN_BYTES) {
    return { bytes, quotaBytes: OBR_ROOM_QUOTA_BYTES, pct, status: 'warn' };
  }
  return { bytes, quotaBytes: OBR_ROOM_QUOTA_BYTES, pct, status: 'ok' };
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  ruleset: 'both',
  mirrorUrl: '',
  playerVisibilityMode: 'bar_only',
  metricMode: false,
  streamerMode: false,
  autoTargetOnSelect: true,
  autoRollMultiattack: true,
  turnChimeEnabled: false,
  autoRollNpcSaves: true,
  alertChimeEnabled: true,
  damageMode: 'auto',
  enforceLimits: true,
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

/** Shortens only the texts of imported features. Their rules stay whole. */
const withFeatureText = (rules: ActorSheet['importedRules'], length: number): ActorSheet['importedRules'] =>
  rules?.map((r) => ({
    ...r,
    features: r.features.map((f) => ({
      ...f,
      text: f.text.slice(0, length),
      ...(f.choice?.options ? { choice: { ...f.choice, options: f.choice.options.map((o) => ({ ...o, text: o.text.slice(0, length) })) } } : {}),
    })),
  }));

/**
 * Compresses an ActorSheet using LZ-String Base64 and strips bulky narrative descriptions
 * when payload exceeds 10KB, while preserving 100% of mechanical automation fields
 * (resources, combatToggles, modifiers, resist, autoTriggers, chargesCurrent).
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

  if (byteSize > COMPACT_METADATA_TARGET_BYTES) {
    trimmed = true;
    candidate = {
      ...actor,
      notes: actor.notes?.slice(0, 180),
      actions: actor.actions.map((a) => ({ ...a, description: a.description.slice(0, 100) })),
      spells: actor.spells.map((s) => ({ ...s, description: s.description.slice(0, 60) })),
      feats: actor.feats.map((f) => ({ ...f, description: f.description.slice(0, 60) })),
      optionalFeatures: actor.optionalFeatures?.map((o) => ({ ...o, description: o.description.slice(0, 60) })),
      inventory: actor.inventory.map((i) => ({ ...i, description: i.description?.slice(0, 60) })),
      importedRules: withFeatureText(actor.importedRules, 60),
    };
    compressed = LZString.compressToBase64(JSON.stringify(candidate));
    byteSize = compressed.length;
  }

  if (byteSize > COMPACT_METADATA_TARGET_BYTES) {
    trimmed = true;
    candidate = {
      ...candidate,
      notes: undefined,
      actions: candidate.actions.map((a) => ({ ...a, description: '' })),
      spells: candidate.spells.map((s) => ({ ...s, description: '' })),
      feats: candidate.feats.map((f) => ({ ...f, description: '' })),
      optionalFeatures: candidate.optionalFeatures?.map((o) => ({ ...o, description: '' })),
      inventory: candidate.inventory.map((i) => ({ ...i, description: undefined })),
      importedRules: withFeatureText(candidate.importedRules, 0),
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
