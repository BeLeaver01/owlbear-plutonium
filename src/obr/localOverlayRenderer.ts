import OBR, { buildShape, buildText, type Item } from '@owlbear-rodeo/sdk';
import type { ActorSheet, MapAuraOrZone, PlayerVisibilityMode, SceneTokenItem } from '../types/dnd';
import { getAuraCenter } from '../rules/spatialEngine';
import { getHealthStatusLabel } from './metadata';

export interface TokenOverlayDescriptor {
  tokenId: string;
  signature: string;
  position: { x: number; y: number };
  width: number;
  height: number;
  hpPct: number;
  hpColor: string;
  tempPct: number;
  hpLabel: string;
  visMode: PlayerVisibilityMode;
  showAc: boolean;
  ac: number;
  showCon: boolean;
  conditionLabel: string;
  isActiveTurn: boolean;
  isTargeted: boolean;
}

export interface OverlayDiffResult {
  toAddIds: string[];
  toUpdateIds: string[];
  toDeleteIds: string[];
  totalShapes: number;
  changedCount: number;
}

export function countShapesForDescriptor(d: TokenOverlayDescriptor): number {
  let n = 0;
  if (d.visMode === 'bar_only' || d.visMode === 'full') n += 2; // bg + fill
  if (d.visMode === 'full' && d.tempPct > 0) n += 1;
  if (d.hpLabel) n += 1;
  if (d.showAc) n += 2; // badge + text
  if (d.showCon) n += 1;
  if (d.conditionLabel) n += 1;
  if (d.isActiveTurn) n += 1;
  if (d.isTargeted) n += 1;
  return n;
}

/**
 * Pure computation of local per-client overlay descriptors for every token.
 * Zero OBR SDK side effects — easily unit-tested and diffed before writing.
 */
export function computeTokenOverlayPlan(
  tokens: SceneTokenItem[],
  actors: Record<string, ActorSheet>,
  options: {
    role: 'GM' | 'PLAYER';
    visibilityMode: PlayerVisibilityMode;
    activeTurnTokenId?: string;
    myTargets: string[];
  }
): Record<string, TokenOverlayDescriptor> {
  const plan: Record<string, TokenOverlayDescriptor> = {};
  const isGm = options.role === 'GM';

  for (const tok of tokens) {
    const actorId = tok.metadata?.actorId as string | undefined;
    const actor = actorId ? actors[actorId] : undefined;
    if (!actor) continue;

    const hpInfo = getHealthStatusLabel(actor.hp, actor.maxHp);
    const visMode: PlayerVisibilityMode =
      isGm || actor.kind === 'pc' ? 'full' : options.visibilityMode;
    const tempPct =
      actor.maxHp > 0 ? Math.min(100, Math.round((actor.tempHp / actor.maxHp) * 100)) : 0;

    let hpLabel = '';
    if (visMode === 'full') {
      hpLabel = `${actor.hp}${actor.tempHp > 0 ? `+${actor.tempHp}` : ''}/${actor.maxHp}`;
    } else if (visMode === 'missing_health') {
      hpLabel = actor.hp < actor.maxHp ? `-${actor.maxHp - actor.hp}` : 'Unhurt';
    } else if (visMode === 'status_label') {
      hpLabel = hpInfo.label;
    }

    const showAc = isGm || actor.kind === 'pc';
    const showCon = Boolean(actor.concentratingOn);
    const conditionLabel = actor.conditions.slice(0, 2).map((c) => c.name).join(' • ');
    const isActiveTurn = tok.id === options.activeTurnTokenId;
    const isTargeted = options.myTargets.includes(tok.id);

    const signature = [
      Math.round(tok.position.x),
      Math.round(tok.position.y),
      tok.width,
      tok.height,
      hpInfo.pct,
      hpInfo.color,
      tempPct,
      hpLabel,
      visMode,
      showAc ? actor.ac : 'x',
      showCon ? 1 : 0,
      conditionLabel,
      isActiveTurn ? 1 : 0,
      isTargeted ? 1 : 0,
    ].join('|');

    plan[tok.id] = {
      tokenId: tok.id,
      signature,
      position: { x: tok.position.x, y: tok.position.y },
      width: tok.width,
      height: tok.height,
      hpPct: hpInfo.pct,
      hpColor: hpInfo.color,
      tempPct,
      hpLabel,
      visMode,
      showAc,
      ac: actor.ac,
      showCon,
      conditionLabel,
      isActiveTurn,
      isTargeted,
    };
  }

  return plan;
}

/**
 * Diffs previous vs next overlay plans so unchanged tokens trigger 0 OBR writes.
 */
export function diffOverlayPlans(
  prev: Record<string, TokenOverlayDescriptor>,
  next: Record<string, TokenOverlayDescriptor>
): OverlayDiffResult {
  const toAddIds: string[] = [];
  const toUpdateIds: string[] = [];
  const toDeleteIds: string[] = [];
  let totalShapes = 0;

  for (const [id, desc] of Object.entries(next)) {
    totalShapes += countShapesForDescriptor(desc);
    if (!prev[id]) {
      toAddIds.push(id);
    } else if (prev[id].signature !== desc.signature) {
      toUpdateIds.push(id);
    }
  }
  for (const id of Object.keys(prev)) {
    if (!next[id]) toDeleteIds.push(id);
  }

  return {
    toAddIds,
    toUpdateIds,
    toDeleteIds,
    totalShapes,
    changedCount: toAddIds.length + toUpdateIds.length + toDeleteIds.length,
  };
}

function buildLocalItemsForToken(d: TokenOverlayDescriptor): Item[] {
  const items: Item[] = [];
  const barWidth = Math.max(84, d.width * 1.15);
  const barHeight = 14;
  const bottomY = d.position.y + d.height / 2 + 12;
  const prefix = `plutonium-ovl-${d.tokenId}`;

  const common = (id: string) => ({
    id,
    attachedTo: d.tokenId,
    locked: true,
    disableHit: true,
  });

  if (d.isActiveTurn) {
    const c = common(`${prefix}-turn`);
    items.push(
      buildShape()
        .id(c.id)
        .shapeType('CIRCLE')
        .position(d.position)
        .width(d.width + 22)
        .height(d.height + 22)
        .fillOpacity(0)
        .strokeColor('#38bdf8')
        .strokeOpacity(0.95)
        .strokeWidth(5)
        .attachedTo(c.attachedTo)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .layer('ATTACHMENT')
        .build()
    );
  }

  if (d.isTargeted) {
    const c = common(`${prefix}-target`);
    items.push(
      buildShape()
        .id(c.id)
        .shapeType('RECTANGLE')
        .position({ x: d.position.x - d.width / 2 - 8, y: d.position.y - d.height / 2 - 8 })
        .width(d.width + 16)
        .height(d.height + 16)
        .fillOpacity(0)
        .strokeColor('#f43f5e')
        .strokeOpacity(0.95)
        .strokeWidth(4)
        .strokeDash([10, 6])
        .attachedTo(c.attachedTo)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .layer('ATTACHMENT')
        .build()
    );
  }

  if (d.visMode === 'bar_only' || d.visMode === 'full') {
    const barLeft = d.position.x - barWidth / 2;
    items.push(
      buildShape()
        .id(`${prefix}-hp-bg`)
        .shapeType('RECTANGLE')
        .position({ x: barLeft, y: bottomY })
        .width(barWidth)
        .height(barHeight)
        .fillColor('#0f172a')
        .fillOpacity(0.92)
        .strokeColor('#475569')
        .strokeWidth(2)
        .attachedTo(d.tokenId)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .layer('ATTACHMENT')
        .build()
    );
    const fillW = Math.max(0, (barWidth - 4) * (d.hpPct / 100));
    if (fillW > 0) {
      items.push(
        buildShape()
          .id(`${prefix}-hp-fill`)
          .shapeType('RECTANGLE')
          .position({ x: barLeft + 2, y: bottomY + 2 })
          .width(fillW)
          .height(barHeight - 4)
          .fillColor(d.hpColor)
          .fillOpacity(0.98)
          .strokeWidth(0)
          .attachedTo(d.tokenId)
          .locked(true)
          .disableHit(true)
          .disableAttachmentBehavior(['ROTATION'])
          .layer('ATTACHMENT')
          .build()
      );
    }
    if (d.visMode === 'full' && d.tempPct > 0) {
      const tW = Math.max(2, (barWidth - 4) * (d.tempPct / 100));
      items.push(
        buildShape()
          .id(`${prefix}-temp-fill`)
          .shapeType('RECTANGLE')
          .position({ x: barLeft + 2, y: bottomY + barHeight - 4 })
          .width(tW)
          .height(3)
          .fillColor('#38bdf8')
          .fillOpacity(1)
          .strokeWidth(0)
          .attachedTo(d.tokenId)
          .locked(true)
          .disableHit(true)
          .disableAttachmentBehavior(['ROTATION'])
          .layer('ATTACHMENT')
          .build()
      );
    }
  }

  if (d.hpLabel) {
    items.push(
      buildText()
        .id(`${prefix}-hp-txt`)
        .plainText(d.hpLabel)
        .position({ x: d.position.x - barWidth / 2, y: bottomY + (d.visMode === 'bar_only' || d.visMode === 'full' ? barHeight + 2 : 0) })
        .fontSize(14)
        .fontWeight(700)
        .textAlign('CENTER')
        .fillColor(d.visMode === 'missing_health' ? '#fda4af' : d.visMode === 'status_label' ? d.hpColor : '#f8fafc')
        .strokeColor('#0f172a')
        .strokeWidth(3)
        .attachedTo(d.tokenId)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .layer('ATTACHMENT')
        .build()
    );
  }

  if (d.showAc) {
    const acPos = { x: d.position.x + d.width / 2 - 4, y: d.position.y - d.height / 2 + 4 };
    items.push(
      buildShape()
        .id(`${prefix}-ac-bg`)
        .shapeType('CIRCLE')
        .position(acPos)
        .width(30)
        .height(30)
        .fillColor('#0f172a')
        .fillOpacity(0.95)
        .strokeColor('#38bdf8')
        .strokeWidth(2)
        .attachedTo(d.tokenId)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .layer('ATTACHMENT')
        .build(),
      buildText()
        .id(`${prefix}-ac-txt`)
        .plainText(String(d.ac))
        .position({ x: acPos.x - 14, y: acPos.y - 9 })
        .fontSize(14)
        .fontWeight(800)
        .textAlign('CENTER')
        .fillColor('#7dd3fc')
        .attachedTo(d.tokenId)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .layer('ATTACHMENT')
        .build()
    );
  }

  if (d.showCon) {
    items.push(
      buildText()
        .id(`${prefix}-con`)
        .plainText('CON')
        .position({ x: d.position.x + d.width / 2 - 14, y: d.position.y + d.height / 2 - 12 })
        .fontSize(11)
        .fontWeight(800)
        .fillColor('#a5b4fc')
        .strokeColor('#0f172a')
        .strokeWidth(3)
        .attachedTo(d.tokenId)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .layer('ATTACHMENT')
        .build()
    );
  }

  if (d.conditionLabel) {
    items.push(
      buildText()
        .id(`${prefix}-cond`)
        .plainText(d.conditionLabel)
        .position({ x: d.position.x - barWidth / 2, y: bottomY + barHeight + 18 })
        .fontSize(11)
        .fontWeight(700)
        .textAlign('CENTER')
        .fillColor('#fde047')
        .strokeColor('#0f172a')
        .strokeWidth(3)
        .attachedTo(d.tokenId)
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION'])
        .layer('ATTACHMENT')
        .build()
    );
  }

  return items;
}

const activeIdsByToken = new Map<string, string[]>();
let prevPlanCache: Record<string, TokenOverlayDescriptor> = {};

/**
 * Applies diffed local overlays into OBR.scene.local in batched calls (zero rate-limit impact on room).
 */
export async function syncLocalOverlaysToObr(
  nextPlan: Record<string, TokenOverlayDescriptor>
): Promise<OverlayDiffResult> {
  const diff = diffOverlayPlans(prevPlanCache, nextPlan);
  if (!OBR.isAvailable || diff.changedCount === 0) {
    prevPlanCache = nextPlan;
    return diff;
  }

  const ready = await OBR.scene.isReady();
  if (!ready) return diff;

  const idsToDelete: string[] = [];
  for (const tid of [...diff.toDeleteIds, ...diff.toUpdateIds]) {
    const oldIds = activeIdsByToken.get(tid);
    if (oldIds) idsToDelete.push(...oldIds);
    if (diff.toDeleteIds.includes(tid)) activeIdsByToken.delete(tid);
  }

  const itemsToAdd: Item[] = [];
  for (const tid of [...diff.toAddIds, ...diff.toUpdateIds]) {
    const built = buildLocalItemsForToken(nextPlan[tid]);
    activeIdsByToken.set(tid, built.map((b) => b.id));
    itemsToAdd.push(...built);
  }

  if (idsToDelete.length > 0) {
    await OBR.scene.local.deleteItems(idsToDelete);
  }
  if (itemsToAdd.length > 0) {
    await OBR.scene.local.addItems(itemsToAdd);
  }

  prevPlanCache = nextPlan;
  return diff;
}

export function resetLocalOverlayCache(): void {
  activeIdsByToken.clear();
  prevPlanCache = {};
  activeAuraIds = [];
  prevAuraSig = '';
}

let activeAuraIds: string[] = [];
let prevAuraSig = '';

export interface AuraOverlayDescriptor {
  id: string;
  center: { x: number; y: number };
  radiusPx: number;
  name: string;
  radiusFt: number;
  color: string;
  kind: 'aura' | 'zone';
  attachToTokenId?: string;
}

/**
 * Pure descriptor computation for persistent map auras/zones (zero OBR SDK calls).
 */
export function computeAuraOverlayDescriptors(
  mapAuras: MapAuraOrZone[],
  tokens: SceneTokenItem[],
  gridDpi: number
): AuraOverlayDescriptor[] {
  const dpi = gridDpi > 0 ? gridDpi : 150;
  const descriptors: AuraOverlayDescriptor[] = [];
  for (const aura of mapAuras) {
    const center = getAuraCenter(aura, tokens);
    if (!center) continue;
    const radiusPx = Math.max(24, (aura.radiusFt / 5) * dpi);
    descriptors.push({
      id: aura.id,
      center,
      radiusPx,
      name: aura.name,
      radiusFt: aura.radiusFt,
      color: aura.color,
      kind: aura.kind,
      attachToTokenId:
        aura.kind === 'aura' && tokens.some((t) => t.id === aura.ownerTokenId)
          ? aura.ownerTokenId
          : undefined,
    });
  }
  return descriptors;
}

/**
 * Pure builder producing local OBR overlay shapes & labels for persistent map auras/zones.
 */
export function buildAuraOverlayItems(
  mapAuras: MapAuraOrZone[],
  tokens: SceneTokenItem[],
  gridDpi: number
): Item[] {
  const items: Item[] = [];
  for (const d of computeAuraOverlayDescriptors(mapAuras, tokens, gridDpi)) {
    const idBase = `plutonium-aura-${d.id}`;
    const shapeBuilder = buildShape()
      .id(`${idBase}-ring`)
      .shapeType('CIRCLE')
      .position(d.center)
      .width(d.radiusPx * 2)
      .height(d.radiusPx * 2)
      .fillColor(d.color)
      .fillOpacity(d.kind === 'aura' ? 0.1 : 0.16)
      .strokeColor(d.color)
      .strokeOpacity(0.85)
      .strokeWidth(3)
      .locked(true)
      .disableHit(true)
      .layer('ATTACHMENT');
    if (d.kind === 'zone') {
      shapeBuilder.strokeDash([10, 6]);
    } else if (d.attachToTokenId) {
      shapeBuilder.attachedTo(d.attachToTokenId).disableAttachmentBehavior(['ROTATION']);
    }
    items.push(shapeBuilder.build());
    items.push(
      buildText()
        .id(`${idBase}-lbl`)
        .plainText(`${d.name} (${d.radiusFt} ft)`)
        .position({ x: d.center.x - 80, y: d.center.y - d.radiusPx - 20 })
        .fontSize(12)
        .fontWeight(700)
        .textAlign('CENTER')
        .fillColor(d.color)
        .strokeColor('#0f172a')
        .strokeWidth(3)
        .locked(true)
        .disableHit(true)
        .layer('ATTACHMENT')
        .build()
    );
  }
  return items;
}

export async function syncAuraOverlaysToObr(
  mapAuras: MapAuraOrZone[],
  tokens: SceneTokenItem[],
  gridDpi: number
): Promise<number> {
  const sig = JSON.stringify(
    mapAuras.map((a) => {
      const c = getAuraCenter(a, tokens);
      return [a.id, a.radiusFt, a.kind, a.color, c?.x, c?.y];
    })
  );
  if (!OBR.isAvailable || sig === prevAuraSig) {
    prevAuraSig = sig;
    return activeAuraIds.length;
  }
  const ready = await OBR.scene.isReady();
  if (!ready) return 0;
  if (activeAuraIds.length > 0) {
    await OBR.scene.local.deleteItems(activeAuraIds);
  }
  const items = buildAuraOverlayItems(mapAuras, tokens, gridDpi);
  activeAuraIds = items.map((i) => i.id);
  if (items.length > 0) {
    await OBR.scene.local.addItems(items);
  }
  prevAuraSig = sig;
  return items.length;
}

