import OBR, { buildImage, buildShape, type Image, type Item } from '@owlbear-rodeo/sdk';
import { findFreePosition } from '../rules/spatialEngine';
import type {
  ActiveAoeTemplate,
  ActorSheet,
  CombatLogEntry,
  CombatState,
  GmCommand,
  MapAuraOrZone,
  OverrideRequest,
  PartyPlayerInfo,
  PendingCheckPrompt,
  PendingMapPlacement,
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
import { findDuplicateActorIds, withActorId, type LiveSessionState } from './liveSync';
import { AOE_TOOL_ID } from './liveAdapter';
import { getHostedTokenUrl, inferImageMime, sizeToGridCells } from './svgTokenGenerator';

const BASE = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

/** Holds a token's own `locked` flag while the game is paused. */
export const PAUSE_LOCK_META_KEY = 'com.plutonium.obr/locked-before-pause';
export const AOE_META_KEY = 'com.plutonium.obr/aoe';
export const PAUSE_MODAL_ID = 'com.plutonium.obr/pause-banner';
export const DICE_POPOVER_ID = 'com.plutonium.obr/dice-toast';

export type LiveBroadcastEvent =
  | { type: 'log'; entry: CombatLogEntry }
  | { type: 'log_update'; entry: CombatLogEntry }
  | { type: 'roll'; roll: VirtualDiceRoll }
  | { type: 'prompt_add'; prompt: PendingCheckPrompt }
  | { type: 'prompt_update'; prompt: PendingCheckPrompt }
  | { type: 'prompt_dismiss'; promptId: string }
  | { type: 'reaction_add'; reaction: ReactionPrompt }
  | { type: 'reaction_resolve'; promptId: string; accept: boolean }
  | { type: 'target_sync'; playerId: string; targetIds: string[] }
  /** `after`: the sender's last saved sheet, which the GM's side must have before it changes anything. */
  | { type: 'gm_command'; command: GmCommand; fromPlayer: boolean; after?: SavedSheet }
  | { type: 'override_add'; request: OverrideRequest }
  | { type: 'override_resolve'; requestId: string; playerId: string; label: string; allowed: boolean }
  | { type: 'placement_start'; request: PendingMapPlacement }
  | { type: 'state_request'; requestId: string; requesterRole: 'GM' | 'PLAYER'; scope: 'LOCAL' | 'REMOTE' }
  | { type: 'state_snapshot'; requestId: string; state: Partial<LiveSessionState> };

export interface LiveBridgeCallbacks {
  /** The user clicked other tokens on the map. */
  onSelection?: (tokenIds: string[]) => void;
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

let onWriteRejected: (reason: string) => void = () => {};

/** Runs a write to the room. If Owlbear refuses it, the user is told and the screen returns to the real values. */
async function writeToRoom(write: () => Promise<unknown>): Promise<boolean> {
  try {
    await write();
    return true;
  } catch (err) {
    const name = err instanceof Error ? err.message : (err as { error?: { message?: string }; name?: string })?.error?.message || (err as { name?: string })?.name;
    console.error('[Plutonium OBR] Owlbear refused a change:', err);
    onWriteRejected(name || 'not allowed');
    return false;
  }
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

let bannerShown: boolean | undefined;

/** Opens or closes the pause banner, once per change. Only the background window may call this. */
export async function syncPauseBannerModal(paused: boolean, role: 'GM' | 'PLAYER'): Promise<void> {
  if (!OBR.isAvailable || bannerShown === paused) return;
  const isFirst = bannerShown === undefined;
  bannerShown = paused;
  if (isFirst && !paused) return;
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
    // Only what the pop-up shows: cutting a whole roll to fit the address would break it.
    const shown = {
      actorName: roll.actorName,
      label: roll.label.slice(0, 120),
      breakdownText: roll.breakdownText.slice(0, 300),
      total: roll.total,
    };
    const encoded = encodeURIComponent(JSON.stringify(shown));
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
  const ok = await writeToRoom(() =>
    OBR.room.setMetadata({
      [ROOM_SETTINGS_KEY]: { ...settings, lockedBeforePause: undefined },
    })
  );
  return { ok };
}

export async function livePersistSceneCombat(meta: SceneCombatMetadata): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  await writeToRoom(() => OBR.scene.setMetadata({ [SCENE_COMBAT_KEY]: meta }));
}

type SheetChange = (current: ActorSheet) => ActorSheet;
const waitingSheets = new Map<string, { fallback: ActorSheet; changes: SheetChange[] }>();
let sheetWriter: Promise<void> | undefined;
/** The last sheet this window saved. */
export interface SavedSheet {
  itemId: string;
  updatedAt: number;
}
let lastSaved: SavedSheet | undefined;

/**
 * Changes one saved sheet. Changes are applied in order to the newest saved copy, one write at a time,
 * so neither a quick second change here nor another window's edit is overwritten.
 */
export function livePatchActor(itemId: string, fallback: ActorSheet, change: SheetChange): Promise<void> {
  if (!OBR.isAvailable) return Promise.resolve();
  const waiting = waitingSheets.get(itemId);
  if (waiting) {
    waiting.fallback = fallback;
    waiting.changes.push(change);
  } else waitingSheets.set(itemId, { fallback, changes: [change] });
  sheetWriter ??= writeWaitingSheets().finally(() => {
    sheetWriter = undefined;
  });
  return sheetWriter;
}

/**
 * Asks the GM's side to change a creature, once this window's own changes are saved.
 * Both sides save whole sheets, so a request sent earlier could undo a use that was just spent.
 */
export async function liveSendGmCommand(command: GmCommand, fromPlayer: boolean): Promise<void> {
  await Promise.resolve();
  if (sheetWriter) {
    await Promise.race([sheetWriter.catch(() => undefined), new Promise((done) => setTimeout(done, 2000))]);
  }
  liveBroadcastEvent({ type: 'gm_command', command, fromPlayer, after: lastSaved });
}

async function writeWaitingSheets(): Promise<void> {
  await Promise.resolve();
  while (waitingSheets.size > 0) {
    if (!(await OBR.scene.isReady())) {
      waitingSheets.clear();
      return;
    }
    const batch = new Map(waitingSheets);
    waitingSheets.clear();
    await writeToRoom(() =>
      OBR.scene.items.updateItems([...batch.keys()], (items) => {
        for (const item of items) {
          const { fallback, changes } = batch.get(item.id)!;
          const saved = decodeActorMetadata(item.metadata[ACTOR_META_KEY]);
          const next = saved
            ? withActorId(changes.reduce((sheet, change) => change(sheet), withActorId(saved, fallback.id)), fallback.id)
            : fallback;
          item.metadata[ACTOR_META_KEY] = encodeActorMetadata(next).payload;
          lastSaved = { itemId: item.id, updatedAt: next.updatedAt };
        }
      })
    );
  }
}

export const livePersistActor = (itemId: string, actor: ActorSheet): Promise<void> =>
  livePatchActor(itemId, actor, () => actor);

/** Saves several actors, normally in one write. */
export async function livePersistActors(entries: { itemId: string; actor: ActorSheet }[]): Promise<void> {
  await Promise.all(entries.map((e) => livePersistActor(e.itemId, e.actor)));
}

export async function liveMoveToken(itemId: string, position: { x: number; y: number }): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  await writeToRoom(() =>
    OBR.scene.items.updateItems([itemId], (items) => {
      for (const item of items) item.position = { x: position.x, y: position.y };
    })
  );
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
  return writeToRoom(() =>
    OBR.scene.items.updateItems([itemId], (items) => {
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
    })
  );
}

export async function liveBindActorToToken(
  itemId: string,
  actor: ActorSheet
): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  const { payload } = encodeActorMetadata(actor);
  await writeToRoom(() =>
    OBR.scene.items.updateItems([itemId], (items) => {
      for (const item of items) {
        item.name = actor.name;
        item.metadata[ACTOR_META_KEY] = payload;
        item.metadata.kind = actor.kind;
        item.metadata.ownerPlayerId = actor.ownerPlayerId;
      }
    })
  );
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
    return { ok: false, ids: [], error: 'Not inside an Owlbear Rodeo room' };
  }
  if (entries.length === 0) {
    return { ok: true, ids: [] };
  }
  try {
    if (!(await OBR.scene.isReady())) {
      return {
        ok: false,
        ids: [],
        error: 'Please open a map (Scene) in Owlbear Rodeo before placing Tokens',
      };
    }

    const [vw, vh, dpi, present] = await Promise.all([
      OBR.viewport.getWidth(),
      OBR.viewport.getHeight(),
      OBR.scene.grid.getDpi(),
      OBR.scene.items.getItems((it) => it.layer === 'CHARACTER' || it.layer === 'MOUNT'),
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

    const occupied = present.map((it) => {
      const sheet = decodeActorMetadata(it.metadata[ACTOR_META_KEY]);
      return { x: it.position.x, y: it.position.y, cells: sheet ? sizeToGridCells(sheet.size) : 1 };
    });
    const builtItems = entries.map(({ actor }, idx) => {
      const img = resolvedImages[idx];
      const gridCells = sizeToGridCells(actor.size);
      const pos = findFreePosition(center, gridCells, occupied, dpi);
      occupied.push({ ...pos, cells: gridCells });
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
          ? `Placed Token ${entries[0].actor.name} on the map!`
          : `Placed ${entries.length} Tokens on the map!`,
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
      await OBR.notification.show(`Could not place the Token: ${message}`, 'ERROR');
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

let pauseLockQueue: Promise<void> = Promise.resolve();

/**
 * Locks player tokens while paused and gives each its own lock state back afterwards.
 * The previous state is kept on the token itself, so any window can restore it.
 * Safe to call repeatedly; calls run one at a time so a quick pause/resume cannot overlap.
 */
export function liveApplyPauseLocks(paused: boolean): Promise<void> {
  const run = pauseLockQueue.then(() => applyPauseLocks(paused));
  pauseLockQueue = run.catch(() => {});
  return run;
}

async function applyPauseLocks(paused: boolean): Promise<void> {
  if (!OBR.isAvailable) return;
  if (!(await OBR.scene.isReady())) return;
  const items = await OBR.scene.items.getItems((it) => {
    const saved = PAUSE_LOCK_META_KEY in it.metadata;
    if (!paused) return saved;
    const isToken = it.layer === 'CHARACTER' || it.layer === 'MOUNT';
    return isToken && !saved && Boolean(it.metadata.ownerPlayerId || it.metadata.kind === 'pc');
  });
  if (items.length === 0) return;

  await OBR.scene.items.updateItems(items.map((it) => it.id), (drafts) => {
    for (const item of drafts) {
      if (paused) {
        item.metadata[PAUSE_LOCK_META_KEY] = item.locked;
        item.locked = true;
      } else {
        item.locked = Boolean(item.metadata[PAUSE_LOCK_META_KEY]);
        delete item.metadata[PAUSE_LOCK_META_KEY];
      }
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

export async function liveBroadcastEvent(
  event: LiveBroadcastEvent,
  destination: 'ALL' | 'LOCAL' | 'REMOTE' = 'ALL'
): Promise<void> {
  if (!OBR.isAvailable) return;
  await OBR.broadcast.sendMessage(BROADCAST_CHANNEL, event, { destination });
}

let toolBeforePlacement: string | undefined;

/** Switches to the AoE tool so the next map click places the pending template. */
export async function liveActivateAoeTool(): Promise<void> {
  if (!OBR.isAvailable) return;
  const active = await OBR.tool.getActiveTool().catch(() => undefined);
  if (active !== AOE_TOOL_ID) toolBeforePlacement = active;
  await OBR.tool.activateTool(AOE_TOOL_ID);
}

/** Returns to the tool that was active before the placement started. */
export async function liveRestoreToolAfterPlacement(): Promise<void> {
  if (!OBR.isAvailable || !toolBeforePlacement) return;
  const previous = toolBeforePlacement;
  toolBeforePlacement = undefined;
  await OBR.tool.activateTool(previous);
}

/** Rewrites only the ID inside each copied token's sheet, keeping any newer changes to it. */
async function persistNewActorIds(newActorIds: Map<string, string>): Promise<void> {
  await OBR.scene.items.updateItems([...newActorIds.keys()], (items) => {
    for (const item of items) {
      const sheet = decodeActorMetadata(item.metadata[ACTOR_META_KEY]);
      if (sheet) {
        item.metadata[ACTOR_META_KEY] = encodeActorMetadata(withActorId(sheet, newActorIds.get(item.id))).payload;
      }
    }
  });
}

export async function startLiveObrBridge(
  cb: LiveBridgeCallbacks,
  options: { isBackground: boolean }
): Promise<() => void> {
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

  if (cb.onSelection) {
    let selected = '';
    unsubs.push(
      OBR.player.onChange((player) => {
        const ids = player.selection || [];
        if (ids.join() === selected) return;
        selected = ids.join();
        if (ids.length > 0) cb.onSelection?.(ids);
      })
    );
  }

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
    const sheets = new Map<string, ActorSheet>();
    for (const it of items) {
      const sheet = decodeActorMetadata(it.metadata[ACTOR_META_KEY]);
      if (sheet) sheets.set(it.id, sheet);
    }
    const newActorIds = findDuplicateActorIds(
      [...sheets].map(([itemId, sheet]) => ({ itemId, actorId: sheet.id })),
      new Map(cachedTokens.map((t) => [t.id, String(t.metadata.actorId ?? '')]))
    );
    for (const it of items) {
      const sheet = sheets.get(it.id);
      const decoded = sheet && withActorId(sheet, newActorIds.get(it.id));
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
    if (newActorIds.size > 0 && options.isBackground && cachedRole === 'GM') {
      await persistNewActorIds(newActorIds).catch((err) =>
        console.error('[Plutonium OBR] could not separate copied tokens:', err)
      );
    }
    await refreshSceneOverlays(cb);
    await syncAuraOverlaysToObr(cachedMapAuras, cachedTokens, gridDpi || 150).catch(() => {});
  };

  onWriteRejected = (reason) => {
    void notifyObrAlert(`Owlbear did not allow that change (${reason}). The real values are shown again.`, 'ERROR');
    hydrateScene().catch(() => {});
    loadRoom().catch(() => {});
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
