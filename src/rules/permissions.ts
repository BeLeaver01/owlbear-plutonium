import type { ActorSheet } from '../types/dnd';

export type ObrRole = 'GM' | 'PLAYER';
export type SheetAccessLevel = 'full' | 'readonly' | 'protected';

export function canUseGmMenu(role: ObrRole): boolean {
  return role === 'GM';
}

export function isActorOwner(
  actor: Pick<ActorSheet, 'kind' | 'ownerPlayerId'>,
  playerId: string
): boolean {
  return actor.kind === 'pc' && Boolean(actor.ownerPlayerId) && actor.ownerPlayerId === playerId;
}

/**
 * Determines whether the current user can mutate HP, stats, inventory, spells, or roll actions for an actor.
 * - GM can always edit/act even while paused.
 * - Players cannot edit/act while game is paused.
 * - Players can only edit/act on PC tokens they own.
 */
export function canEditActor(
  actor: Pick<ActorSheet, 'kind' | 'ownerPlayerId'>,
  role: ObrRole,
  playerId: string,
  paused: boolean
): boolean {
  if (role === 'GM') return true;
  if (paused) return false;
  return isActorOwner(actor, playerId);
}

/**
 * Determines Sheet display access level:
 * - 'full': GM or owning Player
 * - 'readonly': Allied PC owned by another player
 * - 'protected': Enemy/NPC viewed by a Player (hides secret statblock details)
 */
export function getSheetAccessLevel(
  actor: Pick<ActorSheet, 'kind' | 'ownerPlayerId'>,
  role: ObrRole,
  playerId: string
): SheetAccessLevel {
  if (role === 'GM') return 'full';
  if (actor.kind === 'npc') return 'protected';
  return isActorOwner(actor, playerId) ? 'full' : 'readonly';
}
