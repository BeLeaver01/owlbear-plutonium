import OBR from '@owlbear-rodeo/sdk';
import type { ActorSheet, CombatState, RoomSettings } from '../types/dnd';
import {
  ACTOR_META_KEY,
  BROADCAST_CHANNEL,
  COMBAT_STATE_KEY,
  decodeActorMetadata,
  encodeActorMetadata,
  ROOM_SETTINGS_KEY,
} from './metadata';

export function isInsideOwlbearRodeo(): boolean {
  try {
    return window.self !== window.top && OBR.isAvailable;
  } catch {
    return true;
  }
}

const BASE = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;
const ICON_URL = `${BASE}icon.svg`;

const TOKEN_LAYER_FILTER = {
  some: [
    { key: 'layer' as const, value: 'CHARACTER' },
    { key: 'layer' as const, value: 'MOUNT' },
  ],
};

export async function initLiveObrContextMenus(callbacks: {
  onOpenSheet: (tokenId: string) => void;
  onToggleTarget: (tokenId: string) => void;
  onOpenCompendium?: () => void;
  onBindMonster?: (tokenId: string) => void;
  onBindVault?: (tokenId: string) => void;
  onAddToInitiative?: (tokenId: string) => void;
  onOpenPolymorph: (tokenId: string) => void;
}): Promise<void> {
  if (!OBR.isAvailable) return;

  await OBR.contextMenu.create({
    id: 'com.plutonium.obr/menu-sheet',
    icons: [{ icon: ICON_URL, label: 'Plutonium Sheet / HP', filter: TOKEN_LAYER_FILTER }],
    onClick(context) {
      const first = context.items[0];
      if (first) callbacks.onOpenSheet(first.id);
    },
  });

  await OBR.contextMenu.create({
    id: 'com.plutonium.obr/menu-target',
    icons: [{ icon: ICON_URL, label: '🎯 Target', filter: TOKEN_LAYER_FILTER }],
    onClick(context) {
      context.items.forEach((it) => callbacks.onToggleTarget(it.id));
    },
  });

  await OBR.contextMenu.create({
    id: 'com.plutonium.obr/menu-add-init',
    icons: [{ icon: ICON_URL, label: '⚔️ Add to Initiative', filter: { roles: ['GM'], ...TOKEN_LAYER_FILTER } }],
    onClick(context) {
      const first = context.items[0];
      if (first && callbacks.onAddToInitiative) callbacks.onAddToInitiative(first.id);
    },
  });

  await OBR.contextMenu.create({
    id: 'com.plutonium.obr/menu-polymorph',
    icons: [{ icon: ICON_URL, label: 'Polymorph / Wild Shape', filter: { roles: ['GM'], ...TOKEN_LAYER_FILTER } }],
    onClick(context) {
      const first = context.items[0];
      if (first) callbacks.onOpenPolymorph(first.id);
    },
  });

  await OBR.contextMenu.create({
    id: 'com.plutonium.obr/menu-compendium',
    icons: [{ icon: ICON_URL, label: 'Bind Statblock from 5e.tools', filter: { roles: ['GM'], ...TOKEN_LAYER_FILTER } }],
    onClick(context) {
      const first = context.items[0];
      if (first && callbacks.onBindMonster) {
        callbacks.onBindMonster(first.id);
      } else if (callbacks.onOpenCompendium) {
        callbacks.onOpenCompendium();
      }
    },
  });

  await OBR.contextMenu.create({
    id: 'com.plutonium.obr/menu-bind-vault',
    icons: [{ icon: ICON_URL, label: 'Bind character from Vault', filter: { roles: ['GM'], ...TOKEN_LAYER_FILTER } }],
    onClick(context) {
      const first = context.items[0];
      if (first && callbacks.onBindVault) callbacks.onBindVault(first.id);
    },
  });
}

export const AOE_TOOL_ID = 'com.plutonium.obr/tool-aoe';
export const AOE_TOOL_MODE_ID = 'com.plutonium.obr/tool-aoe-place';

export async function registerPlutoniumAoeTool(
  onMapClick: (pos: { x: number; y: number }) => void
): Promise<void> {
  if (!OBR.isAvailable) return;
  try {
    await OBR.tool.create({
      id: AOE_TOOL_ID,
      icons: [
        {
          icon: ICON_URL,
          label: 'Plutonium AoE / Zone Placer',
        },
      ],
      defaultMode: AOE_TOOL_MODE_ID,
    });
    await OBR.tool.createMode({
      id: AOE_TOOL_MODE_ID,
      icons: [
        {
          icon: ICON_URL,
          label: 'Click to place AoE / Zone',
          filter: { activeTools: [AOE_TOOL_ID] },
        },
      ],
      onToolClick(_context, event) {
        onMapClick({ x: event.pointerPosition.x, y: event.pointerPosition.y });
      },
    });
  } catch {
    // ignore if tool API unavailable
  }
}

export async function saveActorToLiveObrItem(itemId: string, actor: ActorSheet): Promise<void> {
  if (!OBR.isAvailable) return;
  const { payload } = encodeActorMetadata(actor);
  await OBR.scene.items.updateItems([itemId], (items) => {
    for (const item of items) {
      item.metadata[ACTOR_META_KEY] = payload;
    }
  });
}

export async function saveSettingsToLiveObrRoom(settings: RoomSettings): Promise<void> {
  if (!OBR.isAvailable) return;
  await OBR.room.setMetadata({ [ROOM_SETTINGS_KEY]: settings });
}

export async function saveCombatToLiveObrRoom(combat: CombatState): Promise<void> {
  if (!OBR.isAvailable) return;
  await OBR.room.setMetadata({ [COMBAT_STATE_KEY]: combat });
}

export async function broadcastLiveObrEvent(event: Record<string, unknown>): Promise<void> {
  if (!OBR.isAvailable) return;
  await OBR.broadcast.sendMessage(BROADCAST_CHANNEL, event, { destination: 'ALL' });
}

export async function readLiveObrActors(): Promise<Map<string, ActorSheet>> {
  const map = new Map<string, ActorSheet>();
  if (!OBR.isAvailable) return map;
  const items = await OBR.scene.items.getItems((it) => it.layer === 'CHARACTER');
  for (const it of items) {
    const decoded = decodeActorMetadata(it.metadata[ACTOR_META_KEY]);
    if (decoded) map.set(it.id, decoded);
  }
  return map;
}
