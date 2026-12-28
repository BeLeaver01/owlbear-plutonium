import OBR, { buildImage, buildShape, type Image, type Item } from '@owlbear-rodeo/sdk';
import type {
  ActiveAoeTemplate,
  ActorSheet,
  CombatLogEntry,
  CombatState,
  MapAuraOrZone,
  PartyPlayerInfo,
  PendingCheckPrompt,
  ReactionPrompt,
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
import { getHostedTokenUrl, inferImageMime, sizeToGridCells } from './svgTokenGenerator';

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
  | { type: 'reaction_add'; reaction: ReactionPrompt }
  | { type: 'reaction_resolve'; promptId: string; accept: boolean }
  | { type: 'target_sync'; playerId: string; targetIds: string[] };

export interface LiveBridgeCallbacks {
  onIdentity: (role: 'GM' | 'PLAYER', playerId: string) => void;
  onPartyChange?: (players: PartyPlayerInfo[]) => void;
  onGridDpiChange?: (dpi: number) => void;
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

export async function notifyObrAlert(
  message: string,
  variant: 'DEFAULT' | 'INFO' | 'WARNING' | 'SUCCESS' | 'ERROR' = 'INFO'
): Promise<void> {
  if (!OBR.isAvailable) return;
  try {
    await OBR.notification.show(message, variant);
  } catch {
    // ignore outside live OBR
  }
}

export async function syncActionBadgeFromState(
  paused: boolean,
  visibleAlertCount: number
): Promise<void> {
  if (paused) {
    await updateActionBadge('⏸', '#f59e0b');
    return;
  }
  if (visibleAlertCount > 0) {
    await updateActionBadge(String(visibleAlertCount), '#ef4444');
    return;
  }
  await updateActionBadge(undefined);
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

export async function liveGetSelectedTokenIds(): Promise<string[]> {
  if (!OBR.isAvailable) return [];
  try {
    const sel = await OBR.player.getSelection();
    return sel || [];
  } catch {
    return [];
  }
}

export async function liveUpdateTokenImage(
  itemId: string,
  preferredUrl: string | undefined,
  fallbackUrl: string,
  gridCells = 1
): Promise<boolean> {
  if (!OBR.isAvailable) return false;
  if (!(await OBR.scene.isReady())) return false;
  const img = await resolveRenderableTokenImage(preferredUrl, fallbackUrl);
  await OBR.scene.items.updateItems([itemId], (items) => {
    for (const item of items) {
      const imageItem = item as Image;
      imageItem.image = {
        width: img.width,
        height: img.height,
        mime: img.mime,
        url: img.url,
      };
      imageItem.grid = {
        dpi: Math.max(1, Math.round(img.width / Math.max(0.5, gridCells))),
        offset: {
          x: Math.round(img.width / 2),
          y: Math.round(img.height / 2),
        },
      };
    }
  });
  return true;
}

export async function liveBindActorToToken(
  itemId: string,
  actor: ActorSheet
): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  const { payload } = encodeActorMetadata(actor);
  await OBR.scene.items.updateItems([itemId], (items) => {
    for (const item of items) {
      item.name = actor.name;
      item.metadata[ACTOR_META_KEY] = payload;
      item.metadata.kind = actor.kind;
      item.metadata.ownerPlayerId = actor.ownerPlayerId;
    }
  });
}

export interface ResolvedTokenImage {
  url: string;
  width: number;
  height: number;
  mime: string;
}

/**
 * Ensures any token URL sent to Owlbear Rodeo is a loadable raster image (PNG/WebP/JPG/GIF).
 * Never passes data: URIs or .svg files (which CanvasKit/Skia fails to decode reliably).
 */
export async function resolveRenderableTokenImage(
  preferredUrl: string | undefined,
  fallbackPngUrl: string
): Promise<ResolvedTokenImage> {
  const fallback: ResolvedTokenImage = {
    url: fallbackPngUrl,
    width: 256,
    height: 256,
    mime: 'image/png',
  };
  if (
    !preferredUrl ||
    preferredUrl.startsWith('data:') ||
    /\.svg(\?.*|#.*)?$/i.test(preferredUrl) ||
    preferredUrl === fallbackPngUrl
  ) {
    return fallback;
  }
  if (typeof window === 'undefined' || typeof window.Image === 'undefined') {
    return fallback;
  }

  return await new Promise<ResolvedTokenImage>((resolve) => {
    const img = new window.Image();
    let settled = false;
    const finish = (res: ResolvedTokenImage) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(res);
    };
    const timer = window.setTimeout(() => finish(fallback), 2500);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish({
          url: preferredUrl,
          width: img.naturalWidth,
          height: img.naturalHeight,
          mime: inferImageMime(preferredUrl),
        });
      } else {
        finish(fallback);
      }
    };
    img.onerror = () => finish(fallback);
    img.src = preferredUrl;
  });
}

export async function liveSpawnTokens(
  entries: { actor: ActorSheet; imageUrl?: string }[]
): Promise<{ ok: boolean; ids: string[]; error?: string }> {
  if (!OBR.isAvailable) {
    return { ok: false, ids: [], error: 'ไม่ได้อยู่ในห้อง Owlbear Rodeo' };
  }
  if (entries.length === 0) {
    return { ok: true, ids: [] };
  }
  try {
    if (!(await OBR.scene.isReady())) {
      return {
        ok: false,
        ids: [],
        error: 'กรุณาเปิดแมพ (Scene) ใน Owlbear Rodeo ก่อนเสก Token',
      };
    }

    const [vw, vh, dpi] = await Promise.all([
      OBR.viewport.getWidth(),
      OBR.viewport.getHeight(),
      OBR.scene.grid.getDpi(),
    ]);
    const center = await OBR.viewport.inverseTransformPoint({
      x: vw / 2,
      y: vh / 2,
    });

    const resolvedImages = await Promise.all(
      entries.map(({ actor, imageUrl }) =>
        resolveRenderableTokenImage(
          imageUrl,
          getHostedTokenUrl(actor.type, actor.kind === 'pc')
        )
      )
    );

    const cols = Math.min(4, entries.length);
    const rows = Math.ceil(entries.length / 4);
    const builtItems = entries.map(({ actor }, idx) => {
      const img = resolvedImages[idx];
      const gridCells = sizeToGridCells(actor.size);
      const stepPx = Math.max(1, gridCells) * dpi;
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const pos = {
        x: Math.round(center.x + (col - (cols - 1) / 2) * stepPx),
        y: Math.round(center.y + (row - (rows - 1) / 2) * stepPx),
      };
      const { payload } = encodeActorMetadata(actor);
      return buildImage(
        {
          width: img.width,
          height: img.height,
          mime: img.mime,
          url: img.url,
        },
        {
          dpi: Math.max(1, Math.round(img.width / gridCells)),
          offset: {
            x: Math.round(img.width / 2),
            y: Math.round(img.height / 2),
          },
        }
      )
        .name(actor.name)
        .plainText(actor.name)
        .position(pos)
        .layer('CHARACTER')
        .metadata({
          [ACTOR_META_KEY]: payload,
          kind: actor.kind,
          ownerPlayerId: actor.ownerPlayerId,
        })
        .build();
    });

    await OBR.scene.items.addItems(builtItems);
    try {
      await OBR.notification.show(
        entries.length === 1
          ? `เสก Token ${entries[0].actor.name} ลงแมพแล้ว!`
          : `เสก Token ${entries.length} ตัวลงแมพแล้ว!`,
        'SUCCESS'
      );
    } catch {
      // ignore if notification API unavailable
    }
    return { ok: true, ids: builtItems.map((i) => i.id) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[Plutonium OBR] liveSpawnTokens failed:', err);
    try {
      await OBR.notification.show(`เสก Token ไม่สำเร็จ: ${message}`, 'ERROR');
    } catch {
      // ignore
    }
    return { ok: false, ids: [], error: message };
  }
}

export async function liveSpawnToken(
  actor: ActorSheet,
  imageUrl?: string
): Promise<string | null> {
  const res = await liveSpawnTokens([{ actor, imageUrl }]);
  return res.ok ? res.ids[0] ?? null : null;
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

  if (cb.onPartyChange) {
    const emitParty = async () => {
      try {
        const [myName, players] = await Promise.all([
          OBR.player.getName().catch(() => 'GM'),
          OBR.party.getPlayers().catch(() => []),
        ]);
        const list: PartyPlayerInfo[] = [
          {
            id: cachedPlayerId,
            name: myName || (cachedRole === 'GM' ? 'GM' : 'Player'),
            role: cachedRole,
            color: cachedRole === 'GM' ? '#f59e0b' : '#38bdf8',
          },
          ...players
            .filter((p) => p.id !== cachedPlayerId)
            .map((p) => ({
              id: p.id,
              name: p.name || 'Player',
              role: p.role,
              color: p.color || '#38bdf8',
            })),
        ];
        cb.onPartyChange?.(list);
      } catch {
        // ignore
      }
    };
    await emitParty();
    try {
      unsubs.push(OBR.party.onChange(() => void emitParty()));
    } catch {
      // ignore
    }
  }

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

    const [items, sceneMeta, gridDpi] = await Promise.all([
      OBR.scene.items.getItems((it) => it.layer === 'CHARACTER' || it.layer === 'MOUNT'),
      OBR.scene.getMetadata(),
      OBR.scene.grid.getDpi().catch(() => 150),
    ]);
    if (typeof gridDpi === 'number' && gridDpi > 0) {
      cb.onGridDpiChange?.(gridDpi);
    }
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
    await syncAuraOverlaysToObr(cachedMapAuras, cachedTokens, gridDpi || 150).catch(() => {});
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
