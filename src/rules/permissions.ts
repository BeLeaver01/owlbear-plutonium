import type {
  ActorSheet,
  PendingCheckPrompt,
  ReactionPrompt,
  SceneTokenItem,
} from '../types/dnd';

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

/**
 * Strict Per-Player Pending Prompt visibility:
 * - GM sees all unresolved prompts with all targets.
 * - PLAYER sees only unresolved prompts containing at least one token owned by playerId,
 *   and ONLY their own target rows inside each prompt.
 */
export function getVisiblePendingPrompts(
  prompts: PendingCheckPrompt[],
  tokens: SceneTokenItem[],
  actors: Record<string, ActorSheet>,
  role: ObrRole,
  playerId: string
): PendingCheckPrompt[] {
  const unresolved = prompts.filter((p) => !p.resolved);
  if (role === 'GM') return unresolved;

  const result: PendingCheckPrompt[] = [];
  for (const prompt of unresolved) {
    const ownedTargets = prompt.targets.filter((t) => {
      const tok = tokens.find((tk) => tk.id === t.tokenId);
      const actorId = (tok?.metadata?.actorId as string | undefined) || t.tokenId;
      const actor = actors[actorId];
      return actor ? isActorOwner(actor, playerId) : false;
    });
    if (ownedTargets.length > 0) {
      result.push({ ...prompt, targets: ownedTargets });
    }
  }
  return result;
}

/**
 * Strict Per-Player Reaction Prompt visibility:
 * - GM sees all unresolved reactions.
 * - PLAYER sees only reactions belonging to PC tokens they own.
 */
export function getVisiblePendingReactions(
  reactions: ReactionPrompt[],
  actors: Record<string, ActorSheet>,
  role: ObrRole,
  playerId: string
): ReactionPrompt[] {
  const unresolved = reactions.filter((r) => !r.resolved);
  if (role === 'GM') return unresolved;
  return unresolved.filter((r) => {
    const actor = actors[r.actorId];
    return actor ? isActorOwner(actor, playerId) : false;
  });
}

/**
 * Hides DC values from prompt titles for Players when hideDc or blindRoll is enabled.
 */
export function formatPromptTitleForRole(prompt: PendingCheckPrompt, role: ObrRole): string {
  if (role === 'GM' || (!prompt.hideDc && !prompt.blindRoll)) {
    return prompt.title;
  }
  const label = (prompt.skill || prompt.ability).toUpperCase();
  const kind = prompt.checkType === 'save' ? 'Save' : prompt.checkType === 'death_save' ? 'Death Save' : 'Check';
  return `${prompt.sourceName} (${label} ${kind})`;
}
