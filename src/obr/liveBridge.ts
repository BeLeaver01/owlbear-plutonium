import OBR, { buildImage, buildShape, type Image, type Item } from '@owlbear-rodeo/sdk';
import type {
  ActiveAoeTemplate,
  ActorSheet,
  CombatLogEntry,
  CombatState,
  MapAuraOrZone,
  PendingCheckPrompt,
  RoomSettings,
  SceneTokenItem,
  VirtualDiceRoll,
} from '../types/dnd';
import {
  ACTOR_META_KEY,
  BROADCAST_CHANNEL,
  decodeActorMetadata,
  DEFAULT_COMBAT_STATE,
  DEFAULT_ROOM_SETTINGS,
  encodeActorMetadata,
  ROOM_SETTINGS_KEY,
  SCENE_COMBAT_KEY,
  type SceneCombatMetadata,
  validateRoomMetadataBudget,
} from './metadata';
import {
  computeTokenOverlayPlan,
  resetLocalOverlayCache,
  syncAuraOverlaysToObr,
  syncLocalOverlaysToObr,
} from './localOverlayRenderer';
import { getHostedTokenUrl, sizeToGridCells } from './svgTokenGenerator';

const BASE = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const AOE_META_KEY = 'com.plutonium.obr/aoe';
export const PAUSE_MODAL_ID = 'com.plutonium.obr/pause-banner';
export const DICE_POPOVER_ID = 'com.plutonium.obr/dice-toast';

export type LiveBroadcastEvent =
  | { type: 'log'; entry: CombatLogEntry }
  | { type: 'roll'; roll: VirtualDiceRoll }
  | { type: 'prompt_add'; prompt: PendingCheckPrompt }
  | { type: 'prompt_update'; prompt: PendingCheckPrompt }
  | { type: 'prompt_dismiss'; promptId: string }
  | { type: 'target_sync'; playerId: string; targetIds: string[] };

export interface LiveBridgeCallbacks {
  onIdentity: (role: 'GM' | 'PLAYER', playerId: string) => void;
  onRoomSettings: (settings: RoomSettings) => void;
  onSceneReady: (ready: boolean) => void;
  onSceneData: (
    tokens: SceneTokenItem[],
    actors: Record<string, ActorSheet>,
    combat: CombatState,
    mapAuras?: MapAuraOrZone[]
  ) => void;
  onBroadcast: (event: LiveBroadcastEvent) => void;
  onOverlayStats: (shapeCount: number, changed: boolean) => void;
}

let cachedRole: 'GM' | 'PLAYER' = 'GM';
let cachedPlayerId = '';
let cachedSettings: RoomSettings = DEFAULT_ROOM_SETTINGS;
let cachedCombat: CombatState = DEFAULT_COMBAT_STATE;
let cachedTokens: SceneTokenItem[] = [];
let cachedActors: Record<string, ActorSheet> = {};
let cachedMapAuras: MapAuraOrZone[] = [];

function obrItemToSceneToken(it: Item): SceneTokenItem {
  const img = it as Image;
  return {
    id: it.id,
    name: it.name,
    imageUrl: img.image?.url || getHostedTokenUrl('default'),
    position: { x: it.position.x, y: it.position.y },
    scale: { x: it.scale.x, y: it.scale.y },
    width: img.image?.width ? Math.min(120, Math.round(img.image.width / 2)) : 58,
    height: img.image?.height ? Math.min(120, Math.round(img.image.height / 2)) : 58,
    layer: it.layer === 'MOUNT' ? 'MOUNT' : 'CHARACTER',
    visible: it.visible,
    locked: it.locked,
    attachedTo: it.attachedTo,
    createdUserId: it.createdUserId,
    metadata: it.metadata,
  };
}

async function refreshSceneOverlays(cb: LiveBridgeCallbacks): Promise<void> {
  const activeTurnTokenId = cachedCombat.order[cachedCombat.turnIndex]?.tokenId;
  const myTargets = cachedCombat.targetsByPlayer[cachedPlayerId] || [];
  const plan = computeTokenOverlayPlan(cachedTokens, cachedActors, {
    role: cachedRole,
    visibilityMode: cachedSettings.playerVisibilityMode,
    activeTurnTokenId,
    myTargets,
  });
  const diff = await syncLocalOverlaysToObr(plan);
  cb.onOverlayStats(diff.totalShapes, diff.changedCount > 0);
}

export async function updateActionBadge(text?: string, color = '#f59e0b'): Promise<void> {
  if (!OBR.isAvailable) return;
  try {
    await OBR.action.setBadgeText(text);
    if (text) await OBR.action.setBadgeBackgroundColor(color);
  } catch {
    // ignore outside live OBR
  }
}

export async function syncPauseBannerModal(paused: boolean, role: 'GM' | 'PLAYER'): Promise<void> {
  if (!OBR.isAvailable) return;
  try {
    if (paused) {
      await OBR.modal.open({
        id: PAUSE_MODAL_ID,
        url: `${BASE}#/pause-banner`,
        fullScreen: true,
        hideBackdrop: true,
        hidePaper: true,
        disablePointerEvents: role === 'GM',
      });
    } else {
      await OBR.modal.close(PAUSE_MODAL_ID);
    }
  } catch {
    // ignore if unavailable
  }
}

export async function openDiceToastOverlay(roll: VirtualDiceRoll): Promise<void> {
  if (!OBR.isAvailable) return;
  try {
    const encoded = encodeURIComponent(JSON.stringify(roll).slice(0, 1800));
    await OBR.popover.open({
      id: DICE_POPOVER_ID,
      url: `${BASE}#/dice-toast?data=${encoded}`,
      width: 440,
      height: 185,
      hidePaper: true,
      disableClickAway: true,
      anchorReference: 'POSITION',
      anchorPosition: { left: Math.round(window.innerWidth / 2), top: window.innerHeight - 20 },
      anchorOrigin: { horizontal: 'CENTER', vertical: 'BOTTOM' },
      transformOrigin: { horizontal: 'CENTER', vertical: 'BOTTOM' },
    });
  } catch {
    // ignore
  }
}

export async function livePersistRoomSettings(
  settings: RoomSettings
): Promise<{ ok: boolean; error?: string }> {
  if (!OBR.isAvailable) return { ok: true };
  const existing = await OBR.room.getMetadata();
  let otherBytes = 0;
  for (const [k, v] of Object.entries(existing)) {
    if (k !== ROOM_SETTINGS_KEY) otherBytes += JSON.stringify({ [k]: v }).length;
  }
  const budget = validateRoomMetadataBudget(settings, otherBytes);
  if (budget.status === 'exceeded') {
    return { ok: false, error: budget.error };
  }
  await OBR.room.setMetadata({
    [ROOM_SETTINGS_KEY]: { ...settings, lockedBeforePause: undefined },
  });
  return { ok: true };
}

export async function livePersistSceneCombat(meta: SceneCombatMetadata): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  await OBR.scene.setMetadata({ [SCENE_COMBAT_KEY]: meta });
}

export async function livePersistActor(itemId: string, actor: ActorSheet): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  const { payload } = encodeActorMetadata(actor);
  await OBR.scene.items.updateItems([itemId], (items) => {
    for (const item of items) {
      item.metadata[ACTOR_META_KEY] = payload;
    }
  });
}

export async function liveSpawnToken(actor: ActorSheet, imageUrl?: string): Promise<string | null> {
  if (!OBR.isAvailable) return null;
  if (!(await OBR.scene.isReady())) return null;
  const dpi = await OBR.scene.grid.getDpi();
  const center = await OBR.viewport.inverseTransformPoint({
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
  });
  const gridCells = sizeToGridCells(actor.size);
  const url = imageUrl || getHostedTokenUrl(actor.type, actor.kind === 'pc');
  const { payload } = encodeActorMetadata(actor);
  const token = buildImage(
    { height: 256, width: 256, mime: 'image/svg+xml', url },
    { dpi: 256 / gridCells, offset: { x: 128, y: 128 } }
  )
    .name(actor.name)
    .position(center)
    .layer('CHARACTER')
    .metadata({ [ACTOR_META_KEY]: payload, kind: actor.kind, ownerPlayerId: actor.ownerPlayerId })
    .build();

  // Keep center scaled nicely to scene DPI
  const scaleFactor = (dpi / 256) * gridCells;
  token.scale = { x: scaleFactor, y: scaleFactor };
  await OBR.scene.items.addItems([token]);
  return token.id;
}

export async function liveApplyPauseLocks(
  paused: boolean,
  tokens: SceneTokenItem[],
  lockedBeforePause: Record<string, boolean>
): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  const ids = paused
    ? tokens.filter((t) => Boolean(t.metadata?.ownerPlayerId || t.metadata?.kind === 'pc')).map((t) => t.id)
    : Object.keys(lockedBeforePause);
  if (ids.length === 0) return;

  await OBR.scene.items.updateItems(ids, (items) => {
    for (const item of items) {
      item.locked = paused ? true : Boolean(lockedBeforePause[item.id]);
    }
  });
}

export async function livePlaceAoeTemplate(tpl: ActiveAoeTemplate): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  const dpi = await OBR.scene.grid.getDpi();
  const radiusPx = Math.max(dpi, (tpl.sizeFt / 5) * dpi);
  const shape = buildShape()
    .id(`plutonium-aoe-${tpl.id}`)
    .shapeType(tpl.shape === 'cube' ? 'RECTANGLE' : 'CIRCLE')
    .position(tpl.origin)
    .width(radiusPx * 2)
    .height(radiusPx * 2)
    .fillColor(tpl.color)
    .fillOpacity(0.24)
    .strokeColor(tpl.color)
    .strokeOpacity(0.85)
    .strokeWidth(4)
    .strokeDash([12, 8])
    .layer('DRAWING')
    .metadata({ [AOE_META_KEY]: true })
    .build();
  await OBR.scene.items.addItems([shape]);
}

export async function liveClearAoeTemplates(): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  const items = await OBR.scene.items.getItems((it) => Boolean(it.metadata[AOE_META_KEY]));
  if (items.length > 0) await OBR.scene.items.deleteItems(items.map((i) => i.id));
}

export async function liveBroadcastEvent(event: LiveBroadcastEvent): Promise<void> {
  if (!OBR.isAvailable) return;
  await OBR.broadcast.sendMessage(BROADCAST_CHANNEL, event, { destination: 'ALL' });
}

export async function startLiveObrBridge(cb: LiveBridgeCallbacks): Promise<() => void> {
  if (!OBR.isAvailable) return () => {};

  const unsubs: (() => void)[] = [];
  cachedRole = await OBR.player.getRole();
  cachedPlayerId = await OBR.player.getId();
  cb.onIdentity(cachedRole, cachedPlayerId);

  const loadRoom = async () => {
    const meta = await OBR.room.getMetadata();
    const s = meta[ROOM_SETTINGS_KEY] as RoomSettings | undefined;
    if (s) {
      cachedSettings = { ...DEFAULT_ROOM_SETTINGS, ...s };
      cb.onRoomSettings(cachedSettings);
      await refreshSceneOverlays(cb);
    }
  };
  await loadRoom();
  unsubs.push(
    OBR.room.onMetadataChange(async (meta) => {
      const s = meta[ROOM_SETTINGS_KEY] as RoomSettings | undefined;
      if (s) {
        cachedSettings = { ...DEFAULT_ROOM_SETTINGS, ...s };
        cb.onRoomSettings(cachedSettings);
        await refreshSceneOverlays(cb);
      }
    })
  );

  const hydrateScene = async () => {
    const ready = await OBR.scene.isReady();
    cb.onSceneReady(ready);
    if (!ready) {
      resetLocalOverlayCache();
      cachedTokens = [];
      cachedActors = {};
      cachedMapAuras = [];
      cb.onSceneData([], {}, DEFAULT_COMBAT_STATE, []);
      return;
    }

    const [items, sceneMeta] = await Promise.all([
      OBR.scene.items.getItems((it) => it.layer === 'CHARACTER' || it.layer === 'MOUNT'),
      OBR.scene.getMetadata(),
    ]);
    const nextActors: Record<string, ActorSheet> = {};
    const nextTokens: SceneTokenItem[] = [];
    for (const it of items) {
      const decoded = decodeActorMetadata(it.metadata[ACTOR_META_KEY]);
      const tok = obrItemToSceneToken(it);
      if (decoded) {
        nextActors[decoded.id] = decoded;
        tok.metadata = { ...tok.metadata, actorId: decoded.id, kind: decoded.kind, ownerPlayerId: decoded.ownerPlayerId };
      }
      nextTokens.push(tok);
    }
    const sm = sceneMeta[SCENE_COMBAT_KEY] as SceneCombatMetadata | undefined;
    cachedCombat = sm?.combat || DEFAULT_COMBAT_STATE;
    cachedMapAuras = sm?.mapAuras || [];
    cachedTokens = nextTokens;
    cachedActors = nextActors;
    cb.onSceneData(nextTokens, nextActors, cachedCombat, cachedMapAuras);
    await refreshSceneOverlays(cb);
  };

  await hydrateScene();
  unsubs.push(OBR.scene.onReadyChange(() => hydrateScene()));
  unsubs.push(OBR.scene.items.onChange(() => hydrateScene()));
  unsubs.push(OBR.scene.onMetadataChange(() => hydrateScene()));

  unsubs.push(
    OBR.broadcast.onMessage(BROADCAST_CHANNEL, (ev) => {
      const data = ev.data as LiveBroadcastEvent;
      if (data && typeof data === 'object' && 'type' in data) {
        cb.onBroadcast(data);
      }
    })
  );

  return () => {
    unsubs.forEach((fn) => fn());
  };
}
